// Manage-link endpoints: GET/POST /api/manage/:token and
// POST /api/manage/:token/cancel.
//
// The manage token is a bearer secret emailed to the attendee; only its
// SHA-256 hash is stored, so resolution hashes the presented token and
// looks the hash up. Unknown and expired tokens answer identically
// (401 invalid_token) so the endpoint reveals nothing about which
// tokens exist. Attendees may edit or cancel until the freeze instant
// (2027-04-11T23:59:00Z, spec D7); after that only staff change
// registrations at the door. Days already checked in cannot be removed
// and a registration with any check-in cannot self-cancel.
import { json } from '../http.js';
import { hashManageToken } from '../tokens.js';
import { validateManageUpdate, EVENT_DAYS, HACKATHON_DAY } from '../validate.js';
import { processOutbox } from '../email.js';

// Edits/cancels are allowed while now <= FREEZE_AT; 1ms later is frozen.
export const FREEZE_AT = Date.parse('2027-04-11T23:59:00Z');

// --- rate limiting (best-effort, in-memory per function instance) ---
// 30 POSTs/hour per token hash: manage links are bearer secrets, so this
// bounds blasting against a known token. GETs are unlimited (the page
// polls its own state). Same sliding-window pattern as register.js.
const WINDOW_MS = 60 * 60 * 1000;
const POST_LIMIT = 30;
const postHits = new Map();

export function resetManageRateLimits() {
  postHits.clear();
}

function allowPost(tokenHash, nowMs) {
  const recent = (postHits.get(tokenHash) ?? []).filter((t) => nowMs - t < WINDOW_MS);
  if (recent.length >= POST_LIMIT) {
    postHits.set(tokenHash, recent);
    return false;
  }
  recent.push(nowMs);
  postHits.set(tokenHash, recent);
  return true;
}

// --- email enqueue (never fails the update; mirrors register.js) ---
async function safeEnqueue(deps, email) {
  try {
    await deps.db.enqueueEmail(email);
  } catch (err) {
    console.error('email enqueue failed:', err);
  }
}

async function fireOutbox(deps) {
  if (!deps.db) return;
  try {
    await processOutbox(deps.db, deps);
  } catch (err) {
    console.error('outbox processing failed:', err);
  }
}

function nowOf(deps) {
  return deps.now ? deps.now() : new Date();
}

// Resolves a presented token to its registration, or null. Malformed,
// unknown, and expired tokens are indistinguishable to the caller.
async function resolveRegistration(deps, token, nowMs) {
  if (typeof token !== 'string' || token === '') return null;
  const tokenHash = hashManageToken(token);
  const registration = await deps.db.findRegistrationByManageTokenHash(tokenHash);
  if (!registration) return null;
  // Fail closed: the expiry is the manage token's only time bound, so a
  // missing or unparseable expiry means the token is expired, never
  // immortal.
  const expiresAt =
    typeof registration.manage_token_expires_at === 'string'
      ? Date.parse(registration.manage_token_expires_at)
      : NaN;
  if (Number.isNaN(expiresAt) || nowMs > expiresAt) return null;
  return { registration, tokenHash };
}

function pickedFrom(choices) {
  const picked = { am: null, pm: null };
  for (const choice of choices) picked[choice.slot] = choice.workshop_id;
  return picked;
}

// The hackathon team as the attendee may see it: name, own role, and
// teammates' names/statuses — never their emails or references.
async function teamSummary(deps, registration) {
  if (!registration.team_id) return null;
  const team = await deps.db.findTeamById(registration.team_id);
  if (!team) return null;
  const registrations = await deps.db.listRegistrationsByTeamId(team.id);
  const members = [];
  for (const member of registrations) {
    const memberAttendee = await deps.db.findAttendeeById(member.attendee_id);
    if (!memberAttendee) continue;
    members.push({
      name: `${memberAttendee.first_name} ${memberAttendee.last_name}`,
      is_leader: member.is_team_leader === true,
      status: member.status,
    });
  }
  // Leader first, then by name: deterministic even when creation
  // timestamps tie (the db order alone is not).
  members.sort(
    (a, b) => Number(b.is_leader) - Number(a.is_leader) || a.name.localeCompare(b.name),
  );
  return {
    name: team.name,
    is_leader: registration.is_team_leader === true,
    members,
  };
}

