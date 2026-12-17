// Staff authentication: PIN verification with lockout, signed session
// cookies, and the role guard every staff endpoint sits behind.
//
// PINs are low-entropy by nature (typed on phones at the door), so the
// controls are layered: scrypt hashing at rest, a 5-strike lockout per
// staff member that escalates 15m → 1h → 4h → 16h (cap 24h) across
// consecutive episodes (audit H3), per-IP login rate limiting
// (handlers/staff.js), versioned sessions logout can revoke (audit
// M2), and strict role separation — a checkin session can never reach admin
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
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours (checkin)
export const CHECKIN_SESSION_TTL_SECONDS = 12 * 60 * 60;
// Admin sessions hold export/anonymize power: shorter leash (audit M2).
export const ADMIN_SESSION_TTL_SECONDS = 4 * 60 * 60;
// Lockout policy. The counting itself lives in the db layer
// (recordPinFailure / migrations 004+010) so it is atomic; these
// constants state the policy the SQL mirrors — keep the two in sync.
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const LOCKOUT_CAP_MS = 24 * 60 * 60 * 1000;

// Verification accepts every PIN shape ever issued (4–12 digits) so
// existing PINs keep working; the creation policy below (audit H3)
// binds only new PINs.
const PIN_RE = /^\d{4,12}$/;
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

export const MIN_PIN_LENGTH = { checkin: 6, admin: 8 };
export const MAX_PIN_LENGTH = 12;

// Creation-time PIN policy (audit H3): 6+ digits for checkin, 8+ for
// admin. Enforced by scripts/create-staff.mjs; verification above
// stays permissive so pre-policy PINs keep working.
export function isValidPinForRole(pin, role) {
  const min = MIN_PIN_LENGTH[role];
  if (min == null || typeof pin !== 'string' || !/^\d+$/.test(pin)) return false;
  return pin.length >= min && pin.length <= MAX_PIN_LENGTH;
}

// Lock duration for the episode starting at the given level:
// 15min × 4^level, capped at 24h (mirrors migration 010's RPC).
export function lockoutMsForLevel(level) {
  const safeLevel = Number.isInteger(level) && level > 0 ? level : 0;
  return Math.min(LOCKOUT_MS * 4 ** safeLevel, LOCKOUT_CAP_MS);
}

export function sessionTtlSeconds(role) {
  return role === 'admin' ? ADMIN_SESSION_TTL_SECONDS : CHECKIN_SESSION_TTL_SECONDS;
}

// Constant-work stand-in for paths that must not verify a real PIN
// (unknown staff id, locked account, malformed PIN): one scrypt run
// against a fixed dummy hash, so response time does not reveal which
// path was taken (audit L1). The dummy hash is computed once, lazily.
let dummyHashPromise = null;
async function dummyVerify(pin) {
  if (!dummyHashPromise) dummyHashPromise = hashPin('0000-dummy-timing-pin');
  const dummyHash = await dummyHashPromise;
  await verifyPinHash(isWellFormedPin(pin) ? pin : '0000', dummyHash);
}

