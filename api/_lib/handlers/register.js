// POST /api/register and GET /api/availability.
//
// Registration commits first (attendee + registration + days + choices),
// then the confirmation email is enqueued in the outbox (Task 6 sends it).
// The response carries the QR token so the confirmation page can render the
// QR immediately, even if email is delayed.
//
// Duplicate active email never overwrites: the response is a neutral
// "manage_link_sent" and a fresh manage link is emailed to the address on
// file. The manage token rotates only when that email is actually sent
// (issue-at-send in email.js), so the attendee's previous link stays valid
// until a replacement is delivered. A cancelled registration may re-register:
// a new registration (new reference/QR) is created on the same attendee row
// with refreshed contact fields.
import { createHash, timingSafeEqual } from 'node:crypto';
import { json } from '../http.js';
import { validateRegistration } from '../validate.js';
import { generateReference, signQrToken, issueManageToken, hashManageToken } from '../tokens.js';
import { processOutbox } from '../email.js';

export const CONSENT_VERSION = 'v1-2026-12';
const MANAGE_TOKEN_EXPIRES_AT = '2027-04-17T23:59:59Z';
const MAX_REFERENCE_ATTEMPTS = 5;

// --- rate limiting (best-effort, in-memory per function instance) ---
// Counters record allowed hits within a sliding one-hour window; a rejected
// hit is not recorded, so the window slides from real traffic. State lives
// in this module, so tests isolate cases via resetRateLimits().
const WINDOW_MS = 60 * 60 * 1000;
const IP_LIMIT = 5;
const EMAIL_LIMIT = 3;
const ipHits = new Map();
const emailHits = new Map();
const resendHits = new Map();
const RESEND_LIMIT = 3;
const pinFailHits = new Map();
const PIN_FAIL_LIMIT = 10;

export function resetRateLimits() {
  ipHits.clear();
  emailHits.clear();
  resendHits.clear();
  pinFailHits.clear();
}

function allowHit(hits, key, nowMs, limit) {
  const recent = (hits.get(key) ?? []).filter((t) => nowMs - t < WINDOW_MS);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(nowMs);
  hits.set(key, recent);
  return true;
}

function clientIp(req) {
  // x-real-ip (set by the platform edge to the connecting client)
  // wins over the client-influencable x-forwarded-for chain — same
  // keying as the staff login limiter.
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get('x-forwarded-for');
  return forwarded?.split(',')[0]?.trim() || 'unknown';
}

// Constant-time PIN compare (digest both sides first, like the cron
// secret check): the test PIN gates real confirmation emails during
// the closed rehearsal window, so it must not leak via timing or be
// guessable at line rate.
function pinMatches(provided, expected) {
  if (!expected) return false;
  const digest = (value) => createHash('sha256').update(String(value ?? '')).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

// --- email enqueue (never fails the registration) ---
async function safeEnqueue(deps, email) {
  try {
    await deps.db.enqueueEmail(email);
  } catch (err) {
    console.error('email enqueue failed:', err);
  }
}

// Sends are attempted inline so the confirmation email lands within
// seconds, but the outbox row is already committed: a slow or failing
// send only delays the response, never loses the email (the daily cron
// retries whatever is still pending). Errors are swallowed by design.
async function fireOutbox(deps) {
  if (!deps.db) return;
  try {
    await processOutbox(deps.db, deps);
  } catch (err) {
    console.error('outbox processing failed:', err);
  }
}

// Outbox payloads carry no raw manage token from this handler: tokens are
// stored hashed only (spec), and the sender issues/rotates the manage
// token at send time, so the emailed link always uses the send-time
// token. Payloads carry the locale plus the registration linkage
// (registration_id column). The one transient exception is the
// manage-save confirmation (handlers/manage.js), whose payload carries
// the just-authenticated token so the send keeps the active link alive;
// the sender clears it when the row leaves the queue.
async function enqueueConfirmation(deps, { registration, attendee, locale }) {
  if (deps.enqueueConfirmation) {
    try {
      await deps.enqueueConfirmation({ registration, attendee, locale });
    } catch (err) {
      console.error('confirmation enqueue hook failed:', err);
    }
    return;
  }
  await safeEnqueue(deps, {
    kind: 'confirmation',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale },
  });
}

async function sendManageLink(deps, attendee, registration, locale) {
  // Enqueue + fire only. The manage token is issued solely at send time
  // (email.js): rotating the stored hash here would kill the attendee's
  // working link immediately, and if the new email then failed every
  // attempt, no valid link would exist.
  await safeEnqueue(deps, {
    kind: 'manage_link',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale },
  });
  await fireOutbox(deps);
  return json({ status: 'manage_link_sent' }, 200);
}

function attendeeFields(value, now) {
  return {
    first_name: value.first_name,
    last_name: value.last_name,
    phone: value.phone,
    city: value.city,
    profile: value.profile,
    organization: value.organization,
    locale: value.locale,
    consent_version: CONSENT_VERSION,
    consent_at: now.toISOString(),
  };
}

