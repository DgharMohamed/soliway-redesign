# SOLIWAYS 2027 Registration System — Design

Date: 2026-12-16 · Status: APPROVED by Yassir 2026-12-16 (all proposals confirmed) · Event: SOLIWAYS 2027, 13–16 April 2027, SOLICODE, Tangier
Registration opens: 20 March 2027 (confirmed). Closing date and price: not yet published.

## Intent and why

SOLIWAYS needs its own registration on soli-ways.online: attendees choose the days they
attend, state workshop preferences for Day 2, receive a QR code by email, and are checked
in by scanning it at the door. Eventbrite cannot enforce per-day choices or the
one-morning/one-afternoon workshop rule, and it splits attendee data away from the team.
The site already promises visitors that the official registration link will be published
on the Inscription page on 20 March 2027; this system is that link.

## Goals

- Register for any single day, several days, or all four days (13, 14, 15, 16 April 2027).
- Day 2 (14 April): pick at most one morning workshop and one afternoon workshop, as
  preferences. Nothing blocks a popular workshop; organizers see live preference counts
  to plan rooms.
- Confirmation email with a QR code; the same QR is shown on the confirmation page and
  can be re-sent, so email delays never block entry.
- Door check-in by scanning the QR with a phone: validates the person's days and
  workshops, marks entry per day, rejects a second entry the same day.
- Organizer view: counts per day and per workshop, search, CSV export, check-in log.
- French and English, matching the existing site. Ready and team-tested before 20 March 2027.

## Non-goals (phase 1)

- No payment. No price has been published; if pricing is decided later, payment is a
  separate phase and a new design.
- No hackathon team registration. Teams form on Day 4 as the programme states; Day 4
  registration is individual day entry.
  **Amended 2026-12-16 (Yassir):** hackathon participation now requires a team of
  2–3 registered in advance by the team leader — see
  `2026-12-16-hackathon-team-registration-design.md`, which supersedes this
  non-goal.
- No public attendee accounts or passwords. Attendees manage their registration through
  an emailed link (reference + email), not a login.
- No seat limits, waitlists, or workshop blocking (explicit decision, see Approaches).

## Anti-goals

- A second registration list anywhere (Eventbrite, Google Forms, paper) that disagrees
  with this system on event day.
- A form that breaks the site's current performance (PageSpeed 100) or its SEO/GEO
  standing; registration pages must keep correct metadata and schema.
- Losing registrations to a free-tier pause, a mail throttle, or a door-day outage
  without an offline fallback list.

## Constraints

- Site is static HTML + Alpine.js on Vercel (`frontend/` output, cleanUrls). It stays
  static; only the registration and check-in pages gain dynamic behavior.
- Vercel Hobby: max 12 serverless functions per deployment → one catch-all API router.
- Supabase Free: 2 active projects total (one slot free), projects pause after ~7 days
  of low activity, no automatic backups. Mitigations below.
- Resend Free: 100 emails/day, 3,000/month, hard cap. Zoho Mail throttles burst sending
  from young mailboxes and directs transactional mail elsewhere.
- `vercel.json` currently sends `Permissions-Policy: camera=()` site-wide; the check-in
  page needs a route-scoped `camera=(self)` exception.
- Personal data: collect the minimum, state the purpose, obtain consent; data belongs
  to SOLIWAYS and is exportable and deletable on request (Morocco Law 09-08 principles).

## Approaches considered

**A. Vercel serverless functions + Supabase (picked by Yassir, 2026-12-16).** Static
site unchanged; `/api` catch-all router handles registration, availability counts,
check-in, resend and admin export; Supabase Postgres stores everything. One repo, one
deploy, logic testable end-to-end. Costs: a new Supabase project and Vercel env vars
(guided account steps), free-tier pause/backup mitigations.

**B. Supabase-only (form → PostgREST/Edge Functions).** Fewer Vercel parts, but admin
and check-in authorization plus business rules spread across SQL/RLS and Edge Functions;
harder to test as one system. Rejected on testability.

**C. n8n workflow backend on Railway + spreadsheet storage.** Matches tooling Yassir is
learning, but the Railway trial's limits and weak idempotency guarantees make it a poor
fit for a door system serving 1,000+ attendees. Rejected on reliability.

**D. Eventbrite only.** Cannot express per-day selection with morning/afternoon
workshop preferences or give the team live preference counts. Rejected; Eventbrite
becomes a discovery pointer to the site (decision D5 below).

