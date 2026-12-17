// Staff session endpoints: POST /api/staff/login, GET /api/staff/list,
// GET /api/staff/me, POST /api/staff/logout.
//
// Login answers are deliberately generic: unknown staff_id, malformed PIN,
// and wrong PIN are the same 401 invalid_pin (the staff list is public for
// the login picker, so existence is not a secret worth timing games). The
// lockout state is the one specific answer (423 locked) because door staff
// need to know to wait rather than keep typing.
//
// Wave B hardening: the per-IP login limiter is durable (Postgres
// fixed window, audit M8) keyed on x-real-ip only; every login
// outcome writes an audit row (audit M6); logout bumps the staff
// row's session_version, revoking all outstanding cookies (audit M2).
import { createHash } from 'node:crypto';
import { json } from '../http.js';
import {
  verifyPin,
  verifySession,
  issueSession,
  sessionCookieHeader,
  clearSessionCookieHeader,
  parseCookies,
  SESSION_COOKIE,
  requireRole,
  publicStaff,
} from '../auth.js';
import { writeAudit } from '../audit.js';

// 20 login attempts/hour per IP: the per-staff lockout is the real
// control; this bounds distributed guessing across staff ids from one
// address. Durable (migration 010) so serverless instance count
// cannot multiply it; the key hashes the IP so the limiter table
// holds no raw addresses.
const LOGIN_LIMIT = 20;
const LOGIN_WINDOW_SECONDS = 60 * 60;

// Kept as a no-op for the test harness: the limiter state now lives
// in the (per-test fake) db, so there is nothing module-level to
// reset.
export function resetStaffRateLimits() {}

function clientIp(req) {
  // x-real-ip only (audit M8): the platform edge sets it to the
  // connecting client, while x-forwarded-for is client-influencable
  // and would let an attacker mint fresh limiter buckets at will.
  // Absent header → one shared 'unknown' bucket.
  const realIp = req.headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
}

function limiterKey(scope, subject) {
  return `${scope}:${createHash('sha256').update(String(subject)).digest('hex')}`;
}

function nowOf(deps) {
  return deps.now ? deps.now() : new Date();
}

// Maps a requireRole throw to a JSON response; rethrows anything else.
function authFailure(err) {
  if (err && typeof err.status === 'number' && typeof err.error === 'string') {
    return json({ error: err.error }, err.status);
  }
  throw err;
}

export async function staffLoginHandler(req, deps) {
  if (!deps.db || !deps.staffSessionSecret) return json({ error: 'server_config' }, 500);
  const now = nowOf(deps);
  const gate = await deps.db.consumeRateLimit(
    limiterKey('staff_login_ip', clientIp(req)),
    LOGIN_LIMIT,
    LOGIN_WINDOW_SECONDS,
    now.toISOString(),
  );
  if (!gate.allowed) {
    return json({ error: 'rate_limited' }, 429);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const result = await verifyPin(deps.db, body?.staff_id, body?.pin, now);
  if (!result.ok) {
    if (result.reason === 'locked') {
      await writeAudit(deps.db, result.staffId, 'staff_login_locked', {
        locked_until: result.lockedUntil,
        lockout_level: result.lockoutLevel,
      });
      return json({ error: 'locked', locked_until: result.lockedUntil }, 423);
    }
    await writeAudit(deps.db, result.staffId, 'staff_login_failure', {
      reason: 'invalid_pin',
    });
    if (result.lockoutTriggered) {
      await writeAudit(deps.db, result.staffId, 'staff_lockout', {
        locked_until: result.lockedUntil,
        lockout_level: result.lockoutLevel,
      });
    }
    return json({ error: 'invalid_pin' }, 401);
  }

  await writeAudit(deps.db, result.staff.id, 'staff_login_success', {
    role: result.staff.role,
  });
  const value = issueSession(result.staff, deps.staffSessionSecret, now);
  return json({ staff: publicStaff(result.staff) }, 200, {
    'set-cookie': sessionCookieHeader(value, result.staff),
  });
}

export async function staffListHandler(req, deps) {
  if (!deps.db) return json({ error: 'server_config' }, 500);
  const staff = await deps.db.listStaff();
  // Unauthenticated picker feed: id + name only (audit M7). The role
  // would tell an attacker exactly which account is the admin worth
  // brute-forcing; the picker does not need it (a checkin account
  // signing in on /admin still lands on the 403 view).
  return json({ staff: staff.map((s) => ({ id: s.id, name: s.name })) }, 200);
}

export async function staffMeHandler(req, deps) {
  let staff;
  try {
    staff = await requireRole(req, 'checkin', deps);
  } catch (err) {
    return authFailure(err);
  }
  return json({ staff: publicStaff(staff) }, 200);
}

// Logout revokes server-side (audit M2): bumping session_version
// kills every cookie issued under the old version — this browser's
// and any copied one. Idempotent: a missing/invalid/expired cookie
// still answers 200 with the clearing header (nothing to revoke).
// A db failure mid-bump answers 500 with the clearing header, so the
// browser drops its copy even though revocation did not land.
export async function staffLogoutHandler(req, deps) {
  const cleared = { 'set-cookie': clearSessionCookieHeader() };
  if (!deps?.db || !deps?.staffSessionSecret) return json({ status: 'ok' }, 200, cleared);
  const now = nowOf(deps);
  const value = parseCookies(req)[SESSION_COOKIE];
  const payload = verifySession(value, deps.staffSessionSecret, now);
  if (!payload) return json({ status: 'ok' }, 200, cleared);
  const staff = await deps.db.findStaffById(payload.sid);
  if (!staff || payload.sv !== (staff.session_version ?? 1)) {
    return json({ status: 'ok' }, 200, cleared);
  }
  try {
    await deps.db.bumpStaffSessionVersion(staff.id);
  } catch {
    return json({ error: 'server_config' }, 500, cleared);
  }
  await writeAudit(deps.db, staff.id, 'staff_logout', {}, { bestEffort: true });
  return json({ status: 'ok' }, 200, cleared);
}
