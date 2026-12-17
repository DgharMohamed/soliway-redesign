// Supabase data layer for the registration system.
// This is the ONLY file importing @supabase/supabase-js. All handlers consume
// the interface returned by createDb(); tests use tests/helpers/fake-db.js,
// which mirrors this surface exactly (including the error shape:
// constraint violations throw { code: 'unique_violation' }).
import { createClient } from '@supabase/supabase-js';

function toDbError(error) {
  const err = new Error(error?.message ?? 'database error');
  err.code = error?.code === '23505' ? 'unique_violation' : (error?.code ?? 'db_error');
  return err;
}

function unwrap({ data, error }) {
  if (error) throw toDbError(error);
  return data;
}

function notFound(what) {
  const err = new Error(`not_found: ${what}`);
  err.code = 'not_found';
  return err;
}

function uniqueViolation(what) {
  const err = new Error(`unique_violation: ${what}`);
  err.code = 'unique_violation';
  return err;
}

// Escape LIKE/ILIKE wildcards so user input matches literally.
const likeEscape = (s) => String(s ?? '').replace(/[%_\\]/g, '\\$&');

export function createDbFromEnv(env = process.env) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured');
  return createDb(createClient(url, key, { auth: { persistSession: false } }));
}

export function createDb(client, { pageSize = 1000 } = {}) {
  const nowIso = () => new Date().toISOString();

  // PostgREST caps every response at a max-rows limit (1000 by
  // default): an unbounded select silently truncates once the event
  // passes 1000 registrations, shrinking workshop counts, admin
  // stats, the CSV door list, and the nightly backup. fetchAllPages
  // walks .range() windows until a short page arrives. buildQuery is
  // called fresh per page (PostgREST builders accumulate state) and
  // MUST include a stable ordering so page boundaries cannot drift.
  // pageSize is injectable only so tests can prove pagination with a
  // stub client; production uses the PostgREST default.
  const fetchAllPages = async (buildQuery) => {
    const all = [];
    for (let from = 0; ; from += pageSize) {
      const rows = unwrap(await buildQuery().range(from, from + pageSize - 1));
      all.push(...rows);
      if (rows.length < pageSize) break;
    }
    return all;
  };

  const daysOf = async (regId) => {
    const rows = unwrap(
      await client
        .from('registration_days')
        .select('day')
        .eq('registration_id', regId)
        .order('day'),
    );
    return rows.map((r) => r.day);
  };

  const choicesOf = async (regId) =>
    unwrap(
      await client
        .from('workshop_choices')
        .select('registration_id, workshop_id, slot')
        .eq('registration_id', regId)
        .order('slot'),
    );

  const requireRegistration = async (id) => {
    const rows = unwrap(
      await client.from('registrations').select('id').eq('id', id).limit(1),
    );
    if (!rows[0]) throw notFound('registration');
  };

  const findCheckinRow = async (regId, day) => {
    const rows = unwrap(
      await client
        .from('checkins')
        .select('*')
        .eq('registration_id', regId)
        .eq('day', day)
        .limit(1),
    );
    return rows[0] ?? null;
  };

  return {
    // --- attendees ---
    async createAttendee(a) {
      return unwrap(
        await client
          .from('attendees')
          .insert({
            first_name: a.first_name ?? null,
            last_name: a.last_name ?? null,
            email: a.email,
            phone: a.phone ?? null,
            city: a.city ?? null,
            profile: a.profile ?? null,
            organization: a.organization ?? null,
            locale: a.locale ?? 'fr',
            consent_version: a.consent_version ?? null,
            consent_at: a.consent_at ?? nowIso(),
          })
          .select()
          .single(),
      );
    },

    async findAttendeeById(id) {
      const rows = unwrap(await client.from('attendees').select('*').eq('id', id).limit(1));
      return rows[0] ?? null;
    },

    async findAttendeeByEmail(email) {
      const rows = unwrap(
        await client
          .from('attendees')
          .select('*')
          .ilike('email', likeEscape(email))
          .limit(1),
      );
      return rows[0] ?? null;
    },

    async updateAttendee(id, patch) {
      const rows = unwrap(
        await client.from('attendees').update(patch).eq('id', id).select(),
      );
      if (!rows[0]) throw notFound('attendee');
      return rows[0];
    },

    async searchAttendees(q, options = {}) {
      // Tokenized AND search: every whitespace token must match first_name,
      // last_name, email, or a registration reference. This makes the natural
      // door query "First Last" (either order) find the attendee, matching
      // the fake's semantics exactly. The door search passes
      // { includeEmail: false } (audit H5): checkin-role staff search by
      // name/reference only, so the attendee base cannot be enumerated
      // through email substrings. Admin search keeps email matching.
      const includeEmail = options.includeEmail !== false;
      const tokens = String(q ?? '')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (!tokens.length) return [];
      let matchingIds = null;
      for (const token of tokens) {
        const pattern = `%${likeEscape(token)}%`;
        const tokenIds = new Set();
        // 200 per token: at 1,000+ attendees a common first name can
        // exceed a small cap and push the right person out of door
        // search entirely (final-review triage).
        for (const column of includeEmail ? ['first_name', 'last_name', 'email'] : ['first_name', 'last_name']) {
          const rows = unwrap(
            await client.from('attendees').select('id').ilike(column, pattern).limit(200),
          );
          for (const row of rows) tokenIds.add(row.id);
        }
        const regs = unwrap(
          await client
            .from('registrations')
            .select('attendee_id')
            .ilike('reference', pattern)
            .limit(200),
        );
        for (const reg of regs) tokenIds.add(reg.attendee_id);
        matchingIds =
          matchingIds === null
            ? tokenIds
            : new Set([...matchingIds].filter((id) => tokenIds.has(id)));
        if (!matchingIds.size) return [];
      }
      return unwrap(await client.from('attendees').select('*').in('id', [...matchingIds]));
    },

    async anonymizeAttendee(id, options = {}) {
      // Capture the address before the scrub: announcement rows carry
      // it in to_email with registration_id null, so the
      // registration-linked delete below cannot reach them.
      const attendeeRows = unwrap(
        await client.from('attendees').select('email').eq('id', id).limit(1),
      );
      if (!attendeeRows[0]) throw notFound('attendee');
      const regs = unwrap(
        await client.from('registrations').select('id').eq('attendee_id', id),
      );
      if (regs.length) {
        unwrap(
          await client
            .from('email_outbox')
            .delete()
            .in('registration_id', regs.map((r) => r.id)),
        );
      }
      unwrap(
        await client
          .from('email_outbox')
          .delete()
          .eq('kind', 'announcement')
          .ilike('to_email', likeEscape(attendeeRows[0].email)),
      );
      const rows = unwrap(
        await client
          .from('attendees')
          .update({
            first_name: 'Anonymized',
            last_name: 'Anonymized',
            email: options.email ?? `anonymized+${id}@invalid`,
            phone: null,
            city: null,
            organization: null,
            anonymized_at: nowIso(),
          })
          .eq('id', id)
          .select(),
      );
      if (!rows[0]) throw notFound('attendee');
      return rows[0];
    },

    // --- registrations ---
    async createRegistration(r) {
      return unwrap(
        await client
          .from('registrations')
          .insert({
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
          })
          .select()
          .single(),
      );
    },

    async findRegistrationById(id) {
      const rows = unwrap(await client.from('registrations').select('*').eq('id', id).limit(1));
      return rows[0] ?? null;
    },

    async findRegistrationsByAttendeeId(attendeeId) {
      return unwrap(
        await client
          .from('registrations')
          .select('*')
          .eq('attendee_id', attendeeId)
          .order('created_at', { ascending: false }),
      );
    },

    async findRegistrationByReference(ref) {
      const rows = unwrap(
        await client.from('registrations').select('*').eq('reference', ref).limit(1),
      );
      return rows[0] ?? null;
    },

    async findRegistrationByManageTokenHash(hash) {
      if (!hash) return null;
      // Dual-token window (audit H6): the current hash and the previous
      // hash (kept across one rotation) both resolve. The caller
      // timing-safely determines which slot matched.
      const rows = unwrap(
        await client
          .from('registrations')
          .select('*')
          .or(`manage_token_hash.eq.${hash},manage_token_prev_hash.eq.${hash}`)
          .limit(1),
      );
      return rows[0] ?? null;
    },

    // Rollback primitives for multi-row creations (team registration):
    // child rows cascade via FK on delete, as in purgeTestData.
    async deleteRegistration(id) {
      unwrap(await client.from('registrations').delete().eq('id', id));
    },

    async deleteAttendee(id) {
      unwrap(await client.from('attendees').delete().eq('id', id));
    },

    async deleteTeam(id) {
      unwrap(await client.from('teams').delete().eq('id', id));
    },

    async updateRegistration(id, patch) {
      const rows = unwrap(
        await client
          .from('registrations')
          .update({ ...patch, updated_at: nowIso() })
          .eq('id', id)
          .select(),
      );
      if (!rows[0]) throw notFound('registration');
      return rows[0];
    },

    async setRegistrationDays(id, days) {
      // Verify + dedupe before mutating anything, mirroring the fake: a
      // missing registration is not_found and duplicate days collapse, so
      // invalid input never wipes existing rows.
      await requireRegistration(id);
      const uniqueDays = [...new Set(days)];
      const uniqueDaySet = new Set(uniqueDays);
      const existing = await daysOf(id);
      const existingSet = new Set(existing);
      // Insert new days first (the (registration_id, day) PK allows it),
      // then delete only the days that were removed.
      const toInsert = uniqueDays.filter((day) => !existingSet.has(day));
      if (toInsert.length) {
        unwrap(
          await client
            .from('registration_days')
            .insert(toInsert.map((day) => ({ registration_id: id, day }))),
        );
      }
      const toDelete = existing.filter((day) => !uniqueDaySet.has(day));
      if (toDelete.length) {
        unwrap(
          await client
            .from('registration_days')
            .delete()
            .eq('registration_id', id)
            .in('day', toDelete),
        );
      }
      return daysOf(id);
    },

    async listRegistrationDays(id) {
      return daysOf(id);
    },

    // --- teams (hackathon, migration 007) ---
    async createTeam(t) {
      return unwrap(
        await client
          .from('teams')
          .insert({
            name: t.name,
            leader_registration_id: t.leader_registration_id ?? null,
          })
          .select()
          .single(),
      );
    },

    async findTeamById(id) {
      const rows = unwrap(await client.from('teams').select('*').eq('id', id).limit(1));
      return rows[0] ?? null;
    },

    async updateTeam(id, patch) {
      const rows = unwrap(await client.from('teams').update(patch).eq('id', id).select());
      if (!rows[0]) throw notFound('team');
      return rows[0];
    },

    async listTeams() {
      return fetchAllPages(() =>
        client.from('teams').select('*').order('created_at').order('id'),
      );
    },

    async listRegistrationsByTeamId(teamId) {
      return fetchAllPages(() =>
        client
          .from('registrations')
          .select('*')
          .eq('team_id', teamId)
          .order('created_at')
          .order('id'),
      );
    },

    async deleteOrphanTeams() {
      // Teams whose registrations all left (Day-4 removal clears
      // team_id) or were purged. The registrations FK is on delete
      // set null, so deleting an orphan touches nothing else.
      const teams = await fetchAllPages(() =>
        client.from('teams').select('id').order('id'),
      );
      if (!teams.length) return 0;
      const linked = await fetchAllPages(() =>
        client
          .from('registrations')
          .select('team_id')
          .not('team_id', 'is', null)
          .order('id'),
      );
      const linkedIds = new Set(linked.map((r) => r.team_id));
      const orphans = teams.filter((t) => !linkedIds.has(t.id)).map((t) => t.id);
      if (!orphans.length) return 0;
      unwrap(await client.from('teams').delete().in('id', orphans));
      return orphans.length;
    },

    // --- workshops & choices ---
    async createWorkshop(w) {
      return unwrap(
        await client
          .from('workshops')
          .insert({
            slug: w.slug,
            title_fr: w.title_fr,
            title_en: w.title_en,
            slot: w.slot,
            capacity: w.capacity ?? null,
            sort_order: w.sort_order ?? 0,
          })
          .select()
          .single(),
      );
    },

    async listWorkshops() {
      return unwrap(await client.from('workshops').select('*').order('sort_order'));
    },

    async addWorkshopChoice(choice) {
      return unwrap(
        await client
          .from('workshop_choices')
          .insert({
            registration_id: choice.registration_id,
            workshop_id: choice.workshop_id,
            slot: choice.slot,
          })
          .select()
          .single(),
      );
    },

    async setWorkshopChoices(id, choices) {
      // Verify + validate before mutating anything, mirroring the fake's
      // pre-validation exactly (same order, same error codes): a missing
      // registration is not_found, a duplicate slot/workshop in the input
      // is unique_violation, and either leaves existing rows untouched.
      await requireRegistration(id);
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
      const existing = await choicesOf(id);
      const desiredBySlot = new Map(choices.map((c) => [c.slot, c.workshop_id]));
      const desiredByWorkshop = new Map(choices.map((c) => [c.workshop_id, c.slot]));
      const isExact = (e) => desiredBySlot.get(e.slot) === e.workshop_id;
      // The (registration_id, slot) and (registration_id, workshop_id)
      // uniques force deleting conflicting rows before their replacements
      // can insert; delete only those replaced rows, and only after
      // validation passed. Non-conflicting removals happen after the
      // inserts succeed, shrinking the loss window.
      const conflicting = existing.filter(
        (e) => !isExact(e) && (desiredBySlot.has(e.slot) || desiredByWorkshop.has(e.workshop_id)),
      );
      if (conflicting.length) {
        unwrap(
          await client
            .from('workshop_choices')
            .delete()
            .eq('registration_id', id)
            .in(
              'slot',
              conflicting.map((e) => e.slot),
            ),
        );
      }
      const toInsert = choices.filter(
        (c) => !existing.some((e) => e.slot === c.slot && e.workshop_id === c.workshop_id),
      );
      if (toInsert.length) {
        unwrap(
          await client.from('workshop_choices').insert(
            toInsert.map((c) => ({
              registration_id: id,
              workshop_id: c.workshop_id,
              slot: c.slot,
            })),
          ),
        );
      }
      const conflictingSlots = new Set(conflicting.map((e) => e.slot));
      const removals = existing.filter((e) => !isExact(e) && !conflictingSlots.has(e.slot));
      if (removals.length) {
        unwrap(
          await client
            .from('workshop_choices')
            .delete()
            .eq('registration_id', id)
            .in(
              'slot',
              removals.map((e) => e.slot),
            ),
        );
      }
      return choicesOf(id);
    },

    async listWorkshopChoices(id) {
      return choicesOf(id);
    },

    async countWorkshopChoices() {
      const rows = await fetchAllPages(() =>
        client
          .from('workshop_choices')
          .select('workshop_id, registrations!inner(is_test, status)')
          .order('registration_id')
          .order('slot'),
      );
      const counts = {};
      for (const row of rows) {
        if (row.registrations.is_test || row.registrations.status !== 'active') continue;
        counts[row.workshop_id] = (counts[row.workshop_id] ?? 0) + 1;
      }
      return counts;
    },

    // --- check-ins ---
    async insertCheckin(c) {
      return unwrap(
        await client
          .from('checkins')
          .insert({
            registration_id: c.registration_id,
            day: c.day,
            checked_in_at: c.checked_in_at ?? nowIso(),
            staff_id: c.staff_id ?? null,
          })
          .select()
          .single(),
      );
    },

    async findCheckin(regId, day) {
      return findCheckinRow(regId, day);
    },

    async recordReentry(regId, day) {
      // One atomic UPDATE via migration 009's RPC (reentries =
      // reentries + 1), so concurrent re-entries at the door cannot
      // lose increments the way a read-modify-write would (audit
      // L2). Returns the updated row; no check-in for that day →
      // not_found.
      const rows = unwrap(
        await client.rpc('record_reentry', { p_registration_id: regId, p_day: day }),
      );
      if (!rows?.[0]) throw notFound('checkin');
      return rows[0];
    },

    async listCheckins() {
      return fetchAllPages(() =>
        client
          .from('checkins')
          .select('*')
          .order('day')
          .order('checked_in_at')
          .order('id'),
      );
    },

    // --- staff ---
    // Column lists are explicit (audit L6): pin_hash is loaded only
    // by findStaffById, whose callers verify PINs or strip it before
    // responding — never on list paths.
    async createStaff(s) {
      return unwrap(
        await client
          .from('staff')
          .insert({ name: s.name, role: s.role, pin_hash: s.pin_hash })
          .select('id,name,role,failed_attempts,locked_until,lockout_level,session_version,created_at')
          .single(),
      );
    },

    async findStaffById(id) {
      const rows = unwrap(
        await client
          .from('staff')
          .select('id,name,role,pin_hash,failed_attempts,locked_until,lockout_level,session_version')
          .eq('id', id)
          .limit(1),
      );
      return rows[0] ?? null;
    },

    async listStaff() {
      return unwrap(await client.from('staff').select('id,name').order('name'));
    },

    async updateStaffAuth(id, patch) {
      const rows = unwrap(
        await client
          .from('staff')
          .update(patch)
          .eq('id', id)
          .select('id,name,role,failed_attempts,locked_until,lockout_level,session_version,created_at'),
      );
      if (!rows[0]) throw notFound('staff');
      return rows[0];
    },

    async recordPinFailure(staffId, nowIso) {
      // One atomic UPDATE via the record_pin_failure RPC (migrations
      // 004/010): increments failed_attempts (restarting at 1 past an
      // expired lock) and, at 5, locks for 15min * 4^lockout_level
      // (capped at 24h), incrementing the level once per episode — so
      // a concurrent cohort of attempts cannot lose increments the way
      // a read-modify-write through updateStaffAuth would. Returns the
      // updated row; unknown staff id → not_found.
      const rows = unwrap(
        await client.rpc('record_pin_failure', { p_staff_id: staffId, p_now: nowIso }),
      );
      if (!rows?.[0]) throw notFound('staff');
      return rows[0];
    },

    async bumpStaffSessionVersion(staffId) {
      // Atomic session_version increment (migration 010): every cookie
      // issued under an older version stops authenticating.
      const rows = unwrap(
        await client.rpc('bump_staff_session_version', { p_staff_id: staffId }),
      );
      if (!rows?.[0]) throw notFound('staff');
      return rows[0];
    },

    // --- audit log (migration 010, audit M6) ---
    async insertAuditLog(entry) {
      return unwrap(
        await client
          .from('registration_audit_log')
          .insert({
            staff_id: entry.staff_id ?? null,
            action: entry.action,
            detail: entry.detail ?? {},
          })
          .select('id, staff_id, action, detail, created_at')
          .single(),
      );
    },

    async listAuditLog(limit = 50) {
      const rows = unwrap(
        await client
          .from('registration_audit_log')
          .select('id, staff_id, action, detail, created_at, staff(name)')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .limit(limit),
      );
      return rows.map((row) => ({
        id: row.id,
        staff_id: row.staff_id ?? null,
        staff_name: row.staff?.name ?? null,
        action: row.action,
        detail: row.detail ?? {},
        created_at: row.created_at,
      }));
    },

    // --- durable rate limits (migration 010, audit M8) ---
    async consumeRateLimit(key, limit, windowSeconds, nowIsoValue) {
      // One atomic upsert via consume_rate_limit: concurrent callers
      // serialize on the key row, so the cap holds across serverless
      // instances (the in-memory Maps it replaces multiplied limits
      // by instance count).
      const rows = unwrap(
        await client.rpc('consume_rate_limit', {
          p_key: key,
          p_limit: limit,
          p_window_seconds: windowSeconds,
          p_now: nowIsoValue,
        }),
      );
      if (!rows?.[0]) throw new Error('consume_rate_limit returned no row');
      return {
        allowed: rows[0].allowed === true,
        count: rows[0].hit_count,
        window_start: rows[0].window_start,
      };
    },

    // --- email outbox ---
    async enqueueEmail(e) {
      return unwrap(
        await client
          .from('email_outbox')
          .insert({
            kind: e.kind,
            to_email: e.to_email,
            registration_id: e.registration_id ?? null,
            payload: e.payload ?? {},
            status: e.status ?? 'pending',
            attempts: e.attempts ?? 0,
            next_attempt_at: e.next_attempt_at ?? null,
            sent_at: e.sent_at ?? null,
          })
          .select()
          .single(),
      );
    },

    async pendingEmails(limit = 20) {
      const now = nowIso();
      // Due rows: pending rows whose backoff has elapsed, plus 'sending'
      // rows whose claim lease expired (the claiming processor died before
      // marking the outcome) so they recover instead of sticking forever.
      return unwrap(
        await client
          .from('email_outbox')
          .select('*')
          .or(
            `and(status.eq.pending,or(next_attempt_at.is.null,next_attempt_at.lte.${now})),and(status.eq.sending,next_attempt_at.lte.${now})`,
          )
          .order('created_at')
          .limit(limit),
      );
    },

    async claimEmail(id, now = nowIso()) {
      // Atomically claim a row for sending: transition to 'sending' with a
      // 5-minute lease (next_attempt_at) only if the row is still pending,
      // or is 'sending' with an expired lease. The conditional update is a
      // single statement, so exactly one concurrent caller wins; the
      // returned rows say whether this caller was that winner.
      const leaseUntil = new Date(new Date(now).getTime() + 5 * 60 * 1000).toISOString();
      const rows = unwrap(
        await client
          .from('email_outbox')
          .update({ status: 'sending', next_attempt_at: leaseUntil })
          .eq('id', id)
          .or(`status.eq.pending,and(status.eq.sending,next_attempt_at.lte.${now})`)
          .select('id'),
      );
      return rows.length > 0;
    },

    async markEmail(id, patch) {
      const rows = unwrap(
        await client.from('email_outbox').update(patch).eq('id', id).select(),
      );
      if (!rows[0]) throw notFound('email_outbox');
      return rows[0];
    },

    async listEmailsByKind(kind) {
      // All outbox rows of one kind, oldest first. The launch batch
      // actions (reminders, opening announcement) use this to stay
      // idempotent: a registration/address that already has a row in
      // a live status is never enqueued twice. Only the three fields
      // the handlers consume are selected, and results are paginated
      // with .range() so PostgREST's default 1000-row cap can never
      // silently truncate the covered set. The secondary id order
      // keeps page boundaries stable when created_at ties.
      return fetchAllPages(() =>
        client
          .from('email_outbox')
          .select('registration_id, to_email, status')
          .eq('kind', kind)
          .order('created_at')
          .order('id'),
      );
    },

    async countEmailsByStatus(options = {}) {
      const includeTest = options.includeTest === true;
      const rows = await fetchAllPages(() =>
        client
          .from('email_outbox')
          .select('status, registration_id')
          .order('created_at')
          .order('id'),
      );
      let testRegistrationIds = new Set();
      if (!includeTest) {
        const testRegs = await fetchAllPages(() =>
          client.from('registrations').select('id').eq('is_test', true).order('id'),
        );
        testRegistrationIds = new Set(testRegs.map((r) => r.id));
      }
      const counts = { pending: 0, sending: 0, sent: 0, failed: 0, skipped: 0 };
      for (const row of rows) {
        if (!includeTest && row.registration_id && testRegistrationIds.has(row.registration_id)) {
          continue;
        }
        if (row.status in counts) counts[row.status] += 1;
      }
      return counts;
    },

    // --- exports & maintenance ---
    async exportRows(options = {}) {
      const includeTest = options.includeTest === true;
      const regs = await fetchAllPages(() => {
        let query = client
          .from('registrations')
          .select(
            // teams embed needs the FK hint: registrations<->teams has two
            // relationships (team_id and teams.leader_registration_id), so a
            // bare teams(name) embed is ambiguous and PostgREST rejects it
            // (root cause of the silent 2026-12-17 backup failure).
            'id, attendee_id, reference, status, is_test, created_at, team_id, is_team_leader, teams!team_id(name), attendees(first_name, last_name, email, phone, city, profile, organization, locale, consent_at), registration_days(day), workshop_choices(workshop_id, slot)',
          );
        if (!includeTest) query = query.eq('is_test', false);
        return query.order('reference').order('id');
      });
      return regs.map((reg) => ({
        registration_id: reg.id,
        attendee_id: reg.attendee_id,
        reference: reg.reference,
        status: reg.status,
        is_test: reg.is_test === true,
        first_name: reg.attendees?.first_name ?? null,
        last_name: reg.attendees?.last_name ?? null,
        email: reg.attendees?.email ?? null,
        phone: reg.attendees?.phone ?? null,
        city: reg.attendees?.city ?? null,
        profile: reg.attendees?.profile ?? null,
        organization: reg.attendees?.organization ?? null,
        locale: reg.attendees?.locale ?? null,
        consent_at: reg.attendees?.consent_at ?? null,
        days: (reg.registration_days ?? []).map((d) => d.day).sort(),
        workshops: (reg.workshop_choices ?? [])
          .map((c) => ({ workshop_id: c.workshop_id, slot: c.slot }))
          .sort((x, y) => x.slot.localeCompare(y.slot)),
        team_id: reg.team_id ?? null,
        is_team_leader: reg.is_team_leader === true,
        team_name: reg.teams?.name ?? null,
        created_at: reg.created_at,
      }));
    },

    async purgeTestData() {
      const testRegs = await fetchAllPages(() =>
        client
          .from('registrations')
          .select('id, attendee_id')
          .eq('is_test', true)
          .order('id'),
      );
      if (!testRegs.length) {
        await this.deleteOrphanTeams();
        return 0;
      }
      const regIds = testRegs.map((r) => r.id);
      // Child rows cascade via FK on delete; delete registrations, then drop
      // attendees left without any registration.
      unwrap(await client.from('registrations').delete().in('id', regIds));
      const attendeeIds = [...new Set(testRegs.map((r) => r.attendee_id))];
      const remaining = await fetchAllPages(() =>
        client
          .from('registrations')
          .select('attendee_id')
          .in('attendee_id', attendeeIds)
          .order('attendee_id')
          .order('id'),
      );
      const stillRegistered = new Set(remaining.map((r) => r.attendee_id));
      const orphaned = attendeeIds.filter((id) => !stillRegistered.has(id));
      if (orphaned.length) {
        unwrap(await client.from('attendees').delete().in('id', orphaned));
      }
      // Test teams lose their registrations above; drop the team rows
      // left behind (real teams with surviving members are untouched).
      await this.deleteOrphanTeams();
      return testRegs.length;
    },

    async deleteTestRegistrations() {
      return this.purgeTestData();
    },
  };
}
