// Organizer admin endpoints (role `admin` only) and the daily cron.
//
//   GET  /api/admin/stats          totals, per-day and per-workshop counts
//   GET  /api/admin/teams          hackathon teams with members and flags
//   GET  /api/admin/attendees      searchable, filterable registration rows
//   GET  /api/admin/checkins       per-entry door log for one day
//   GET  /api/admin/export.csv     spreadsheet download (also the door-list source)
//   GET  /api/admin/audit          recent audit-log rows (audit M6)
//   POST /api/admin/anonymize      scrub PII and kill admission for a registration
//   POST /api/admin/purge-test     delete is_test registrations
//   POST /api/admin/process-outbox drain the email outbox now
//   POST /api/admin/send-reminders 10 April badge reminders (idempotent)
//   POST /api/admin/send-announcement opening announcement to a CSV list
//   GET  /api/cron/daily           keepalive + outbox + nightly backup (CRON_SECRET)
//
// Test registrations are excluded from stats and exports unless
// ?include_test=1 is explicit; the attendees list always shows them
// (flagged is_test) so organizers can inspect and purge them. The cron
// backup prefers Supabase Storage and falls back to an emailed CSV, so a
// missing bucket never silently loses the nightly copy.
import { createHash, timingSafeEqual } from 'node:crypto';
import { json } from '../http.js';
import { requireRole } from '../auth.js';
import { writeAudit } from '../audit.js';
import { drainOutbox } from '../email.js';
import { buildRegistrationsCsv } from '../csv.js';
import { EVENT_DAYS } from '../validate.js';

const SLOT_RANK = { am: 0, pm: 1 };
const DEFAULT_BACKUP_EMAIL = 'soli-ways@soli-ways.online';

function nowOf(deps) {
  return deps.now ? deps.now() : new Date();
}

function dateOf(deps) {
  return nowOf(deps).toISOString().slice(0, 10);
}

// Maps a requireRole throw ({ status, error }) to a JSON response;
// rethrows anything else so real bugs stay 500s.
function mapAuthError(err) {
  if (err && typeof err.status === 'number' && typeof err.error === 'string') {
    return json({ error: err.error }, err.status);
  }
  throw err;
}

async function requireAdmin(req, deps) {
  return requireRole(req, 'admin', deps);
}

async function readJsonBody(req) {
  try {
    return { body: await req.json() };
  } catch {
    return { response: json({ error: 'invalid_json' }, 400) };
  }
}

function includeTestFromQuery(req) {
  return new URL(req.url).searchParams.get('include_test') === '1';
}

function orderWorkshops(workshops) {
  return [...workshops].sort(
    (a, b) =>
      (SLOT_RANK[a.slot] ?? 99) - (SLOT_RANK[b.slot] ?? 99) ||
      (a.sort_order ?? 0) - (b.sort_order ?? 0),
  );
}

// exportRows() enriched with checked_in_days per registration, plus the
// workshop catalogue. One loader feeds stats, attendees, export, backup.
async function loadRegistrationData(deps, { includeTest }) {
  const [rows, workshops, checkins] = await Promise.all([
    deps.db.exportRows({ includeTest }),
    deps.db.listWorkshops(),
    deps.db.listCheckins(),
  ]);
  const checkedByReg = new Map();
  for (const checkin of checkins) {
    const days = checkedByReg.get(checkin.registration_id) ?? [];
    days.push(checkin.day);
    checkedByReg.set(checkin.registration_id, days);
  }
  const enriched = rows.map((row) => ({
    ...row,
    checked_in_days: [...new Set(checkedByReg.get(row.registration_id) ?? [])].sort(),
  }));
  return {
    rows: enriched,
    workshops: orderWorkshops(workshops),
    workshopsById: new Map(workshops.map((w) => [String(w.id), w])),
    checkins,
  };
}

function summarizeOutbox(summary) {
  const sent = summary?.sent ?? 0;
  const failed = summary?.failed ?? 0;
  const skipped = summary?.skipped ?? 0;
  const retried = summary?.retried ?? 0;
  return { processed: sent + failed + skipped + retried, sent, failed, skipped, retried };
}

