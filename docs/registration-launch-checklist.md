# SOLIWAYS 2027 — Registration launch checklist

Ordered runbook for taking the registration system live and running it
through the event. Work top to bottom; each section names its date or
trigger. Confirmed facts this checklist relies on: event 13–16 April
2027 at SOLICODE, Tangier, opening 13 April 14:00 GMT; registration
opens 20 March 2027; edit/cancel freeze 11 April 2027 23:59 GMT;
reminder email 10 April 2027; contact soli-ways@soli-ways.online;
Eventbrite listing 2006670034090. No price has been published — never
state one anywhere (site, emails, schema) until Yassir publishes it.

Secrets rule: keys and PINs live in Vercel env vars and in people's
heads — never in chat, git, screenshots, or this file.

---

## 1. Supabase setup (one-time, before anything else)

- [x] Project: **reuse the existing "Soliways" Supabase project**
      (ref `qsxbztgsgsjpqrlebirm`, eu-west-2 London) — Yassir's
      decision 2026-12-16, because the free account already holds
      its 2-project maximum (`aurasoli-maps-finder`, untouched, and
      this Soliways project from the superseded management
      platform). Registration tables live alongside the old
      platform's tables; a collision check on the eight
      registration table names runs before migration 001. Project
      URL: `https://qsxbztgsgsjpqrlebirm.supabase.co`.
- [x] SQL editor: run the migrations **in order**:
      `supabase/migrations/001_init.sql`,
      `002_active_registration_unique.sql`,
      `003_outbox_claim.sql`,
      `004_record_pin_failure.sql`,
      `005_batch_send_uniques.sql`,
      `006_outbox_last_error.sql`.
- [x] SQL editor: run `supabase/migrations/007_teams.sql` (hackathon
      teams table + registration team columns) **before pushing the
      team-registration code** — added 2026-12-16 with that feature.
      Every registration insert writes `team_id`/`is_team_leader` and
      the admin export selects them, so if the Vercel deploy lands
      first, public registration and the admin endpoints return 500
      until the SQL runs. Apply 007, run both verify queries, then
      push. Verify: `select count(*) from teams;` returns 0 and
      `select team_id, is_team_leader from registrations limit 1;`
      runs without error. **Done 2026-12-16 14:26 UTC** (applied
      before the push; both verify queries passed: teams count 0,
      existing registrations team_id NULL / is_team_leader false).
- [x] SQL editor: run `supabase/migrations/008_cancelled_at.sql`
      (`registrations.cancelled_at` for the door's cancelled
      outcome) **before pushing the UI-redesign code** — added
      2026-12-16 with that redesign. Every cancel path now writes
      `cancelled_at` (manage cancel, admin anonymize, and the
      register rollback compensation), so if the
      Vercel deploy lands first, cancelling a registration fails
      until the SQL runs. Apply 008, run the verify query, then
      push. Verify: `select cancelled_at from registrations limit 1;`
      runs without error (existing cancelled rows read NULL — the
      door omits the date for them; only new cancels carry one).
      **Done 2026-12-16 18:22 UTC** (applied before the push;
      verify query returned the `cancelled_at` column, NULL).
- [ ] SQL editor: run `supabase/migrations/009_record_reentry.sql`
      (atomic `record_reentry` RPC, security audit L2 / Wave A)
      **before pushing the Wave A code** — the door's re-entry
      action calls this RPC, so if the Vercel deploy lands first,
      re-entries fail until the SQL runs. Apply 009, run the verify
      query, then push. Verify:
      `select proname from pg_proc where proname = 'record_reentry';`
      returns one row.
- [ ] SQL editor: run `supabase/migrations/010_security_wave_b.sql`
      (security audit Wave B: `staff.lockout_level` +
      exponential `record_pin_failure`, `staff.session_version` +
      bump RPC, `registrations.manage_token_prev_hash`,
      `registration_audit_log`, `rate_limits` +
      `consume_rate_limit`) **before pushing the Wave B code** —
      login, sessions, door search, rate limits, and every audited
      action read/write these, so if the Vercel deploy lands first
      they fail until the SQL runs. Apply 009 then 010, run the
      verify queries, then push. Verify:
      `select lockout_level, session_version from staff limit 1;`,
      `select count(*) from registration_audit_log;`, and
      `select count(*) from rate_limits;` all run without error.
      Note: the audit table is `registration_audit_log` — the
      project already has a legacy `audit_log` table (old
      platform) that must not be created over or altered.
