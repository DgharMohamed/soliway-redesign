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
    'stat-teams',
    'teams-refresh',
    'teams-body',
    'teams-count',
    'logout-btn',
  ]) {
    assert.ok(adminHtml.includes(`id="${id}"`), `admin missing #${id}`);
  }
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
  const cards = statsCards({ total_active: 42, total_cancelled: 3, hackathon_teams: 7 });
  assert.deepEqual(
    cards.map((c) => c.value),
    [42, 3, 7],
  );
  assert.ok(cards[0].label.includes('actif'));
  assert.ok(cards[2].label.toLowerCase().includes('équipe'));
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
