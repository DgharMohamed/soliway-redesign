# SoliWays Registration System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the SOLIWAYS 2027 registration system on soli-ways.online: per-day registration, Day-2 morning/afternoon workshop preferences, QR confirmation email, staff QR check-in, and organizer admin — live before registration opens 20 March 2027.

**Architecture:** The static Vercel site stays static. One catch-all serverless function (`api/[...path].js`) routes all API calls; Supabase Postgres stores attendees, registrations, workshop choices, check-ins, staff and an email outbox. Registration commits first, then email is sent with retry; the QR is also shown on the confirmation page. Staff check-in and admin are separate noindex pages with role-separated PIN auth.

**Tech Stack:** Node.js ESM serverless functions on Vercel, `@supabase/supabase-js`, `qrcode`, Resend REST API via `fetch`, `node --test` for tests, vanilla JS + existing Alpine.js on pages, jsQR vendored for camera scanning fallback.

**Spec:** `docs/superpowers/specs/2026-12-16-soliways-registration-design.md` (approved 2026-12-16)

## Global Constraints

- Event days are exactly 2027-04-13, 2027-04-14, 2027-04-15, 2027-04-16; opening 13 April 2027 14:00 GMT. Morocco is GMT (UTC+0) year-round; all event instants use UTC.
- Registration opens publicly 20 March 2027; before that the form works only in team test mode. Edit/cancel freeze: 2027-04-11T23:59:00Z; after that, staff-only changes.
- Day 2 (2027-04-14) workshop choices: at most one `am` and one `pm` workshop, preferences only — never block on popularity; `workshops.capacity` stays NULL in phase 1.
- Phone/WhatsApp is required. One active registration per email; duplicate submissions never overwrite (neutral response + manage link emailed).
- QR token and manage token are separate secrets; QR validates only inside a signed-in staff session. Manage tokens are 256-bit random, stored hashed, rotated on re-issue, expire 2027-04-17T23:59:59Z.
- Check-in PINs (role `checkin`) must never reach admin endpoints; admin requires role `admin`. Staff sessions last 12 hours; 5 failed PIN attempts lock the PIN for 15 minutes.
- Re-entry: second same-day scan shows first-entry time; staff may record a re-entry (separate `reentries` count on the check-in row, not a second row). Walk-ins register via staff mode.
- Offline fallback is printed per-day lists; no offline QR sync in phase 1.
- Reminder email 10 April 2027; opening announcement 20 March 2027 to notify-me addresses. Resend Free and Supabase Free for now (D10); early-March checkpoint decides Resend Pro ($20, recommended if volume warrants) and Supabase Pro ($25, optional). No paid upgrade is pre-approved.
- Eventbrite becomes pointer-only on 20 March 2027. No payment in phase 1.
- Test registrations carry `is_test=true`, excluded from public counts and exports, purged before 20 March 2027.
- Privacy: consent text version stored per attendee; admin anonymize scrubs PII; default retention anonymizes all PII 90 days after the event.
- Vercel Hobby: exactly one serverless function file (`api/[...path].js`). `Permissions-Policy: camera=(self)` only on `/checkin`; site-wide `camera=()` stays elsewhere.
- Existing site validators in `scripts/` must pass; inscription/registration pages keep canonical, hreflang and schema valid; PageSpeed re-checked after the form ships.

## Review Focus

- Attendee mistypes their email and never receives the QR — confirmation page shows the QR immediately, resend-QR exists, and door staff can find them by name; tests pin the resend and manual-search paths (Tasks 6, 9).
- QR screenshot shared with a friend — second scan same day surfaces "already in at HH:MM" and re-entry is a deliberate staff tap, recorded; test pins double-scan behavior (Task 9).
- Opening-day burst on 20 March exceeds Resend free 100/day — registration still commits, outbox queues and retries, QR visible on confirmation page; test pins outbox behavior under send failure (Task 6).
- Door phone camera denied or unsupported — manual search by name/email/reference is always visible on the check-in page; test pins manual check-in (Task 9) and the page test checks the fallback UI exists (Task 12).
- Supabase free project paused on event morning — daily keepalive cron, 12 April unpause smoke test in the launch checklist, printed fallback lists; test pins the cron endpoint's keepalive + export behavior (Task 10).

