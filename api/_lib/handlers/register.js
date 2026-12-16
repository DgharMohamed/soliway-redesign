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
import { validateRegistration, WORKSHOP_DAY } from '../validate.js';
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
async function createRegistrationRecord(deps, attendee, isTest, teamLink = {}) {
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
        team_id: teamLink.teamId ?? null,
        is_team_leader: teamLink.isTeamLeader === true,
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
      await deps.db.updateRegistration(registration.id, {
        status: 'cancelled',
        cancelled_at: (deps.now ? deps.now() : new Date()).toISOString(),
      });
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
export async function createRegistrationFlow(deps, value, { isTest, now, teamId, isTeamLeader }) {
  const flowNow = now ?? (deps.now ? deps.now() : new Date());
  const { attendee, active } = await prepareAttendee(deps, value, flowNow);
  if (active) return { kind: 'duplicate', attendee, registration: active };
  const created = await createRegistrationRecord(deps, attendee, isTest, { teamId, isTeamLeader });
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

// --- hackathon team registration (spec 2026-12-16) ---
// The leader's submission creates one registration per person. Creation
// is all-or-nothing from the caller's view: any write failure deletes
// every row this submission created (registrations, team, and attendees
// that did not exist before it) and answers 500, so a retry starts
// clean instead of hitting duplicate walls on half-created rows.
// Duplicate members are outcomes, not failures: they keep their
// existing registration, get a manage-link email, and are reported
// already_registered. At the staff door only (attachLeaderDuplicate),
// a teamless duplicate member instead attaches to the new team like
// the leader and receives a fresh confirmation. Emails enqueue only
// after every row exists.
async function rollbackTeamCreation(deps, created) {
  const db = deps.db;
  // Snapshot-diff rollback: each person's pre-submission registration
  // ids were recorded before their flow ran, so rollback deletes
  // exactly the registrations this submission created — including a
  // failed flow's compensated (cancelled) row, which the flow never
  // returns — and never a pre-existing or concurrently-won row
  // (duplicate outcomes protect their registration id in the snapshot).
  for (const [email, snapshot] of created.snapshots) {
    try {
      const attendee = await db.findAttendeeByEmail(email);
      if (!attendee) continue;
      const registrations = await db.findRegistrationsByAttendeeId(attendee.id);
      for (const registration of registrations) {
        if (!snapshot.ids.has(registration.id)) {
          await db.deleteRegistration(registration.id);
        }
      }
    } catch (err) {
      console.error('team rollback: registration delete failed:', err);
    }
  }
  for (const restore of created.restores) {
    // Door attach mutated a pre-existing registration (leader or
    // duplicate member): put its team link, days and workshop
    // choices back before the team row goes.
    try {
      await db.updateRegistration(restore.registrationId, {
        team_id: restore.team_id,
        is_team_leader: restore.is_team_leader,
      });
      await db.setRegistrationDays(restore.registrationId, restore.days);
      await db.setWorkshopChoices(restore.registrationId, restore.choices);
    } catch (err) {
      console.error('team rollback: attach restore failed:', err);
    }
  }
  if (created.team) {
    try {
      await db.deleteTeam(created.team.id);
    } catch (err) {
      console.error('team rollback: team delete failed:', err);
    }
  }
  for (const [email, snapshot] of created.snapshots) {
    if (!snapshot.isNew) continue;
    try {
      const attendee = await db.findAttendeeByEmail(email);
      if (!attendee) continue;
      const remaining = await db.findRegistrationsByAttendeeId(attendee.id);
      if (remaining.length === 0) await db.deleteAttendee(attendee.id);
    } catch (err) {
      console.error('team rollback: attendee delete failed:', err);
    }
  }
}

// Shared team creation for the public form and staff walk-ins.
// Returns one of:
//   { kind: 'created', team, people, confirmations, manageLinks } —
//     people[0] is the leader; each person is { name, status,
//     reference, attendee, registration, qrToken } with status
//     'registered' | 'already_registered'. Emails are NOT enqueued
//     here: confirmations/manageLinks list what the caller may send
//     (the door sends no manage links — staff admit in person).
//   { kind: 'leader_duplicate', attendee, registration } — the
//     leader already has an active registration and no team was
//     created. With attachLeaderDuplicate (staff door only, where
//     enumeration is not a concern) a teamless leader registration
//     instead becomes the team leader: it gains the team link and
//     the hackathon day, and the leader outcome is
//     'already_registered'. A leader who already has a team still
//     returns leader_duplicate. Teamless duplicate members attach
//     the same way at the door; members with a team keep it.
//   { kind: 'failed' } — a write failed; everything this submission
//     created (and any leader mutation) was rolled back.
export async function createTeamRegistration(deps, value, { isTest, now, attachLeaderDuplicate = false }) {
  const db = deps.db;
  const created = { snapshots: new Map(), team: null, restores: [] };
  // Door attach (attachLeaderDuplicate) mutates pre-existing
  // registrations — the leader's and duplicate members' — linking
  // them to the new team. Snapshot each one's team link, days and
  // workshop choices before mutating so rollback restores them
  // exactly. The public path never attaches: an online leader must
  // not be able to claim someone else's registration by email.
  const snapshotForRestore = async (registration) => {
    const [days, choices] = await Promise.all([
      db.listRegistrationDays(registration.id),
      db.listWorkshopChoices(registration.id),
    ]);
    const restore = {
      registrationId: registration.id,
      team_id: registration.team_id ?? null,
      is_team_leader: registration.is_team_leader === true,
      days,
      choices,
    };
    created.restores.push(restore);
    return restore;
  };
  // Attach a pre-existing registration to the new team: team link,
  // submitted days unioned in, and — when the submission includes
  // Day 2 — the submitted workshop choices (the leader picked once
  // for the whole team; created members get the same picks).
  // Without Day 2 in the submission, prior choices stand.
  const attachToTeam = async (registration, restore, { isLeader }) => {
    await db.updateRegistration(registration.id, {
      team_id: created.team.id,
      is_team_leader: isLeader,
    });
    const mergedDays = [...new Set([...restore.days, ...value.days])].sort();
    await db.setRegistrationDays(registration.id, mergedDays);
    if (value.days.includes(WORKSHOP_DAY)) {
      await db.setWorkshopChoices(registration.id, value.choices);
    }
  };
  const memberValue = (member) => ({
    ...member,
    locale: value.locale,
    days: value.days,
    choices: value.choices,
    workshops: value.workshops,
  });
  const trackAttendee = async (email) => {
    const existing = await db.findAttendeeByEmail(email);
    if (!existing) {
      created.snapshots.set(email, { isNew: true, ids: new Set() });
      return;
    }
    const registrations = await db.findRegistrationsByAttendeeId(existing.id);
    created.snapshots.set(email, {
      isNew: false,
      ids: new Set(registrations.map((r) => r.id)),
    });
  };

  try {
    await trackAttendee(value.email);
    const leaderFlow = await createRegistrationFlow(deps, value, { isTest, now });
    let leaderPerson;
    if (leaderFlow.kind === 'duplicate') {
      if (!attachLeaderDuplicate || leaderFlow.registration.team_id) {
        return {
          kind: 'leader_duplicate',
          attendee: leaderFlow.attendee,
          registration: leaderFlow.registration,
        };
      }
      // Door attach: snapshot the leader's pre-submission state so a
      // later failure restores it exactly (team link, days, choices).
      const leaderRestore = await snapshotForRestore(leaderFlow.registration);
      created.team = await db.createTeam({
        name: value.team.name,
        leader_registration_id: leaderFlow.registration.id,
      });
      await attachToTeam(leaderFlow.registration, leaderRestore, { isLeader: true });
      leaderPerson = {
        name: `${value.first_name} ${value.last_name}`,
        status: 'already_registered',
        reference: leaderFlow.registration.reference,
        attendee: leaderFlow.attendee,
        registration: { ...leaderFlow.registration, team_id: created.team.id, is_team_leader: true },
        qrToken: signQrToken(leaderFlow.registration.reference, deps.qrSecret),
      };
    } else if (leaderFlow.kind === 'failed') {
      throw new Error('leader registration failed');
    } else {
      created.team = await db.createTeam({
        name: value.team.name,
        leader_registration_id: leaderFlow.registration.id,
      });
      // Link the leader immediately: a purge run must never see a team
      // row whose leader is unlinked.
      await db.updateRegistration(leaderFlow.registration.id, {
        team_id: created.team.id,
        is_team_leader: true,
      });
      leaderPerson = {
        name: `${value.first_name} ${value.last_name}`,
        status: 'registered',
        reference: leaderFlow.registration.reference,
        attendee: leaderFlow.attendee,
        registration: leaderFlow.registration,
        qrToken: leaderFlow.qrToken,
      };
    }

    const people = [leaderPerson];
    const confirmations = [
      { registration: leaderPerson.registration, attendee: leaderPerson.attendee },
    ];
    const manageLinks = [];

    for (const member of value.team.members) {
      await trackAttendee(member.email);
      const flow = await createRegistrationFlow(deps, memberValue(member), {
        isTest,
        now,
        teamId: created.team.id,
      });
      if (flow.kind === 'duplicate') {
        // Protect the pre-existing (or concurrently won) registration
        // from a later rollback: it is not this submission's row.
        created.snapshots.get(member.email)?.ids.add(flow.registration.id);
        if (attachLeaderDuplicate && !flow.registration.team_id) {
          // Door only: a teamless duplicate member attaches like the
          // leader — team link, submitted days unioned in (so Day 4
          // admits them), submitted choices when Day 2 is included.
          // Without this they would be checked in against a booking
          // that lacks Day 4 (wrong_day, no staff remedy) or be
          // missing from the team list. A member who already has a
          // team keeps it. The public path never attaches.
          const memberRestore = await snapshotForRestore(flow.registration);
          await attachToTeam(flow.registration, memberRestore, { isLeader: false });
          const attached = { ...flow.registration, team_id: created.team.id, is_team_leader: false };
          people.push({
            name: `${member.first_name} ${member.last_name}`,
            status: 'already_registered',
            reference: flow.registration.reference,
            attendee: flow.attendee,
            registration: attached,
            qrToken: signQrToken(flow.registration.reference, deps.qrSecret),
          });
          confirmations.push({ registration: attached, attendee: flow.attendee });
          continue;
        }
        people.push({
          name: `${member.first_name} ${member.last_name}`,
          status: 'already_registered',
          reference: flow.registration.reference,
          attendee: flow.attendee,
          registration: flow.registration,
          qrToken: signQrToken(flow.registration.reference, deps.qrSecret),
        });
        manageLinks.push({ attendee: flow.attendee, registration: flow.registration });
        continue;
      }
      if (flow.kind === 'failed') throw new Error('member registration failed');
      people.push({
        name: `${member.first_name} ${member.last_name}`,
        status: 'registered',
        reference: flow.registration.reference,
        attendee: flow.attendee,
        registration: flow.registration,
        qrToken: flow.qrToken,
      });
      confirmations.push({ registration: flow.registration, attendee: flow.attendee });
    }

    return { kind: 'created', team: created.team, people, confirmations, manageLinks };
  } catch (err) {
    console.error('team registration failed, rolling back:', err);
    await rollbackTeamCreation(deps, created);
    return { kind: 'failed' };
  }
}

async function registerTeam(deps, value, { isTest, now }) {
  // The per-email limiter applies to every member, checked up front so
  // a limited member rejects the submission before anything is created.
  for (const member of value.team.members) {
    if (!allowHit(emailHits, member.email, now.getTime(), EMAIL_LIMIT)) {
      return json({ error: 'rate_limited' }, 429);
    }
  }

  const result = await createTeamRegistration(deps, value, { isTest, now });
  if (result.kind === 'leader_duplicate') {
    // Same neutral path as a solo duplicate: no team is created and
    // nothing about the members leaks.
    return sendManageLink(
      deps,
      result.attendee,
      result.registration,
      result.attendee.locale ?? value.locale,
    );
  }
  if (result.kind === 'failed') return json({ error: 'internal' }, 500);

  for (const { registration, attendee } of result.confirmations) {
    await enqueueConfirmation(deps, { registration, attendee, locale: value.locale });
  }
  for (const { attendee, registration } of result.manageLinks) {
    await safeEnqueue(deps, {
      kind: 'manage_link',
      to_email: attendee.email,
      registration_id: registration.id,
      payload: { locale: attendee.locale ?? value.locale },
    });
  }
  await fireOutbox(deps);

  const leader = result.people[0];
  return json(
    {
      status: 'registered',
      reference: leader.reference,
      qr_token: leader.qrToken,
      days: value.days,
      workshops: value.workshops,
      team: {
        name: result.team.name,
        members: result.people.map((p) => ({
          name: p.name,
          reference: p.status === 'registered' ? p.reference : null,
          status: p.status,
        })),
      },
    },
    201,
  );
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

  if (value.team) {
    return registerTeam(deps, value, { isTest: testMode, now });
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