export async function adminStatsHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const includeTest = includeTestFromQuery(req);
    const [{ rows, workshops }, emails] = await Promise.all([
      loadRegistrationData(deps, { includeTest }),
      deps.db.countEmailsByStatus({ includeTest }),
    ]);

    const byDay = Object.fromEntries(EVENT_DAYS.map((day) => [day, 0]));
    const checkinsByDay = Object.fromEntries(EVENT_DAYS.map((day) => [day, 0]));
    const workshopCounts = new Map(workshops.map((w) => [String(w.id), 0]));
    let totalActive = 0;
    let totalCancelled = 0;
    const activeTeamIds = new Set();

    for (const row of rows) {
      if (row.status === 'active') {
        totalActive += 1;
        if (row.team_id) activeTeamIds.add(String(row.team_id));
        for (const day of row.days) {
          if (day in byDay) byDay[day] += 1;
        }
        for (const choice of row.workshops ?? []) {
          const key = String(choice.workshop_id);
          if (workshopCounts.has(key)) workshopCounts.set(key, workshopCounts.get(key) + 1);
        }
      } else if (row.status === 'cancelled') {
        totalCancelled += 1;
      }
      // Check-ins are historical facts: count them even for a
      // registration cancelled (or anonymized) after entry.
      for (const day of row.checked_in_days) {
        if (day in checkinsByDay) checkinsByDay[day] += 1;
      }
    }

    return json({
      total_active: totalActive,
      total_cancelled: totalCancelled,
      // Teams with at least one active member (test teams follow the
      // same include_test rule as every other stat).
      hackathon_teams: activeTeamIds.size,
      by_day: byDay,
      workshops: workshops.map((w) => ({
        id: w.id,
        slug: w.slug,
        slot: w.slot,
        title_fr: w.title_fr,
        title_en: w.title_en,
        count: workshopCounts.get(String(w.id)) ?? 0,
      })),
      checkins_by_day: checkinsByDay,
      emails,
      include_test: includeTest,
    });
  } catch (err) {
    return mapAuthError(err);
  }
}

// Anonymize scrubs both name parts to 'Anonymized'; collapse the
// duplicate so listings read "Anonymized", not twice.
function displayName(row) {
  if (!row) return '';
  return row.first_name === 'Anonymized' && row.last_name === 'Anonymized'
    ? 'Anonymized'
    : [row.first_name, row.last_name].filter(Boolean).join(' ');
}

// GET /api/admin/teams — hackathon teams for organizer follow-up.
// Built from the same export rows as stats/CSV so the include_test
// rule matches: without ?include_test=1, test registrations (and
// therefore test teams) never appear. Cancelled members stay listed
// with their status; a team under 2 active members is flagged
// below_minimum (nothing auto-cancels — organizers follow up).
export async function adminTeamsHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const includeTest = includeTestFromQuery(req);
    const [teams, rows] = await Promise.all([
      deps.db.listTeams(),
      deps.db.exportRows({ includeTest }),
    ]);
    const membersByTeam = new Map();
    for (const row of rows) {
      if (!row.team_id) continue;
      const members = membersByTeam.get(String(row.team_id)) ?? [];
      members.push(row);
      membersByTeam.set(String(row.team_id), members);
    }
    const listed = [];
    for (const team of teams) {
      const memberRows = membersByTeam.get(String(team.id)) ?? [];
      // A team with no visible members is a test team (excluded) or
      // an orphan awaiting purge; neither belongs on this list.
      if (!memberRows.length) continue;
      const members = memberRows
        .map((row) => ({
          name: displayName(row),
          reference: row.reference,
          status: row.status,
          is_leader: row.is_team_leader === true,
        }))
        .sort(
          (a, b) =>
            Number(b.is_leader) - Number(a.is_leader) || a.reference.localeCompare(b.reference),
        );
      const leader = members.find((m) => m.is_leader) ?? null;
      const activeCount = members.filter((m) => m.status === 'active').length;
      listed.push({
        id: team.id,
        name: team.name,
        leader: leader
          ? { name: leader.name, reference: leader.reference, status: leader.status }
          : null,
        members,
        active_count: activeCount,
        below_minimum: activeCount < 2,
      });
    }
    return json({ teams: listed });
  } catch (err) {
    return mapAuthError(err);
  }
}