---

## File Structure

- `package.json` — ESM, deps (`@supabase/supabase-js`, `qrcode`), `test` script (`node --test tests/`).
- `api/[...path].js` — the single Vercel function; parses route, dispatches to handlers, JSON in/out.
- `api/_lib/db.js` — Supabase client factory + all queries (the only file importing supabase-js).
- `api/_lib/tokens.js` — reference generation, QR HMAC sign/verify, manage-token issue/verify.
- `api/_lib/validate.js` — registration input validation (pure functions).
- `api/_lib/email.js` — Resend send + FR/EN templates + outbox processing.
- `api/_lib/auth.js` — staff PIN verify, lockout, session cookie sign/verify, role guard.
- `api/_lib/handlers/register.js` — POST /api/register, GET /api/availability.
- `api/_lib/handlers/manage.js` — resend-QR, manage get/update/cancel.
- `api/_lib/handlers/checkin.js` — staff login, scan, manual search, re-entry, walk-in.
- `api/_lib/handlers/admin.js` — stats, search, CSV export, anonymize, cron (keepalive + nightly export).
- `supabase/migrations/001_init.sql` — schema; `supabase/seed.sql` — six workshops (slot assignment finalized at content freeze).
- `frontend/inscription.html`, `frontend/en/registration.html` — form pages (existing files, form block added).
- `frontend/assets/js/registration.js` — form logic, i18n strings, confirmation QR render.
- `frontend/checkin.html`, `frontend/assets/js/checkin.js` — staff scanning page.
- `frontend/admin.html`, `frontend/assets/js/admin.js` — organizer page.
- `frontend/assets/js/vendor/jsQR.js` — vendored QR decoder fallback.
- `vercel.json` — add `/checkin` camera header + daily cron entry.
- `tests/` — `node --test` suites mirroring `_lib` and handlers; `tests/helpers/fake-db.js` in-memory db fake implementing the `db.js` interface.
- `docs/registration-launch-checklist.md` — 12 April freeze, door drill, Eventbrite switch, schema offers update.

Env vars (Vercel + `.env.example`): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `QR_SECRET`, `STAFF_SESSION_SECRET`, `RESEND_API_KEY`, `EMAIL_FROM`, `REGISTRATION_OPEN` (`0`/`1`), `TEST_MODE_PIN`.

---

### Task 1: Scaffolding — package, router, health route

**Files:**
- Create: `package.json`, `.env.example`, `api/[...path].js`, `tests/helpers/fake-db.js`
- Test: `tests/router.test.js`

**Interfaces:**
- Produces: `handleRequest(req, deps)` exported from `api/[...path].js` returning a `Response`; `deps = { db, now }` injectable for tests. Route table: `GET /api/health` → `{ok:true}`; unknown route → 404 JSON `{error:"not_found"}`. Default export wraps `handleRequest` with real deps.

- [ ] **Step 1: Write the failing test**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/[...path].js';

