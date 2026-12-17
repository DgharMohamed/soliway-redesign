// Staff pages contract tests (Task 12): the check-in and admin pages
// must be noindex, carry the login/search/result mount points the door
// flow needs, load only same-origin scripts, and the camera permission
// must be scoped to /checkin alone. Pure helpers in checkin.js and
// admin.js (scan-text extraction, debounce, result view models, admin
// filters) are unit-tested here too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const checkinHtml = read('frontend/checkin.html');
const adminHtml = read('frontend/admin.html');
const vercel = JSON.parse(read('vercel.json'));
const robots = read('frontend/robots.txt');
const sitemap = read('frontend/sitemap.xml');
const require = createRequire(import.meta.url);

// --- check-in page structure ---

test('checkin page is noindex with a staff PIN login', () => {
  assert.ok(checkinHtml.includes('<meta name="robots" content="noindex, nofollow">'));
  assert.ok(checkinHtml.includes('id="staff-picker"'), 'missing staff picker');
  assert.ok(checkinHtml.includes('id="pin-input"'), 'missing PIN input');
  assert.ok(checkinHtml.includes('inputmode="numeric"'), 'PIN input must be numeric');
  assert.ok(checkinHtml.includes('id="login-btn"'), 'missing login button');
  assert.ok(checkinHtml.includes('id="login-error"'), 'missing login error slot');
  assert.ok(checkinHtml.includes('id="logout-btn"'), 'missing logout button');
});

test('staff pages: input surfaces read against the dark panels', () => {
  // Same contrast fix as the registration pages (owner phone test
  // 2026-12-16): raised surface, brighter 1.5px border, readable
  // placeholder, teal focus ring, dimmed disabled state.
  for (const [label, html] of [['checkin', checkinHtml], ['admin', adminHtml]]) {
    assert.ok(html.includes('--input-bg:#1b2d4a'), `${label} missing input surface var`);
    assert.ok(html.includes('--input-line:#3a5a86'), `${label} missing input line var`);
    assert.ok(html.includes('border:1.5px solid var(--input-line)'), `${label} input border not raised`);
    assert.ok(html.includes('background:var(--input-bg)'), `${label} input surface not raised`);
    assert.ok(html.includes('::placeholder{color:#8fa6c4'), `${label} placeholder color missing`);
    assert.ok(html.includes('box-shadow:0 0 0 3px rgba(66,213,207,.25)'), `${label} focus ring missing`);
    assert.ok(html.includes(':disabled{'), `${label} disabled input state missing`);
  }
});

test('checkin page: walk-in team size chip control + tel keypads', () => {
  for (const n of ['2', '3']) {
    assert.ok(checkinHtml.includes(`id="wi-team-size-seg-${n}"`), `missing walk-in segmented button ${n}`);
  }
  assert.ok(checkinHtml.includes('team-size-chips'), 'missing segmented container');
  for (const id of ['wi-phone', 'wi-m0-phone', 'wi-m1-phone']) {
    const pattern = new RegExp(`<input id="${id}"[^>]*inputmode="tel"`);
    assert.ok(pattern.test(checkinHtml), `#${id} missing inputmode="tel"`);
  }
});

test('checkin page: manual search exists OUTSIDE the camera container', () => {
  assert.ok(checkinHtml.includes('id="camera-wrap"'), 'missing camera container');
  assert.ok(checkinHtml.includes('id="search-input"'), 'missing manual search input');
  assert.ok(checkinHtml.includes('id="search-results"'), 'missing search results');
  // Review-focus pin: the fallback must never hide behind camera
  // permission, so the search input cannot live inside #camera-wrap.
  const camStart = checkinHtml.indexOf('id="camera-wrap"');
  const camEnd = checkinHtml.indexOf('</section>', camStart);
  const cameraBlock = checkinHtml.slice(camStart, camEnd);
  assert.ok(!cameraBlock.includes('id="search-input"'), 'search input inside camera container');
  assert.ok(checkinHtml.includes('id="camera-video"'), 'missing camera video');
  assert.ok(checkinHtml.includes('id="camera-status"'), 'missing camera status');
});

test('checkin page: result panel, re-entry, code fallback, walk-in form', () => {
  for (const id of [
    'result-panel',
    'result-title',
    'result-name',
    'result-lines',
    'result-test-badge',
    'reentry-btn',
    'code-input',
    'code-btn',
    'walkin-toggle',
    'walkin-form',
    'wi-first_name',
    'wi-last_name',
    'wi-email',
    'wi-phone',
    'wi-city',
    'wi-profile',
    'wi-consent',
    'wi-team-section',
    'wi-team-name',
    'wi-team-size-2',
    'wi-team-size-3',
    'wi-member-0',
    'wi-member-1',
    'wi-m0-first_name',
    'wi-m0-email',
    'wi-m1-first_name',
    'wi-m1-email',
    'wi-err-team',
    'wi-err-team-name',
    'wi-workshop-am-options',
    'wi-workshop-pm-options',
    'day-select',
    'sound-toggle',
    // Direction C door components
    'rehearsal-chip',
    'door-day-title',
    'result-icon',
    'result-team',
    'result-next-btn',
    'result-refuse-btn',
    'result-walkin-btn',
    'scanner-hint',
    'wi-add-member',
    'wi-m1-remove',
    'wi-m0-card-status',
    'wi-m1-card-status',
    'wi-leader-name',
  ]) {
    assert.ok(checkinHtml.includes(`id="${id}"`), `checkin missing #${id}`);
  }
  for (const day of ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']) {
    assert.ok(checkinHtml.includes(`value="${day}"`), `checkin missing day ${day}`);
  }
  assert.ok(checkinHtml.includes('/assets/js/checkin.js'), 'missing checkin.js');
});

test('checkin page loads no external scripts', () => {
  for (const match of checkinHtml.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    assert.ok(match[1].startsWith('/assets/'), `external script: ${match[1]}`);
  }
});

// --- Wave A security pins (audits M3, M4, M7, L8) ---