## Decisions made with Yassir

- **D1 — Per-day registration.** Any subset of the four days, including all four.
- **D2 — Workshop preferences, no seat limits.** Day 2 attendees pick ≤1 morning and
  ≤1 afternoon workshop. Choices never block; organizers use live counts for room
  planning. (Picked 2026-12-16 over seat-limited and twice-daily models.)
- **D3 — QR by email + scan at door.** One QR per person for the whole event; check-in
  is recorded per day.
- **D4 — Approach A** (Vercel + Supabase). Picked 2026-12-16.
- **D5 — Eventbrite becomes pointer-only** once the form opens: the listing stays for
  discovery but links to the site form, so there is exactly one registration list.
  (Confirmed 2026-12-16.)
- **D6 — Phone/WhatsApp is required** on the form. (Confirmed 2026-12-16.)
- **D7 — Edit/cancel freeze:** attendees edit or cancel until 11 April 2027 23:59 GMT;
  after that only staff change registrations at the door. Checked-in days lock
  automatically; cancelling after a check-in is staff-only. (Confirmed 2026-12-16.)
- **D8 — Staff PINs:** per-person check-in PINs for Organisation committee members on
  door duty; admin PINs for Yassir and the two Organisation heads (Mounir L Maimouni,
  Mohamed Boualoul). (Confirmed 2026-12-16.)
  **Amended 2026-12-16 (Yassir):** the admin PINs belong to Yassir and his two deputy
  event leaders, Ayoub Amaghouch and Ayoub El Faquihi — not the Organisation heads.
- **D9 — Reminder + announcement:** reminder email with QR on 10 April 2027; opening
  announcement on 20 March 2027 to the "notify me" addresses collected in the Zoho
  inbox. (Confirmed 2026-12-16.)
- **D10 — Spend:** Resend Free and Supabase Free for now (Yassir, 2026-12-16). No paid
  upgrades during build/test. Early-March decision checkpoint before opening: Resend
  Pro $20 recommended if opening-week volume is expected to exceed the free 100/day
  cap; Supabase Pro $25 optional. Free-tier safeguards (outbox queueing, confirmation-
  page QR, keepalive, nightly exports) are mandatory, not optional.
- **D11 — Door policy:** main-door scanning only in phase 1; a second same-day scan
  shows "already in at HH:MM" and staff can record a re-entry with one tap; walk-ins
  are registered by staff at the door through the same form in staff mode.
  (Confirmed 2026-12-16.)
- **D12 — Offline fallback:** online scanning is the system; printed per-day lists
  (frozen 12 April, refreshed each morning) are the accepted fallback. Full offline
  QR sync is excluded from phase 1. (Confirmed 2026-12-16.)
- **Q1 deferred:** which three workshops run in the morning is settled at content
  freeze; the plan schedules it as a seed-data task. (Confirmed 2026-12-16.)

## Assumptions to confirm (marked, not invented facts)

- **A1 — Morning/afternoon split:** the six Day-2 workshops split 3 morning / 3
  afternoon. Which three run in the morning is not yet decided (Q1).
- **A2 — Registration is free** in phase 1 (no price published). If a price is set,
  stop and re-design the payment part.
- **A3 — One registration per email address.** Re-registering with the same email
  updates the existing registration via an emailed link instead of creating a duplicate.
- **A4 — Closing date:** registration stays open until the event unless Yassir sets a
  closing date (Q3).

## The system, as attendees and staff meet it

**Registration (Inscription / Registration pages, FR + EN).** The page keeps its
current SEO content until opening; on 20 March 2027 the form replaces the notify-me
block (before that, the form is reachable only in team test mode). Fields: first name,
last name, email, phone/WhatsApp, city, profile (student / developer / designer /
startup / other), organization or university (optional), day checkboxes (13–16 April,
at least one required), and — only when Day 2 is ticked — morning and afternoon
workshop pickers showing live preference counts ("142 people chose this"). Consent
checkbox required. Submitting shows a confirmation screen with the reference number
(SLW-2027-XXXX), the QR code, and a summary; the same content arrives by email.

**Email.** From the SOLIWAYS domain via Resend: subject and body in the language of
the form used, QR as an embedded image plus a link to view it in the browser, days and
workshops summary, venue and opening time (13 April 14:00 GMT), and a "manage my
registration" link. A resend-QR action exists on the site (email + reference).

