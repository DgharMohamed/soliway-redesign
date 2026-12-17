// Staff door endpoints (all behind role `checkin`; admin satisfies it):
//   POST /api/checkin/scan     QR payload "<reference>.<qr_token>"
//   POST /api/checkin/manual   check in by registration_id (camera fallback)
//   POST /api/checkin/reentry  record a same-day re-entry
//   GET  /api/checkin/search   find attendees by name/reference
//   POST /api/checkin/walkin   staff-mode registration at the door
//
// Scan/manual/walk-in check-in outcomes are HTTP 200 door states
// (welcome / already_in / wrong_day / cancelled / invalid) so the door UI
// renders them uniformly; only auth, config, and malformed-request
// problems use 4xx/5xx. Responses carry the attendee's name, booking
// reference, and hackathon team — no phone at the door, and search
// shows only a masked email (first char + domain) to tell
// same-named people apart (audit H5).
//
// "Today" is the UTC date of deps.now() (Morocco is GMT year-round). The
// ?day= override exists for admin door drills before the event; a checkin
// session presenting it is forbidden, never silently honored.
import { createHash } from 'node:crypto';
import { json } from '../http.js';
import { requireRole } from '../auth.js';
import { writeAudit } from '../audit.js';
import { verifyQrToken } from '../tokens.js';
import { EVENT_DAYS, WORKSHOP_DAY, validateRegistration } from '../validate.js';
import {
  createRegistrationFlow,
  createTeamRegistration,
  enqueueConfirmationAndFire,
} from './register.js';

function nowOf(deps) {
  return deps.now ? deps.now() : new Date();
}

// Maps a requireRole / resolveDay throw ({ status, error }) to a JSON
// response; rethrows anything else so real bugs stay 500s.
function mapAuthError(err) {
  if (err && typeof err.status === 'number' && typeof err.error === 'string') {
    return json({ error: err.error }, err.status);
  }
  throw err;
}

async function requireStaff(req, deps) {
  return requireRole(req, 'checkin', deps);
}

async function readJsonBody(req) {
  try {
    return { body: await req.json() };
  } catch {
    return { response: json({ error: 'invalid_json' }, 400) };
  }
}

// Resolves the door day: ?day= override (admin only, must be an event
// day) or today's UTC date. Throws { status, error } like requireRole.
function resolveDay(req, staff, deps) {
  const override = new URL(req.url).searchParams.get('day');
  if (override !== null) {
    if (staff.role !== 'admin') throw { status: 403, error: 'forbidden' };
    if (!EVENT_DAYS.includes(override)) throw { status: 400, error: 'invalid_day' };
    return override;
  }
  return nowOf(deps).toISOString().slice(0, 10);
}

function attendeeName(attendee) {
  return [attendee?.first_name, attendee?.last_name].filter(Boolean).join(' ');
}

async function todayWorkshops(deps, registration, day) {
  if (day !== WORKSHOP_DAY) return null;
  const [choices, workshops] = await Promise.all([
    deps.db.listWorkshopChoices(registration.id),
    deps.db.listWorkshops(),
  ]);
  const byId = new Map(workshops.map((w) => [String(w.id), w]));
  const pick = (slot) => {
    const choice = choices.find((c) => c.slot === slot);
    const workshop = choice ? byId.get(String(choice.workshop_id)) : null;
    return workshop
      ? { id: workshop.id, title_fr: workshop.title_fr, title_en: workshop.title_en }
      : null;
  };
  return { am: pick('am'), pm: pick('pm') };
}

// The hackathon team as the door may show it: name plus this person's
// role. Decoration only — a lookup failure degrades to null (like
// today_workshops) so it can never block a recorded entry.
function teamShape(team, registration) {
  return team
    ? { name: team.name, is_leader: registration.is_team_leader === true }
    : null;
}

async function teamOf(deps, registration) {
  if (!registration.team_id) return null;
  try {
    return teamShape(await deps.db.findTeamById(registration.team_id), registration);
  } catch {
    return null;
  }
}

function alreadyIn(name, row, isTest, registration, team) {
  return {
    result: 'already_in',
    registration_id: registration.id,
    reference: registration.reference,
    attendee: { name },
    is_test: isTest,
    team,
    first_entry_at: row.checked_in_at,
    reentries: row.reentries,
  };
}