function parsePagination(params) {
  const rawLimit = Number.parseInt(params.get('limit') ?? '', 10);
  const rawOffset = Number.parseInt(params.get('offset') ?? '', 10);
  return {
    limit: Number.isNaN(rawLimit) ? 50 : Math.min(200, Math.max(1, rawLimit)),
    offset: Number.isNaN(rawOffset) ? 0 : Math.max(0, rawOffset),
  };
}

function attendeeRow(row) {
  const pick = (slot) => row.workshops?.find((c) => c.slot === slot)?.workshop_id ?? null;
  return {
    registration_id: row.registration_id,
    reference: row.reference,
    first_name: row.first_name,
    last_name: row.last_name,
    email: row.email,
    phone: row.phone,
    city: row.city,
    profile: row.profile,
    organization: row.organization,
    locale: row.locale,
    status: row.status,
    is_test: row.is_test === true,
    days: row.days,
    workshops: { am: pick('am'), pm: pick('pm') },
    checked_in_days: row.checked_in_days,
    created_at: row.created_at,
  };
}

export async function adminAttendeesHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const params = new URL(req.url).searchParams;
    const day = params.get('day');
    if (day !== null && !EVENT_DAYS.includes(day)) {
      return json({ error: 'invalid_day' }, 400);
    }
    const status = params.get('status');
    if (status !== null && status !== 'active' && status !== 'cancelled') {
      return json({ error: 'invalid_status' }, 400);
    }

    const { rows } = await loadRegistrationData(deps, { includeTest: true });
    let filtered = rows;

    const q = params.get('q') ?? '';
    if (q.trim().length >= 2) {
      const matched = await deps.db.searchAttendees(q);
      const attendeeIds = new Set(matched.map((a) => a.id));
      filtered = filtered.filter((row) => attendeeIds.has(row.attendee_id));
    }
    if (day !== null) filtered = filtered.filter((row) => row.days.includes(day));
    if (status !== null) filtered = filtered.filter((row) => row.status === status);

    filtered.sort((a, b) => {
      const aTime = Date.parse(a.created_at ?? '');
      const bTime = Date.parse(b.created_at ?? '');
      const byCreated =
        Number.isNaN(aTime) || Number.isNaN(bTime)
          ? String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))
          : bTime - aTime;
      return byCreated !== 0 ? byCreated : a.reference.localeCompare(b.reference);
    });

    const { limit, offset } = parsePagination(params);
    return json({
      attendees: filtered.slice(offset, offset + limit).map(attendeeRow),
      total: filtered.length,
    });
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function adminExportCsvHandler(req, deps) {
  try {
    const staff = await requireAdmin(req, deps);
    const includeTest = includeTestFromQuery(req);
    const { rows, workshopsById } = await loadRegistrationData(deps, { includeTest });
    const csv = buildRegistrationsCsv(rows, workshopsById);
    // Audit before the PII leaves (audit M6): if the trail cannot be
    // written, the export does not happen.
    await writeAudit(deps.db, staff.id, 'csv_export', {
      include_test: includeTest,
      row_count: rows.length,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        // Full attendee PII: never storable by any cache (audit H4).
        'cache-control': 'private, no-store',
        'content-disposition': `attachment; filename="soliways-registrations-${dateOf(deps)}.csv"`,
      },
    });
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function adminAnonymizeHandler(req, deps) {
  try {
    const staff = await requireAdmin(req, deps);
    const { body, response } = await readJsonBody(req);
    if (response) return response;

    let registration = null;
    let attendee = null;
    if (typeof body?.registration_id === 'string' && body.registration_id) {
      registration = await deps.db.findRegistrationById(body.registration_id);
      if (!registration) return json({ error: 'not_found' }, 404);
      attendee = await deps.db.findAttendeeById(registration.attendee_id);
      if (!attendee) return json({ error: 'not_found' }, 404);
    } else if (typeof body?.attendee_id === 'string' && body.attendee_id) {
      attendee = await deps.db.findAttendeeById(body.attendee_id);
      if (!attendee) return json({ error: 'not_found' }, 404);
      const registrations = await deps.db.findRegistrationsByAttendeeId(attendee.id);
      registration = registrations.find((r) => r.status === 'active') ?? registrations[0] ?? null;
    } else {
      return json({ error: 'registration_id_required' }, 400);
    }

    // Kill admission first: cancel every registration of this attendee
    // and null its manage token, so even if the PII scrub below were to
    // fail, no QR or manage link for this person works anymore. The
    // scrub then replaces PII and drops queued mail; days, choices, and
    // check-in history stay for aggregate stats.
    const registrations = await deps.db.findRegistrationsByAttendeeId(attendee.id);
    for (const reg of registrations) {
      await deps.db.updateRegistration(reg.id, {
        status: 'cancelled',
        // Preserve a real earlier cancellation date: the door shows
        // "Annulée le …" from cancelled_at, and anonymizing must not
        // rewrite history with the anonymize instant.
        cancelled_at: reg.cancelled_at ?? nowOf(deps).toISOString(),
        manage_token_hash: null,
        manage_token_prev_hash: null,
        manage_token_expires_at: null,
      });
    }
    await deps.db.anonymizeAttendee(attendee.id, {
      email: registration
        ? `anon-${registration.reference}@deleted.invalid`
        : `anonymized+${attendee.id}@invalid`,
    });

    await writeAudit(deps.db, staff.id, 'anonymize', {
      registration_id: registration?.id ?? null,
      attendee_id: attendee.id,
      registrations_cancelled: registrations.length,
    });
    return json({ status: 'anonymized', reference: registration?.reference ?? null });
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function adminPurgeTestHandler(req, deps) {
  try {
    const staff = await requireAdmin(req, deps);
    const deleted = await deps.db.deleteTestRegistrations();
    await writeAudit(deps.db, staff.id, 'purge_test', { deleted });
    return json({ deleted });
  } catch (err) {
    return mapAuthError(err);
  }
}

export async function adminProcessOutboxHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const summary = await drainOutbox(deps.db, deps, { limit: 100 });
    return json(summarizeOutbox(summary));
  } catch (err) {
    return mapAuthError(err);
  }
}

// GET /api/admin/checkins?day=YYYY-MM-DD — the per-entry door log
// (who entered, when, scanned by whom), complementing the stats
// counts. Day defaults to today (UTC); an explicit day must be an
// event day.
export async function adminCheckinsHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const params = new URL(req.url).searchParams;
    const requestedDay = params.get('day');
    if (requestedDay !== null && !EVENT_DAYS.includes(requestedDay)) {
      return json({ error: 'invalid_day' }, 400);
    }
    // No explicit day: today (UTC) — outside the event this simply
    // yields an empty log, which is the honest answer for rehearsals.
    const day = requestedDay ?? dateOf(deps);
    const [checkins, rows, staff] = await Promise.all([
      deps.db.listCheckins(),
      deps.db.exportRows({ includeTest: true }),
      deps.db.listStaff(),
    ]);
    const rowByRegistration = new Map(rows.map((r) => [r.registration_id, r]));
    const staffNameById = new Map(staff.map((s) => [String(s.id), s.name]));
    const entries = checkins
      .filter((c) => c.day === day)
      .sort((a, b) => String(a.checked_in_at).localeCompare(String(b.checked_in_at)))
      .map((c) => {
        const row = rowByRegistration.get(c.registration_id);
        const name = displayName(row);
        return {
          reference: row?.reference ?? null,
          name,
          day: c.day,
          first_entry_at: c.checked_in_at,
          reentries: c.reentries ?? 0,
          staff_name: c.staff_id ? (staffNameById.get(String(c.staff_id)) ?? null) : null,
          is_test: row?.is_test === true,
        };
      });
    return json({ day, checkins: entries });
  } catch (err) {
    return mapAuthError(err);
  }
}