// The GET/POST success shape: the attendee's own summary, nothing else.
async function summary(deps, registration, nowMs) {
  const attendee = await deps.db.findAttendeeById(registration.attendee_id);
  if (!attendee) return null;
  const [days, choices, team] = await Promise.all([
    deps.db.listRegistrationDays(registration.id),
    deps.db.listWorkshopChoices(registration.id),
    teamSummary(deps, registration),
  ]);
  return {
    reference: registration.reference,
    status: registration.status,
    days,
    workshops: pickedFrom(choices),
    attendee: {
      first_name: attendee.first_name,
      last_name: attendee.last_name,
      email: attendee.email,
      phone: attendee.phone,
      city: attendee.city,
      profile: attendee.profile,
      organization: attendee.organization,
      locale: attendee.locale,
    },
    team,
    editable: registration.status === 'active' && nowMs <= FREEZE_AT,
  };
}

export async function manageGetHandler(req, deps, params) {
  if (!deps.db) return json({ error: 'server_config' }, 500);
  const nowMs = nowOf(deps).getTime();
  const resolved = await resolveRegistration(deps, params?.token, nowMs);
  if (!resolved) return json({ error: 'invalid_token' }, 401);
  const body = await summary(deps, resolved.registration, nowMs);
  if (!body) return json({ error: 'internal' }, 500);
  return json(body, 200);
}

// Shared POST gate: db, token, cancelled, freeze, rate limit — in that
// order, so a cancelled or frozen registration always reports its real
// state (403) instead of a rate-limit 429, and rate limiting only ever
// counts authenticated, actionable tokens.
async function postGate(req, deps, params) {
  if (!deps.db) return { response: json({ error: 'server_config' }, 500) };
  const nowMs = nowOf(deps).getTime();
  const resolved = await resolveRegistration(deps, params?.token, nowMs);
  if (!resolved) return { response: json({ error: 'invalid_token' }, 401) };
  if (resolved.registration.status === 'cancelled') {
    return { response: json({ error: 'cancelled' }, 403) };
  }
  if (nowMs > FREEZE_AT) return { response: json({ error: 'frozen' }, 403) };
  if (!allowPost(resolved.tokenHash, nowMs)) {
    return { response: json({ error: 'rate_limited' }, 429) };
  }
  return { ...resolved, nowMs };
}

