// Single Vercel serverless function for the SoliWays registration API.
// Vercel Hobby allows 12 functions per deployment, so every /api/* route
// is dispatched from this catch-all file.
//
// Routes are [method, pattern, handler] triples. A pattern segment that
// starts with ":" is a named parameter (e.g. /api/manage/:token); matched
// values are decoded and passed to the handler as `params`.
// Handler signature: (req, deps, params) => Response | Promise<Response>
// deps = { db, now, qrSecret, registrationOpen, testModePin,
//          resendApiKey, emailFrom, fetchImpl, staffSessionSecret,
//          cronSecret, backupEmail, supabaseUrl, supabaseServiceKey } is
// injectable so tests can pass a fake db, clock, gate configuration, and
// Resend transport.
import { createDbFromEnv } from './_lib/db.js';
import {
  registerHandler,
  availabilityHandler,
  resendQrHandler,
  configHandler,
} from './_lib/handlers/register.js';
import {
  manageGetHandler,
  manageUpdateHandler,
  manageCancelHandler,
} from './_lib/handlers/manage.js';
import {
  staffLoginHandler,
  staffListHandler,
  staffMeHandler,
  staffLogoutHandler,
} from './_lib/handlers/staff.js';
import {
  checkinScanHandler,
  checkinManualHandler,
  checkinReentryHandler,
  checkinSearchHandler,
  checkinWalkinHandler,
} from './_lib/handlers/checkin.js';
import {
  adminStatsHandler,
  adminTeamsHandler,
  adminAttendeesHandler,
  adminCheckinsHandler,
  adminExportCsvHandler,
  adminAnonymizeHandler,
  adminPurgeTestHandler,
  adminProcessOutboxHandler,
  adminSendRemindersHandler,
  adminSendAnnouncementHandler,
  adminAuditHandler,
  cronDailyHandler,
} from './_lib/handlers/admin.js';

export { json } from './_lib/http.js';
import { json } from './_lib/http.js';

// Returns a params object when `pathname` matches `pattern`, else null.
export function matchPattern(pattern, pathname) {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathSegments = pathname.split('/').filter(Boolean);
  if (patternSegments.length !== pathSegments.length) return null;

  const params = {};
  for (let i = 0; i < patternSegments.length; i += 1) {
    const segment = patternSegments[i];
    if (segment.startsWith(':')) {
      try {
        params[segment.slice(1)] = decodeURIComponent(pathSegments[i]);
      } catch {
        return null; // malformed percent-encoding
      }
    } else if (segment !== pathSegments[i]) {
      return null;
    }
  }
  return params;
}

const routes = [
  ['GET', '/api/health', async () => json({ ok: true })],
  ['POST', '/api/register', registerHandler],
  ['GET', '/api/availability', availabilityHandler],
  ['GET', '/api/config', configHandler],
  ['POST', '/api/resend-qr', resendQrHandler],
  ['GET', '/api/manage/:token', manageGetHandler],
  ['POST', '/api/manage/:token', manageUpdateHandler],
  ['POST', '/api/manage/:token/cancel', manageCancelHandler],
  ['POST', '/api/staff/login', staffLoginHandler],
  ['GET', '/api/staff/list', staffListHandler],
  ['GET', '/api/staff/me', staffMeHandler],
  ['POST', '/api/staff/logout', staffLogoutHandler],
  ['POST', '/api/checkin/scan', checkinScanHandler],
  ['POST', '/api/checkin/manual', checkinManualHandler],
  ['POST', '/api/checkin/reentry', checkinReentryHandler],
  ['GET', '/api/checkin/search', checkinSearchHandler],
  ['POST', '/api/checkin/walkin', checkinWalkinHandler],
  ['GET', '/api/admin/stats', adminStatsHandler],
  ['GET', '/api/admin/teams', adminTeamsHandler],
  ['GET', '/api/admin/attendees', adminAttendeesHandler],
  ['GET', '/api/admin/checkins', adminCheckinsHandler],
  ['GET', '/api/admin/audit', adminAuditHandler],
  ['GET', '/api/admin/export.csv', adminExportCsvHandler],
  ['POST', '/api/admin/anonymize', adminAnonymizeHandler],
  ['POST', '/api/admin/purge-test', adminPurgeTestHandler],
  ['POST', '/api/admin/process-outbox', adminProcessOutboxHandler],
  ['POST', '/api/admin/send-reminders', adminSendRemindersHandler],
  ['POST', '/api/admin/send-announcement', adminSendAnnouncementHandler],
  ['GET', '/api/cron/daily', cronDailyHandler],
];