// --- launch batch sends (Task 13) ---

// Outbox statuses that mean "this recipient is already covered": a
// second batch run must not enqueue a duplicate for them.
const LIVE_EMAIL_STATUSES = new Set(['pending', 'sending', 'sent']);

export async function adminSendRemindersHandler(req, deps) {
  try {
    const staff = await requireAdmin(req, deps);

    // The 10 April badge reminder: one per ACTIVE, non-test
    // registration. Idempotent — re-running (double click, second
    // organizer) enqueues nothing for registrations already covered.
    // A permanently failed reminder is NOT silently re-enqueued: it
    // needs human eyes (bad address? Resend down that day?), so it is
    // counted separately for the operator.
    const [rows, existing] = await Promise.all([
      deps.db.exportRows({ includeTest: false }),
      deps.db.listEmailsByKind('reminder'),
    ]);
    const statusesByRegistration = new Map();
    for (const row of existing) {
      if (!row.registration_id) continue;
      const statuses = statusesByRegistration.get(row.registration_id) ?? new Set();
      statuses.add(row.status);
      statusesByRegistration.set(row.registration_id, statuses);
    }

    let enqueued = 0;
    let skippedExisting = 0;
    let skippedFailed = 0;
    for (const row of rows) {
      if (row.status !== 'active') continue;
      const statuses = statusesByRegistration.get(row.registration_id) ?? new Set();
      if ([...statuses].some((s) => LIVE_EMAIL_STATUSES.has(s) || s === 'skipped')) {
        skippedExisting += 1;
        continue;
      }
      if (statuses.has('failed')) {
        skippedFailed += 1;
        continue;
      }
      try {
        await deps.db.enqueueEmail({
          kind: 'reminder',
          to_email: row.email,
          registration_id: row.registration_id,
          payload: { locale: row.locale === 'en' ? 'en' : 'fr' },
        });
        enqueued += 1;
      } catch (err) {
        // Migration 005's partial unique index is the atomic guard:
        // a concurrent batch call won this registration between our
        // snapshot and our insert. That is coverage, not an error.
        if (err?.code !== 'unique_violation') throw err;
        skippedExisting += 1;
      }
    }

    // Drain in budgeted rounds so the batch starts sending
    // immediately; whatever the Resend free-tier daily cap leaves
    // behind stays queued (429s reschedule to the next UTC day).
    await drainOutbox(deps.db, deps, { limit: 200 });
    await writeAudit(deps.db, staff.id, 'send_reminders', {
      enqueued,
      skipped_existing: skippedExisting,
      skipped_failed: skippedFailed,
    });
    return json({ enqueued, skipped_existing: skippedExisting, skipped_failed: skippedFailed });
  } catch (err) {
    return mapAuthError(err);
  }
}