**Manage registration.** Emailed link opens a page to change days/workshop preferences
or cancel, until the closing rule in Q3. Changes re-send an updated email; the QR token
stays the same (it identifies the registration, not the choices).

**Tokens (builder-check call, settled).** The QR token and the manage token are
separate secrets. The QR encodes only the check-in token (HMAC over the reference);
it authorizes nothing by itself and validates only inside a signed-in staff session,
so a photographed QR cannot cancel or alter a registration. The manage link carries a
separate 256-bit random token, stored hashed, sent only by email, rotated whenever a
new manage link is requested, expiring 17 April 2027. Resend-QR (email + reference)
sends a fresh email containing the QR and a fresh manage link.

**Duplicate emails (builder-check call, settled).** Submitting the form with an email
that already has an active registration never overwrites it: the response is neutral
("if this email is registered, a manage link is on its way") and a manage link is
emailed to that address, proving ownership before any change. Re-registering after a
cancellation creates a new registration with a new reference and QR; the old QR is dead.

**Check-in (staff).** A noindex `/checkin` page. Staff sign in with a per-person PIN
(builder-check call, settled: roles are separated — check-in PINs can never reach
admin endpoints; admin requires an admin-role PIN). PINs are stored hashed in a
`staff` table; sessions are signed cookies lasting 12 hours (one event day); five
failed PIN attempts lock that PIN for 15 minutes. Who receives PINs is Q5. Phone
camera scans the QR; the result screen shows name, days, today's workshops, and one
of: welcome (first entry today), already checked in (with time), or not registered
for today (with what they did book). Manual fallback: search by name, email or
reference. Every scan writes a check-in row carrying the staff member's id. Re-entry
and walk-in handling follow the door policy in Q8.

**Admin (organizers).** Token-protected `/admin` page: totals per day, per-workshop
preference counts, searchable attendee table, CSV export, check-in log per day, and a
printable per-day entry list (offline fallback). Nightly export backup (see Ops).

## Architecture

- **API:** one Vercel function, `api/[...path].js` (Node, Web Request/Response),
  routing: `POST /api/register`, `GET /api/availability` (workshop preference counts),
  `POST /api/resend-qr`, `GET/POST /api/manage/:token`, `POST /api/checkin`,
  `GET /api/admin/*` (stats, search, export). Input validated server-side; the client
  is never trusted for day/workshop rules.
- **Database (Supabase Postgres, service-role access from functions only; RLS denies
  anon access):**
  - `attendees` (id, first_name, last_name, email unique, phone, city, profile,
    organization, locale, consent_at, consent_text_version, anonymized_at, created_at)
  - `registrations` (id, attendee_id, reference unique, qr_token_hash,
    manage_token_hash, manage_token_expires_at, status active/cancelled, is_test,
    created_at, updated_at)
  - `staff` (id, name, pin_hash, role checkin/admin, active, failed_attempts,
    locked_until)
  - `registration_days` (registration_id, day date) — subset of 13–16 April 2027
  - `workshops` (id, slug, title_fr, title_en, slot am/pm, capacity nullable — kept
    null in phase 1 so limits can be enabled later without a rewrite)
  - `workshop_choices` (registration_id, workshop_id, slot) — ≤1 per slot, enforced
    by unique index (registration_id, slot)
  - `checkins` (registration_id, day, checked_in_at, staff_id, method qr/manual) —
    unique (registration_id, day)
  - `email_outbox` (registration_id, kind, status, attempts, last_error, created_at)
- **QR token:** `reference + HMAC-SHA256(reference, QR_SECRET)` encoded in the QR as a
  check-in URL (`/checkin?t=...`) so any camera app lands on the staff page; the page
  requires staff sign-in before validating. Tampered tokens fail the HMAC check.
- **Email flow:** registration commits first, then an outbox row is created and sending
  is attempted inline with bounded retries; failures stay in the outbox for admin
  resend. Confirmation page QR means a mail outage degrades to inconvenience, not
  exclusion. Resend webhook updates outbox status (delivered/bounced) where available.
- **Anti-spam:** honeypot field, per-IP and per-email rate limits, email format and
  disposable-domain checks, unique email constraint (A3). No captcha in phase 1 unless
  abuse appears; the form is gated until 20 March, which removes most spam incentive.
- **Headers:** add a route-scoped `Permissions-Policy: camera=(self)` for `/checkin`;
  keep the site-wide `camera=()` elsewhere. Admin/check-in pages: `noindex`, excluded
  from sitemap and llms files.