- [x] SQL editor: run `supabase/seed.sql`.
- [x] Verify: `select slug, slot, sort_order from workshops order by sort_order;`
      returns exactly 6 rows with the provisional slots
      (AM: Développement Web, Intelligence Artificielle, Cybersécurité;
      PM: AI Agents, Freelance & Entrepreneuriat IT, AI Automation — n8n).
- [x] Verify the PIN-lockout RPC exists:
      `select proname from pg_proc where proname = 'record_pin_failure';`
      returns one row.
- [x] Storage: create a **private** bucket named `backups`.
- [x] Copy the project URL and the **service-role key** straight into
      the Vercel env vars (section 2). Do not paste them anywhere else.
      (URL known: https://qsxbztgsgsjpqrlebirm.supabase.co; the key
      is copied browser-side in section 2, never via chat.)

### Guided live smoke (run once sections 2–5 are done, before section 6)

These checks exercise the real PostgREST paths the test fakes cannot
prove. Run them in test mode (`REGISTRATION_OPEN=0`, `?test=1`) with
test registrations, and tick each one off:

- [x] Test-mode registration → confirmation email arrives and the
      availability count for the chosen workshops increments.
      Done 2026-12-16 (live registrations + counts; test-PIN path
      exercised the same day).
- [x] Duplicate registration (same email) → neutral response +
      manage-link email; the previous manage link stays valid until
      the new email is sent. Done 2026-12-16 (neutral panel twice,
      manage-link emails received).
- [x] Manage link: edit both workshop slots and remove a day →
      updated confirmation email; then cancel → scanning the QR
      shows the cancelled outcome. Edit + cancel + updated emails
      done 2026-12-16 (SLW-2027-F7T93Z cancelled); the cancelled-QR
      scan outcome is still to confirm in the door checks below.
      Found + fixed the same day: a manage save rotated the token
      and killed the active link (second save failed) — the sender
      now keeps the just-used token for manage-save confirmations.
- [x] Resend-QR with a wrong-case reference (e.g. lowercase) still
      sends the badge. Done 2026-12-16.
- [ ] Staff lockout: 5 wrong PINs → locked (423); the correct PIN
      is still refused; login works again after 15 minutes.
- [ ] Door scan: welcome → second scan "already in" → Réentrée
      button increments the count; `?day=` rehearsal shows the
      Day-2 workshops; a walk-in with an already-registered email
      returns "already registered"; scanning a cancelled QR
      (SLW-2027-F7T93Z) shows the cancelled outcome.
- [ ] Two simultaneous registrations with the same email → exactly
      one active registration row.
- [ ] Admin stats totals match a direct SQL count; CSV export row
      count equals the stats total; anonymizing a test attendee
      leaves 0 outbox rows for them and their QR is refused.
- [ ] "Envoyer les rappels" twice → second run reports
      `enqueued: 0`; announcement with a 3-row CSV (one duplicate,
      one invalid) → counts show 1 enqueued, 1 duplicate, 1 invalid.
- [ ] Cron: 401 without the secret, 200 with it; a backup object
      appears in the `backups` bucket; re-running overwrites it.
- [ ] Two simultaneous "Envoyer les emails en attente" clicks → no
      duplicate emails arrive.
- [ ] Purge test data → test rows and their orphaned attendees are
      gone; stats return to zero.
- [ ] Door manual search with two tokens ("First Last") finds the
      attendee.
