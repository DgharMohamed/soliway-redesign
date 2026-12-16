// Staff session endpoints: POST /api/staff/login, GET /api/staff/list,
// GET /api/staff/me, POST /api/staff/logout.
//
// Login answers are deliberately generic: unknown staff_id, malformed PIN,
// and wrong PIN are the same 401 invalid_pin (the staff list is public for
// the login picker, so existence is not a secret worth timing games). The
// lockout state is the one specific answer (423 locked) because door staff
// need to know to wait rather than keep typing.
import { json } from '../http.js';
import {
  verifyPin,
  issueSession,
  sessionCookieHeader,
  clearSessionCookieHeader,
  requireRole,
  publicStaff,
} from '../auth.js';

// --- rate limiting (best-effort, in-memory per function instance) ---
// 20 login attempts/hour per IP: the per-staff lockout is the real control;
// this bounds distributed guessing across staff ids from one address.
// Same sliding-window pattern as register.js.
const WINDOW_MS = 60 * 60 * 1000;
const LOGIN_LIMIT = 20;
const loginHits = new Map();

export function resetStaffRateLimits() {
  loginHits.clear();
}

function allowLogin(ip, nowMs) {
  const recent = (loginHits.get(ip) ?? []).filter((t) => nowMs - t < WINDOW_MS);
  if (recent.length >= LOGIN_LIMIT) {
    loginHits.set(ip, recent);
    return false;
  }
  recent.push(nowMs);
  loginHits.set(ip, recent);
  return true;
}

function clientIp(req) {
  // x-real-ip (set by the platform edge to the connecting client) wins
  // over the client-influencable x-forwarded-for chain; fall back to
  // the chain's first entry, then a shared 'unknown' bucket.
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || 'unknown';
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
  if (!allowLogin(clientIp(req), now.getTime())) {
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
      return json({ error: 'locked', locked_until: result.lockedUntil }, 423);
    }
    return json({ error: 'invalid_pin' }, 401);
  }

  const value = issueSession(result.staff, deps.staffSessionSecret, now);
  return json({ staff: publicStaff(result.staff) }, 200, {
    'set-cookie': sessionCookieHeader(value),
  });
}

export async function staffListHandler(req, deps) {
  if (!deps.db) return json({ error: 'server_config' }, 500);
  const staff = await deps.db.listStaff();
  return json({ staff: staff.map(publicStaff) }, 200);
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

// Logout is idempotent and needs no session: it just expires the cookie.
export async function staffLogoutHandler() {
  return json({ status: 'ok' }, 200, { 'set-cookie': clearSessionCookieHeader() });
}