- **Site integration:** inscription/registration pages keep canonical/hreflang/schema;
  on opening, update the Event schema offers (prepared snippet exists in the SEO goal
  files) and the "link published" copy in FR + EN. Notify-me mailto is replaced by the
  form; pre-opening, a team test mode (query flag + test PIN) exercises the full flow
  without public exposure.
- **Test data (builder-check call, settled):** test-mode registrations carry
  `is_test=true`, are excluded from public preference counts, admin stats (unless
  toggled) and exports, and are purged by script before 20 March. February team tests
  run the real production flow with the flag on.
- **Privacy operations (builder-check call, settled):** admin includes an anonymize
  action per attendee (scrubs name/email/phone/city/organization, keeps anonymized
  check-in statistics, deletes outbox rows) for deletion requests. Default retention:
  all attendee PII anonymized 90 days after the event (my call; Yassir can change it
  at approval). Consent text is versioned and the version stored per attendee.
- **Accounts (verified 2026-12-16):** Supabase — Yassir's existing org (GitHub
  account), SoliWays becomes its 2nd free project. Vercel — existing soliways
  project, new env vars. Resend — new account Yassir creates (guided steps; API key
  into Vercel env). DNS for soli-ways.online is at Namecheap
  (dns1/dns2.registrar-servers.com): DKIM/SPF/DMARC records for Resend are added
  there (guided steps). No third-party account blocks the critical path.

## Ops and limits (free tiers, with the paid exits priced)

- Supabase Free fits (2nd project). Pause risk Dec–Mar: a scheduled keepalive ping
  (Vercel Cron or GitHub Action hitting `/api/availability`) plus a manual unpause +
  smoke test in the launch checklist. No free backups: nightly export of all tables to
  CSV/JSON stored outside Supabase (admin-triggered + scheduled), and a final export
  frozen on 12 April for the door fallback list.
- Resend Free (100/day, 3,000/month) is the plan for now (D10): it covers build, team
  tests and quiet days; opening-week bursts will exceed the daily cap, so confirmation
  emails queue in the outbox across days while the confirmation-page QR covers entry.
  Early-March checkpoint: upgrade to Resend Pro $20 (50,000/month, no daily cap) for
  the registration window if volume warrants, cancel after the event. DKIM/SPF records
  on soli-ways.online DNS (Namecheap) are required either way.
- Supabase Pro ($25/month: no pausing, daily backups) is the optional safety upgrade
  for March–April; the free-tier mitigations above are the default if Yassir declines.
- Vercel Hobby function cap respected via the single catch-all router.

## Testing (TDD under the Superpowers bootstrap)

- Unit: day/workshop validation (Day 2 requires ≤1 AM + ≤1 PM; choices rejected when
  Day 2 unticked), reference/token generation and HMAC verification, email template
  rendering FR/EN.
- Integration (local Supabase or test project): register → outbox → email (mocked
  Resend) → manage-link update → check-in happy path; duplicate email updates instead
  of duplicating; double check-in same day rejected; check-in on an unregistered day
  shows the booked days; tampered QR rejected.
- Manual: full team test on phones (scan with real cameras, FR + EN), opening-day
  load sanity (concurrent registrations), offline fallback list printed and used in a
  drill.
- Existing site validators (`scripts/`) must still pass; PageSpeed re-checked on the
  inscription page after the form ships.

## Rollout

1. Build + tests (Dec–Jan). 2. Team test mode with the 28-member team (Feb): real
registrations, real scans at a rehearsal. 3. Content freeze: workshop AM/PM assignment
(Q1), closing rule (Q3), staff PINs (Q5). 4. 20 March 2027: form opens publicly;
Eventbrite switched to pointer (D5); schema offers updated; directory listings updated
with the registration link. 5. 12 April: freeze exports, print fallback lists, door
drill. 6. Event days: check-in live; nightly export review.

## Open questions — resolved 2026-12-16

All proposals confirmed by Yassir and recorded as decisions D5–D12 above. The single
deferred item is Q1 (morning/afternoon workshop assignment), settled at content
freeze as a seed-data task in the implementation plan.

## Left to the builder

Exact visual styling within the site's existing design system; QR image size/format
details; rate-limit thresholds; CSV column order; keepalive mechanism choice; test
project vs local Supabase for integration tests.