test('staff frontends send the x-sw-client header on API calls (audit M3)', () => {
  const adminJs = read('frontend/assets/js/admin.js');
  const checkinJs = read('frontend/assets/js/checkin.js');
  assert.ok(adminJs.includes("'x-sw-client': '1'"), 'admin.js must send x-sw-client');
  assert.ok(checkinJs.includes("'x-sw-client': '1'"), 'checkin.js must send x-sw-client');
});

test('staff pickers render names only — the public list has no role (audit M7)', () => {
  const adminJs = read('frontend/assets/js/admin.js');
  const checkinJs = read('frontend/assets/js/checkin.js');
  assert.equal(adminJs.includes("s.role === 'admin'"), false);
  assert.equal(checkinJs.includes('s.role'), false);
});

test('checkin test hook is loopback-only, no ?test=1 path (audit L8)', () => {
  const checkinJs = read('frontend/assets/js/checkin.js');
  assert.ok(checkinJs.includes("window.location.hostname === 'localhost'"));
  assert.equal(checkinJs.includes('[?&]test=1'), false);
});

test('manage token is stripped from the URL after reading (audit M4)', () => {
  const registrationJs = read('frontend/assets/js/registration.js');
  assert.ok(registrationJs.includes("params.delete('manage')"));
  assert.ok(registrationJs.includes('history.replaceState'));
});

// --- admin page structure ---

test('admin page is noindex with stats, table, and actions', () => {
  assert.ok(adminHtml.includes('<meta name="robots" content="noindex, nofollow">'));
  for (const id of [
    'staff-picker',
    'pin-input',
    'login-btn',
    'admin-required-view',
    'stat-active',
    'stat-cancelled',
    'stats-by-day',
    'stats-workshops',
    'stats-checkins',
    'stats-emails',
    'include-test',
    'export-btn',
    'outbox-btn',
    'outbox-result',
    'purge-btn',
    'att-search',
    'att-day',
    'att-status',
    'attendees-body',
    'att-more',
    'checkins-day',
    'checkins-refresh',
    'checkins-body',
    'checkins-count',
    // Wave B audit log (audit M6)
    'audit-refresh',
    'audit-body',
    'audit-count',
    'stat-teams',
    'teams-refresh',
    'teams-body',
    'teams-count',
    'logout-btn',
    // Direction C admin redesign (Task 5)
    'day-pills',
    'day-note',
    'stat-checkins',
    'stat-emails-failed',
    'stat-teams-sub',
    'teams-count-line',
    'teams-search',
    'att-empty',
  ]) {
    assert.ok(adminHtml.includes(`id="${id}"`), `admin missing #${id}`);
  }
  assert.ok(adminHtml.includes("Journal d'audit"), 'missing audit section heading');
  assert.ok(adminHtml.includes('/assets/js/admin.js'), 'missing admin.js');
  for (const match of adminHtml.matchAll(/<script[^>]+src="([^"]+)"/g)) {
    assert.ok(match[1].startsWith('/assets/'), `external script: ${match[1]}`);
  }
});

// --- headers, robots, sitemap ---

test('vercel.json scopes camera=(self) to /checkin only, after the site-wide rule', () => {
  const entries = vercel.headers;
  const siteWide = entries.findIndex((e) => e.source === '/(.*)');
  const checkin = entries.findIndex((e) => e.source === '/checkin');
  assert.ok(siteWide !== -1, 'site-wide headers entry missing');
  assert.ok(checkin !== -1, '/checkin headers entry missing');
  assert.ok(checkin > siteWide, '/checkin entry must come after the site-wide entry');
  const policy = (entry) =>
    entry.headers.find((h) => h.key === 'Permissions-Policy')?.value ?? '';
  assert.ok(policy(entries[siteWide]).includes('camera=()'), 'site-wide camera=() lost');
  assert.ok(policy(entries[checkin]).includes('camera=(self)'), '/checkin must allow camera');
  assert.ok(!policy(entries[checkin]).includes('camera=()'), '/checkin must not also deny camera');
  const cameraSelf = entries.filter((e) => policy(e).includes('camera=(self)'));
  assert.equal(cameraSelf.length, 1, 'camera=(self) must appear exactly once');
  assert.equal(cameraSelf[0].source, '/checkin');
});