// Finds or creates the attendee for this submission and reports any
// ACTIVE registration. Returns { attendee, active }:
// - active null → the attendee row is ready for a new registration
//   (created just now, or contact fields refreshed when only cancelled
//   registrations exist);
// - active set → a duplicate: the attendee row is returned untouched
//   (duplicates never overwrite) and the caller decides the response
//   (public form emails a manage link; staff walk-in admits the person).
async function prepareAttendee(deps, value, now) {
  const db = deps.db;
  let attendee = await db.findAttendeeByEmail(value.email);

  if (!attendee) {
    try {
      attendee = await db.createAttendee({ email: value.email, ...attendeeFields(value, now) });
      return { attendee, active: null };
    } catch (err) {
      if (err?.code !== 'unique_violation') throw err;
      // Lost a race with a concurrent registration for this email; fall
      // through to the existing-attendee handling below.
      attendee = await db.findAttendeeByEmail(value.email);
      if (!attendee) throw err;
    }
  }

  const registrations = await db.findRegistrationsByAttendeeId(attendee.id);
  const active = registrations.find((r) => r.status === 'active') ?? null;
  if (active) return { attendee, active };
  // Only cancelled registrations (or none): refresh contact fields and let
  // the caller create a fresh registration.
  attendee = await db.updateAttendee(attendee.id, attendeeFields(value, now));
  return { attendee, active: null };
}

// Creates the registration row, distinguishing unique_violation causes:
// - a concurrent submission won the race and an active registration now
//   exists (migration 002's partial unique index) → { activeRace } so the
//   caller takes its duplicate path instead of a second active row;
// - otherwise it is a reference (or token-hash) collision → regenerate
//   everything and retry, up to MAX_REFERENCE_ATTEMPTS, then give up (null).
async function createRegistrationRecord(deps, attendee, isTest) {
  for (let attempt = 1; attempt <= MAX_REFERENCE_ATTEMPTS; attempt += 1) {
    const reference = generateReference();
    const qrToken = signQrToken(reference, deps.qrSecret);
    const manage = issueManageToken();
    try {
      const registration = await deps.db.createRegistration({
        attendee_id: attendee.id,
        reference,
        status: 'active',
        qr_token_hash: hashManageToken(qrToken),
        manage_token_hash: manage.hash,
        manage_token_expires_at: MANAGE_TOKEN_EXPIRES_AT,
        is_test: isTest,
      });
      return { registration, qrToken };
    } catch (err) {
      if (err?.code !== 'unique_violation') throw err;
      const registrations = await deps.db.findRegistrationsByAttendeeId(attendee.id);
      const active = registrations.find((r) => r.status === 'active');
      if (active) return { activeRace: active };
      if (attempt === MAX_REFERENCE_ATTEMPTS) return null;
    }
  }
  return null;
}

// Writes days + workshop choices for a fresh registration. On failure,
// compensates by cancelling the half-written registration so the
// attendee's retry takes the clean re-register path instead of hitting
// the duplicate-email wall with a dayless active registration.
// Returns true on success.
async function writeDaysAndChoices(deps, registration, value) {
  try {
    await deps.db.setRegistrationDays(registration.id, value.days);
    await deps.db.setWorkshopChoices(registration.id, value.choices);
    return true;
  } catch (err) {
    console.error('registration day/choice write failed, cancelling:', err);
    try {
      await deps.db.updateRegistration(registration.id, { status: 'cancelled' });
    } catch {
      // Best effort only; the original error is the one that matters.
    }
    return false;
  }
}

// Shared registration creation for the public form and staff walk-ins
// (Task 9): attendee resolution, registration row with collision retry,
// days/choices write. Confirmation email is the caller's step
// (enqueueConfirmationAndFire). Returns one of:
//   { kind: 'created', attendee, registration, qrToken }
//   { kind: 'duplicate', attendee, registration } — active already exists
//   { kind: 'failed' } — attempts exhausted or write failed (compensated)
export async function createRegistrationFlow(deps, value, { isTest, now }) {
  const flowNow = now ?? (deps.now ? deps.now() : new Date());
  const { attendee, active } = await prepareAttendee(deps, value, flowNow);
  if (active) return { kind: 'duplicate', attendee, registration: active };
  const created = await createRegistrationRecord(deps, attendee, isTest);
  if (!created) return { kind: 'failed' };
  if (created.activeRace) {
    return { kind: 'duplicate', attendee, registration: created.activeRace };
  }
  const written = await writeDaysAndChoices(deps, created.registration, value);
  if (!written) return { kind: 'failed' };
  return {
    kind: 'created',
    attendee,
    registration: created.registration,
    qrToken: created.qrToken,
  };
}

// Enqueues the confirmation email and fires the outbox (both swallow
// their own errors; the outbox row is the durable record).
export async function enqueueConfirmationAndFire(deps, { registration, attendee, locale }) {
  await enqueueConfirmation(deps, { registration, attendee, locale });
  await fireOutbox(deps);
}