test('GET /api/health returns ok', async () => {
  const res = await handleRequest(new Request('http://x/api/health'), { db: {}, now: () => new Date() });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('unknown route returns 404 json', async () => {
  const res = await handleRequest(new Request('http://x/api/nope'), { db: {}, now: () => new Date() });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'not_found');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/router.test.js`
Expected: FAIL (module not found)

- [ ] **Step 3: Implement scaffolding**

`package.json`: `"type":"module"`, deps `@supabase/supabase-js`, `qrcode`; script `"test":"node --test \"tests/**/*.test.js\""` (glob form — Node 24 rejects the directory form; Task 1 review ruling). Router: parse `new URL(req.url).pathname`, dispatch table keyed by `${method} ${path}` with pattern params for later tasks; JSON helper `json(body, status)`. `.env.example` lists the eight env vars with empty values. `tests/helpers/fake-db.js`: exports `createFakeDb()` returning an object with in-memory Maps per table and the query methods later tasks define (start empty; each task extends it alongside `db.js`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npm install && node --test tests/router.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add package.json package-lock.json .env.example "api/[...path].js" tests/router.test.js tests/helpers/fake-db.js
git commit -m "feat(registration): scaffolding, router, health route"
```

### Task 2: Database schema, seed, db layer

**Files:**
- Create: `supabase/migrations/001_init.sql`, `supabase/seed.sql`, `api/_lib/db.js`
- Modify: `tests/helpers/fake-db.js`
- Test: `tests/db.test.js`

**Interfaces:**
- Consumes: env `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- Produces: `createDb(client)` with methods used by all handlers: `findAttendeeByEmail(email)`, `createAttendee(a)`, `createRegistration(r)`, `findRegistrationByReference(ref)`, `findRegistrationByManageTokenHash(h)`, `listWorkshops()`, `countWorkshopChoices()` (excludes `is_test`), `insertCheckin(c)`, `findCheckin(regId, day)`, `recordReentry(regId, day)`, `findStaffById(id)`, `listStaff()`, `updateStaffAuth(id, patch)`, `enqueueEmail(e)`, `pendingEmails(limit)`, `markEmail(id, patch)`, `searchAttendees(q)`, `exportRows()`, `anonymizeAttendee(id)`, `purgeTestData()`. Fake db implements the same surface over Maps.

Schema (from spec): `attendees`, `registrations` (incl. `qr_token_hash`, `manage_token_hash`, `manage_token_expires_at`, `is_test`), `registration_days`, `workshops` (`capacity` nullable), `workshop_choices` unique `(registration_id, slot)`, `checkins` unique `(registration_id, day)` + `reentries int default 0`, `staff`, `email_outbox`. RLS enabled, no anon policies (service-role only). Seed: six workshops with FR/EN titles from `frontend/ateliers.html`, slots provisionally 3 `am` / 3 `pm` with a `-- CONTENT FREEZE` comment marking assignment as provisional.

- [ ] **Step 1: Write the failing test** — fake-db round-trip: create attendee+registration, `findAttendeeByEmail` returns it; `countWorkshopChoices` excludes `is_test` rows; duplicate `(registration_id, slot)` choice rejected by fake mirroring the unique index.

```js
test('workshop counts exclude test registrations', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA', is_test: true });
  await db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w1', slot: 'am' });
  assert.deepEqual(await db.countWorkshopChoices(), {});
});
```

- [ ] **Step 2: Run to verify fail** — `node --test tests/db.test.js` → FAIL (methods missing).
- [ ] **Step 3: Implement** — write `001_init.sql` + `seed.sql`; implement `db.js` against supabase-js and the fake against Maps with identical signatures and error shape (`{code:'unique_violation'}` on constraint breaks).
- [ ] **Step 4: Run to verify pass** — `node --test tests/db.test.js` → PASS. Apply migration to the Supabase project (guided account step) and run seed; verify `workshops` has 6 rows via SQL editor screenshot/log.
- [ ] **Step 5: Commit** — `git add supabase api/_lib/db.js tests/db.test.js tests/helpers/fake-db.js && git commit -m "feat(registration): schema, seed, db layer"`

### Task 3: References and tokens

**Files:**
- Create: `api/_lib/tokens.js`
- Test: `tests/tokens.test.js`

**Interfaces:**
- Produces: `generateReference()` → `SLW-2027-` + 6 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`; `signQrToken(reference, secret)` → base64url HMAC-SHA256; `verifyQrToken(reference, token, secret)` → boolean (timing-safe); `issueManageToken()` → `{token, hash}` (256-bit random, SHA-256 hex hash); `hashManageToken(token)` → hex.

- [ ] **Step 1: Write failing tests** — reference matches `/^SLW-2027-[A-Z2-9]{6}$/` over 500 samples with no ambiguous chars (`0O1I` absent); sign/verify round-trip true; tampered token false; wrong secret false; manage token hash is 64-hex and differs from token.
- [ ] **Step 2: Run to verify fail** — `node --test tests/tokens.test.js` → FAIL.
- [ ] **Step 3: Implement** with `node:crypto` (`randomBytes`, `createHmac`, `timingSafeEqual`).
- [ ] **Step 4: Run to verify pass** — PASS.
- [ ] **Step 5: Commit** — `git add api/_lib/tokens.js tests/tokens.test.js && git commit -m "feat(registration): references and token signing"`

### Task 4: Validation and register handler

**Files:**
- Create: `api/_lib/validate.js`, `api/_lib/handlers/register.js`
- Modify: `api/[...path].js` (routes), `tests/helpers/fake-db.js`
- Test: `tests/register.test.js`

**Interfaces:**
- Consumes: `db` (Task 2), tokens (Task 3).
- Produces: `validateRegistration(input, workshops)` → `{ok:true, value}` or `{ok:false, errors:[{field, code}]}`; `registerHandler(req, deps)` for `POST /api/register`; `availabilityHandler` for `GET /api/availability` → `{workshops:[{id, slot, count}]}` excluding test rows. Success response: `201 {reference, qr_token, days, workshops}` (QR rendered client-side from token; email enqueued via Task 6 hook `deps.enqueueConfirmation(registration)` — stubbed in tests until Task 6).
- Rules: required first/last name, valid email, required phone (≥8 digits after stripping spaces/`+`), city required, profile in enum, consent must be true, ≥1 day from the four event dates, workshop choices allowed only when `2027-04-14` selected, ≤1 per slot, workshop id must exist and match its slot. Gate: if `REGISTRATION_OPEN!=1` and request lacks valid test mode (header `x-test-pin` == `TEST_MODE_PIN`), respond `403 {error:"registration_closed"}`; test-mode registrations get `is_test=true`. Duplicate active email → `200 {status:"manage_link_sent"}` and enqueue manage-link email; never overwrite. Rate limit: 5 registrations/hour/IP and 3/hour/email via in-memory counters keyed in handler (best-effort) + honeypot field `website` must be empty.

- [ ] **Step 1: Write failing tests** — happy path 201 with reference; Day2 unticked + workshop choice → 422 `workshop_without_day2`; two `am` choices → 422; missing phone → 422 `phone_required`; duplicate email → 200 manage_link_sent and original registration unchanged; closed gate without test pin → 403; honeypot filled → 422.
- [ ] **Step 2: Run to verify fail.**
- [ ] **Step 3: Implement** validate + handlers + route wiring.
- [ ] **Step 4: Run to verify pass.**
- [ ] **Step 5: Commit** — `git commit -m "feat(registration): validation and register endpoint"`

### Task 5: Availability and form contract test

**Files:**
- Modify: `api/_lib/handlers/register.js`
- Test: `tests/availability.test.js`

**Interfaces:**
- Produces: `GET /api/availability` returns all six workshops with `id, slug, slot, title_fr, title_en, count` (test rows excluded), cache header `public, max-age=30`.

- [ ] **Step 1: Failing test** — seed fake db with 2 real + 1 test choice on w1; expect count 2; response lists 6 workshops.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): workshop availability counts"`

### Task 6: Email — templates, Resend send, outbox, resend-QR

**Files:**
- Create: `api/_lib/email.js`, `api/_lib/qr.js`
- Modify: `api/_lib/handlers/register.js` (enqueue confirmation), `api/[...path].js`
- Test: `tests/email.test.js`

**Interfaces:**
- Produces: `renderConfirmationEmail({attendee, registration, days, workshops, qrPngBuffer, locale})` → `{subject, html, text}` FR/EN; `sendEmail({to, subject, html, text}, fetchImpl)` → Resend REST `POST https://api.resend.com/emails` with `Authorization: Bearer $RESEND_API_KEY`, from `EMAIL_FROM`; `processOutbox(db, fetchImpl, limit=20)` sends pending rows, marks `sent`/`failed` with attempts+1 and backoff timestamp; `POST /api/resend-qr` `{email, reference}` → neutral 200, enqueues fresh confirmation with rotated manage token when match found. QR PNG via `qrcode` `toBuffer(checkinUrl)`, check-in URL = `https://www.soli-ways.online/checkin?t=<reference>.<qr_token>`.
- Review Focus pin: Resend returns 429/500 → registration still exists, outbox row stays `pending` with attempts incremented, confirmation response already carried the QR token.

- [ ] **Step 1: Failing tests** — FR template contains reference, days, workshop titles, venue line `SOLICODE`; EN template differs; `processOutbox` with failing fetch leaves row pending attempts=1; with ok fetch marks sent; resend-qr rotates manage token hash.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): QR confirmation email with outbox retry"`