const ANNOUNCEMENT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ANNOUNCEMENT_CSV_CHARS = 1_000_000;

// Splits one CSV line on comma/semicolon/tab separators that sit
// OUTSIDE double quotes, so a quoted field may contain separators
// ("Doe, Jane",jane@x.com). Doubled quotes inside a quoted field
// unescape to one quote. Quoted fields spanning multiple lines are
// not supported — the notify-me export is one address per line.
function splitCsvLine(line) {
  const cells = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells.map((c) => c.trim());
}

// Parses the notify-me CSV an organizer exports from the Zoho inbox.
// Columns: email[,locale]; a header row is detected and skipped;
// comma, semicolon, and tab separators are tolerated, as are quoted
// cells (quote-aware split). Addresses dedupe case-insensitively
// (first occurrence wins, keeping its locale); locale defaults to
// 'fr' unless a cell says 'en'. Pure and exported for tests.
export function parseAnnouncementCsv(csv) {
  const addresses = [];
  const seen = new Set();
  let duplicates = 0;
  let invalid = 0;
  let firstContentLine = true;

  for (const rawLine of String(csv ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const cells = splitCsvLine(line);
    const emailCell = cells.find((cell) => ANNOUNCEMENT_EMAIL_RE.test(cell));
    if (!emailCell) {
      // A header row ("email,locale" / "courriel,langue") is not an
      // invalid address.
      const looksLikeHeader = cells.some((cell) => /e-?mail|courriel/i.test(cell));
      if (firstContentLine && looksLikeHeader) {
        firstContentLine = false;
        continue;
      }
      invalid += 1;
      firstContentLine = false;
      continue;
    }
    firstContentLine = false;
    const key = emailCell.toLowerCase();
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    const locale = cells.some((cell) => cell.toLowerCase() === 'en') ? 'en' : 'fr';
    addresses.push({ email: emailCell, locale });
  }
  return { addresses, duplicates, invalid };
}

export async function adminSendAnnouncementHandler(req, deps) {
  try {
    const staff = await requireAdmin(req, deps);
    const { body, response } = await readJsonBody(req);
    if (response) return response;
    // The CSV arrives in the request body only: it is parsed in
    // memory and never written to disk or the repo. The addresses
    // land in email_outbox.to_email, which is their system of record.
    if (typeof body?.csv !== 'string' || !body.csv.trim()) {
      return json({ error: 'csv_required' }, 400);
    }
    if (body.csv.length > MAX_ANNOUNCEMENT_CSV_CHARS) {
      return json({ error: 'csv_too_large' }, 400);
    }

    const parsed = parseAnnouncementCsv(body.csv);
    const existing = await deps.db.listEmailsByKind('announcement');
    const covered = new Set(
      existing
        .filter((row) => LIVE_EMAIL_STATUSES.has(row.status))
        .map((row) => String(row.to_email ?? '').toLowerCase()),
    );

    let enqueued = 0;
    let skippedExisting = parsed.duplicates;
    for (const { email, locale } of parsed.addresses) {
      if (covered.has(email.toLowerCase())) {
        skippedExisting += 1;
        continue;
      }
      try {
        await deps.db.enqueueEmail({
          kind: 'announcement',
          to_email: email,
          registration_id: null,
          payload: { locale },
        });
        enqueued += 1;
      } catch (err) {
        // Same atomic guard as reminders (migration 005): a
        // concurrent call enqueued this address first.
        if (err?.code !== 'unique_violation') throw err;
        skippedExisting += 1;
      }
    }

    await drainOutbox(deps.db, deps, { limit: 200 });
    await writeAudit(deps.db, staff.id, 'send_announcement', {
      enqueued,
      skipped_existing: skippedExisting,
      invalid: parsed.invalid,
    });
    return json({ enqueued, skipped_existing: skippedExisting, invalid: parsed.invalid });
  } catch (err) {
    return mapAuthError(err);
  }
}

// GET /api/admin/audit?limit=50 — the append-only staff action trail
// (audit M6), newest first. Read-only; details carry ids/counts only.
export async function adminAuditHandler(req, deps) {
  try {
    await requireAdmin(req, deps);
    const raw = Number(new URL(req.url).searchParams.get('limit'));
    const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), 200) : 50;
    const audit = await deps.db.listAuditLog(limit);
    return json({ audit });
  } catch (err) {
    return mapAuthError(err);
  }
}