- [ ] Hackathon team (test mode): register a 3-member team (Day 4) →
      3 confirmation emails arrive (each with its own QR + team
      line); the confirmation panel lists all 3 outcomes.
      **Live-proven 2026-12-16 (2-member, open-registration mode):**
      team "Code Atlas Test" registered through the public form
      (leader SLW-2027-T57FD6, member SLW-2027-Z94SH5); panel
      listed both outcomes with the team name, no QR on page; both
      branded emails arrived with inline QR + qr.png and the team
      line (chef d'équipe / membre); both manage pages showed the
      team and member statuses; both cancelled cleanly. Member
      email landed in Spam at info@aura-soli.online (Zoho) — watch
      deliverability. Still owed: the 3-member test-mode variant
      and the four team checks below (need the admin session /
      door rehearsal).
- [ ] Hackathon team duplicate member: a member email that is
      already registered → "already registered" outcome + manage-link
      email, no second active row.
- [ ] Hackathon team manage: leader renames the team → every
      member's manage page shows the new name; a member removing
      Day 4 leaves the team; Day 4 without a team → 422
      `team_required`.
- [ ] Hackathon teams in admin: `/admin` team list matches SQL
      (leader, members, active counts); stats `hackathon_teams`
      matches; CSV export carries `team_name`/`team_role`.
- [ ] Hackathon walk-in team at the door: staff registers a 2-member
      team in walk-in mode; both QRs scan "welcome" on Day 4
      (`?day=2027-04-16` rehearsal).

### UI redesign live smoke (Direction C, after the redesign deploy)

Added 2026-12-16 with the UI/UX redesign (sticky section nav,
day/workshop cards, team roster, live recap, manage save bar, admin
day pills, door outcome cards). Run after migration 008 is applied
and the redesign is deployed; test registrations only:

- [x] New form: register a 3-member team (Day 4) through the roster
      ("+ Ajouter un membre") → the recap names the team and 3
      people before submit; the confirmation panel lists all 3
      outcomes with references and "QR envoyé" per person. Repeat
      with one member e-mail already registered → that row reads
      "Déjà inscrit — lien de gestion envoyé par e-mail" with no
      reference chip, and the manage-link email arrives.
      **Done 2026-12-16 19:47 UTC** (solo SLW-2027-24J9RD, then
      team "UI Smoke Team": leader SLW-2027-55HAPK + member
      SLW-2027-XJB8QE with "QR envoyé ✓", duplicate member row
      exactly as specified, no QR image on the page; all four
      emails verified in the inbox).
- [x] Manage page: unchecking Day 4 while in a team opens the
      leave-team gate naming the team and who would be left below
      the minimum — "Garder le Jour 4" restores the day, "Oui,
      quitter l'équipe" applies it. Leader renames the team → the
      save bar lists "Équipe renommée"; saving shows the saved state
      and every member's manage page shows the new name.
      **Done 2026-12-16 19:51 UTC** (rename saved; gate named
      "Smoke Trois resterait seul"; keep restored, confirm removed
      the leader from the team; member page showed the renamed
      team, no rename field, and the below-minimum warning; all
      three smoke registrations then cancelled — the cancels also
      prove the post-008 `cancelled_at` write path live).
- [ ] Admin: day pills filter the attendees table and the check-ins
      stat; the include-test toggle shows/hides test rows (TEST
      badge) with counts staying consistent; a team below 2 active
      members renders the "Sous le minimum" alert row.
- [ ] Door rehearsal (`?day=2027-04-16`): walk-in registers a
      3-member team → per-person results (Entré / Déjà inscrit);
      scanning a cancelled QR shows the cancelled outcome with its
      cancellation date; scanning a team member's QR shows the team
      name and role on the welcome card.
- [x] PageSpeed re-check on `/inscription` and `/en/registration`
      (mobile): record the four scores; the pre-redesign baseline
      was 100/100/100/100 on both pages (2026-12-16) — investigate
      any drop before opening. **Done 2026-12-16 19:50 UTC**: both
      pages 100/100/100/100 (FCP/LCP 1.1s, TBT 0ms, CLS 0) —
      baseline held. Reports: pagespeed.web.dev/analysis/
      https-www-soli-ways-online-inscription/m47zw4chavarhjiaszyflm
      and …/https-www-soli-ways-online-en-registration/
      tm6jqczzqpjvxlbv6nqkdr (form_factor=mobile).

## 2. Vercel environment variables

Set in the soli-ways.online Vercel project (Production) — **done 2026-12-16** on project `soliways` (team medchontof-9659s-projects): all 10 variables set, secrets generated in-browser (Secret type), TEST_MODE_PIN random 6-digit (Config type, readable in Vercel); takes effect on next deployment (section 4). **Wave B (2026-12-17) changes two rows:** `TEST_MODE_PIN` must be a long random value (12+ chars) — the current 6-digit value is treated as unset by the code, so rotate it before the next rehearsal and unset it outside rehearsal windows; `TURNSTILE_SECRET` + `TURNSTILE_SITE_KEY` are new (set before the 20 March opening, section 8):

| Name | Value source | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase project settings | From section 1 |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase project settings | Secret; server-side only |
| `QR_SECRET` | `openssl rand -hex 32` | Signs every QR code; changing it later invalidates printed QRs — set once |
| `STAFF_SESSION_SECRET` | `openssl rand -hex 32` | Signs staff sessions |
| `RESEND_API_KEY` | Resend dashboard (section 3) | |
| `EMAIL_FROM` | `SOLIWAYS <soli-ways@soli-ways.online>` | Must be on the verified Resend domain |
| `REGISTRATION_OPEN` | `0` | Flip to `1` on 20 March (section 8) |
| `TEST_MODE_PIN` | `openssl rand -hex 16` (12+ chars, random — never a short numeric PIN) | Team test mode only; set only during rehearsal windows, unset otherwise. Values under 12 chars are treated as unset (Wave B / audit M11). Share with testers, not publicly |
| `CRON_SECRET` | `openssl rand -hex 32` | Authenticates the daily cron |
| `BACKUP_EMAIL` | `soli-ways@soli-ways.online` | Nightly backup fallback recipient |
| `TURNSTILE_SECRET` | Cloudflare Turnstile dashboard | Secret; server-side siteverify. Set with the site key before the 20 March opening (section 8) |
| `TURNSTILE_SITE_KEY` | Cloudflare Turnstile dashboard | Public site key, served via `/api/config`. Both keys must be set together or the widget stays off |

## 3. Resend setup (email sending)

- [x] Create the Resend account on the **Free** plan (no paid upgrade
      is pre-approved; the Pro decision is section 6). Done
      2026-12-16 for soli-ways@soli-ways.online, email verified.
- [x] Add domain `soli-ways.online` in Resend (region EU Ireland
      eu-west-1; domain id `ec038f1b-6447-4b58-9e69-a1b5ca2e6b3a`).
      Verification status: Pending until DNS lands.
- [x] At Namecheap (Domain List → soli-ways.online → Advanced DNS),
      add exactly these 4 records (TTL Auto; values from Resend,
      also emailed to soli-ways@soli-ways.online as "DNS
      verification for soli-ways.online"):
      - TXT `resend._domainkey` →
        `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDLLfq1e+bPfiQ6gkA390dYUJj8Vd1TmEXYo4kCvtU2wDXADrwPLqwbf3w+ryC7+JKeM5gE53d08fOtr6SWzGKx5JE+J7qu94pBoDUR8j2UGXz7MZ8MxyYAKOJakyPBAy5bWLJ+E6eDbjeYhBo8sh38D5lQUBcY/3iBq3WN93e3LQIDAQAB`
      - CNAME `rsend` → `rsend-euw1.forge.rmta.net`
      - CNAME `send` → `send.forge.rmta.net`
      - TXT `_dmarc` → `v=DMARC1; p=none;`
      No root SPF/MX is requested, so Zoho records stay untouched;
      stop if a `_dmarc` TXT already exists. Done 2026-12-16: the
      account restriction was lifted via Namecheap Live Chat
      (agent Kanishaw K.; triggered by failed logins from the IP),
      all 4 records added, Zoho MX/SPF/DKIM untouched, and all 4
      confirmed live in public DNS the same day.
- [x] Wait for Resend to mark the domain **Verified** (DNS can take
      up to a few hours). Verified 2026-12-16 10:58 UTC: DKIM TXT
      and both CNAMEs (`rsend`, `send`) Verified; "Domain verified:
      Your domain is ready to send emails."
- [x] Put the API key in Vercel (`RESEND_API_KEY`, section 2) —
      key "soliways-registration" (Sending access) created and
      stored in Vercel 2026-12-16; redeploy happens in section 4.
- [ ] Smoke (**after sections 4–5** — this needs the deployed site
      and a staff login): with `REGISTRATION_OPEN=0`, open
      `https://www.soli-ways.online/inscription?test=1`, register a
      test attendee with the test PIN, and confirm the confirmation
      email arrives with the QR attachment and a working manage link.
      Scan the QR on the check-in page (section 5 login) and confirm
      the welcome panel. This test registration is purged in section 6.

## 4. Merge and deploy

- [x] In the main working tree, **diff** the untracked copies of
      `frontend/inscription.html` and `frontend/en/registration.html`
      against the `feat/registration-system` branch versions first
      (the branch versions derive from them; the diff must show only
      the registration wiring). Then remove the untracked copies —
      git refuses to merge over untracked files. Done 2026-12-16
      (merge commit 14bd03b; five conflicts resolved as trialled).
- [x] Verify `frontend/sitemap.xml` lists both registration URLs
      (`https://www.soli-ways.online/inscription` and
      `https://www.soli-ways.online/en/registration`) post-merge;
      re-run `node scripts/validate_sitemap.js` and
      `node scripts/validate_all.js` and confirm both pass.
      Done 2026-12-16 (20 URLs; both validators green).
- [x] Merge `feat/registration-system` into `master` (Yassir's word),
      push, and let Vercel deploy. Done 2026-12-16: pushed via
      GitHub snapshot commits bcde150 → fd1d1fe → 650f86d (+3da9a4a
      removing the superseded catch-all file); Vercel deployed.
      Two production fixes were needed and are in: Web-handler entry
      (`{fetch}`; a bare function export crashed with Invalid URL)
      and `api/index.js` + vercel.json rewrite for multi-segment
      routes (the catch-all file matched one segment only).
      SUPABASE_SERVICE_ROLE_KEY in Vercel was re-copied from
      Supabase (first copy was invalid).
- [x] Verify the deploy:
  - `curl -sI https://www.soli-ways.online/checkin` → `Permissions-Policy` contains `camera=(self)`. ✓ 2026-12-16
  - `curl -sI https://www.soli-ways.online/admin` → `Permissions-Policy` contains `camera=()`. ✓ 2026-12-16
  - `curl -s https://www.soli-ways.online/api/health` → `{"ok":true}`. ✓ 2026-12-16
  - `curl -s https://www.soli-ways.online/api/availability` → 6 workshops, `registration_open:false`. ✓ 2026-12-16
  - Multi-segment routes verified live 2026-12-16: `/api/staff/me`,
    `/api/admin/stats`, `/api/cron/daily` → 401 JSON (unauthenticated);
    `/api/manage/<bad>` → 401 `invalid_token`; `POST /api/register`
    → 403 `registration_closed`.
- [x] PageSpeed re-check on `/inscription` and `/en/registration`;
      record scores; fix anything the form regressed. Mobile,
      2026-12-16: both pages Performance 100, Accessibility 100,
      Best Practices 100, SEO 100; LCP 0.9s, CLS 0, TBT 0ms.
      Nothing to fix (minor insights only: render-blocking ~130–160ms
      est., image delivery 63KiB est.).
- [x] Confirm the daily cron exists in Vercel (Project → Cron Jobs):
      `/api/cron/daily` at 03:00 UTC. Confirmed Active 2026-12-16;
      next run 17 Dec 2026 03:00 UTC (Hobby plan shows no run
      history). Next morning, check the `backups` bucket (or the
      backup email) for `registrations-YYYY-MM-DD.csv` — automated
      check scheduled for 17 Dec 2026 morning.
      **First-run check 2026-12-17: backup did NOT land.** The
      `backups` bucket was empty at 05:38 UTC (no
      `registrations-2026-12-17.csv`, no `registrations-*.csv` at
      all). Vercel metrics show the cron fired once at ~03:57 UTC
      (Hobby timing within the hour), returned HTTP 200 with no
      function errors, and made 4 Supabase calls with no email-API
      call — a silent application-level no-backup, not a missed
      schedule or 5XX. Runtime logs for the run were already gone
      (Hobby 1-hour retention: "You have reached your 1 hour of
      maximum retention limit."), so no application error text
      survives. The Zoho backup-email fallback check was blocked
      by a Zoho sign-in one-time code sent to
      soli-ways@soli-ways.online itself. `/api/health` returned
      `{"ok":true}` and `/api/availability` returned 6 workshops
      the same morning.
- [ ] Daily backup lands: after a 03:00 UTC run,
      `registrations-YYYY-MM-DD.csv` appears in the `backups`
      bucket (or the backup email arrives) with a plausible size.
      Failed the first check on 2026-12-17 (see above) — diagnose
      why the handler returned 200 without backing up (inspect the
      cron code path / env, check logs within 1 hour of a run, or
      add persistent run logging), fix, and re-verify on the next
      run before ticking this.

## 5. Staff PIN issuance

- [ ] From a private terminal, per person. Load the key without
      writing it into shell history:
      `read -s SUPABASE_SERVICE_ROLE_KEY; export SUPABASE_SERVICE_ROLE_KEY`
      then `SUPABASE_URL=... node scripts/create-staff.mjs`
      (add `--dry-run` first if you want to rehearse the prompts;
      `unset SUPABASE_SERVICE_ROLE_KEY` when done).
- [x] Admin: Mohammed Yassir Mesbahi — created 2026-12-16
      (verified live via /api/staff/list; door scan tested same day).
- [ ] Admins: Ayoub Amaghouch, Ayoub El Faquihi (deputy event
      leaders — admin holders corrected by Yassir 2026-12-16).
- [ ] Check-in (role `checkin`): the Organisation committee members
      on door duty (fill names at issuance).
- [ ] Hand each PIN over in person. Never send PINs by email/WhatsApp
      screenshot; never write them in this file.
- [ ] Test each account: login on `/checkin` (and `/admin` for
      admins), wrong-PIN error, 5 wrong PINs → 15-minute lockout,
      logout. A check-in account must see "Accès admin requis" on
      `/admin`.

## 6. Early-March checkpoint (by 10 March 2027)

- [ ] **Resend Pro decision ($20/mo):** the free tier sends 100
      emails/day. If opening-day volume (announcement + confirmations)
      is expected to exceed that, upgrade before 20 March — the
      outbox queues and retries either way, but QR emails would lag.
      Record the decision and date here: __________.
- [ ] **Supabase Pro decision ($25/mo):** the free tier pauses
      inactive projects; the daily cron keepalive mitigates this.
      Upgrade only if the pause risk is judged unacceptable. Record
      the decision and date here: __________.
- [ ] **Full test-mode rehearsal** (with `REGISTRATION_OPEN=0`):
  - [ ] Register via `?test=1` → confirmation email + QR on screen.
  - [ ] Manage link: change days/workshops → updated confirmation email.
  - [ ] Resend-QR form returns a fresh badge email.
  - [ ] Cancel via manage link → scan shows "Inscription annulée".
  - [ ] Door: admin day-override rehearsal scan for 14 April shows
        the attendee's two workshops; second scan shows "Déjà entré";
        Réentrée increments the counter.
  - [ ] Walk-in registration at the door form → welcome panel.
  - [ ] Admin: stats, CSV export opens in a spreadsheet, anonymize a
        throwaway registration → its QR is refused.
- [ ] **Purge test data:** Admin → "Purger les inscriptions test",
      then verify stats show 0 active / 0 cancelled and the attendees
      table is empty with the test toggle on. Test registrations must
      be gone before 20 March.

## 7. Content freeze (before 20 March)

- [ ] Finalize the workshop AM/PM assignment with the programme
      owners. If it differs from the provisional seed, update the
      `workshops` rows (`slot` column) in Supabase **and** keep the
      ateliers page copy consistent.
- [ ] Confirm programme copy (days, workshops, hackathon) matches
      what the form and emails say. No price is published — keep it
      that way until Yassir decides otherwise.

## 8. Opening day — 20 March 2027

In this order:

- [ ] Cloudflare Turnstile: create the site for soli-ways.online
      (dashboard → Turnstile), then set `TURNSTILE_SECRET` +
      `TURNSTILE_SITE_KEY` in Vercel Production and redeploy
      **before opening** (Wave B / audit H7). Verify:
      `GET /api/config` returns the site key, the widget renders
      on both inscription pages (register + resend forms), and a
      test registration without ticking the box is refused. The
      CSP already allows challenges.cloudflare.com.
- [ ] Vercel: set `REGISTRATION_OPEN=1`, redeploy. Verify
      `/api/availability` reports `registration_open:true` and the
      form is visible on both inscription pages (the pre-opening
      "notify me" blocks hide themselves automatically).
- [ ] Flip the pre-opening wording that does **not** auto-hide — the
      lead paragraph and the meta descriptions — on both pages, and
      add the Event schema offer:
  - FR lead (`frontend/inscription.html`): « Réservez votre place
    pour SOLIWAYS 2027, du 13 au 16 avril 2027 à SOLICODE, Tanger.
    Les inscriptions sont ouvertes : complétez le formulaire
    ci-dessous, vous recevrez votre badge QR par e-mail. Aucun tarif
    n'a été publié. »
  - FR meta (`description`, `og:description`, `twitter:description`,
    and the WebPage schema description): « Inscription à SOLIWAYS
    2027 à SOLICODE, Tanger, du 13 au 16 avril 2027 : inscriptions
    ouvertes, choisissez vos journées et vos ateliers, badge QR par
    e-mail. Aucun tarif publié. »
  - EN lead (`frontend/en/registration.html`): "Book your place for
    SOLIWAYS 2027, from 13 to 16 April 2027 at SOLICODE, Tangier.
    Registration is open: complete the form below and your QR badge
    will arrive by email. No price has been published."
  - EN meta (same four spots): "Registration for SOLIWAYS 2027 at
    SOLICODE, Tangier, April 13-16, 2027: registration is open —
    choose your days and workshops, QR badge by email. No price
    published."
  - Event schema (`@type: Event` node, both pages) — add:
    `"offers": {"@type": "Offer", "url": "https://www.soli-ways.online/inscription", "availability": "https://schema.org/InStock", "validFrom": "2027-03-20T00:00:00+00:00"}`
    (EN page: url `https://www.soli-ways.online/en/registration`).
    No `price` field until a price is actually published.
  - Grep the site for leftover pre-opening phrasing
    (`sera publié`, `will be published`, `not yet open`,
    `ouvrent le 20 mars`) and fix anything outside the auto-hiding
    blocks; regenerate `llms.txt`/`llms-full.txt` if they carry it.
- [ ] Deploy the copy flip; run `node scripts/validate_all.js`.
- [ ] Notify-me announcement: in the Zoho inbox
      (soli-ways@soli-ways.online), collect the "notify me" requests
      into a CSV with columns `email,locale` (locale `en` only for
      English requests, else `fr` or blank). Admin page → choose the
      file → "Envoyer l'annonce d'ouverture". Check the result line;
      re-running is safe (already-served addresses are skipped, and
      addresses whose send permanently failed are retried).
- [ ] Eventbrite (listing 2006670034090) becomes pointer-only: edit
      the description to direct registration to
      soli-ways.online/inscription and close ticket sales, so there
      is exactly one registration list.
- [ ] Announce on Instagram @soli_ways.
- [ ] Watch the first real registrations land (Admin stats + outbox
      counts); if Resend free-tier daily cap is hit, emails queue —
      the confirmation page QR still admits people.

## 9. Reminder day — 10 April 2027

- [ ] Admin → "Envoyer les rappels (badge + QR)" → confirm. Every
      active registration gets its badge email again.
- [ ] Check the result line: `en échec définitif` must be 0. If it
      is not, inspect those addresses (typos?) before doing anything
      else — failed reminders are never auto-resent.
- [ ] Admin stats → Emails: `Échecs` 0 and `En attente` draining
      (use "Envoyer les emails en attente" to push). Free-tier cap
      may spread sends over the day — that is expected; the cron
      keeps draining.

## 10. Freeze and door drill — 11–12 April 2027

- [ ] 11 April 23:59 GMT: edits/cancels freeze automatically.
      Verify on your own registration's manage link (from its
      confirmation email) that the form is read-only.
- [ ] 12 April: Admin → Export CSV. Print: 4 per-day lists (filter
      the days column) + 1 full list. These are the offline fallback.
- [ ] Supabase smoke (pause guard): open the Supabase dashboard —
      if the project shows paused, unpause it now, then verify
      `/api/health`, `/api/availability`, and one rehearsal scan.
- [ ] Verify last night's backup landed (`backups` bucket object
      `registrations-2027-04-12.csv`, or the backup email).
- [ ] Door drill with the real door phones:
  - [ ] Camera scan: welcome, already-in, wrong-day, cancelled,
        invalid (a foreign QR must be ignored silently).
  - [ ] Camera permission denied → manual search by name finds and
        admits the attendee.
  - [ ] Walk-in registration → welcome; duplicate email →
        already-registered path.
  - [ ] Réentrée tap increments the counter.
  - [ ] Printed list cross-check: pick 3 names, find them on paper.
- [ ] Charge phones + power banks; print this checklist's section 11.

## 11. Event days — 13–16 April 2027

- [ ] Each morning: re-export and re-print the day's list (walk-ins
      and staff changes from the previous day included).
- [ ] Door kit: charged phones with `/checkin` open and logged in,
      power banks, printed lists, this checklist. Staff PINs stay in
      heads, not on paper at the door.
- [ ] Opening: 13 April 14:00 GMT. Day 2 (14 April): the welcome
      panel shows each attendee's morning/afternoon workshops —
      point them to the right rooms; Admin stats show live workshop
      counts for room sizing.
- [ ] Any door problem → section 12.

## 12. Contingencies

- **Email delayed or missing:** the QR was on the confirmation page;
  the attendee can use "Vous avez perdu votre email de confirmation ?"
  on the inscription page (resend), or door staff find them by name
  in manual search and admit them.
- **Supabase paused:** dashboard → unpause → wait for healthy →
  `/api/health` + one rehearsal scan before reopening the door queue.
- **Site/API down at the door:** printed per-day lists + manual
  tick-off (name, time, initials). Reconcile into the admin export
  after recovery; do not re-scan people already ticked in without
  checking the paper first.
- **Lost staff PIN:** an admin creates a replacement account with
  `scripts/create-staff.mjs` (new PIN) and the old account's PIN is
  rotated by updating its `pin_hash` in Supabase, or the account is
  deleted there. 5 wrong attempts lock a PIN for 15 minutes — wait
  it out rather than guessing.
- **Resend down / daily cap:** registrations still commit and the
  on-screen QR works; emails drain via cron and the admin
  "Envoyer les emails en attente" button once sending recovers.
- **Restorable backup:** the nightly backup is an operational CSV
  (registrations), not a restorable database dump. Once a month
  (and before the event), export every table as CSV from the
  Supabase dashboard (Table editor → Export) and keep the files
  with the same retention rule as the nightly backups — they are
  the restorable complement if the project itself is lost.

## 13. After the event

- [ ] 16 April evening: set `REGISTRATION_OPEN=0` in Vercel.
- [ ] Export the final CSV + stats for the event report.
- [ ] **By 15 July 2027 (90 days after the event):** anonymize every
      attendee (Admin → Anonymiser per row, or bulk-update in
      Supabase with the same scrub: name/email replaced, phone/city/
      organization cleared, registrations cancelled, manage tokens
      nulled). Verify a sample QR is refused and the export shows no
      personal data.
- [ ] **Same anonymization pass:** delete every `teams` row in
      Supabase (`delete from teams;` — the FK nulls the team link on
      the anonymized registrations). Team names are free text that
      can carry people's names, so they must not outlive the scrub.
- [ ] **Backup retention:** delete `backups` bucket objects and
      backup emails older than the anonymization date, so no
      pre-anonymization CSV survives the scrub. Keep only the final
      anonymized export + aggregate stats.
- [ ] Decide with Yassir whether the Supabase project and Resend
      domain stay warm for the next edition or are archived.