export async function registerHandler(req, deps) {
  const now = deps.now ? deps.now() : new Date();
  // Gate: public only when registrationOpen; otherwise team test mode via
  // the x-test-pin header. Test-mode registrations carry is_test=true.
  // Failed PIN guesses are throttled per IP (10/hour → 429): a guessed
  // PIN would enable test registrations sending real confirmation
  // emails to arbitrary addresses. A correct PIN is never throttled.
  const testMode = deps.registrationOpen !== true;
  if (testMode) {
    const pin = req.headers.get('x-test-pin');
    if (!pinMatches(pin, deps.testModePin)) {
      if (!allowHit(pinFailHits, clientIp(req), now.getTime(), PIN_FAIL_LIMIT)) {
        return json({ error: 'rate_limited' }, 429);
      }
      return json({ error: 'registration_closed' }, 403);
    }
  }

  // Misconfiguration must never produce a registration without a valid QR
  // token (or crash): fail closed with a clear server error.
  if (!deps.db || !deps.qrSecret) {
    return json({ error: 'server_config' }, 500);
  }
  if (!allowHit(ipHits, clientIp(req), now.getTime(), IP_LIMIT)) {
    return json({ error: 'rate_limited' }, 429);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const workshops = await deps.db.listWorkshops();
  const result = validateRegistration(body, workshops);
  if (!result.ok) {
    return json({ error: 'validation_failed', errors: result.errors }, 422);
  }
  const value = result.value;

  if (!allowHit(emailHits, value.email, now.getTime(), EMAIL_LIMIT)) {
    return json({ error: 'rate_limited' }, 429);
  }

  const flow = await createRegistrationFlow(deps, value, { isTest: testMode, now });
  if (flow.kind === 'duplicate') {
    // The manage-link email belongs to the attendee on file: send it
    // in their recorded locale, not the duplicate submitter's.
    return sendManageLink(
      deps,
      flow.attendee,
      flow.registration,
      flow.attendee.locale ?? value.locale,
    );
  }
  if (flow.kind === 'failed') return json({ error: 'internal' }, 500);

  await enqueueConfirmationAndFire(deps, {
    registration: flow.registration,
    attendee: flow.attendee,
    locale: value.locale,
  });

  return json(
    {
      reference: flow.registration.reference,
      qr_token: flow.qrToken,
      days: value.days,
      workshops: value.workshops,
    },
    201,
  );
}

// Public workshop list with live preference counts for the form's
// "N people chose this" labels. countWorkshopChoices() already excludes
// test and cancelled registrations, so counts are consumed as-is.
// Ordered morning before afternoon, then by sort_order, matching the
// form's two pickers. Briefly cacheable: counts are informational only
// (preferences never block), so 30s of staleness is harmless.
const SLOT_ORDER = { am: 0, pm: 1 };

export async function availabilityHandler(req, deps) {
  if (!deps.db) return json({ error: 'server_config' }, 500);
  const [workshops, counts] = await Promise.all([
    deps.db.listWorkshops(),
    deps.db.countWorkshopChoices(),
  ]);
  const ordered = [...workshops].sort(
    (x, y) =>
      (SLOT_ORDER[x.slot] ?? 2) - (SLOT_ORDER[y.slot] ?? 2) ||
      (x.sort_order ?? 0) - (y.sort_order ?? 0),
  );
  return json(
    {
      // Lets the form page show its closed state without a failed POST.
      registration_open: deps.registrationOpen === true,
      workshops: ordered.map((w) => ({
        id: w.id,
        slug: w.slug,
        slot: w.slot,
        title_fr: w.title_fr,
        title_en: w.title_en,
        count: counts[w.id] ?? 0,
      })),
    },
    200,
    { 'cache-control': 'public, max-age=30' },
  );
}

// POST /api/resend-qr — re-sends the confirmation email (with QR) for an
// attendee who lost it. Lives here rather than handlers/manage.js (Task 7)
// to avoid two tasks editing the same new file.
//
// Always answers 200 {status:'ok'} so the endpoint cannot be used to probe
// which email/reference pairs exist. A fresh confirmation is enqueued only
// on an exact match (normalized email + reference of an active
// registration), rate-limited to 3/hour per email+reference pair. The
// manage token rotates at send time (see email.js), so the re-sent email
// always carries a working manage link.
export async function resendQrHandler(req, deps) {
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }
  const neutral = () => json({ status: 'ok' }, 200);
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  // References are generated uppercase; accept any case the attendee typed.
  const reference =
    typeof body?.reference === 'string' ? body.reference.trim().toUpperCase() : '';
  if (!email || !reference || !deps.db) return neutral();

  const now = deps.now ? deps.now() : new Date();
  if (!allowHit(resendHits, `${email}|${reference}`, now.getTime(), RESEND_LIMIT)) {
    return neutral();
  }

  try {
    const registration = await deps.db.findRegistrationByReference(reference);
    if (registration?.status === 'active') {
      const attendee = await deps.db.findAttendeeById(registration.attendee_id);
      if (attendee && attendee.email.toLowerCase() === email) {
        await safeEnqueue(deps, {
          kind: 'confirmation',
          to_email: attendee.email,
          registration_id: registration.id,
          payload: { locale: attendee.locale ?? 'fr' },
        });
        await fireOutbox(deps);
      }
    }
  } catch (err) {
    console.error('resend-qr failed:', err);
  }
  return neutral();
}