---

### Task 7: Manage link — view, update, cancel with freeze rules

**Files:**
- Create: `api/_lib/handlers/manage.js`
- Modify: `api/[...path].js`
- Test: `tests/manage.test.js`

**Interfaces:**
- Produces: `GET /api/manage/:token` → registration summary (no PII beyond own); `POST /api/manage/:token` `{days, workshops}` updates choices; `POST /api/manage/:token/cancel` sets status cancelled. Freeze: when `now > 2027-04-11T23:59:00Z`, updates/cancel return `403 {error:"frozen"}`; days with an existing check-in cannot be removed (`422 {error:"day_checked_in"}`); cancel after any check-in → `403`. Expired/rotated token → `401`. Successful update enqueues updated confirmation email.

- [ ] **Step 1: Failing tests** — update before freeze changes days; update after freeze (inject `now`) → 403; removing a checked-in day → 422; cancel sets status and old QR verify still passes signature but check-in rejects cancelled (asserted in Task 9); wrong token → 401.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): manage link with freeze rules"`

### Task 8: Staff auth — PINs, lockout, sessions, role guard

**Files:**
- Create: `api/_lib/auth.js`
- Modify: `api/[...path].js`
- Test: `tests/auth.test.js`

**Interfaces:**
- Produces: `verifyPin(db, staffId, pin, now)` → `{ok, staff}` applying lockout (5 fails → `locked_until = now+15min`, correct PIN during lockout still rejected); `issueSession(staff, secret, now)` → signed cookie value (HMAC over `staffId.role.exp`, 12h); `requireRole(req, role, deps)` → staff or throws `{status:401|403}`; `POST /api/staff/login` `{staff_id, pin}` sets `sw_staff` httpOnly cookie; `GET /api/staff/list` returns id+name+role for the login picker (no hashes).
- PIN storage: `pin_hash = sha256(pin + STAFF_SESSION_SECRET)` hex (PINs are low-entropy; lockout + role separation are the controls — recorded as a deliberate trade-off).

