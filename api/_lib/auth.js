// Staff authentication: PIN verification with lockout, signed session
// cookies, and the role guard every staff endpoint sits behind.
//
// PINs are low-entropy by nature (typed on phones at the door), so the
// controls are layered: scrypt hashing at rest, a 5-strike / 15-minute
// lockout per staff member, per-IP login rate limiting (handlers/staff.js),
// and strict role separation — a checkin session can never reach admin
// endpoints, and the role that decides is always the staff row's CURRENT
// role from the db, never the cookie's claim, so a demotion takes effect
// immediately.
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);

// scrypt parameters (controller ruling): N=16384, r=8, p=1, 32-byte key,
// 16-byte random salt. The async form is used so a PIN check never blocks
// the serverless function's event loop.
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32, saltBytes: 16 };

export const SESSION_COOKIE = 'sw_staff';
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
// Lockout policy. The counting itself lives in the db layer
// (recordPinFailure / migration 004) so it is atomic; these constants
// state the policy the SQL mirrors — keep the two in sync.
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

const PIN_RE = /^\d{4,8}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const ROLE_RANK = { checkin: 1, admin: 2 };

// --- PIN hashing ---

export async function hashPin(pin) {
  const salt = randomBytes(SCRYPT.saltBytes);
  const hash = await scryptAsync(String(pin), salt, SCRYPT.keylen, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// Recomputes the scrypt hash for `pin` under the stored salt and compares
// timing-safely. Any malformed stored value is simply false (fail closed),
// never a throw.
export async function verifyPinHash(pin, stored) {
  try {
    if (typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const salt = Buffer.from(parts[1], 'base64');
    const expected = Buffer.from(parts[2], 'base64');
    if (salt.length === 0 || expected.length !== SCRYPT.keylen) return false;
    // Require canonical base64 so distinct strings cannot alias one hash.
    if (salt.toString('base64') !== parts[1] || expected.toString('base64') !== parts[2]) {
      return false;
    }
    const actual = await scryptAsync(String(pin), salt, SCRYPT.keylen, {
      N: SCRYPT.N,
      r: SCRYPT.r,
      p: SCRYPT.p,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function isWellFormedPin(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

// Verifies a PIN attempt and applies the lockout bookkeeping.
// Returns { ok: true, staff } | { ok: false, reason: 'invalid' } |
// { ok: false, reason: 'locked', lockedUntil }.
//
// Semantics:
// - Unknown staff_id: invalid, no bookkeeping possible (the staff list is
//   public, so this leaks nothing).
// - While locked_until is in the future, every attempt is 'locked' — the
//   PIN is not even checked, and the lock is neither extended nor counted.
// - A wrong or malformed PIN is counted by db.recordPinFailure, ONE
//   atomic UPDATE (migration 004): the counter increments against the
//   CURRENT row — never against the stale row read above — so a cohort
//   of concurrent attempts cannot lose increments and slip past the
//   lockout. An expired lock restarts the counter at 1; reaching
//   MAX_FAILED_ATTEMPTS sets locked_until = now + LOCKOUT_MS. The
//   attempt that trips the limit still reports 'invalid'; the lock
//   binds later attempts.
// - A correct PIN resets failed_attempts and clears locked_until.
export async function verifyPin(db, staffId, pin, now) {
  const nowMs = now.getTime();
  const staff = typeof staffId === 'string' ? await db.findStaffById(staffId) : null;
  if (!staff) return { ok: false, reason: 'invalid' };

  const lockedUntilMs =
    typeof staff.locked_until === 'string' ? Date.parse(staff.locked_until) : NaN;
  if (!Number.isNaN(lockedUntilMs) && lockedUntilMs > nowMs) {
    return { ok: false, reason: 'locked', lockedUntil: staff.locked_until };
  }

  const pinOk = isWellFormedPin(pin) && (await verifyPinHash(pin, staff.pin_hash));
  if (pinOk) {
    if ((staff.failed_attempts ?? 0) !== 0 || staff.locked_until != null) {
      await db.updateStaffAuth(staff.id, { failed_attempts: 0, locked_until: null });
    }
    return { ok: true, staff: { ...staff, failed_attempts: 0, locked_until: null } };
  }

  await db.recordPinFailure(staff.id, now.toISOString());
  return { ok: false, reason: 'invalid' };
}

// --- sessions ---

function signPayload(payloadSegment, secret) {
  return createHmac('sha256', secret).update(`staff-session:${payloadSegment}`).digest();
}

// Issues the session cookie VALUE: <base64url(payloadJson)>.<base64url(hmac)>.
// The HMAC covers the payload segment and is domain-separated with a
// `staff-session:` prefix, mirroring tokens.js.
export function issueSession(staff, secret, now) {
  const payload = {
    sid: staff.id,
    role: staff.role,
    exp: Math.floor(now.getTime() / 1000) + SESSION_TTL_SECONDS,
  };
  const segment = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(segment, secret).toString('base64url');
  return `${segment}.${signature}`;
}

// Verifies a session cookie value. Returns the payload, or null for any
// defect: wrong shape, bad signature, unparseable payload, missing fields,
// or expiry (exp == now counts as expired).
export function verifySession(value, secret, now) {
  try {
    if (typeof value !== 'string' || typeof secret !== 'string' || secret === '') return null;
    const parts = value.split('.');
    if (parts.length !== 2) return null;
    const [segment, signature] = parts;
    if (!BASE64URL_RE.test(segment) || !BASE64URL_RE.test(signature)) return null;
    const expected = signPayload(segment, secret);
    const provided = Buffer.from(signature, 'base64url');
    if (provided.length !== expected.length) return null;
    if (provided.toString('base64url') !== signature) return null; // canonical form
    if (!timingSafeEqual(provided, expected)) return null;
    const payload = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
    if (typeof payload?.sid !== 'string' || payload.sid === '') return null;
    if (typeof payload?.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
    if (Math.floor(now.getTime() / 1000) >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function sessionCookieHeader(value) {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

// Manual cookie-header parsing (no new deps): tolerates sibling cookies
// and whitespace; malformed pairs are skipped, never thrown on.
export function parseCookies(req) {
  const header = req.headers.get('cookie');
  const cookies = {};
  if (!header) return cookies;
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

// --- role guard ---

function authError(status, error) {
  return { status, error };
}

// Resolves to the staff record (pin_hash stripped) when the request carries
// a valid session whose CURRENT db role satisfies `role` (admin satisfies
// checkin). Throws { status, error } otherwise:
//   500 server_config — no session secret (or no db, or unknown role asked)
//   401 unauthorized  — missing/invalid/expired session, staff row gone
//   403 forbidden     — authenticated, but the role is insufficient
export async function requireRole(req, role, deps) {
  if (!deps?.staffSessionSecret || !deps?.db || !(role in ROLE_RANK)) {
    throw authError(500, 'server_config');
  }
  const now = deps.now ? deps.now() : new Date();
  const value = parseCookies(req)[SESSION_COOKIE];
  const payload = verifySession(value, deps.staffSessionSecret, now);
  if (!payload) throw authError(401, 'unauthorized');
  const staff = await deps.db.findStaffById(payload.sid);
  if (!staff) throw authError(401, 'unauthorized');
  if ((ROLE_RANK[staff.role] ?? 0) < ROLE_RANK[role]) {
    throw authError(403, 'forbidden');
  }
  const { pin_hash: _pinHash, ...safe } = staff;
  return safe;
}

// The public staff shape used by every staff endpoint response.
export function publicStaff(staff) {
  return { id: staff.id, name: staff.name, role: staff.role };
}