test('robots.txt disallows /checkin and /admin in every block; sitemap excludes them', () => {
  const uiKit = (robots.match(/Disallow: \/ui-kit\//g) ?? []).length;
  assert.ok(uiKit >= 8, 'expected the existing per-agent blocks');
  assert.equal((robots.match(/Disallow: \/checkin/g) ?? []).length, uiKit);
  assert.equal((robots.match(/Disallow: \/admin/g) ?? []).length, uiKit);
  assert.ok(!sitemap.includes('/checkin'), 'sitemap must not list /checkin');
  assert.ok(!sitemap.includes('/admin'), 'sitemap must not list /admin');
});

test('jsQR is vendored locally with its license attribution', () => {
  const path = new URL('../frontend/assets/js/vendor/jsQR.js', import.meta.url);
  assert.ok(existsSync(path), 'vendor/jsQR.js missing');
  const src = readFileSync(path, 'utf8');
  assert.ok(src.includes('Apache License'), 'jsQR license attribution missing');
  assert.ok(src.includes('jsQR'), 'jsQR UMD marker missing');
  assert.ok(src.length > 100000, 'jsQR dist looks truncated');
});

// --- checkin.js helpers ---

function checkinHelpers() {
  return require('../frontend/assets/js/checkin.js');
}

test('extractScanT pulls t from the QR URL and accepts a bare t', () => {
  const { extractScanT } = checkinHelpers();
  assert.equal(
    extractScanT('https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.tok_en-1'),
    'SLW-2027-ABC123.tok_en-1',
  );
  assert.equal(extractScanT('  SLW-2027-ABC123.tok_en-1  '), 'SLW-2027-ABC123.tok_en-1');
  assert.equal(extractScanT('https://example.com/other'), '');
  assert.equal(extractScanT(''), '');
  assert.equal(extractScanT(null), '');
});

test('scanSourceAction: camera ignores foreign QRs, paste renders invalid', () => {
  const { scanSourceAction } = checkinHelpers();
  // Foreign decodes on the camera path: silently ignored (no panel,
  // no beep, no debounce state).
  assert.deepEqual(scanSourceAction('https://example.com/poster', 'camera'), { kind: 'ignore' });
  assert.deepEqual(scanSourceAction('WIFI:S:cafe;;', 'camera'), { kind: 'ignore' });
  assert.deepEqual(scanSourceAction('hello world', 'camera'), { kind: 'ignore' });
  assert.deepEqual(scanSourceAction('', 'camera'), { kind: 'ignore' });
  // t-shaped payloads still go to the API from either source.
  assert.deepEqual(
    scanSourceAction('https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.tok', 'camera'),
    { kind: 'scan', t: 'SLW-2027-ABC123.tok' },
  );
  assert.deepEqual(scanSourceAction('SLW-2027-ABC123.tok', 'camera'), {
    kind: 'scan',
    t: 'SLW-2027-ABC123.tok',
  });
  // The deliberate paste path answers unparseable input with invalid.
  assert.deepEqual(scanSourceAction('hello world', 'paste'), { kind: 'invalid' });
  assert.deepEqual(scanSourceAction('https://example.com/poster'), { kind: 'invalid' });
  assert.deepEqual(scanSourceAction('SLW-2027-ABC123.tok', 'paste'), {
    kind: 'scan',
    t: 'SLW-2027-ABC123.tok',
  });
});

test('scan debounce ignores identical codes for 3s and anything in flight', () => {
  const { shouldAcceptScan } = checkinHelpers();
  const state = { lastT: 'REF.tok', lastAt: 10000, inFlight: false };
  assert.equal(shouldAcceptScan(state, 'REF.tok', 12000), false, 'same code inside 3s');
  assert.equal(shouldAcceptScan(state, 'REF.tok', 13001), true, 'same code after 3s');
  assert.equal(shouldAcceptScan(state, 'OTHER.tok', 12000), true, 'different code');
  assert.equal(shouldAcceptScan({ ...state, inFlight: true }, 'OTHER.tok', 20000), false);
  assert.equal(shouldAcceptScan(state, '', 20000), false, 'empty code');
});

test('formatTime renders HH:MM in event time (UTC)', () => {
  const { formatTime } = checkinHelpers();
  assert.equal(formatTime('2027-04-13T09:05:00.000Z'), '09:05');
  assert.equal(formatTime('2027-04-13T14:30:00.000Z'), '14:30');
  assert.equal(formatTime('not-a-date'), '');
  assert.equal(formatTime(null), '');
});

test('resultView maps every door outcome to tone, title, and re-entry visibility', () => {
  const { resultView } = checkinHelpers();
  const welcome = resultView({
    result: 'welcome',
    attendee: { name: 'Amina El Amrani' },
    days: ['2027-04-13', '2027-04-14'],
    today_workshops: {
      am: { id: 'w-web', title_fr: 'Développement Web' },
      pm: { id: 'w-n8n', title_fr: 'AI Automation — n8n' },
    },
    is_test: false,
  });
  assert.equal(welcome.tone, 'welcome');
  assert.equal(welcome.name, 'Amina El Amrani');
  assert.ok(welcome.lines.join(' ').includes('Développement Web'));
  assert.equal(welcome.showReentry, false);
  assert.equal(welcome.isTest, false);

  const already = resultView({
    result: 'already_in',
    attendee: { name: 'Amina El Amrani' },
    first_entry_at: '2027-04-13T09:05:00.000Z',
    reentries: 2,
    is_test: true,
  });
  assert.equal(already.tone, 'already');
  assert.equal(already.showReentry, true);
  assert.ok(already.lines.join(' ').includes('09:05'));
  assert.ok(already.lines.join(' ').includes('2'));
  assert.equal(already.isTest, true);

  const wrong = resultView({
    result: 'wrong_day',
    attendee: { name: 'Yassir Test' },
    days: ['2027-04-15'],
    is_test: false,
  });
  assert.equal(wrong.tone, 'wrong');
  assert.ok(wrong.lines.join(' ').includes('15 avril'));

  assert.equal(resultView({ result: 'cancelled', attendee: { name: 'S' } }).tone, 'cancelled');
  assert.equal(resultView({ result: 'invalid' }).tone, 'invalid');
  assert.equal(resultView(null).tone, 'invalid');
});

// --- Direction C door: outcome kinds, team lines, actions ---

test('resultView: welcome carries kind, team line, reference and next action', () => {
  const { resultView } = checkinHelpers();
  const leader = resultView({
    result: 'welcome',
    attendee: { name: 'Omar Farouk' },
    reference: 'SLW-2027-ABC123',
    team: { name: 'Code Atlas', is_leader: true },
    days: ['2027-04-16'],
    is_test: false,
  });
  assert.equal(leader.kind, 'welcome');
  assert.equal(leader.teamLine, 'Équipe Code Atlas · chef d’équipe');
  assert.ok(leader.lines.join(' ').includes('Référence SLW-2027-ABC123'), leader.lines.join(' '));
  assert.deepEqual(leader.actions, ['next']);

  const member = resultView({
    result: 'welcome',
    attendee: { name: 'Test Participant' },
    reference: 'SLW-2027-DEF456',
    team: { name: 'Code Atlas', is_leader: false },
    days: ['2027-04-16'],
    is_test: true,
  });
  assert.equal(member.teamLine, 'Équipe Code Atlas · membre');
  assert.equal(member.isTest, true);

  const solo = resultView({
    result: 'welcome',
    attendee: { name: 'Amina El Amrani' },
    reference: 'SLW-2027-GHI789',
    team: null,
    days: ['2027-04-13'],
    is_test: false,
  });
  assert.equal(solo.teamLine, null);
  assert.ok(solo.lines.join(' ').includes('Référence SLW-2027-GHI789'));
});

test('resultView: cancelled shows cancellation date and team (Review Focus 3)', () => {
  const { resultView } = checkinHelpers();
  const view = resultView({
    result: 'cancelled',
    attendee: { name: 'Sara Bennani' },
    reference: 'SLW-2027-DEV003',
    team: { name: 'Code Atlas', is_leader: false },
    cancelled_at: '2027-04-02T10:00:00.000Z',
    is_test: false,
  });
  assert.equal(view.kind, 'cancelled');
  assert.ok(view.lines.join(' ').includes('Annulée le 2 avril 2027'), view.lines.join(' '));
  assert.equal(view.teamLine, 'Équipe Code Atlas · membre');
  assert.deepEqual(view.actions, ['next']);

  // Legacy cancelled rows have no cancelled_at: the date line is
  // omitted, never invented.
  const legacy = resultView({
    result: 'cancelled',
    attendee: { name: 'Sara Bennani' },
    cancelled_at: null,
  });
  assert.ok(!legacy.lines.join(' ').includes('Annulée le'));
});

test('resultView: already_in and wrong_day expose their door actions', () => {
  const { resultView } = checkinHelpers();
  const already = resultView({
    result: 'already_in',
    attendee: { name: 'Omar Farouk' },
    first_entry_at: '2027-04-13T09:05:00.000Z',
    reentries: 1,
    team: { name: 'Code Atlas', is_leader: true },
  });
  assert.equal(already.kind, 'already_in');
  assert.deepEqual(already.actions, ['refuse', 'reentry']);
  assert.equal(already.showReentry, true);
  assert.equal(already.teamLine, 'Équipe Code Atlas · chef d’équipe');

  const wrong = resultView({
    result: 'wrong_day',
    attendee: { name: 'Yassir Test' },
    days: ['2027-04-15'],
    team: null,
  });
  assert.equal(wrong.kind, 'wrong_day');
  assert.deepEqual(wrong.actions, ['close', 'walkin']);
});

test('resultView: loading and invalid kinds', () => {
  const { resultView } = checkinHelpers();
  const loading = resultView({ result: 'loading' });
  assert.equal(loading.kind, 'loading');
  assert.equal(loading.title, 'Vérification…');
  assert.deepEqual(loading.actions, []);
  assert.equal(loading.teamLine, null);

  const invalid = resultView({ result: 'invalid' });
  assert.equal(invalid.kind, 'invalid');
  assert.deepEqual(invalid.actions, ['next']);
});

test('formatDateFr renders a French calendar date in event time', () => {
  const { formatDateFr } = checkinHelpers();
  assert.equal(formatDateFr('2027-04-02T10:00:00.000Z'), '2 avril 2027');
  assert.equal(formatDateFr('2027-04-16T23:59:00.000Z'), '16 avril 2027');
  assert.equal(formatDateFr('not-a-date'), '');
  assert.equal(formatDateFr(null), '');
});

test('walkinResultLines maps every walk-in response combination', () => {
  const { walkinResultLines } = checkinHelpers();
  const ctx = { leaderName: 'Sara Leader', teamSubmitted: true };

  // Team response: one line per person, leader first.
  const team = walkinResultLines(
    {
      result: 'registered',
      reference: 'SLW-2027-LDR001',
      checkin: { result: 'welcome' },
      team: {
        name: 'Code Atlas',
        members: [
          { name: 'Sara Leader', reference: 'SLW-2027-LDR001', status: 'registered', checkin: { result: 'welcome' } },
          {
            name: 'Karim Mate',
            reference: 'SLW-2027-MBR001',
            status: 'already_registered',
            checkin: { result: 'already_in', first_entry_at: '2027-04-16T09:05:00.000Z' },
          },
          { name: 'Lina Mate', reference: 'SLW-2027-MBR002', status: 'registered', checkin: null },
        ],
      },
    },
    ctx,
  );
  assert.deepEqual(
    team.map((l) => [l.name, l.label, l.tone]),
    [
      ['Sara Leader', 'Entré ✓', 'ok'],
      ['Karim Mate', 'Déjà entré à 09:05', 'warn'],
      ['Lina Mate', 'Inscrit — pas d’entrée aujourd’hui', 'warn'],
    ],
  );

  // Solo combinations.
  const solo = (response) => walkinResultLines(response, { leaderName: 'Nadia Cherif', teamSubmitted: false });
  assert.deepEqual(solo({ result: 'registered', checkin: { result: 'welcome' } }).map((l) => l.label), ['Entré ✓']);
  assert.deepEqual(solo({ result: 'registered', checkin: null }).map((l) => l.label), [
    'Inscrit — pas d’entrée aujourd’hui',
  ]);
  assert.deepEqual(solo({ result: 'already_registered', checkin: { result: 'welcome' } }).map((l) => l.label), [
    'Déjà inscrit — entré ✓',
  ]);
  assert.deepEqual(solo({ result: 'already_registered', checkin: { result: 'wrong_day' } }).map((l) => l.label), [
    'Déjà inscrit — pas aujourd’hui',
  ]);
  const cancelled = solo({ result: 'already_registered', checkin: { result: 'cancelled' } });
  assert.deepEqual(cancelled.map((l) => [l.label, l.tone]), [['Inscription annulée', 'bad']]);

  // A duplicate member with no entry today (team submitted for
  // other days) reads as not-today, never as entered.
  const memberNull = walkinResultLines(
    {
      result: 'registered',
      team: {
        name: 'Code Atlas',
        members: [
          { name: 'Sara Leader', reference: 'SLW-2027-LDR001', status: 'registered', checkin: null },
          { name: 'Karim Mate', reference: 'SLW-2027-MBR001', status: 'already_registered', checkin: null },
        ],
      },
    },
    ctx,
  );
  assert.deepEqual(memberNull.map((l) => l.label), [
    'Inscrit — pas d’entrée aujourd’hui',
    'Déjà inscrit — pas aujourd’hui',
  ]);

  // Leader already belongs to a team: no team in the response, and
  // teammates present are admitted via search.
  const leaderDup = walkinResultLines(
    { result: 'already_registered', reference: 'SLW-2027-LDR001', checkin: { result: 'welcome' } },
    ctx,
  );
  assert.equal(leaderDup[0].name, 'Sara Leader');
  assert.equal(leaderDup[0].label, 'Déjà inscrit — équipe existante');
  assert.ok(
    leaderDup.some((l) => l.label.includes('recherche')),
    'leader-duplicate note must point staff at the search',
  );
});

test('walkinMailNote scopes the confirmation promise to people who actually get one', () => {
  const { walkinMailNote } = checkinHelpers();
  const EVERYONE = 'Confirmation et QR code envoyés par e-mail à chaque personne.';
  const SCOPED =
    'Confirmation et QR code envoyés par e-mail aux personnes nouvellement inscrites ou rattachées à l’équipe.';

  // Solo new registration: the one person gets a confirmation.
  assert.equal(
    walkinMailNote({ result: 'registered', reference: 'SLW-2027-X', checkin: { result: 'welcome' } }),
    EVERYONE,
  );
  // Team where everyone is newly registered.
  assert.equal(
    walkinMailNote({
      result: 'registered',
      team: {
        name: 'T',
        members: [
          { name: 'A', status: 'registered', checkin: { result: 'welcome' } },
          { name: 'B', status: 'registered', checkin: null },
        ],
      },
    }),
    EVERYONE,
  );
  // A duplicate member who already belongs to another team gets no
  // door e-mail (the door never sends manage links), so the note
  // must not promise one to "chaque personne".
  assert.equal(
    walkinMailNote({
      result: 'registered',
      team: {
        name: 'T',
        members: [
          { name: 'A', status: 'registered', checkin: { result: 'welcome' } },
          {
            name: 'B',
            status: 'already_registered',
            checkin: { result: 'already_in', first_entry_at: '2027-04-16T09:05:00.000Z' },
          },
        ],
      },
    }),
    SCOPED,
  );
  // Nothing created: no note.
  assert.equal(walkinMailNote({ result: 'already_registered', checkin: { result: 'welcome' } }), null);
  assert.equal(walkinMailNote(null), null);
  assert.equal(walkinMailNote(undefined), null);
});

test('walkinNoEntryTitle names a duplicate leader as already registered', () => {
  const { walkinNoEntryTitle } = checkinHelpers();
  assert.equal(walkinNoEntryTitle({ result: 'registered', checkin: null }), 'Inscription créée');
  assert.equal(walkinNoEntryTitle({ result: 'already_registered', checkin: null }), 'Déjà inscrit');
  // Leader attached as a teamless duplicate: the team was created
  // but the person in front of staff was already registered.
  assert.equal(
    walkinNoEntryTitle({
      result: 'registered',
      checkin: null,
      team: {
        name: 'T',
        members: [
          { name: 'A', status: 'already_registered', checkin: null },
          { name: 'B', status: 'registered', checkin: null },
        ],
      },
    }),
    'Déjà inscrit',
  );
  // New leader + duplicate member: the team was created; the member
  // line carries its own "Déjà inscrit" label.
  assert.equal(
    walkinNoEntryTitle({
      result: 'registered',
      checkin: null,
      team: {
        name: 'T',
        members: [
          { name: 'A', status: 'registered', checkin: null },
          { name: 'B', status: 'already_registered', checkin: null },
        ],
      },
    }),
    'Inscription créée',
  );
});

test('initials and doorDayTitle helpers', () => {
  const { initials, doorDayTitle } = checkinHelpers();
  assert.equal(initials('Amina El Amrani'), 'AE');
  assert.equal(initials('Sara'), 'S');
  assert.equal(initials('  omar   farouk '), 'OF');
  assert.equal(initials(''), '?');
  assert.equal(initials(null), '?');

  assert.equal(doorDayTitle('2027-04-16', '2027-04-13'), 'Jour 4 — vendredi 16 avril');
  assert.equal(doorDayTitle('', '2027-04-14'), 'Jour 2 — mercredi 14 avril');
  assert.equal(doorDayTitle('', '2026-12-16'), 'Contrôle d’entrée');
});

test('loginErrorMessage covers 401, 423 with unlock time, and 429', () => {
  const { loginErrorMessage } = checkinHelpers();
  assert.ok(loginErrorMessage(401, { error: 'invalid_pin' }).includes('PIN incorrect'));
  const locked = loginErrorMessage(423, {
    error: 'locked',
    locked_until: '2027-04-13T09:20:00.000Z',
  });
  assert.ok(locked.includes('09:20'), locked);
  assert.ok(loginErrorMessage(429, { error: 'rate_limited' }).length > 0);
  assert.ok(loginErrorMessage(500, {}).length > 0);
});

test('buildWalkinPayload mirrors the register payload contract', () => {
  const { buildWalkinPayload } = checkinHelpers();
  const payload = buildWalkinPayload({
    first_name: ' Walk ',
    last_name: 'In',
    email: 'WALK@Example.MA',
    phone: '+212600000000',
    city: 'Tanger',
    profile: 'student',
    organization: '',
    days: ['2027-04-14', '2027-04-13'],
    workshop_am: 'w-web',
    workshop_pm: '',
    consent: true,
  });
  assert.equal(payload.first_name, 'Walk');
  assert.equal(payload.email, 'walk@example.ma');
  assert.deepEqual(payload.days, ['2027-04-13', '2027-04-14']);
  assert.equal(payload.workshop_am, 'w-web');
  assert.equal(payload.workshop_pm, null);
  assert.equal(payload.consent, true);
  assert.equal(payload.locale, 'fr');
  assert.ok(!('website' in payload), 'walk-in must not send the honeypot');
});

test('buildWalkinPayload includes the team only with Day 4', () => {
  const { buildWalkinPayload } = checkinHelpers();
  const base = {
    first_name: 'Lead', last_name: 'Er', email: 'lead@example.ma',
    phone: '+212600000000', city: 'Tanger', profile: 'developer',
    organization: '', workshop_am: '', workshop_pm: '', consent: true,
    team: {
      name: ' Door Team ', size: 3,
      members: [
        { first_name: 'Mina', last_name: 'Member', email: 'MINA@example.ma', phone: '+212600000001', city: 'Tanger', profile: 'student', organization: '' },
        { first_name: 'Omar', last_name: 'Third', email: 'omar@example.ma', phone: '+212600000002', city: 'Tanger', profile: 'designer', organization: 'SOLICODE' },
      ],
    },
  };
  const withDay4 = buildWalkinPayload({ ...base, days: ['2027-04-16'] });
  assert.equal(withDay4.team.name, 'Door Team');
  assert.equal(withDay4.team.members.length, 2);
  assert.equal(withDay4.team.members[0].email, 'mina@example.ma');
  assert.equal(withDay4.team.members[1].organization, 'SOLICODE');
  const size2 = buildWalkinPayload({ ...base, days: ['2027-04-16'], team: { ...base.team, size: 2 } });
  assert.equal(size2.team.members.length, 1);
  const noDay4 = buildWalkinPayload({ ...base, days: ['2027-04-13'] });
  assert.ok(!('team' in noDay4), 'no team without Day 4');
});

test('validateWalkin mirrors team codes for Day 4', () => {
  const { validateWalkin } = checkinHelpers();
  const base = {
    first_name: 'Lead', last_name: 'Er', email: 'lead@example.ma',
    phone: '+212600000000', city: 'Tanger', profile: 'developer',
    organization: '', days: ['2027-04-16'], consent: true,
  };
  const noTeam = validateWalkin({ ...base, team: null });
  assert.ok(noTeam.some((e) => e.field === 'team' && e.code === 'team_required'));
  const badName = validateWalkin({ ...base, team: { name: ' x ', size: 2, members: [{ first_name: 'Mina', last_name: 'M', email: 'mina@example.ma', phone: '+212600000001', city: 'Tanger', profile: 'student', organization: '' }] } });
  assert.ok(badName.some((e) => e.field === 'team.name' && e.code === 'team_name_invalid'));
  const dupEmail = validateWalkin({ ...base, team: { name: 'Door Team', size: 2, members: [{ first_name: 'Mina', last_name: 'M', email: 'lead@example.ma', phone: '+212600000001', city: 'Tanger', profile: 'student', organization: '' }] } });
  assert.ok(dupEmail.some((e) => e.field === 'team.members[0].email' && e.code === 'member_email_duplicate'));
  const missingMemberField = validateWalkin({ ...base, team: { name: 'Door Team', size: 2, members: [{ first_name: '', last_name: 'M', email: 'bad', phone: '', city: '', profile: '', organization: '' }] } });
  const codes = Object.fromEntries(missingMemberField.map((e) => [e.field, e.code]));
  assert.equal(codes['team.members[0].first_name'], 'first_name_required');
  assert.equal(codes['team.members[0].email'], 'email_invalid');
  const ok = validateWalkin({ ...base, team: { name: 'Door Team', size: 2, members: [{ first_name: 'Mina', last_name: 'M', email: 'mina@example.ma', phone: '+212600000001', city: 'Tanger', profile: 'student', organization: '' }] } });
  assert.deepEqual(ok, []);
});

test('validateWalkin flags missing fields with server codes', () => {
  const { validateWalkin } = checkinHelpers();
  const errors = validateWalkin({
    first_name: '',
    last_name: 'In',
    email: 'bad',
    phone: '123',
    city: '',
    profile: '',
    days: [],
    consent: false,
  });
  const byField = Object.fromEntries(errors.map((e) => [e.field, e.code]));
  assert.equal(byField.first_name, 'first_name_required');
  assert.equal(byField.email, 'email_invalid');
  assert.equal(byField.phone, 'phone_invalid');
  assert.equal(byField.city, 'city_required');
  assert.equal(byField.profile, 'profile_required');
  assert.equal(byField.days, 'days_required');
  assert.equal(byField.consent, 'consent_required');
});

// --- admin.js helpers ---

function adminHelpers() {
  return require('../frontend/assets/js/admin.js');
}

test('visibleAttendees hides test rows unless the toggle is on', () => {
  const { visibleAttendees } = adminHelpers();
  const rows = [
    { reference: 'A', is_test: false },
    { reference: 'B', is_test: true },
    { reference: 'C', is_test: false },
  ];
  assert.deepEqual(
    visibleAttendees(rows, false).map((r) => r.reference),
    ['A', 'C'],
  );
  assert.equal(visibleAttendees(rows, true).length, 3);
});

test('visibleCheckins hides test entries unless the toggle is on', () => {
  const { visibleCheckins } = adminHelpers();
  const entries = [
    { reference: 'A', is_test: false },
    { reference: 'B', is_test: true },
    { reference: 'C', is_test: false },
  ];
  assert.deepEqual(
    visibleCheckins(entries, false).map((e) => e.reference),
    ['A', 'C'],
  );
  assert.equal(visibleCheckins(entries, true).length, 3);
  assert.deepEqual(visibleCheckins(undefined, false), []);
});

test('outboxSummaryText reports sent, retried, failed, skipped', () => {
  const { outboxSummaryText } = adminHelpers();
  const text = outboxSummaryText({ processed: 6, sent: 3, retried: 1, failed: 1, skipped: 1 });
  assert.ok(text.includes('3'), text);
  assert.ok(text.includes('envoyé'), text);
  assert.ok(text.includes('1'), text);
});

test('announcementErrorMessage maps 400s to file problems, not network', () => {
  const { announcementErrorMessage } = adminHelpers();
  assert.ok(announcementErrorMessage(400, { error: 'csv_too_large' }).includes('volumineux'));
  assert.ok(announcementErrorMessage(400, { error: 'csv_required' }).includes('vide'));
  assert.ok(announcementErrorMessage(400, { error: 'other' }).includes('CSV'));
  assert.ok(announcementErrorMessage(0, {}).includes('réseau'));
  assert.ok(announcementErrorMessage(500, {}).includes('réseau'));
});

test('formatDayList renders short French day labels', () => {
  const { formatDayList } = adminHelpers();
  assert.equal(formatDayList(['2027-04-13', '2027-04-14']), '13, 14 avril');
  assert.equal(formatDayList(['2027-04-16']), '16 avril');
  assert.equal(formatDayList([]), '—');
});

test('statsCards builds the headline numbers', () => {
  const { statsCards } = adminHelpers();
  const cards = statsCards({
    total_active: 42,
    total_cancelled: 3,
    hackathon_teams: 7,
    emails: { pending: 1, sending: 0, sent: 9, failed: 2, skipped: 0 },
  });
  assert.deepEqual(
    cards.map((c) => c.value),
    [42, 3, 7, 2],
  );
  assert.ok(cards[0].label.includes('actif'));
  assert.ok(cards[2].label.toLowerCase().includes('équipe'));
  // Failed-email card: alert styling only when failures exist.
  assert.equal(cards[3].alert, true);
  const calm = statsCards({ total_active: 1, emails: { failed: 0 } });
  assert.equal(calm[3].value, 0);
  assert.equal(calm[3].alert, false);
  // Missing email counters never crash the card row.
  assert.equal(statsCards({})[3].value, 0);
  assert.equal(statsCards(null)[3].alert, false);
});

test('teamsByReference + teamChipFor join attendees to their team', () => {
  const { teamsByReference, teamChipFor } = adminHelpers();
  const teams = [
    {
      id: 't1',
      name: 'Code Atlas',
      leader: { name: 'Sara Leader', reference: 'SLW-2027-L00001', status: 'active' },
      members: [
        { name: 'Sara Leader', reference: 'SLW-2027-L00001', status: 'active', is_leader: true },
        { name: 'Karim Mate', reference: 'SLW-2027-M00002', status: 'active', is_leader: false },
      ],
      active_count: 2,
      below_minimum: false,
    },
  ];
  const byRef = teamsByReference(teams);
  assert.deepEqual(teamChipFor('SLW-2027-L00001', byRef), { label: 'Code Atlas · chef', role: 'leader' });
  assert.deepEqual(teamChipFor('SLW-2027-M00002', byRef), { label: 'Code Atlas', role: 'member' });
  assert.equal(teamChipFor('SLW-2027-UNKNOWN', byRef), null);
  assert.equal(teamChipFor(null, byRef), null);
  assert.equal(teamChipFor('SLW-2027-L00001', null), null);
  assert.deepEqual(teamsByReference(undefined), {});
});

test('team chip stays truthful for a test member when the join uses include_test=1 teams', () => {
  // Review Focus 4: the join source is always the include_test=1
  // teams payload, so a test attendee in a mixed team keeps a true
  // chip even while the include-test toggle hides test rows and the
  // teams section shows the toggle-scoped list.
  const { teamsByReference, teamChipFor, visibleAttendees } = adminHelpers();
  const teamsAll = [
    {
      id: 't-dev',
      name: 'Dev Test Team',
      leader: { name: 'Omar Farouk', reference: 'SLW-2027-DEV005', status: 'active' },
      members: [
        { name: 'Omar Farouk', reference: 'SLW-2027-DEV005', status: 'active', is_leader: true },
        { name: 'Test Participant', reference: 'SLW-2027-DEV004', status: 'active', is_leader: false },
      ],
      active_count: 2,
      below_minimum: false,
    },
  ];
  const byRef = teamsByReference(teamsAll);
  assert.deepEqual(teamChipFor('SLW-2027-DEV004', byRef), { label: 'Dev Test Team', role: 'member' });
  assert.deepEqual(teamChipFor('SLW-2027-DEV005', byRef), { label: 'Dev Test Team · chef', role: 'leader' });
  // Toggle off hides the test row, but the chip map is toggle-independent.
  const rows = [
    { reference: 'SLW-2027-DEV005', is_test: false },
    { reference: 'SLW-2027-DEV004', is_test: true },
  ];
  assert.deepEqual(
    visibleAttendees(rows, false).map((r) => r.reference),
    ['SLW-2027-DEV005'],
  );
  assert.ok(teamChipFor('SLW-2027-DEV004', byRef) !== null);
});

test('dayPillModel scopes the check-ins card and note to the selected day', () => {
  const { dayPillModel } = adminHelpers();
  const stats = {
    total_active: 248,
    hackathon_teams: 9,
    by_day: { '2027-04-13': 200, '2027-04-14': 180, '2027-04-15': 150, '2027-04-16': 30 },
    checkins_by_day: { '2027-04-13': 190, '2027-04-14': 170, '2027-04-15': 0, '2027-04-16': 12 },
  };
  const hackathon = dayPillModel('2027-04-16', stats, stats.checkins_by_day);
  assert.equal(hackathon.checkinsCount, 12);
  assert.ok(hackathon.note.includes('30'), hackathon.note);
  assert.ok(hackathon.note.includes('9'), hackathon.note);
  assert.ok(hackathon.note.toLowerCase().includes('hackathon'), hackathon.note);

  const day1 = dayPillModel('2027-04-13', stats, stats.checkins_by_day);
  assert.equal(day1.checkinsCount, 190);
  assert.ok(day1.note.includes('200'), day1.note);

  const all = dayPillModel('', stats, stats.checkins_by_day);
  assert.equal(all.checkinsCount, 372);
  assert.ok(all.note.includes('248'), all.note);

  // Missing stats degrade to zeroes, never NaN/undefined text.
  const empty = dayPillModel('2027-04-16', null, null);
  assert.equal(empty.checkinsCount, 0);
  assert.ok(!empty.note.includes('undefined'), empty.note);
  assert.ok(!empty.note.includes('NaN'), empty.note);
});

test('belowMinimumCount and teamsCountLine summarize team health', () => {
  const { belowMinimumCount, teamsCountLine } = adminHelpers();
  const teams = [
    { name: 'A', below_minimum: true },
    { name: 'B', below_minimum: false },
    { name: 'C', below_minimum: true },
  ];
  assert.equal(belowMinimumCount(teams), 2);
  assert.equal(belowMinimumCount([]), 0);
  assert.equal(belowMinimumCount(undefined), 0);
  const line = teamsCountLine(teams, false);
  assert.ok(line.includes('3 équipe'), line);
  assert.ok(line.includes('2 sous le minimum'), line);
  assert.ok(line.includes('tests masqués'), line);
  const calm = teamsCountLine([{ name: 'B', below_minimum: false }], true);
  assert.ok(calm.includes('1 équipe'), calm);
  assert.ok(!calm.includes('sous le minimum'), calm);
  assert.ok(calm.includes('tests inclus'), calm);
});

test('dayMiniChips marks the registered event days', () => {
  const { dayMiniChips } = adminHelpers();
  const chips = dayMiniChips(['2027-04-13', '2027-04-16']);
  assert.deepEqual(
    chips.map((c) => [c.label, c.on]),
    [
      ['13', true],
      ['14', false],
      ['15', false],
      ['16', true],
    ],
  );
  assert.deepEqual(
    dayMiniChips([]).map((c) => c.on),
    [false, false, false, false],
  );
  assert.equal(dayMiniChips(undefined).length, 4);
});

test('teamRowModel carries a status chip and member pills data', () => {
  const { teamRowModel } = adminHelpers();
  const below = teamRowModel({
    name: 'Fragile',
    leader: { name: 'L', reference: 'R1', status: 'active' },
    members: [
      { name: 'L', reference: 'R1', status: 'active', is_leader: true },
      { name: 'M', reference: 'R2', status: 'cancelled', is_leader: false },
    ],
    active_count: 1,
    below_minimum: true,
  });
  assert.equal(below.statusChip.tone, 'bad');
  assert.ok(below.statusChip.label.includes('Sous le minimum'), below.statusChip.label);
  assert.equal(below.members.length, 2);
  assert.equal(below.members[1].status, 'cancelled');

  const watch = teamRowModel({
    name: 'Duo',
    leader: { name: 'L', reference: 'R1', status: 'active' },
    members: [
      { name: 'L', reference: 'R1', status: 'active', is_leader: true },
      { name: 'M', reference: 'R2', status: 'active', is_leader: false },
    ],
    active_count: 2,
    below_minimum: false,
  });
  assert.equal(watch.statusChip.tone, 'warn');
  assert.ok(watch.statusChip.label.includes('surveiller'), watch.statusChip.label);

  const full = teamRowModel({
    name: 'Trio',
    leader: { name: 'L', reference: 'R1', status: 'active' },
    members: [
      { name: 'L', reference: 'R1', status: 'active', is_leader: true },
      { name: 'M', reference: 'R2', status: 'active', is_leader: false },
      { name: 'N', reference: 'R3', status: 'active', is_leader: false },
    ],
    active_count: 3,
    below_minimum: false,
  });
  assert.equal(full.statusChip.tone, 'ok');
  assert.ok(full.statusChip.label.includes('Complète'), full.statusChip.label);
});

test('teamRowModel renders leader, members and the below-minimum warning', () => {
  const { teamRowModel } = adminHelpers();
  const full = teamRowModel({
    name: 'Team Alpha',
    leader: { name: 'Leader Test', reference: 'SLW-2027-A00001', status: 'active' },
    members: [
      { name: 'Leader Test', reference: 'SLW-2027-A00001', status: 'active', is_leader: true },
      { name: 'Member1 Test', reference: 'SLW-2027-A00002', status: 'cancelled', is_leader: false },
    ],
    active_count: 1,
    below_minimum: true,
  });
  assert.equal(full.name, 'Team Alpha');
  assert.ok(full.leaderText.includes('Leader Test'));
  assert.ok(full.membersText.includes('Member1 Test'));
  assert.ok(full.membersText.includes('annulé'));
  assert.ok(full.activeText.includes('1'));
  assert.equal(full.warning, true);

  const noLeader = teamRowModel({
    name: 'Team Orphan',
    leader: null,
    members: [{ name: 'Member1 Test', reference: 'SLW-2027-A00003', status: 'active', is_leader: false }],
    active_count: 1,
    below_minimum: true,
  });
  assert.equal(noLeader.leaderText, '—');
  assert.equal(noLeader.warning, true);
});

// --- visual-proof fixes (Task 7 Step 2) ---

test('checkin wrong_day outcome uses the red family, distinct from amber already_in', () => {
  assert.ok(checkinHtml.includes('.kind-wrong_day #result-icon,.kind-wrong_day #result-title{color:#ff9c9c}'), 'wrong_day must use the red family');
  assert.ok(!checkinHtml.includes('#ffb98a'), 'peach wrong_day color must be gone');
  assert.ok(checkinHtml.includes('.kind-already_in #result-icon,.kind-already_in #result-title{color:var(--amber)}'), 'already_in stays amber');
});

test('checkin walk-in consent row is a flex row with the checkbox left of its text', () => {
  assert.ok(checkinHtml.includes('class="choice consent-choice"'), 'walk-in consent label missing consent-choice class');
  assert.ok(checkinHtml.includes('.choice.consent-choice{display:flex'), 'missing consent flex rule');
  assert.ok(checkinHtml.includes('.choice.consent-choice input{flex:0 0 auto;width:22px;height:22px'), 'missing consent checkbox sizing');
});

test('checkin walk-in leader tag is addressable so Day-4 sync can hide it', () => {
  assert.ok(checkinHtml.includes('id="wi-leader-tag"'), 'missing wi-leader-tag id');
});

test('walkinCountText pluralizes door workshop counts', () => {
  const { walkinCountText } = checkinHelpers();
  assert.equal(walkinCountText(1), '1 inscrit');
  assert.equal(walkinCountText(0), '0 inscrits');
  assert.equal(walkinCountText(7), '7 inscrits');
});
