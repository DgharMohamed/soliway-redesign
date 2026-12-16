# Hackathon Team Registration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Day-4 (hackathon) registration requires a team of 2–3; the leader registers the whole team in one submission, each member keeping their own registration, QR and manage link.

**Architecture:** A `teams` table links registrations (`registrations.team_id`, `is_team_leader`). `POST /api/register` gains an optional `team` object; validation lives in `validate.js`, creation in the register handler with rollback. Manage, admin, email, walk-in and the three frontend pages consume the same team shape.

**Tech Stack:** Node ≥22 ESM, Vercel functions (`api/index.js` router), Supabase/PostgREST via `api/_lib/db.js`, fake-db test harness (`tests/helpers/fake-db.js`), `node --test "tests/**/*.test.js"`, jsdom smokes in `scripts/`.

**Spec:** `docs/superpowers/specs/2026-12-16-hackathon-team-registration-design.md`

## Global Constraints

- Team size 2–3 total (leader + 1–2 members); Day 4 (`2027-04-16`) requires a team.
- Team name 2–60 chars after trim; duplicate names across teams allowed.
- Member emails distinct within a submission and ≠ leader email (422).
- Duplicate member email (active registration exists) → manage-link email + `already_registered` outcome, never a second active row.
- Leader email duplicate → existing neutral `200 {status:'manage_link_sent'}`, no team created.
- No seat limits; no price/free claims anywhere; FR+EN copy parity on every user-facing string.
- Validation errors: `422 {errors:[{field,code}]}` (existing shape).
- Manage summary exposes teammates' names/statuses only, never their emails.
- RLS enabled on new table, no anon policies. Secrets never in payloads/logs.
- Every task: tests first (failing), implement, full `npm test` green, commit. Never work from memory of a file — read it first.

## Review Focus

1. Member block with whitespace-only team name or 61-char name → 422 `team.name` codes, nothing created.
2. Same email twice inside `team.members` → 422, no partial team.
3. Leader cancels after team creation → team persists, admin flags `below_minimum` when active members < 2, members' QRs still work.
4. Member removes Day 4 via manage after checking in on Day 4 → existing `day_checked_in` lock wins (422), team membership unchanged.
5. Test-mode team registration → all rows `is_test=true`, excluded from stats/teams list unless `include_test`, purge-test removes the team row too.

---

### Task 1: Migration 007 + db layer (teams)

**Files:**
- Create: `supabase/migrations/007_teams.sql`
- Modify: `api/_lib/db.js`, `tests/helpers/fake-db.js`
- Test: `tests/db.test.js`

**Interfaces:**
- Produces: `db.createTeam({name, leader_registration_id}) -> team row`; `db.findTeamById(id) -> row|null`; `db.updateTeam(id, {name}) -> row`; `db.listTeams() -> rows[]`; `db.listRegistrationsByTeamId(teamId) -> rows[]`; `db.deleteOrphanTeams() -> count`. Registration create/update accept `team_id`, `is_team_leader`. `purgeTestData` also deletes teams left with no registrations.

- [ ] **Step 1: Write failing tests** in `tests/db.test.js`: createTeam/findTeamById round-trip; updateTeam renames; listRegistrationsByTeamId returns only that team's rows; purgeTestData removes a test team whose registrations were purged; deleteOrphanTeams leaves teams with registrations.
- [ ] **Step 2: Run** `node --test tests/db.test.js` — Expected: FAIL (methods undefined).
- [ ] **Step 3: Write `007_teams.sql`**: `teams` table (id uuid pk default gen_random_uuid(), name text not null, leader_registration_id uuid references registrations(id) on delete set null, created_at timestamptz not null default now()); `alter table registrations add column team_id uuid references teams(id) on delete set null, add column is_team_leader boolean not null default false;` index `registrations_team_id_idx`; `alter table teams enable row level security;` (no policies). Follow 001's style.
- [ ] **Step 4: Implement db methods** in `api/_lib/db.js` (PostgREST, paginated reads via `fetchAllPages` where lists can exceed 1000) and mirror them in `tests/helpers/fake-db.js` (validate-before-mutate, same return shapes). Extend `purgeTestData` to delete orphan teams after registration deletion.
- [ ] **Step 5: Run** `node --test tests/db.test.js` — Expected: PASS. Then `npm test` — all green.
- [ ] **Step 6: Commit** `feat(teams): migration 007 and db layer`.

### Task 2: Team validation

**Files:**
- Modify: `api/_lib/validate.js`
- Test: `tests/register.test.js` (validation section) or `tests/validate.test.js` if present — follow existing placement of `validateRegistration` tests.

**Interfaces:**
- Consumes: `EVENT_DAYS`, `PROFILES`, existing field validators in `validate.js`.
- Produces: `validateRegistration` accepts `input.team`; returns `value.team = { name, members: [{first_name,last_name,email,phone,city,profile,organization}] } | null`. Error codes: `team_required` (Day 4 without team), `team_name_invalid`, `team_size_invalid` (members length not 1–2), `member_email_duplicate` (within submission or = leader email), plus per-member field codes namespaced `team.members[i].<field>`. `validateManageUpdate` accepts `team_name` (string 2–60 after trim) → `value.teamName`.