// Staff-surface POSTs (staff/admin/checkin) require the custom
// `x-sw-client: 1` header (audit M3): a cross-site simple request
// cannot set it, and the preflight it would need fails because the
// API emits no CORS headers. Together with SameSite=Strict cookies
// this closes CSRF against the PIN-session endpoints. Public POSTs
// (register, resend-qr, manage) are bearer/form flows and unchanged.
const STAFF_POST_PREFIXES = ['/api/staff/', '/api/admin/', '/api/checkin/'];

// Request-body size guard (audit L5): JSON bodies over 256 KB are
// rejected before any handler parses them. The announcement route
// carries its own 1M-char CSV cap (handlers/admin.js), so its guard
// sits above that cap instead. Content-Length is the platform-set
// length of the received body; a missing header (chunked) falls
// through to the platform's own cap.
const MAX_BODY_BYTES = 256 * 1024;
const MAX_ANNOUNCEMENT_BODY_BYTES = 2 * 1024 * 1024;

function bodyTooLarge(req, path) {
  if (req.method !== 'POST') return false;
  const length = Number(req.headers.get('content-length'));
  if (!Number.isFinite(length) || length <= 0) return false;
  const limit =
    path === '/api/admin/send-announcement' ? MAX_ANNOUNCEMENT_BODY_BYTES : MAX_BODY_BYTES;
  return length > limit;
}

export async function handleRequest(req, deps = {}) {
  const url = new URL(req.url);
  let { pathname } = url;
  // On Vercel, /api/:path* is rewritten to /api/index?path=:path*
  // (vercel.json): the plain-functions catch-all file api/index.js
  // only matched single-segment paths, so multi-segment routes
  // (/api/staff/me, /api/cron/daily, ...) 404'd at the platform level
  // (found live 2026-12-16). Recover the original path from the
  // rewrite's `path` query parameter; original query params ride along.
  if (pathname === '/api/index' || pathname === '/api') {
    const rewritten = url.searchParams.get('path');
    if (rewritten) pathname = '/api/' + rewritten.replace(/^\/+/, '');
  }
  // Tolerate a single trailing slash (e.g. /api/health/).
  const path = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;

  if (bodyTooLarge(req, path)) {
    return json({ error: 'payload_too_large' }, 413);
  }
  if (
    req.method === 'POST' &&
    STAFF_POST_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
    req.headers.get('x-sw-client') !== '1'
  ) {
    return json({ error: 'missing_client_header' }, 403);
  }

  for (const [method, pattern, handler] of routes) {
    if (method !== req.method) continue;
    const params = matchPattern(pattern, path);
    if (params !== null) {
      try {
        return await handler(req, deps, params);
      } catch (err) {
        console.error(`handler failed for ${method} ${pattern}:`, err);
        return json({ error: 'internal' }, 500);
      }
    }
  }
  return json({ error: 'not_found' }, 404);
}

// The Supabase client is created lazily and cached across warm invocations.
// Without env configuration db stays null and handlers fail closed with
// server_config instead of crashing.
let cachedDb = null;

function realDeps() {
  if (!cachedDb && process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    try {
      cachedDb = createDbFromEnv();
    } catch (err) {
      // Malformed env (e.g. an invalid SUPABASE_URL) must fail closed
      // as db: null → server_config JSON, not escape as a platform 500.
      console.error(`Supabase client creation failed: ${err.message}`);
      cachedDb = null;
    }
  }
  return {
    db: cachedDb,
    now: () => new Date(),
    qrSecret: process.env.QR_SECRET,
    registrationOpen: process.env.REGISTRATION_OPEN === '1',
    testModePin: process.env.TEST_MODE_PIN,
    turnstileSecret: process.env.TURNSTILE_SECRET,
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY,
    resendApiKey: process.env.RESEND_API_KEY,
    emailFrom: process.env.EMAIL_FROM,
    staffSessionSecret: process.env.STAFF_SESSION_SECRET,
    cronSecret: process.env.CRON_SECRET,
    backupEmail: process.env.BACKUP_EMAIL,
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
    fetchImpl: fetch,
  };
}

// Web-handler form: a bare default-exported function is invoked by
// @vercel/node with a Node-style req (relative url, no Web Request API),
// which crashed production on 2026-12-16. `{ fetch }` guarantees a Web
// Request, which every handler in _lib expects.
export default {
  fetch(req) {
    return handleRequest(req, realDeps());
  },
};