- [ ] **Step 1: Failing tests** — correct PIN issues session; 5 wrong PINs lock; checkin-role session calling admin guard → 403; expired session (now+13h) → 401; tampered cookie → 401.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): staff PIN auth with roles and lockout"`

### Task 9: Check-in — scan, re-entry, manual search, walk-in

**Files:**
- Create: `api/_lib/handlers/checkin.js`
- Modify: `api/[...path].js`
- Test: `tests/checkin.test.js`

**Interfaces:**
- Produces (all require role `checkin` or `admin`): `POST /api/checkin/scan` `{t}` where `t = "<reference>.<qr_token>"` → `{result:"welcome"|"already_in"|"wrong_day"|"cancelled"|"invalid", attendee:{name}, days, today_workshops, first_entry_at?}`; `POST /api/checkin/reentry` `{registration_id}` increments `reentries`; `GET /api/checkin/search?q=` → up to 10 matches by name/email/reference; `POST /api/checkin/manual` `{registration_id}` same result shape as scan; `POST /api/checkin/walkin` = register handler in staff mode (bypasses public gate and freeze, `is_test=false`, staff_id recorded on the check-in it creates for today when today is an event day).
- "Today" derives from `deps.now()` in UTC; outside 13–16 April, scan returns `wrong_day` with booked days (door drill uses `?day=` override allowed only for admin role, for rehearsals).
- Review Focus pins: shared-QR second scan → `already_in` with first time; cancelled registration scan → `cancelled`; tampered token → `invalid`.