- [ ] **Step 1: Write failing tests**: Day 4 without team → `team_required`; Day 4 with 0 or 3 members → `team_size_invalid`; whitespace/61-char name → `team_name_invalid`; duplicate member emails → `member_email_duplicate`; member email = leader email → same; valid 2- and 3-member payloads pass with trimmed name; no Day 4 + team present → `team_without_day4`; manage update with valid/invalid `team_name`.
- [ ] **Step 2: Run the test file** — Expected: FAIL.
- [ ] **Step 3: Implement** in `validate.js`, reusing the existing attendee-field validation for each member (same rules as the leader's fields: email format, phone required, profile in `PROFILES`, city required, organization optional).
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): team payload validation`.

### Task 3: Register handler — team creation

**Files:**
- Modify: `api/_lib/handlers/register.js`
- Test: `tests/register.test.js`

**Interfaces:**
- Consumes: Task 1 db methods, Task 2 `value.team`.
- Produces: `POST /api/register` with `team` → `201 {status:'registered', reference, team:{name, members:[{name, reference, status}]}}` (leader first). Member duplicate → `status:'already_registered'`, `reference:null`, manage-link email enqueued for that member. Leader duplicate → neutral `200 {status:'manage_link_sent'}` (unchanged). Mid-creation failure → rollback of everything created by the submission, `500 {error:'internal'}`.

- [ ] **Step 1: Write failing tests**: 3-member team creates 1 team + 3 attendees + 3 registrations (leader `is_team_leader=true`, all share days/choices, 3 confirmation emails enqueued); duplicate member → 2 created + 1 manage-link email + outcome list correct; leader duplicate → neutral 200, zero rows created; forced failure on second member write → no team/attendee/registration rows remain; test-mode team → all `is_test=true`; per-email rate limit still applies per member (existing limiter).
- [ ] **Step 2: Run** `node --test tests/register.test.js` — FAIL.
- [ ] **Step 3: Implement**: after existing leader-duplicate check, create leader attendee+registration (existing path), then team row (leader_registration_id), set leader `team_id`/`is_team_leader`, then per member: duplicate check via `findAttendeeByEmail` + active registration → manage-link enqueue + outcome; else create attendee+registration with same days/choices, `team_id`, manage token issued as today. Wrap creation in rollback (delete created registrations/attendees/team on error, mirroring manage.js rollback). Enqueue confirmations only after all rows exist; then `fireOutbox`.
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): leader registers the whole team`.

### Task 4: Manage — team summary, rename, leave

**Files:**
- Modify: `api/_lib/handlers/manage.js`
- Test: `tests/manage.test.js`

**Interfaces:**
- Consumes: Task 1 db methods, Task 2 `value.teamName`.
- Produces: summary gains `team: {name, is_leader, members:[{name, is_leader, status}]} | null`. `POST` with `team_name`: leader → renames team row; non-leader → `422 {errors:[{field:'team_name',code:'team_name_leader_only'}]}`. Removing Day 4 → `team_id=null, is_team_leader=false` (checked-in Day 4 still 422 `day_checked_in`, membership unchanged).

- [ ] **Step 1: Write failing tests**: GET summary includes team with teammates' names, no emails; leader rename persists and member GET shows new name; member rename → 422; member removes Day 4 → team null in summary, leader's member list shows them gone (status via remaining members); member with Day-4 check-in removing Day 4 → 422 `day_checked_in`, still in team; leader cancels → team persists, members unaffected.
- [ ] **Step 2: Run** `node --test tests/manage.test.js` — FAIL.
- [ ] **Step 3: Implement** in `manage.js` summary builder + update handler (apply rename via `db.updateTeam`; on Day-4 removal clear team fields in the same write set, inside existing rollback pattern).
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): manage team rename and leave`.

### Task 5: Email — team line in program box

**Files:**
- Modify: `api/_lib/email.js` (`programBox`, renderers, sender team lookup)
- Test: `tests/email.test.js`

**Interfaces:**
- Consumes: Task 1 `findTeamById`.
- Produces: confirmation + reminder HTML/text include FR `Équipe : <name> (chef d'équipe)` / `(membre)`, EN `Team: <name> (team leader)` / `(member)` when `registration.team_id` set; absent otherwise. Team name HTML-escaped like all interpolated content.

- [ ] **Step 1: Write failing tests**: leader confirmation contains team line FR + EN; member line; no team → no line; team name with `<script>` escaped; reminder carries the line too.
- [ ] **Step 2: Run** `node --test tests/email.test.js` — FAIL.
- [ ] **Step 3: Implement**: sender loads team when `team_id` present, passes `{name, isLeader}` into renderers; `programBox` renders the line; plain-text mirrors it.
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): team line in confirmation and reminder emails`.

### Task 6: Admin — teams endpoint, stats, CSV

**Files:**
- Modify: `api/_lib/handlers/admin.js`, `api/index.js` (route), `frontend/admin.html`, `frontend/assets/js/admin.js`
- Test: `tests/admin.test.js`, `tests/pages.test.js`

**Interfaces:**
- Consumes: Task 1 db methods.
- Produces: `GET /api/admin/teams` (admin session) → `{teams:[{id,name,leader:{name,reference,status}|null,members:[{name,reference,status,is_leader}],active_count,below_minimum}]}`; test teams excluded unless `?include_test=1`. Stats gains `hackathon_teams`. CSV gains `team_name,team_role` columns (19 total; existing formula-injection guard applies). Admin page renders a teams section from the endpoint.

- [ ] **Step 1: Write failing tests**: teams endpoint shape + below_minimum after a cancellation; checkin-role session → 403; stats `hackathon_teams` counts only teams with ≥1 active member; CSV header + a leader/member row carry team columns; admin page contains teams section hooks (`pages.test.js` style assertions).
- [ ] **Step 2: Run** `node --test tests/admin.test.js tests/pages.test.js` — FAIL.
- [ ] **Step 3: Implement** handler + route + admin UI section (reuse existing admin.js fetch/render patterns; no external requests).
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): admin team list, stats and CSV columns`.