// Verifies a PIN attempt and applies the lockout bookkeeping.
// Returns { ok: true, staff } | { ok: false, reason: 'invalid',
// staffId, lockoutTriggered, lockedUntil, lockoutLevel } |
// { ok: false, reason: 'locked', staffId, lockedUntil, lockoutLevel }.
// staffId is null for unknown ids; the extra fields feed the audit
// log (handlers/staff.js) and never reach the client.
//
// Semantics:
// - Unknown staff_id: invalid, no bookkeeping possible (the staff list is
//   public, so this leaks nothing).
// - While locked_until is in the future, every attempt is 'locked' — the
//   PIN is not even checked, and the lock is neither extended nor counted.
// - A wrong or malformed PIN is counted by db.recordPinFailure, ONE
//   atomic UPDATE (migrations 004+010): the counter increments against
//   the CURRENT row — never against the stale row read above — so a
//   cohort of concurrent attempts cannot lose increments and slip past
//   the lockout. An expired lock restarts the counter at 1; reaching
//   MAX_FAILED_ATTEMPTS locks for LOCKOUT_MS × 4^lockout_level (cap
//   24h) and increments the level. The attempt that trips the limit
//   still reports 'invalid'; the lock binds later attempts.
// - A correct PIN resets failed_attempts, clears locked_until, and
//   resets lockout_level to 0 (the next episode starts at 15 minutes).
export async function verifyPin(db, staffId, pin, now) {
  const nowMs = now.getTime();
  const staff = typeof staffId === 'string' ? await db.findStaffById(staffId) : null;
  if (!staff) {
    await dummyVerify(pin);
    return { ok: false, reason: 'invalid', staffId: null };
  }

  const lockedUntilMs =
    typeof staff.locked_until === 'string' ? Date.parse(staff.locked_until) : NaN;
  if (!Number.isNaN(lockedUntilMs) && lockedUntilMs > nowMs) {
    await dummyVerify(pin);
    return {
      ok: false,
      reason: 'locked',
      staffId: staff.id,
      lockedUntil: staff.locked_until,
      lockoutLevel: staff.lockout_level ?? 0,
    };
  }

  // A malformed PIN still costs one scrypt run (dummyVerify) so its
  // timing matches a well-formed wrong PIN; it is then counted as a
  // failure exactly like a wrong PIN.
  const pinOk = isWellFormedPin(pin)
    ? await verifyPinHash(pin, staff.pin_hash)
    : (await dummyVerify(pin), false);
  if (pinOk) {
    if (
      (staff.failed_attempts ?? 0) !== 0 ||
      staff.locked_until != null ||
      (staff.lockout_level ?? 0) !== 0
    ) {
      await db.updateStaffAuth(staff.id, {
        failed_attempts: 0,
        locked_until: null,
        lockout_level: 0,
      });
    }
    return {
      ok: true,
      staff: { ...staff, failed_attempts: 0, locked_until: null, lockout_level: 0 },
    };
  }

  const updated = await db.recordPinFailure(staff.id, now.toISOString());
  const updatedLockMs =
    typeof updated.locked_until === 'string' ? Date.parse(updated.locked_until) : NaN;
  return {
    ok: false,
    reason: 'invalid',
    staffId: staff.id,
    lockoutTriggered: !Number.isNaN(updatedLockMs) && updatedLockMs > nowMs,
    lockedUntil: updated.locked_until ?? null,
    lockoutLevel: updated.lockout_level ?? 0,
  };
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
    // Session version (audit M2): logout bumps staff.session_version,
    // revoking every cookie issued under an older version.
    sv: staff.session_version ?? 1,
    exp: Math.floor(now.getTime() / 1000) + sessionTtlSeconds(staff.role),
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
    if (!Number.isInteger(payload.sv) || payload.sv < 1) return null;
    if (typeof payload?.exp !== 'number' || !Number.isFinite(payload.exp)) return null;
    if (Math.floor(now.getTime() / 1000) >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

// SameSite=Strict (audit M3): staff navigate directly to /admin and
// /checkin, so Strict costs nothing and closes the Lax-Allow-Unsafe
// window (cross-site top-level POSTs carrying the cookie in the
// first ~2 minutes after it is set). Staff POSTs additionally
// require the x-sw-client header (router, api/index.js).
export function sessionCookieHeader(value, staffOrRole) {
  const role = typeof staffOrRole === 'string' ? staffOrRole : staffOrRole?.role;
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${sessionTtlSeconds(role)}`;
}

export function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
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
  // Revoked session (audit M2): the cookie predates the staff row's
  // current session_version (a logout bumped it).
  if (payload.sv !== (staff.session_version ?? 1)) throw authError(401, 'unauthorized');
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