// --- daily cron ---

function secretMatches(provided, expected) {
  const digest = (value) => createHash('sha256').update(String(value)).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

async function uploadBackupToStorage(deps, filename, csv) {
  if (!deps.supabaseUrl || !deps.supabaseServiceKey || !deps.fetchImpl) return false;
  try {
    const base = String(deps.supabaseUrl).replace(/\/+$/, '');
    const res = await deps.fetchImpl(
      `${base}/storage/v1/object/backups/${encodeURIComponent(filename)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${deps.supabaseServiceKey}`,
          apikey: deps.supabaseServiceKey,
          'content-type': 'text/csv; charset=utf-8',
          'x-upsert': 'true',
        },
        body: csv,
      },
    );
    if (res?.ok === true) return true;
    // A non-2xx storage answer must not fail silently (2026-12-17:
    // first cron run produced no backup and no log line).
    let detail = '';
    try {
      detail = (await res.text()).slice(0, 200);
    } catch {
      // body unreadable; the status alone still helps
    }
    console.error(`backup storage upload rejected: HTTP ${res?.status} ${detail}`);
    return false;
  } catch (err) {
    console.error(`backup storage upload failed: ${err.message}`);
    return false;
  }
}

async function runBackup(deps, date) {
  // Registrations and check-ins are the backup; workshop slugs only
  // decorate two columns, so a workshop-read failure degrades those
  // columns instead of losing the night's copy entirely.
  const [exported, checkins] = await Promise.all([
    deps.db.exportRows({ includeTest: false }),
    deps.db.listCheckins(),
  ]);
  let workshopsById = new Map();
  try {
    const workshops = await deps.db.listWorkshops();
    workshopsById = new Map(workshops.map((w) => [String(w.id), w]));
  } catch (err) {
    console.error(`backup workshop lookup failed: ${err.message}`);
  }
  const checkedByReg = new Map();
  for (const checkin of checkins) {
    const days = checkedByReg.get(checkin.registration_id) ?? [];
    days.push(checkin.day);
    checkedByReg.set(checkin.registration_id, days);
  }
  const rows = exported.map((row) => ({
    ...row,
    checked_in_days: [...new Set(checkedByReg.get(row.registration_id) ?? [])].sort(),
  }));
  const csv = buildRegistrationsCsv(rows, workshopsById);
  const filename = `registrations-${date}.csv`;

  if (await uploadBackupToStorage(deps, filename, csv)) return 'storage';

  // Storage unavailable (bucket not created yet, network failure, ...):
  // queue the CSV as an email attachment instead of losing the night.
  try {
    await deps.db.enqueueEmail({
      kind: 'backup',
      to_email: deps.backupEmail || DEFAULT_BACKUP_EMAIL,
      registration_id: null,
      payload: {
        filename,
        date,
        csv_base64: Buffer.from(csv, 'utf8').toString('base64'),
      },
    });
  } catch (err) {
    console.error(`backup email enqueue failed: ${err.message}`);
    return 'failed';
  }
  try {
    await drainOutbox(deps.db, deps, { limit: 100 });
  } catch (err) {
    // The backup row is queued; the next cron (or an admin drain) sends it.
    console.error(`backup email processing failed: ${err.message}`);
  }
  return 'email';
}