// The one check-in core shared by scan, manual, and walk-in. Status is
// judged before day logic: a cancelled registration keeps its day rows,
// and the door answer must be "cancelled", never "wrong_day". Every
// outcome carries is_test so door staff can spot a test registration
// that survived the pre-opening purge instead of admitting it blind.
async function performCheckin(deps, registration, day, staff) {
  const attendee = await deps.db.findAttendeeById(registration.attendee_id);
  const name = attendeeName(attendee);
  const isTest = registration.is_test === true;
  // reference + team ride on every outcome: the door card names the
  // booking and the hackathon team so staff can greet and direct the
  // person (staff are authenticated, so they leak nothing).
  const team = await teamOf(deps, registration);
  // registration_id rides on every outcome: the door UI needs it to
  // record a re-entry after an already_in scan (staff are
  // authenticated, so it leaks nothing).
  if (registration.status === 'cancelled') {
    return {
      result: 'cancelled',
      registration_id: registration.id,
      reference: registration.reference,
      attendee: { name },
      is_test: isTest,
      team,
      // Null for rows cancelled before migration 008; the door omits
      // the date then.
      cancelled_at: registration.cancelled_at ?? null,
    };
  }
  const days = await deps.db.listRegistrationDays(registration.id);
  if (!days.includes(day)) {
    return {
      result: 'wrong_day',
      registration_id: registration.id,
      reference: registration.reference,
      attendee: { name },
      is_test: isTest,
      team,
      days,
    };
  }
  const existing = await deps.db.findCheckin(registration.id, day);
  if (existing) return alreadyIn(name, existing, isTest, registration, team);
  // Workshop titles only decorate the welcome screen: resolve them
  // before the insert and degrade to null on failure, so a lookup
  // error can never turn a recorded entry into a 500 at the door.
  let workshops = null;
  try {
    workshops = await todayWorkshops(deps, registration, day);
  } catch {
    workshops = null;
  }
  try {
    const row = await deps.db.insertCheckin({
      registration_id: registration.id,
      day,
      checked_in_at: nowOf(deps).toISOString(),
      staff_id: staff.id,
    });
    return {
      result: 'welcome',
      registration_id: registration.id,
      reference: registration.reference,
      attendee: { name },
      is_test: isTest,
      team,
      days,
      today_workshops: workshops,
      first_entry_at: row.checked_in_at,
    };
  } catch (err) {
    // Two door phones scanned the same QR at once: the unique index
    // picked a winner. The loser re-reads and answers already_in
    // instead of failing the attendee with a 500.
    if (err?.code === 'unique_violation') {
      const row = await deps.db.findCheckin(registration.id, day);
      if (row) return alreadyIn(name, row, isTest, registration, team);
    }
    throw err;
  }
}