### Task 7: Walk-in team mode

**Files:**
- Modify: `api/_lib/handlers/checkin.js`, `frontend/checkin.html`, `frontend/assets/js/checkin.js`
- Test: `tests/checkin.test.js`, `tests/pages.test.js`

**Interfaces:**
- Consumes: Task 2 validation, Task 3 creation logic (extract shared team-creation helper if duplication appears; keep handler-local otherwise).
- Produces: `POST /api/checkin/walkin` with Day 4 + `team` creates team + members (walk-in `is_test` rule unchanged: created while registration closed → `is_test=true` for all). Response mirrors register's team outcome shape. Check-in walk-in form shows team fields when Day 4 selected.

- [ ] **Step 1: Write failing tests**: walk-in team of 2 created with outcomes; walk-in Day 4 without team → 422 `team_required`; duplicate member at door → `already_registered` outcome, no duplicate row.
- [ ] **Step 2: Run** `node --test tests/checkin.test.js` — FAIL.
- [ ] **Step 3: Implement** handler + walk-in form team section (mirror registration form fields, staff-compact).
- [ ] **Step 4: Run tests** — PASS; `npm test` green.
- [ ] **Step 5: Commit** `feat(teams): walk-in team registration at the door`.

### Task 8: Registration form team mode + site copy + checklist

**Files:**
- Modify: `frontend/inscription.html`, `frontend/en/registration.html`, `frontend/assets/js/registration.js`, hackathon copy pages (find "teams form on the day" wording FR+EN via grep), `docs/registration-launch-checklist.md`, `docs/superpowers/specs/2026-12-16-soliways-registration-design.md` (amendment note)
- Test: `tests/form-contract.test.js`, `scripts/smoke-registration.mjs`

**Interfaces:**
- Consumes: Tasks 3–4 API shapes.
- Produces: Day 4 checkbox reveals team section (`#team-section`: name input, size radios 2/3, member blocks `#member-1`, `#member-2` with fields first/last/email/phone/city/profile/organization); client validation mirrors server codes; submit payload includes `team`; confirmation panel lists team outcomes; manage mode shows team line, leader name field, leave-team hint on Day-4 uncheck. FR+EN parity; no external requests; existing IDs/strings contract preserved except additions.

- [ ] **Step 1: Write failing tests** in `tests/form-contract.test.js`: both pages contain team section + member fields; JS builds team payload (pure helper test if the module exports one — follow existing helper-test pattern); confirmation panel has team outcome container. Extend `scripts/smoke-registration.mjs`: Day-4 team submit (stubbed API) shows team outcomes; Day 4 without team name blocks submit client-side.
- [ ] **Step 2: Run** `node --test tests/form-contract.test.js` — FAIL.
- [ ] **Step 3: Implement** HTML+JS (show/hide on Day-4 toggle, size radios toggle second member block, payload assembly, outcome rendering, manage-mode team UI).
- [ ] **Step 4: Update copy**: grep FR+EN pages for team-formation wording; replace with 2–3 leader-registers wording; Day-4 hint text on registration pages. Run `node scripts/validate_all.js`.
- [ ] **Step 5: Checklist + spec amendment**: checklist §1 gains migration 007 apply line; guided smoke gains team checks (3-member team → 3 emails; duplicate member; leader rename; member leaves; admin teams; CSV columns; walk-in team). Original spec gains an amendment note under its hackathon decision pointing to this design.
- [ ] **Step 6: Run** `npm test`, both smokes, `validate_all.js` — all green.
- [ ] **Step 7: Commit** `feat(teams): registration form team mode and copy`.

---

After Task 8: whole-branch review, then present for Yassir's push/deploy approval; migration 007 applied live via Supabase SQL editor (browser, his session) before/with deploy; live smoke team checks added to the guided list.