export async function manageUpdateHandler(req, deps, params) {
  const gate = await postGate(req, deps, params);
  if (gate.response) return gate.response;
  const { registration, nowMs } = gate;
  const db = deps.db;

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const attendee = await db.findAttendeeById(registration.attendee_id);
  if (!attendee) return json({ error: 'internal' }, 500);
  const [currentDays, currentChoices, workshops] = await Promise.all([
    db.listRegistrationDays(registration.id),
    db.listWorkshopChoices(registration.id),
    db.listWorkshops(),
  ]);
  const result = validateManageUpdate(body, workshops, {
    days: currentDays,
    workshops: pickedFrom(currentChoices),
    email: attendee.email,
    first_name: attendee.first_name,
    last_name: attendee.last_name,
  });
  if (!result.ok) {
    return json({ error: 'validation_failed', errors: result.errors }, 422);
  }
  const value = result.value;

  // Day 4 (the hackathon) requires a team (spec rule, same
  // team:team_required code as the registration path): a team-less
  // registration cannot add it here either.
  if (value.days.includes(HACKATHON_DAY) && !registration.team_id) {
    return json(
      { error: 'validation_failed', errors: [{ field: 'team', code: 'team_required' }] },
      422,
    );
  }

  // Team rename is leader-only (spec: the leader owns the team name;
  // it propagates to every member through the teams row).
  const isLeader = registration.is_team_leader === true && Boolean(registration.team_id);
  if (value.teamName !== null && !isLeader) {
    return json(
      { error: 'validation_failed', errors: [{ field: 'team_name', code: 'team_name_leader_only' }] },
      422,
    );
  }
  const currentTeam = registration.team_id ? await db.findTeamById(registration.team_id) : null;
  const renamesTeam = value.teamName !== null && value.teamName !== currentTeam?.name;
  // Removing Day 4 (the hackathon) leaves the team. The checked-in
  // lock below runs before any write, so a checked-in Day 4 keeps the
  // membership untouched. The condition is enforced, not assumed: a
  // team-linked registration whose stored days already lack Day 4
  // (manual edit, future path) still clears the link on save.
  const leavesTeam =
    Boolean(registration.team_id) && !value.days.includes(HACKATHON_DAY);

  // A day with a check-in is locked: the attendee was physically there.
  const removedDays = currentDays.filter((day) => !value.days.includes(day));
  for (const day of removedDays) {
    if (await db.findCheckin(registration.id, day)) {
      return json({ error: 'day_checked_in' }, 422);
    }
  }

  // Apply, rolling back to the captured state if a write fails midway so
  // the registration is never left half-updated. Team writes ride in
  // the same write set: rename first (still leader), then leaving.
  try {
    if (Object.keys(value.attendeePatch).length > 0) {
      await db.updateAttendee(attendee.id, value.attendeePatch);
    }
    await db.setRegistrationDays(registration.id, value.days);
    await db.setWorkshopChoices(registration.id, value.choices);
    if (renamesTeam) {
      await db.updateTeam(registration.team_id, { name: value.teamName });
    }
    if (leavesTeam) {
      await db.updateRegistration(registration.id, { team_id: null, is_team_leader: false });
    }
  } catch (err) {
    console.error('manage update write failed, rolling back:', err);
    try {
      await db.updateAttendee(attendee.id, {
        phone: attendee.phone,
        city: attendee.city,
        profile: attendee.profile,
        organization: attendee.organization,
      });
      await db.setRegistrationDays(registration.id, currentDays);
      await db.setWorkshopChoices(registration.id, currentChoices);
      if (renamesTeam && currentTeam) {
        await db.updateTeam(registration.team_id, { name: currentTeam.name });
      }
      if (leavesTeam) {
        await db.updateRegistration(registration.id, {
          team_id: registration.team_id,
          is_team_leader: registration.is_team_leader,
        });
      }
    } catch {
      // Best effort only; the original error is the one that matters.
    }
    return json({ error: 'internal' }, 500);
  }

  // Fresh confirmation with the updated days/choices. The payload
  // carries the token the attendee just authenticated with so the
  // sender reuses it instead of rotating: rotating here would kill
  // the link the attendee is actively using, and a second save from
  // the same page would fail as invalid_token (found in live smoke
  // 2026-12-16). The raw token is transient — the sender clears it
  // from the payload once the row is sent or permanently failed.
  // Enqueue failure never fails the update: the change is already
  // committed and visible via GET.
  await safeEnqueue(deps, {
    kind: 'confirmation',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale: attendee.locale ?? 'fr', manage_token: params.token },
  });
  await fireOutbox(deps);

  const updated = await db.findRegistrationById(registration.id);
  const responseBody = await summary(deps, updated ?? registration, nowMs);
  if (!responseBody) return json({ error: 'internal' }, 500);
  return json(responseBody, 200);
}

export async function manageCancelHandler(req, deps, params) {
  const gate = await postGate(req, deps, params);
  if (gate.response) return gate.response;
  const { registration } = gate;

  // Any check-in makes cancellation staff-only (the attendee already
  // entered; door staff reconcile in person).
  for (const day of EVENT_DAYS) {
    if (await deps.db.findCheckin(registration.id, day)) {
      return json({ error: 'checked_in' }, 403);
    }
  }

  await deps.db.updateRegistration(registration.id, {
    status: 'cancelled',
    cancelled_at: nowOf(deps).toISOString(),
  });
  // No cancellation email: pending confirmation rows for a cancelled
  // registration are skipped by the sender, and the QR dies with the
  // status (check-in rejects cancelled registrations).
  return json({ status: 'cancelled' }, 200);
}
