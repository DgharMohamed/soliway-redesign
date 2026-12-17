// In-memory fake implementing the api/_lib/db.js interface for tests.
// Backed by per-table Maps (id -> row). Mirrors the real schema's unique
// constraints and surfaces violations as { code: 'unique_violation' }.
import { randomUUID } from 'node:crypto';

function uniqueViolation(what) {
  const err = new Error(`unique_violation: ${what}`);
  err.code = 'unique_violation';
  return err;
}

function notFound(what) {
  const err = new Error(`not_found: ${what}`);
  err.code = 'not_found';
  return err;
}

const nowIso = () => new Date().toISOString();
const clone = (row) => (row == null ? null : { ...row });

export function createFakeDb() {
  const tables = {
    attendees: new Map(),
    registrations: new Map(),
    registration_days: new Map(), // key: `${registration_id}:${day}`
    workshops: new Map(),
    workshop_choices: new Map(), // key: `${registration_id}:${slot}`
    checkins: new Map(),
    staff: new Map(),
    email_outbox: new Map(),
    teams: new Map(),
    registration_audit_log: new Map(),
    rate_limits: new Map(), // key: limiter key -> {key, window_start, count}
  };

  const daysOf = (regId) =>
    [...tables.registration_days.values()]
      .filter((d) => d.registration_id === regId)
      .map((d) => d.day)
      .sort();

  const choicesOf = (regId) =>
    [...tables.workshop_choices.values()]
      .filter((c) => c.registration_id === regId)
      .sort((x, y) => x.slot.localeCompare(y.slot));

  return {
    tables,

    // --- attendees ---
    async createAttendee(a) {
      const email = String(a.email ?? '');
      for (const existing of tables.attendees.values()) {
        if (existing.email.toLowerCase() === email.toLowerCase()) {
          throw uniqueViolation('attendees email');
        }
      }
      const row = {
        id: a.id ?? randomUUID(),
        first_name: a.first_name ?? null,
        last_name: a.last_name ?? null,
        email,
        phone: a.phone ?? null,
        city: a.city ?? null,
        profile: a.profile ?? null,
        organization: a.organization ?? null,
        locale: a.locale ?? 'fr',
        consent_version: a.consent_version ?? null,
        consent_at: a.consent_at ?? nowIso(),
        anonymized_at: null,
        created_at: nowIso(),
      };
      tables.attendees.set(row.id, row);
      return clone(row);
    },

    async findAttendeeById(id) {
      return clone(tables.attendees.get(id) ?? null);
    },

    async findAttendeeByEmail(email) {
      const target = String(email ?? '').toLowerCase();
      for (const row of tables.attendees.values()) {
        if (row.email.toLowerCase() === target) return clone(row);
      }
      return null;
    },

    async updateAttendee(id, patch) {
      const row = tables.attendees.get(id);
      if (!row) throw notFound('attendee');
      if (patch.email && patch.email.toLowerCase() !== row.email.toLowerCase()) {
        for (const existing of tables.attendees.values()) {
          if (existing.id !== id && existing.email.toLowerCase() === patch.email.toLowerCase()) {
            throw uniqueViolation('attendees email');
          }
        }
      }
      Object.assign(row, patch);
      return clone(row);
    },

    async searchAttendees(q, options = {}) {
      // Tokenized AND search, mirroring the real layer: every whitespace
      // token must match first_name, last_name, email, or a registration
      // reference. "First Last" (either order) finds the attendee. The
      // door search passes { includeEmail: false } (audit H5).
      const includeEmail = options.includeEmail !== false;
      const tokens = String(q ?? '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      if (!tokens.length) return [];
      const referencesByAttendee = new Map();
      for (const reg of tables.registrations.values()) {
        const list = referencesByAttendee.get(reg.attendee_id) ?? [];
        list.push(reg.reference.toLowerCase());
        referencesByAttendee.set(reg.attendee_id, list);
      }
      const matched = [];
      for (const row of tables.attendees.values()) {
        const fields = [
          row.first_name ?? '',
          row.last_name ?? '',
          ...(includeEmail ? [row.email] : []),
          ...(referencesByAttendee.get(row.id) ?? []),
        ].map((f) => f.toLowerCase());
        if (tokens.every((token) => fields.some((f) => f.includes(token)))) {
          matched.push(row);
        }
      }
      return matched.map(clone);
    },

    async anonymizeAttendee(id, options = {}) {
      const row = tables.attendees.get(id);
      if (!row) throw notFound('attendee');
      const originalEmail = row.email.toLowerCase();
      row.first_name = 'Anonymized';
      row.last_name = 'Anonymized';
      row.email = options.email ?? `anonymized+${id}@invalid`;
      row.phone = null;
      row.city = null;
      row.organization = null;
      row.anonymized_at = nowIso();
      const regIds = new Set(
        [...tables.registrations.values()].filter((r) => r.attendee_id === id).map((r) => r.id),
      );
      for (const [emailId, email] of tables.email_outbox) {
        if (email.registration_id && regIds.has(email.registration_id)) {
          tables.email_outbox.delete(emailId);
        }
        // Announcement rows have no registration link: match the
        // pre-scrub address (case-insensitive), mirroring the real layer.
        if (
          email.kind === 'announcement' &&
          String(email.to_email ?? '').toLowerCase() === originalEmail
        ) {
          tables.email_outbox.delete(emailId);
        }
      }
      return clone(row);
    },

    // --- registrations ---
    async createRegistration(r) {
      for (const existing of tables.registrations.values()) {
        if (existing.reference === r.reference) throw uniqueViolation('registrations reference');
      }
      // Mirror migration 002: at most one ACTIVE registration per attendee.
      if ((r.status ?? 'active') === 'active') {
        for (const existing of tables.registrations.values()) {
          if (existing.attendee_id === r.attendee_id && existing.status === 'active') {
            throw uniqueViolation('registrations one active per attendee');
          }
        }
      }
      const row = {
        id: r.id ?? randomUUID(),
        attendee_id: r.attendee_id,
        reference: r.reference,
        status: r.status ?? 'active',
        qr_token_hash: r.qr_token_hash ?? null,
        manage_token_hash: r.manage_token_hash ?? null,
        manage_token_prev_hash: r.manage_token_prev_hash ?? null,
        manage_token_expires_at: r.manage_token_expires_at ?? null,
        is_test: r.is_test ?? false,
        team_id: r.team_id ?? null,
        is_team_leader: r.is_team_leader ?? false,
        cancelled_at: r.cancelled_at ?? null,
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      tables.registrations.set(row.id, row);
      return clone(row);
    },

    async findRegistrationById(id) {
      return clone(tables.registrations.get(id) ?? null);
    },

    async findRegistrationsByAttendeeId(attendeeId) {
      return [...tables.registrations.values()]
        .filter((r) => r.attendee_id === attendeeId)
        .sort((x, y) => y.created_at.localeCompare(x.created_at))
        .map(clone);
    },

    async findRegistrationByReference(ref) {
      for (const row of tables.registrations.values()) {
        if (row.reference === ref) return clone(row);
      }
      return null;
    },

    async findRegistrationByManageTokenHash(hash) {
      if (!hash) return null;
      // Dual-token window (audit H6): current or previous hash resolves.
      for (const row of tables.registrations.values()) {
        if (row.manage_token_hash === hash || row.manage_token_prev_hash === hash) {
          return clone(row);
        }
      }
      return null;
    },

    async deleteRegistration(id) {
      tables.registrations.delete(id);
      for (const [key, row] of [...tables.registration_days.entries()]) {
        if (row.registration_id === id) tables.registration_days.delete(key);
      }
      for (const [key, row] of [...tables.workshop_choices.entries()]) {
        if (row.registration_id === id) tables.workshop_choices.delete(key);
      }
      for (const [key, row] of [...tables.checkins.entries()]) {
        if (row.registration_id === id) tables.checkins.delete(key);
      }
      for (const [key, row] of [...tables.email_outbox.entries()]) {
        if (row.registration_id === id) tables.email_outbox.delete(key);
      }
    },

    async deleteAttendee(id) {
      tables.attendees.delete(id);
    },

    async deleteTeam(id) {
      tables.teams.delete(id);
      // Mirror the FK on delete set null.
      for (const reg of tables.registrations.values()) {
        if (reg.team_id === id) reg.team_id = null;
      }
    },

    async updateRegistration(id, patch) {
      const row = tables.registrations.get(id);
      if (!row) throw notFound('registration');
      if (patch.reference && patch.reference !== row.reference) {
        for (const existing of tables.registrations.values()) {
          if (existing.reference === patch.reference) throw uniqueViolation('registrations reference');
        }
      }
      // Mirror migration 002: flipping to (or staying) active must not
      // create a second active registration for the attendee.
      const nextStatus = patch.status ?? row.status;
      const nextAttendeeId = patch.attendee_id ?? row.attendee_id;
      if (nextStatus === 'active') {
        for (const existing of tables.registrations.values()) {
          if (
            existing.id !== id &&
            existing.attendee_id === nextAttendeeId &&
            existing.status === 'active'
          ) {
            throw uniqueViolation('registrations one active per attendee');
          }
        }
      }
      Object.assign(row, patch, { updated_at: nowIso() });
      return clone(row);
    },

    async setRegistrationDays(id, days) {
      if (!tables.registrations.get(id)) throw notFound('registration');
      for (const [key, row] of tables.registration_days) {
        if (row.registration_id === id) tables.registration_days.delete(key);
      }
      for (const day of days) {
        tables.registration_days.set(`${id}:${day}`, { registration_id: id, day });
      }
      return daysOf(id);
    },

    async listRegistrationDays(id) {
      return daysOf(id);
    },

    // --- teams (hackathon, migration 007) ---
    async createTeam(t) {
      const row = {
        id: t.id ?? randomUUID(),
        name: t.name,
        leader_registration_id: t.leader_registration_id ?? null,
        created_at: nowIso(),
      };
      tables.teams.set(row.id, row);
      return clone(row);
    },

    async findTeamById(id) {
      return clone(tables.teams.get(id) ?? null);
    },

    async updateTeam(id, patch) {
      const row = tables.teams.get(id);
      if (!row) throw notFound('team');
      Object.assign(row, patch);
      return clone(row);
    },

    async listTeams() {
      return [...tables.teams.values()]
        .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
        .map(clone);
    },

    async listRegistrationsByTeamId(teamId) {
      return [...tables.registrations.values()]
        .filter((r) => r.team_id === teamId)
        .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id))
        .map(clone);
    },

    async deleteOrphanTeams() {
      const linkedIds = new Set(
        [...tables.registrations.values()]
          .map((r) => r.team_id)
          .filter((teamId) => teamId != null),
      );
      let deleted = 0;
      for (const id of [...tables.teams.keys()]) {
        if (!linkedIds.has(id)) {
          tables.teams.delete(id);
          deleted += 1;
        }
      }
      return deleted;
    },

    // --- workshops & choices ---
    async createWorkshop(w) {
      for (const existing of tables.workshops.values()) {
        if (existing.slug === w.slug) throw uniqueViolation('workshops slug');
      }
      const row = {
        id: w.id ?? randomUUID(),
        slug: w.slug,
        title_fr: w.title_fr,
        title_en: w.title_en,
        slot: w.slot,
        capacity: w.capacity ?? null,
        sort_order: w.sort_order ?? 0,
      };
      tables.workshops.set(row.id, row);
      return clone(row);
    },

    async listWorkshops() {
      return [...tables.workshops.values()]
        .sort((x, y) => x.sort_order - y.sort_order)
        .map(clone);
    },

    async addWorkshopChoice(choice) {
      const slotKey = `${choice.registration_id}:${choice.slot}`;
      if (tables.workshop_choices.has(slotKey)) {
        throw uniqueViolation('workshop_choices (registration_id, slot)');
      }
      for (const existing of tables.workshop_choices.values()) {
        if (
          existing.registration_id === choice.registration_id &&
          existing.workshop_id === choice.workshop_id
        ) {
          throw uniqueViolation('workshop_choices (registration_id, workshop_id)');
        }
      }
      const row = {
        registration_id: choice.registration_id,
        workshop_id: choice.workshop_id,
        slot: choice.slot,
      };
      tables.workshop_choices.set(slotKey, row);
      return clone(row);
    },

    async setWorkshopChoices(id, choices) {
      if (!tables.registrations.get(id)) throw notFound('registration');
      const slots = new Set();
      const workshops = new Set();
      for (const c of choices) {
        if (slots.has(c.slot)) throw uniqueViolation('workshop_choices (registration_id, slot)');
        if (workshops.has(c.workshop_id)) {
          throw uniqueViolation('workshop_choices (registration_id, workshop_id)');
        }
        slots.add(c.slot);
        workshops.add(c.workshop_id);
      }
      for (const [key, row] of tables.workshop_choices) {
        if (row.registration_id === id) tables.workshop_choices.delete(key);
      }
      for (const c of choices) {
        tables.workshop_choices.set(`${id}:${c.slot}`, {
          registration_id: id,
          workshop_id: c.workshop_id,
          slot: c.slot,
        });
      }
      return choicesOf(id).map(clone);
    },

    async listWorkshopChoices(id) {
      return choicesOf(id).map(clone);
    },

    async countWorkshopChoices() {
      const counts = {};
      for (const choice of tables.workshop_choices.values()) {
        const reg = tables.registrations.get(choice.registration_id);
        if (!reg || reg.is_test || reg.status !== 'active') continue;
        counts[choice.workshop_id] = (counts[choice.workshop_id] ?? 0) + 1;
      }
      return counts;
    },

    // --- check-ins ---
    async insertCheckin(c) {
      for (const existing of tables.checkins.values()) {
        if (existing.registration_id === c.registration_id && existing.day === c.day) {
          throw uniqueViolation('checkins (registration_id, day)');
        }
      }
      const row = {
        id: c.id ?? randomUUID(),
        registration_id: c.registration_id,
        day: c.day,
        checked_in_at: c.checked_in_at ?? nowIso(),
        staff_id: c.staff_id ?? null,
        reentries: 0,
      };
      tables.checkins.set(row.id, row);
      return clone(row);
    },

    async findCheckin(regId, day) {
      for (const row of tables.checkins.values()) {
        if (row.registration_id === regId && row.day === day) return clone(row);
      }
      return null;
    },

    async recordReentry(regId, day) {
      // Synchronous increment (no await between read and mutation),
      // mirroring migration 009's single atomic UPDATE: concurrent
      // callers serialize on the event loop, so no increment is lost.
      for (const row of tables.checkins.values()) {
        if (row.registration_id === regId && row.day === day) {
          row.reentries += 1;
          return clone(row);
        }
      }
      throw notFound('checkin');
    },

    async listCheckins() {
      return [...tables.checkins.values()]
        .sort((x, y) => x.day.localeCompare(y.day) || x.checked_in_at.localeCompare(y.checked_in_at))
        .map(clone);
    },

    // --- staff ---
    async createStaff(s) {
      const row = {
        id: s.id ?? randomUUID(),
        name: s.name,
        role: s.role,
        pin_hash: s.pin_hash,
        failed_attempts: 0,
        locked_until: null,
        lockout_level: 0,
        session_version: 1,
        created_at: nowIso(),
      };
      tables.staff.set(row.id, row);
      return clone(row);
    },

    async findStaffById(id) {
      return clone(tables.staff.get(id) ?? null);
    },

    async listStaff() {
      return [...tables.staff.values()]
        .sort((x, y) => x.name.localeCompare(y.name))
        .map(clone);
    },

    async updateStaffAuth(id, patch) {
      const row = tables.staff.get(id);
      if (!row) throw notFound('staff');
      Object.assign(row, patch);
      return clone(row);
    },

    async recordPinFailure(staffId, nowIso) {
      // Synchronous read-modify-write (no await between read and
      // mutation), mirroring migrations 004/010's single atomic
      // UPDATE: an expired lock restarts the counter at 1 and clears;
      // reaching 5 locks for 15min * 4^lockout_level (cap 24h) and
      // increments the level once per episode (a still-active lock is
      // neither extended nor re-leveled). Concurrent callers serialize
      // on the event loop, so no increment is lost.
      const row = tables.staff.get(staffId);
      if (!row) throw notFound('staff');
      const nowMs = Date.parse(nowIso);
      const lockMs = row.locked_until == null ? NaN : Date.parse(row.locked_until);
      const lockExpired = !Number.isNaN(lockMs) && lockMs <= nowMs;
      const newCount = lockExpired ? 1 : (row.failed_attempts ?? 0) + 1;
      row.failed_attempts = newCount;
      const shouldLock = newCount >= 5 && (row.locked_until == null || lockExpired);
      if (shouldLock) {
        const level = row.lockout_level ?? 0;
        const minutes = [15, 60, 240, 960][level] ?? 1440;
        row.locked_until = new Date(nowMs + minutes * 60 * 1000).toISOString();
        row.lockout_level = Math.min(level + 1, 4);
      } else if (lockExpired) {
        row.locked_until = null;
      }
      return clone(row);
    },

    async bumpStaffSessionVersion(staffId) {
      const row = tables.staff.get(staffId);
      if (!row) throw notFound('staff');
      row.session_version = (row.session_version ?? 1) + 1;
      return clone(row);
    },

    // --- audit log (migration 010, audit M6) ---
    async insertAuditLog(entry) {
      const row = {
        id: entry.id ?? randomUUID(),
        staff_id: entry.staff_id ?? null,
        action: entry.action,
        detail: { ...(entry.detail ?? {}) },
        created_at: entry.created_at ?? nowIso(),
      };
      tables.registration_audit_log.set(row.id, row);
      return clone(row);
    },

    async listAuditLog(limit = 50) {
      // Newest first; insertion order breaks created_at ties (the real
      // layer orders by created_at desc, id desc — same observable
      // newest-first contract for distinct timestamps).
      return [...tables.registration_audit_log.values()]
        .map((row, index) => ({ row, index }))
        .sort(
          (a, b) =>
            b.row.created_at.localeCompare(a.row.created_at) || b.index - a.index,
        )
        .slice(0, limit)
        .map(({ row }) => ({
          id: row.id,
          staff_id: row.staff_id ?? null,
          staff_name: row.staff_id ? (tables.staff.get(row.staff_id)?.name ?? null) : null,
          action: row.action,
          detail: { ...(row.detail ?? {}) },
          created_at: row.created_at,
        }));
    },

    // --- durable rate limits (migration 010, audit M8) ---
    async consumeRateLimit(key, limit, windowSeconds, nowIsoValue) {
      // Synchronous upsert mirroring consume_rate_limit: an elapsed
      // window resets to count 1 at the new start; otherwise the
      // count increments (denied hits count too — the window is fixed
      // from its start, so they never extend it).
      const nowMs = Date.parse(nowIsoValue);
      const windowMs = windowSeconds * 1000;
      let row = tables.rate_limits.get(key);
      if (!row || Date.parse(row.window_start) + windowMs <= nowMs) {
        row = { key, window_start: new Date(nowMs).toISOString(), count: 1 };
      } else {
        row.count += 1;
      }
      tables.rate_limits.set(key, row);
      return { allowed: row.count <= limit, count: row.count, window_start: row.window_start };
    },

    // --- email outbox ---
    async enqueueEmail(e) {
      // Mirror migration 005's partial unique indexes: one reminder
      // row per registration ever (any status), one live announcement
      // row per address. The check and the insert happen in the same
      // synchronous block (no await between), so concurrent callers
      // cannot both pass — the loser throws unique_violation, exactly
      // like the real layer's 23505 mapping.
      const status = e.status ?? 'pending';
      const registrationId = e.registration_id ?? null;
      const toEmail = String(e.to_email ?? '');
      for (const existing of tables.email_outbox.values()) {
        if (existing.kind !== e.kind) continue;
        if (
          e.kind === 'reminder' &&
          registrationId != null &&
          existing.registration_id === registrationId
        ) {
          throw uniqueViolation('email_outbox reminder per registration');
        }
        if (
          e.kind === 'announcement' &&
          ['pending', 'sending', 'sent'].includes(status) &&
          ['pending', 'sending', 'sent'].includes(existing.status) &&
          String(existing.to_email ?? '').toLowerCase() === toEmail.toLowerCase()
        ) {
          throw uniqueViolation('email_outbox announcement per address');
        }
      }
      const row = {
        id: e.id ?? randomUUID(),
        kind: e.kind,
        to_email: e.to_email,
        registration_id: e.registration_id ?? null,
        payload: e.payload ?? {},
        status: e.status ?? 'pending',
        attempts: e.attempts ?? 0,
        next_attempt_at: e.next_attempt_at ?? null,
        sent_at: e.sent_at ?? null,
        last_error: e.last_error ?? null,
        created_at: nowIso(),
      };
      tables.email_outbox.set(row.id, row);
      return clone(row);
    },

    async pendingEmails(limit = 20) {
      const now = nowIso();
      // Mirror the real layer: due pending rows plus 'sending' rows whose
      // claim lease expired (next_attempt_at <= now).
      return [...tables.email_outbox.values()]
        .filter(
          (e) =>
            (e.status === 'pending' &&
              (e.next_attempt_at == null || e.next_attempt_at <= now)) ||
            (e.status === 'sending' && e.next_attempt_at != null && e.next_attempt_at <= now),
        )
        .sort((x, y) => x.created_at.localeCompare(y.created_at))
        .slice(0, limit)
        .map(clone);
    },

    async claimEmail(id, now = nowIso()) {
      // Synchronous check-and-set (no await between check and mutation),
      // mirroring the real layer's single conditional update: claim only a
      // pending row or a 'sending' row whose lease expired. Sets a
      // 5-minute lease; returns true iff this caller won.
      const row = tables.email_outbox.get(id);
      if (!row) return false;
      const claimable =
        row.status === 'pending' ||
        (row.status === 'sending' && row.next_attempt_at != null && row.next_attempt_at <= now);
      if (!claimable) return false;
      row.status = 'sending';
      row.next_attempt_at = new Date(new Date(now).getTime() + 5 * 60 * 1000).toISOString();
      return true;
    },

    async markEmail(id, patch) {
      const row = tables.email_outbox.get(id);
      if (!row) throw notFound('email_outbox');
      Object.assign(row, patch);
      return clone(row);
    },

    async listEmailsByKind(kind) {
      // Same narrowed shape as the real layer (registration_id,
      // to_email, status); the fake returns all rows unpaginated.
      return [...tables.email_outbox.values()]
        .filter((e) => e.kind === kind)
        .sort((x, y) => x.created_at.localeCompare(y.created_at))
        .map((e) => ({
          registration_id: e.registration_id,
          to_email: e.to_email,
          status: e.status,
        }));
    },

    async countEmailsByStatus(options = {}) {
      const includeTest = options.includeTest === true;
      const counts = { pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
      for (const row of tables.email_outbox.values()) {
        if (!includeTest && row.registration_id) {
          const reg = tables.registrations.get(row.registration_id);
          if (reg?.is_test) continue;
        }
        if (row.status in counts) counts[row.status] += 1;
      }
      return counts;
    },

    // --- exports & maintenance ---
    async exportRows(options = {}) {
      const includeTest = options.includeTest === true;
      const rows = [];
      for (const reg of tables.registrations.values()) {
        if (!includeTest && reg.is_test) continue;
        const attendee = tables.attendees.get(reg.attendee_id);
        rows.push({
          registration_id: reg.id,
          attendee_id: reg.attendee_id,
          reference: reg.reference,
          status: reg.status,
          is_test: reg.is_test === true,
          first_name: attendee?.first_name ?? null,
          last_name: attendee?.last_name ?? null,
          email: attendee?.email ?? null,
          phone: attendee?.phone ?? null,
          city: attendee?.city ?? null,
          profile: attendee?.profile ?? null,
          organization: attendee?.organization ?? null,
          locale: attendee?.locale ?? null,
          consent_at: attendee?.consent_at ?? null,
          days: daysOf(reg.id),
          workshops: choicesOf(reg.id).map((c) => ({ workshop_id: c.workshop_id, slot: c.slot })),
          team_id: reg.team_id ?? null,
          is_team_leader: reg.is_team_leader === true,
          team_name: reg.team_id ? (tables.teams.get(reg.team_id)?.name ?? null) : null,
          created_at: reg.created_at,
        });
      }
      return rows.sort((x, y) => x.reference.localeCompare(y.reference));
    },

    async purgeTestData() {
      const testRegs = [...tables.registrations.values()].filter((r) => r.is_test);
      const testRegIds = new Set(testRegs.map((r) => r.id));
      const testAttendeeIds = new Set(testRegs.map((r) => r.attendee_id));
      for (const [key, row] of tables.registration_days) {
        if (testRegIds.has(row.registration_id)) tables.registration_days.delete(key);
      }
      for (const [key, row] of tables.workshop_choices) {
        if (testRegIds.has(row.registration_id)) tables.workshop_choices.delete(key);
      }
      for (const [key, row] of tables.checkins) {
        if (testRegIds.has(row.registration_id)) tables.checkins.delete(key);
      }
      for (const [key, row] of tables.email_outbox) {
        if (row.registration_id && testRegIds.has(row.registration_id)) {
          tables.email_outbox.delete(key);
        }
      }
      for (const id of testRegIds) tables.registrations.delete(id);
      for (const attendeeId of testAttendeeIds) {
        const stillRegistered = [...tables.registrations.values()].some(
          (r) => r.attendee_id === attendeeId,
        );
        if (!stillRegistered) tables.attendees.delete(attendeeId);
      }
      // Mirror the FK on delete set null for leader pointers, then drop
      // teams left with no registrations (test teams purged above).
      for (const team of tables.teams.values()) {
        if (team.leader_registration_id && testRegIds.has(team.leader_registration_id)) {
          team.leader_registration_id = null;
        }
      }
      await this.deleteOrphanTeams();
      return testRegs.length;
    },

    async deleteTestRegistrations() {
      return this.purgeTestData();
    },
  };
}