export async function cronDailyHandler(req, deps) {
  if (!deps.cronSecret) return json({ error: 'server_config' }, 500);
  const authorization = req.headers.get('authorization') ?? '';
  if (!secretMatches(authorization, `Bearer ${deps.cronSecret}`)) {
    return json({ error: 'unauthorized' }, 401);
  }
  if (!deps.db) return json({ error: 'server_config' }, 500);

  const date = dateOf(deps);

  // Each action is isolated: a keepalive failure must not skip the
  // outbox drain or the backup, and vice versa.
  let keepalive = 'failed';
  try {
    await deps.db.listWorkshops();
    keepalive = 'ok';
  } catch (err) {
    console.error(`cron keepalive failed: ${err.message}`);
  }

  let outbox = 'failed';
  try {
    outbox = summarizeOutbox(await drainOutbox(deps.db, deps, { limit: 100 }));
  } catch (err) {
    console.error(`cron outbox processing failed: ${err.message}`);
  }

  let backup = 'failed';
  let backupError = null;
  try {
    backup = await runBackup(deps, date);
  } catch (err) {
    backupError = err.message;
    console.error(`cron backup failed: ${err.message}`);
  }

  return json({ keepalive, outbox, backup, ...(backupError ? { backup_error: backupError } : {}), date });
}