- [ ] **Step 1: Failing tests** — welcome on booked day; second scan → already_in + first_entry_at; reentry increments counter, still one checkins row; wrong-day scan lists booked days; manual search finds by partial name; walk-in creates registration + today's check-in; checkin role cannot call admin stats (403, with Task 10 route stubbed in router test).
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): QR check-in with re-entry and walk-ins"`

### Task 10: Admin — stats, export, anonymize, cron keepalive + backup

**Files:**
- Create: `api/_lib/handlers/admin.js`
- Modify: `api/[...path].js`, `vercel.json` (cron)
- Test: `tests/admin.test.js`

**Interfaces:**
- Produces (role `admin` only): `GET /api/admin/stats` → totals per day, per-workshop counts, check-ins per day (test rows excluded unless `?include_test=1`); `GET /api/admin/attendees?q=&day=` → rows; `GET /api/admin/export.csv` → CSV (reference, name, email, phone, city, profile, days, am, pm, status, checked_in_days); `POST /api/admin/anonymize` `{attendee_id}` scrubs PII, sets `anonymized_at`, deletes outbox rows; `POST /api/admin/purge-test` deletes `is_test` registrations; `GET /api/cron/daily` (header `authorization: Bearer $CRON_SECRET`) → pings db (keepalive), processes outbox, writes nightly export JSON to Supabase Storage bucket `backups` (or emails CSV to `EMAIL_FROM` inbox if storage unavailable — builder picks storage first), returns summary.
- `vercel.json`: add `"crons":[{"path":"/api/cron/daily","schedule":"0 3 * * *"}]`.
- Review Focus pin: cron with wrong secret → 401; keepalive performs a real db read (asserted via fake-db call count).

- [ ] **Step 1: Failing tests** — stats exclude test rows; CSV header exact; anonymize removes email from search results; cron 401 without secret, 200 with, and outbox processed.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass. Step 5: Commit** — `"feat(registration): admin stats, export, anonymize, daily cron"`

### Task 11: Registration form pages (FR + EN)

**Files:**
- Modify: `frontend/inscription.html`, `frontend/en/registration.html`
- Create: `frontend/assets/js/registration.js`
- Test: `tests/form-contract.test.js` (node test reading the HTML files)

**Interfaces:**
- Consumes: `GET /api/availability`, `POST /api/register` (Tasks 4–5).
- Produces: form with fields named exactly as API input (`first_name, last_name, email, phone, city, profile, organization, days[], workshop_am, workshop_pm, consent, website` honeypot); Day-2 pickers disabled until Day 2 checked; live counts rendered from availability; on 201, confirmation panel shows reference + QR (rendered client-side with a vendored QR encoder — reuse `qrcode` browser build copied to `frontend/assets/js/vendor/qrcode.js` at build time by a small copy script in this task); error codes mapped to FR/EN messages; pre-opening state (API 403 `registration_closed`) shows the existing "opens 20 March 2027" copy. Pages keep existing head/schema; form added inside `<main>` without removing SEO copy.

- [ ] **Step 1: Failing test** — both HTML files contain all field names, honeypot, Day-2 picker ids, and script tag for `registration.js`; EN page labels differ from FR.
- [ ] **Step 2: Run fail. Step 3: Implement pages + JS. Step 4: Run pass**, then run existing validators: `ls scripts/` and run the site's validation script(s); fix any failures. Manual check: serve `frontend/` locally, submit against a local API stub (`vercel dev` if available, else node server wrapping `handleRequest` with fake db — add `scripts/dev-api.mjs` for this).
- [ ] **Step 5: Commit** — `"feat(registration): FR/EN registration form pages"`

### Task 12: Check-in and admin pages + headers

**Files:**
- Create: `frontend/checkin.html`, `frontend/assets/js/checkin.js`, `frontend/admin.html`, `frontend/assets/js/admin.js`, `frontend/assets/js/vendor/jsQR.js`
- Modify: `vercel.json` (headers), `frontend/robots.txt` if present in repo root copy (disallow /checkin /admin), sitemap untouched (pages excluded)
- Test: `tests/pages.test.js`

