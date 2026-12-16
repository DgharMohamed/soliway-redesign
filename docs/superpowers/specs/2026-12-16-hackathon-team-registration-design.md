# Hackathon team registration — design

Date: 2026-12-16. Status: approved by Yassir 2026-12-16 ("ok sf bda tsmim").
Extends the registration system spec
(`2026-12-16-soliways-registration-design.md`); supersedes its
"no hackathon team registration / teams form on the day" decision.

## Intent

SOLIWAYS Day 4 (16 April 2027) is the web hackathon. Participation
requires a team of **2–3 members** (Yassir's rule, 2026-12-16). The
**team leader registers the whole team** in one form submission,
entering every member's data. Organizers get a real team list before
the day instead of forming teams at the door.

## Approaches considered

1. **Each member self-registers** with a shared team name typed by
   everyone. Rejected by Yassir: the leader registering the team is
   better ("men A7san leader dyal team y9Dr ysjl members dyalo").
2. **Leader registers the team** (chosen). One submission creates one
   registration per member; each member keeps their own QR, entry
   check-in, confirmation email and manage link, so the door flow is
   unchanged.
3. **One registration per team** (single QR for the team). Rejected:
   breaks per-person check-in, per-day attendance and the printed
   per-day lists.

Days/workshops: the leader picks once for the whole team (Day 4
mandatory); each member can later change their own days/workshops via
their manage link (approved 2026-12-16 after explanation). Per-member
day/workshop blocks in the leader form were rejected as needless
repetition.

## Rules

- Selecting Day 4 turns the form into team registration: team name +
  member count (2 or 3) + one data block per additional member
  (first name, last name, email, phone, city, profile, optional
  organization). The person filling the form is member 1 and the
  team leader.
- Day 4 cannot be registered without a team: a submission including
  Day 4 but no valid team (name + 1–2 members, distinct emails) is
  rejected with field-coded 422 errors.
- The leader confirms members agreed to be registered (single consent
  checkbox covering the team; consent version recorded per attendee
  as today).
- Each member gets their own registration, reference, QR email and
  manage link. The leader's confirmation panel lists every member's
  outcome: registered (with reference) or already registered.
- A member whose email already has an active registration is not
  duplicated: they receive a manage-link email and the leader sees
  "already registered" for them. If the leader's own email is
  already registered, the whole submission answers the existing
  neutral `manage_link_sent` (enumeration protection unchanged) and
  no team is created.
- Member emails must be distinct within the submission and different
  from the leader's (422 otherwise).
- Team name: 2–60 characters after trimming. Duplicate names across
  different teams are allowed; the admin list disambiguates by
  leader.
- Manage link: a member removing Day 4 leaves the team. Only the
  leader can rename the team (propagates to all members); a
  non-leader rename attempt is a 422. Team name/size otherwise
  follow the existing freeze and checked-in-day locks.
- If a team drops below 2 active members (cancellations, Day-4
  removals), nothing auto-cancels: the admin team list flags it for
  organizer follow-up.
- Walk-ins on Day 4 use the same team mode in staff walk-in
  registration.
- No seat limits (standing decision); team count is informational.

## Data model (migration 007)

- `teams`: `id uuid pk`, `name text not null`,
  `leader_registration_id uuid references registrations(id) on delete set null`,
  `created_at timestamptz not null default now()`. RLS enabled, no
  anon policies (consistent with 001).
- `registrations.team_id uuid references teams(id) on delete set null`,
  `registrations.is_team_leader boolean not null default false`.
  Index on `team_id`.
- Test teams derive test-ness from the leader registration's
  `is_test`; purge-test also deletes teams left with no
  registrations.

## API

- `POST /api/register`: optional `team: { name, members: [...] }`
  (members excludes the leader; length 1–2). Required iff `days`
  includes `2027-04-16`. Success 201:
  `{ status:'registered', reference, team:{ name, members:[{ name, reference, status }] } }`
  with the leader first (`status:'registered'|'already_registered'`,
  reference null when already registered). Creation is atomic from
  the caller's view: leader, team and members are created, and any
  mid-creation write failure rolls back everything created by the
  submission before answering 500. Confirmation emails enqueue only
  after all rows exist.
- `GET /api/manage/:token`: summary gains
  `team: { name, is_leader, members:[{ name, is_leader, status }] }`
  (names and statuses only — never other members' emails) or null.
- `POST /api/manage/:token`: accepts `team_name` (leader only).
  Removing Day 4 clears `team_id`/`is_team_leader` for that
  registration.
- `POST /api/checkin/walkin`: accepts the same `team` object when
  Day 4 is among the walk-in days.
- `GET /api/admin/teams`: teams with leader, members (name,
  reference, status, is_leader), active count and `below_minimum`
  flag. Admin-only.
- `GET /api/admin/stats`: gains `hackathon_teams` (teams with at
  least one active member).
- `GET /api/admin/export.csv`: gains `team_name` and `team_role`
  (`leader`/`member`/empty) columns.

## Email

Confirmation and reminder program boxes gain one line when the
registration has a team: FR "Équipe : <name> (chef d'équipe|membre)",
EN "Team: <name> (team leader|member)". Everything else unchanged.

## Frontend

- Registration pages (FR+EN): Day 4 selection reveals the team
  section (name, 2/3 size choice, member blocks). Client validation
  mirrors the server. Confirmation panel lists team outcomes.
- Manage mode: team line (name, role, teammates' names); leader sees
  a team-name field; unchecking Day 4 shows a "you will leave the
  team" hint.
- Admin page: teams section (name, leader, members, active count,
  below-minimum flag).
- Check-in walk-in form: team mode when Day 4 is selected.
- Site copy: hackathon section and Day-4 hints updated FR+EN —
  teams of 2–3, the leader registers the whole team (replaces
  "teams form on the day" wording).

## Out of scope

Team capacity limits, team-vs-team scheduling, judging, prizes,
member invitations by email link, joining a team after registering
individually (staff handle exceptions at the door), and any change
to pricing (none published).

## Verification

TDD throughout (existing test harness + fake-db mirror). New smoke
checks added to the launch checklist: register a 3-member team (3
confirmation emails, admin team list correct), duplicate member,
leader rename propagates, member leaves by removing Day 4, CSV
columns, walk-in team at the door.