export async function checkinScanHandler(req, deps) {
  try {
    const staff = await requireStaff(req, deps);
    if (!deps.qrSecret) return json({ error: 'server_config' }, 500);
    const { body, response } = await readJsonBody(req);
    if (response) return response;
    const day = resolveDay(req, staff, deps);

    // Split on the FIRST dot: the reference never contains one, and a
    // token with extra dots simply fails verification below.
    const t = typeof body?.t === 'string' ? body.t : '';
    const dot = t.indexOf('.');
    if (dot <= 0 || dot === t.length - 1) return json({ result: 'invalid' });
    const reference = t.slice(0, dot);
    const token = t.slice(dot + 1);
    if (!verifyQrToken(reference, token, deps.qrSecret)) {
      return json({ result: 'invalid' });
    }
    const registration = await deps.db.findRegistrationByReference(reference);
    // Unknown reference answers exactly like a bad token: no oracle for
    // probing which references exist.
    if (!registration) return json({ result: 'invalid' });
    return json(await performCheckin(deps, registration, day, staff));
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function checkinManualHandler(req, deps) {
  try {
    const staff = await requireStaff(req, deps);
    const { body, response } = await readJsonBody(req);
    if (response) return response;
    const day = resolveDay(req, staff, deps);
    const registration =
      typeof body?.registration_id === 'string'
        ? await deps.db.findRegistrationById(body.registration_id)
        : null;
    if (!registration) return json({ error: 'not_found' }, 404);
    return json(await performCheckin(deps, registration, day, staff));
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function checkinReentryHandler(req, deps) {
  try {
    const staff = await requireStaff(req, deps);
    const { body, response } = await readJsonBody(req);
    if (response) return response;
    const day = resolveDay(req, staff, deps);
    const registration =
      typeof body?.registration_id === 'string'
        ? await deps.db.findRegistrationById(body.registration_id)
        : null;
    if (!registration) return json({ error: 'not_found' }, 404);
    const existing = await deps.db.findCheckin(registration.id, day);
    if (!existing) return json({ error: 'not_checked_in' }, 409);
    // A registration cancelled after entry must not re-enter: the scan
    // outcome would be "cancelled", and re-entry follows it.
    if (registration.status === 'cancelled') return json({ error: 'cancelled' }, 409);
    try {
      const row = await deps.db.recordReentry(registration.id, day);
      await writeAudit(
        deps.db,
        staff.id,
        'reentry',
        { registration_id: registration.id, day, reentries: row.reentries },
        { bestEffort: true },
      );
      return json({ result: 'reentry_recorded', reentries: row.reentries });
    } catch (err) {
      if (err?.code === 'not_found') return json({ error: 'not_checked_in' }, 409);
      throw err;
    }
  } catch (err) {
    return mapAuthError(err);
  }
}

const SEARCH_LIMIT = 10;
// Per-staff door-search budget (audit H5): generous for a busy door,
// useless for enumerating the attendee base. Durable (migration 010)
// so it holds across serverless instances.
const SEARCH_RATE_LIMIT = 30;
const SEARCH_RATE_WINDOW_SECONDS = 10 * 60;

// y•••@gmail.com: enough to tell same-named people apart at the
// door, not enough to harvest addresses (audit H5).
export function maskEmail(email) {
  const value = String(email ?? '');
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return '•••';
  return `${value[0]}•••@${value.slice(at + 1)}`;
}

export async function checkinSearchHandler(req, deps) {
  try {
    const staff = await requireStaff(req, deps);
    const day = resolveDay(req, staff, deps);
    const q = new URL(req.url).searchParams.get('q') ?? '';
    if (q.trim().length < 3) return json({ results: [] });

    const gate = await deps.db.consumeRateLimit(
      `door_search_staff:${createHash('sha256').update(String(staff.id)).digest('hex')}`,
      SEARCH_RATE_LIMIT,
      SEARCH_RATE_WINDOW_SECONDS,
      nowOf(deps).toISOString(),
    );
    if (!gate.allowed) {
      await writeAudit(deps.db, staff.id, 'door_search', {
        result_count: 0,
        rate_limited: true,
      });
      return json({ error: 'rate_limited' }, 429);
    }

    // Name + reference only (audit H5): email substrings must not
    // enumerate the attendee base from a door session.
    const attendees = await deps.db.searchAttendees(q, { includeEmail: false });
    const results = [];
    // Team rows cached per request: teammates share one lookup, while
    // the is_leader flag still comes from each registration.
    const teamCache = new Map();
    outer: for (const attendee of attendees) {
      const registrations = await deps.db.findRegistrationsByAttendeeId(attendee.id);
      for (const registration of registrations) {
        const [days, checkin] = await Promise.all([
          deps.db.listRegistrationDays(registration.id),
          deps.db.findCheckin(registration.id, day),
        ]);
        let team = null;
        if (registration.team_id) {
          if (!teamCache.has(registration.team_id)) {
            let row = null;
            try {
              row = await deps.db.findTeamById(registration.team_id);
            } catch {
              row = null;
            }
            teamCache.set(registration.team_id, row);
          }
          team = teamShape(teamCache.get(registration.team_id), registration);
        }
        results.push({
          registration_id: registration.id,
          reference: registration.reference,
          name: attendeeName(attendee),
          email: maskEmail(attendee.email),
          status: registration.status,
          is_test: registration.is_test === true,
          team,
          days,
          checked_in_today: checkin !== null,
        });
        if (results.length >= SEARCH_LIMIT) break outer;
      }
    }
    // Audit before answering (audit M6): counts only — the query text
    // itself is never persisted.
    await writeAudit(deps.db, staff.id, 'door_search', {
      result_count: results.length,
      query_length: q.trim().length,
    });
    return json({ results });
  } catch (err) {
    return mapAuthError(err);
  }
}


// Hackathon team walk-in: the leader registers the whole team at the
// door. Mirrors the public team creation (shared helper) with door
// differences: teamless already-registered people (leader or
// duplicate members) attach to the new team — staff are
// authenticated, so the public neutral-duplicate rule does not
// apply — gaining the submitted days (Day 4 admits them) and, when
// Day 2 is submitted, the team's workshop choices. Duplicate
// members get no manage-link email; attached people receive a fresh
// confirmation instead. Every person present is checked in when
// today is among the chosen days.
async function walkinTeam(deps, value, { isTest, now, day, staff }) {
  const result = await createTeamRegistration(deps, value, {
    isTest,
    now,
    attachLeaderDuplicate: true,
  });
  if (result.kind === 'failed') return json({ error: 'internal' }, 500);
  if (result.kind === 'leader_duplicate') {
    // Leader already belongs to a team: admit them against their
    // booking and let staff sort the team out manually — never
    // create a second team or duplicate members.
    await writeAudit(
      deps.db,
      staff.id,
      'walkin_duplicate',
      { registration_id: result.registration.id, attendee_id: result.attendee.id },
      { bestEffort: true },
    );
    const checkin = await performCheckin(deps, result.registration, day, staff);
    return json(
      {
        result: 'already_registered',
        reference: result.registration.reference,
        is_test: result.registration.is_test === true,
        checkin,
      },
      200,
    );
  }

  // Audit each person (audit M6): created → walkin_create; an
  // already-registered person who received a confirmation was
  // attached to the team → walkin_attach; one who kept their own
  // team (manageLinks) → walkin_duplicate. Best-effort: the team
  // already exists, so an audit outage must not fail the door.
  const confirmationIds = new Set(result.confirmations.map((c) => c.registration.id));
  for (const person of result.people) {
    const action =
      person.status === 'registered'
        ? 'walkin_create'
        : confirmationIds.has(person.registration.id)
          ? 'walkin_attach'
          : 'walkin_duplicate';
    await writeAudit(
      deps.db,
      staff.id,
      action,
      {
        registration_id: person.registration.id,
        attendee_id: person.attendee.id,
        team_id: result.team.id,
      },
      { bestEffort: true },
    );
  }

  for (const { registration, attendee } of result.confirmations) {
    await enqueueConfirmationAndFire(deps, {
      registration,
      attendee,
      locale: value.locale,
    });
  }

  const members = [];
  for (const person of result.people) {
    const checkin = value.days.includes(day)
      ? await performCheckin(deps, person.registration, day, staff)
      : null;
    members.push({
      name: person.name,
      reference: person.reference,
      status: person.status,
      checkin,
    });
  }
  const leader = result.people[0];
  return json(
    {
      result: 'registered',
      reference: leader.reference,
      is_test: leader.registration.is_test === true,
      qr_token: leader.qrToken,
      checkin: members[0].checkin,
      team: { name: result.team.name, members },
    },
    201,
  );
}

export async function checkinWalkinHandler(req, deps) {
  try {
    const staff = await requireStaff(req, deps);
    if (!deps.qrSecret) return json({ error: 'server_config' }, 500);
    const { body, response } = await readJsonBody(req);
    if (response) return response;
    const day = resolveDay(req, staff, deps);

    // Staff-authenticated: the public gate, freeze, rate limits, and
    // honeypot do not apply. Validation otherwise mirrors the public
    // form exactly (consent:true is the staff UI's verbal-consent
    // checkbox, captured at the door).
    const input =
      body && typeof body === 'object' && !Array.isArray(body)
        ? { ...body, website: '' }
        : body;
    const workshops = await deps.db.listWorkshops();
    const result = validateRegistration(input, workshops);
    if (!result.ok) {
      return json({ error: 'validation_failed', errors: result.errors }, 422);
    }
    const value = result.value;

    // Walk-ins before opening day are rehearsal data: flag them
    // is_test so purge-test removes them and they never pollute the
    // real registration list or survive into event statistics.
    const isTest = deps.registrationOpen !== true;
    const now = nowOf(deps);

    if (value.team) {
      return walkinTeam(deps, value, { isTest, now, day, staff });
    }

    const flow = await createRegistrationFlow(deps, value, {
      isTest,
      now,
    });
    if (flow.kind === 'failed') return json({ error: 'internal' }, 500);
    if (flow.kind === 'duplicate') {
      // Already registered: never create a second registration — admit
      // them against the existing booking instead.
      await writeAudit(
        deps.db,
        staff.id,
        'walkin_duplicate',
        { registration_id: flow.registration.id, attendee_id: flow.attendee.id },
        { bestEffort: true },
      );
      const checkin = await performCheckin(deps, flow.registration, day, staff);
      return json(
        {
          result: 'already_registered',
          reference: flow.registration.reference,
          is_test: flow.registration.is_test === true,
          checkin,
        },
        200,
      );
    }

    await writeAudit(
      deps.db,
      staff.id,
      'walkin_create',
      { registration_id: flow.registration.id, attendee_id: flow.attendee.id },
      { bestEffort: true },
    );
    await enqueueConfirmationAndFire(deps, {
      registration: flow.registration,
      attendee: flow.attendee,
      locale: value.locale,
    });
    const checkin = value.days.includes(day)
      ? await performCheckin(deps, flow.registration, day, staff)
      : null;
    return json(
      {
        result: 'registered',
        reference: flow.registration.reference,
        is_test: flow.registration.is_test === true,
        qr_token: flow.qrToken,
        checkin,
      },
      201,
    );
  } catch (err) {
    return mapAuthError(err);
  }
}