**Interfaces:**
- Consumes: staff login, scan/manual/reentry/search/walkin (Task 9), admin endpoints (Task 10).
- Produces: check-in page — staff picker + PIN pad, camera view using `BarcodeDetector` when available else jsQR on video frames, manual search always visible, result states color-coded (welcome green, already_in amber with re-entry button, wrong_day red with booked days, invalid/cancelled red), walk-in form toggle. Admin page — PIN login (admin role), stats cards, attendee table with search/day filter, CSV download button, anonymize action with confirm. Both pages `noindex` meta; `vercel.json` adds headers block: source `/checkin` → `Permissions-Policy: camera=(self)`.
- Review Focus pin: pages test asserts manual-search input exists outside the camera container (fallback never hidden behind camera permission).

- [ ] **Step 1: Failing tests** — pages contain noindex, PIN form, manual search input, result containers; vercel.json parses and contains the camera header for `/checkin` only.
- [ ] **Step 2: Run fail. Step 3: Implement. Step 4: Run pass** + local manual run with dev-api stub and a phone-camera smoke test note in checklist. **Step 5: Commit** — `"feat(registration): staff check-in and admin pages"`

### Task 13: Launch prep — gates, reminders, Eventbrite switch, drill

**Files:**
- Create: `docs/registration-launch-checklist.md`, `scripts/send-announcement.mjs` (one-off: opening announcement + reminder batches via outbox kinds `announcement`/`reminder`)
- Modify: `frontend/inscription.html`, `frontend/en/registration.html` (opening-day copy + Event schema offers), `api/_lib/email.js` (announcement/reminder templates)
- Test: `tests/launch.test.js`

**Interfaces:**
- Produces: outbox kinds `confirmation`, `manage_link`, `reminder`, `announcement` rendered by email.js; announcement script reads notify-me addresses from a CSV Yassir exports from Zoho (input file path arg, never committed); checklist doc covering: early-March Resend Pro decision (D10) + DKIM/SPF verification at Namecheap, Supabase unpause + smoke test, workshop AM/PM seed finalization (Q1), staff PIN issuance (D8), purge test data, `REGISTRATION_OPEN=1` flip on 20 March, Eventbrite pointer edit (D5), schema offers update, 12 April export freeze + printed lists, door drill with real phones, Supabase Pro decision checkpoint (early March).
- Gate behavior pinned by test: `REGISTRATION_OPEN=0` + no test pin → form API 403 and pages show pre-opening copy; `=1` → 201 path.

- [ ] **Step 1: Failing tests** — gate on/off; reminder template contains QR link + 13 April 14:00 GMT line; announcement template FR/EN contains registration URL.
- [ ] **Step 2: Run fail. Step 3: Implement templates, script, checklist, copy/schema updates. Step 4: Run pass** + full suite `npm test` green + site validators green.
- [ ] **Step 5: Commit** — `"feat(registration): launch prep, reminder and announcement sends"`

---

## Self-Review (run before handoff)

1. **Spec coverage:** per-day registration (T4), preferences no limits (T2/T4/T5), QR email + confirmation QR + resend (T6), manage/freeze (T7), staff roles/lockout (T8), door policy incl. re-entry + walk-ins (T9), offline printed fallback (T10 export + T13 checklist), admin/export/anonymize/retention (T10), keepalive + backups (T10), FR/EN (T6/T11), camera header (T12), test-mode lifecycle (T4/T10/T13), reminder + announcement (T13), Eventbrite pointer + schema offers (T13), Q1 seed freeze (T2/T13). No spec section unmapped.
2. **Step scan:** each task's steps name exact files, signatures and assertions; no TBDs. The one deliberate builder choice (backup target storage vs email) is bounded in Task 10 with storage preferred.
3. **Type consistency:** `reference`, `qr_token`, `manage_token_hash`, `is_test`, `slot`, `reentries` used identically across tasks; handler response shapes fixed in Tasks 4/9 and consumed in 11/12.
4. **Review Focus:** all five lines have pinning tests in Tasks 6, 9, 10, 12 as noted.
5. **Proportion:** plan ≈ spec length; code appears only as test assertions and signatures.
