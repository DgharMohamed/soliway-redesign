import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { signQrToken, verifyQrToken, hashManageToken } from '../api/_lib/tokens.js';
import { issueSession, SESSION_COOKIE } from '../api/_lib/auth.js';

const QR_SECRET = 'test-qr-secret';
const SESSION_SECRET = 'test-staff-session-secret';
const DAY1 = new Date('2027-04-13T09:00:00Z');
const DAY2 = new Date('2027-04-14T09:00:00Z');
const BEFORE = new Date('2027-04-12T09:00:00Z');

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Web FR', title_en: 'Web EN', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-am-2', slug: 'ai', title_fr: 'IA FR', title_en: 'AI EN', slot: 'am', sort_order: 2 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'sec', title_fr: 'Secu FR', title_en: 'Security EN', slot: 'pm', sort_order: 3 });
  await db.createWorkshop({ id: 'w-pm-2', slug: 'n8n', title_fr: 'n8n FR', title_en: 'n8n EN', slot: 'pm', sort_order: 4 });
}

async function seedStaff(db) {
  const door = await db.createStaff({ id: 'staff-door', name: 'Door Duty', role: 'checkin', pin_hash: 'unused' });
  const boss = await db.createStaff({ id: 'staff-admin', name: 'Organizer', role: 'admin', pin_hash: 'unused' });
  return { door, boss };
}

let refCounter = 0;
async function seedRegistration(db, overrides = {}) {
  const {
    email = 'yassir@example.ma',
    first_name = 'Yassir',
    last_name = 'Test',
    days = ['2027-04-13', '2027-04-14'],
    choices = [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
    status = 'active',
    is_test = false,
  } = overrides;
  const attendee = await db.createAttendee({
    email,
    first_name,
    last_name,
    phone: '+212600000000',
    city: 'Tangier',
    profile: 'developer',
    locale: 'fr',
    consent_version: 'v1-2026-12',
    consent_at: '2027-03-20T10:00:00.000Z',
  });
  refCounter += 1;
  const reference = `SLW-2027-T${String(refCounter).padStart(5, '0')}`;
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference,
    status,
    qr_token_hash: hashManageToken(signQrToken(reference, QR_SECRET)),
    manage_token_hash: 'unused',
    manage_token_expires_at: '2027-04-17T23:59:59Z',
    is_test,
  });
  await db.setRegistrationDays(registration.id, days);
  if (choices.length) await db.setWorkshopChoices(registration.id, choices);
  return { attendee, registration, reference, t: `${reference}.${signQrToken(reference, QR_SECRET)}` };
}

function makeDeps(db, now = DAY1, overrides = {}) {
  return {
    db,
    now: () => new Date(now),
    qrSecret: QR_SECRET,
    staffSessionSecret: SESSION_SECRET,
    registrationOpen: true,
    testModePin: 'test-pin-4242-long',
    resendApiKey: 'test-resend-key',
    emailFrom: 'soli-ways@soli-ways.online',
    fetchImpl: async () =>
      new Response(JSON.stringify({ id: 'email-1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ...overrides,
  };
}

const cookieFor = (staff, now = DAY1) => issueSession(staff, SESSION_SECRET, new Date(now));

const post = (path, body, cookie) =>
  new Request(`http://x${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sw-client': '1',
      ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const get = (path, cookie) =>
  new Request(`http://x${path}`, {
    headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
  });

async function setup(now = DAY1) {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { door, boss } = await seedStaff(db);
  return { db, door, boss, doorCookie: cookieFor(door, now), bossCookie: cookieFor(boss, now) };
}

// --- scan: welcome / already_in / wrong_day / cancelled / invalid ---

test('scan on a booked day: welcome, check-in recorded with staff id', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result, 'welcome');
  assert.deepEqual(body.attendee, { name: 'Yassir Test' });
  assert.equal(body.is_test, false);
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14']);
  assert.equal(body.today_workshops, null); // Day 1: no workshops
  assert.equal(body.first_entry_at, '2027-04-13T09:00:00.000Z');
  assert.equal(body.email, undefined);
  const row = await db.findCheckin(seeded.registration.id, '2027-04-13');
  assert.equal(row.staff_id, 'staff-door');
  assert.equal(row.reentries, 0);
});

test('scan on Day 2: welcome carries today_workshops with titles', async () => {
  const { db, doorCookie } = await setup(DAY2);
  const seeded = await seedRegistration(db);
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db, DAY2));
  const body = await res.json();
  assert.equal(body.result, 'welcome');
  assert.deepEqual(body.today_workshops, {
    am: { id: 'w-am-1', title_fr: 'Web FR', title_en: 'Web EN' },
    pm: { id: 'w-pm-2', title_fr: 'n8n FR', title_en: 'n8n EN' },
  });
});

test('Day 2 welcome with only a morning pick: pm is null', async () => {
  const { db, doorCookie } = await setup(DAY2);
  const seeded = await seedRegistration(db, { choices: [{ workshop_id: 'w-am-2', slot: 'am' }] });
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db, DAY2));
  const body = await res.json();
  assert.equal(body.result, 'welcome');
  assert.deepEqual(body.today_workshops.am, { id: 'w-am-2', title_fr: 'IA FR', title_en: 'AI EN' });
  assert.equal(body.today_workshops.pm, null);
});

test('second scan same day: already_in with first entry time, one row', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const first = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(first.result, 'welcome');
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));
  const body = await res.json();
  assert.equal(body.result, 'already_in');
  assert.equal(body.first_entry_at, first.first_entry_at);
  assert.equal(body.reentries, 0);
  assert.deepEqual(body.attendee, { name: 'Yassir Test' });
  assert.equal(db.tables.checkins.size, 1);
});

test('scan outcomes carry registration_id so the door UI can record re-entries', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const welcome = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(welcome.registration_id, seeded.registration.id);
  const again = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(again.result, 'already_in');
  assert.equal(again.registration_id, seeded.registration.id);
  // The id from the outcome drives the re-entry call end to end.
  const reentry = await handleRequest(
    post('/api/checkin/reentry', { registration_id: again.registration_id }, doorCookie),
    makeDeps(db),
  );
  assert.equal(reentry.status, 200);
  assert.deepEqual(await reentry.json(), { result: 'reentry_recorded', reentries: 1 });
});

test('concurrent double-scan: one welcome, one already_in, no 500', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  // Barrier: both inserts wait until both arrived, so both pass the
  // findCheckin pre-check and the unique index decides — the race path.
  const origInsert = db.insertCheckin.bind(db);
  let arrived = 0;
  let open;
  const both = new Promise((resolve) => { open = resolve; });
  db.insertCheckin = async (c) => {
    arrived += 1;
    if (arrived === 2) open();
    await both;
    return origInsert(c);
  };
  const [r1, r2] = await Promise.all([
    handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db)),
    handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db)),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const results = [(await r1.json()).result, (await r2.json()).result].sort();
  assert.deepEqual(results, ['already_in', 'welcome']);
  assert.equal(db.tables.checkins.size, 1);
});

test('wrong-day scan lists booked days and records nothing', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { days: ['2027-04-14', '2027-04-15'] });
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));
  const body = await res.json();
  assert.equal(body.result, 'wrong_day');
  assert.deepEqual(body.days, ['2027-04-14', '2027-04-15']);
  assert.equal(db.tables.checkins.size, 0);
});

test('scan before the event (outside 13-16 April): wrong_day', async () => {
  const { db, doorCookie } = await setup(BEFORE);
  const seeded = await seedRegistration(db);
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db, BEFORE));
  const body = await res.json();
  assert.equal(body.result, 'wrong_day');
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14']);
});

test('cancelled registration: cancelled outcome wins over day logic', async () => {
  const { db, doorCookie } = await setup();
  // Booked today AND cancelled -> cancelled (not welcome).
  const a = await seedRegistration(db, { status: 'cancelled' });
  const bodyA = await (await handleRequest(post('/api/checkin/scan', { t: a.t }, doorCookie), makeDeps(db))).json();
  assert.equal(bodyA.result, 'cancelled');
  assert.deepEqual(bodyA.attendee, { name: 'Yassir Test' });
  // Not booked today AND cancelled -> cancelled (not wrong_day).
  const b = await seedRegistration(db, { email: 'b@example.ma', status: 'cancelled', days: ['2027-04-16'], choices: [] });
  const bodyB = await (await handleRequest(post('/api/checkin/scan', { t: b.t }, doorCookie), makeDeps(db))).json();
  assert.equal(bodyB.result, 'cancelled');
  assert.equal(db.tables.checkins.size, 0);
});

test('tampered or malformed QR payloads: invalid, no oracle', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const goodToken = signQrToken(seeded.reference, QR_SECRET);
  const cases = [
    `${seeded.reference}.${goodToken.slice(0, -2)}AA`, // tampered token
    `${seeded.reference}.${signQrToken('SLW-2027-OTHER1', QR_SECRET)}`, // token for another reference
    `SLW-2027-UNKNWN.${signQrToken('SLW-2027-UNKNWN', QR_SECRET)}`, // valid signature, unknown reference
    'no-dot-here',
    '.',
    `${seeded.reference}.`,
    `.${goodToken}`,
    '',
    42,
    null,
  ];
  for (const t of cases) {
    const res = await handleRequest(post('/api/checkin/scan', { t }, doorCookie), makeDeps(db));
    assert.equal(res.status, 200, `t=${t}`);
    assert.deepEqual(await res.json(), { result: 'invalid' }, `t=${t}`);
  }
  const missing = await handleRequest(post('/api/checkin/scan', {}, doorCookie), makeDeps(db));
  assert.deepEqual(await missing.json(), { result: 'invalid' });
  assert.equal(db.tables.checkins.size, 0);
});

// --- auth and day override ---

test('unauthenticated check-in endpoints: 401', async () => {
  const { db } = await setup();
  const seeded = await seedRegistration(db);
  for (const req of [
    post('/api/checkin/scan', { t: seeded.t }),
    post('/api/checkin/manual', { registration_id: seeded.registration.id }),
    post('/api/checkin/reentry', { registration_id: seeded.registration.id }),
    post('/api/checkin/walkin', {}),
    get('/api/checkin/search?q=yassir'),
  ]) {
    const res = await handleRequest(req, makeDeps(db));
    assert.equal(res.status, 401);
    assert.equal((await res.json()).error, 'unauthorized');
  }
});

test('admin session satisfies the checkin role', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db);
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, bossCookie), makeDeps(db));
  assert.equal((await res.json()).result, 'welcome');
});

test('?day= override: checkin role 403, admin drills another day, bad day 400', async () => {
  const { db, doorCookie, bossCookie } = await setup();
  const seeded = await seedRegistration(db);

  const forbidden = await handleRequest(
    post('/api/checkin/scan?day=2027-04-14', { t: seeded.t }, doorCookie),
    makeDeps(db),
  );
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error, 'forbidden');

  // Admin rehearses Day 2 while the clock says Day 1.
  const drill = await handleRequest(
    post('/api/checkin/scan?day=2027-04-14', { t: seeded.t }, bossCookie),
    makeDeps(db),
  );
  const drillBody = await drill.json();
  assert.equal(drillBody.result, 'welcome');
  assert.equal(drillBody.today_workshops.am.id, 'w-am-1');
  assert.ok(await db.findCheckin(seeded.registration.id, '2027-04-14'));

  for (const bad of ['2027-04-20', 'garbage', '2027-4-14']) {
    const res = await handleRequest(
      post(`/api/checkin/scan?day=${bad}`, { t: seeded.t }, bossCookie),
      makeDeps(db),
    );
    assert.equal(res.status, 400, `day=${bad}`);
    assert.equal((await res.json()).error, 'invalid_day');
  }
});

test('scan without QR secret configured: 500 server_config', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const res = await handleRequest(
    post('/api/checkin/scan', { t: seeded.t }, doorCookie),
    makeDeps(db, DAY1, { qrSecret: undefined }),
  );
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'server_config');
});

test('scan with malformed JSON: 400 invalid_json', async () => {
  const { db, doorCookie } = await setup();
  const res = await handleRequest(post('/api/checkin/scan', '{not json', doorCookie), makeDeps(db));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_json');
});

// --- re-entry ---

test('re-entry increments the counter on the single check-in row', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));

  const r1 = await handleRequest(
    post('/api/checkin/reentry', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  );
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { result: 'reentry_recorded', reentries: 1 });

  const r2 = await handleRequest(
    post('/api/checkin/reentry', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  );
  assert.deepEqual(await r2.json(), { result: 'reentry_recorded', reentries: 2 });
  assert.equal(db.tables.checkins.size, 1);

  // The counter surfaces on the next scan.
  const scan = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(scan.result, 'already_in');
  assert.equal(scan.reentries, 2);
});

test('re-entry without a check-in today: 409; unknown registration: 404', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const notIn = await handleRequest(
    post('/api/checkin/reentry', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  );
  assert.equal(notIn.status, 409);
  assert.equal((await notIn.json()).error, 'not_checked_in');

  const unknown = await handleRequest(
    post('/api/checkin/reentry', { registration_id: 'no-such-id' }, doorCookie),
    makeDeps(db),
  );
  assert.equal(unknown.status, 404);
  assert.equal((await unknown.json()).error, 'not_found');
});

// --- manual check-in ---

test('manual check-in mirrors scan outcomes without a token', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const res = await handleRequest(
    post('/api/checkin/manual', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  );
  const body = await res.json();
  assert.equal(body.result, 'welcome');
  assert.deepEqual(body.attendee, { name: 'Yassir Test' });

  const again = await (await handleRequest(
    post('/api/checkin/manual', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  )).json();
  assert.equal(again.result, 'already_in');

  const unknown = await handleRequest(
    post('/api/checkin/manual', { registration_id: 'no-such-id' }, doorCookie),
    makeDeps(db),
  );
  assert.equal(unknown.status, 404);
});

test('manual check-in on a cancelled registration: cancelled', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { status: 'cancelled' });
  const body = await (await handleRequest(
    post('/api/checkin/manual', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  )).json();
  assert.equal(body.result, 'cancelled');
  assert.equal(db.tables.checkins.size, 0);
});

// --- search ---

test('search finds by partial name, full name either order, and reference', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  await seedRegistration(db, { email: 'other@example.ma', first_name: 'Sara', last_name: 'Benali' });

  for (const q of ['yass', 'Yassir Test', 'Test Yassir', seeded.reference]) {
    const res = await handleRequest(get(`/api/checkin/search?q=${encodeURIComponent(q)}`, doorCookie), makeDeps(db));
    assert.equal(res.status, 200, `q=${q}`);
    const { results } = await res.json();
    assert.equal(results.length, 1, `q=${q}`);
    assert.equal(results[0].registration_id, seeded.registration.id);
    assert.equal(results[0].reference, seeded.reference);
    assert.equal(results[0].name, 'Yassir Test');
    // Masked at the door (audit H5): first char + domain only.
    assert.equal(results[0].email, 'y•••@example.ma');
    assert.equal(results[0].status, 'active');
    assert.equal(results[0].is_test, false);
    assert.deepEqual(results[0].days, ['2027-04-13', '2027-04-14']);
    assert.equal(results[0].checked_in_today, false);
  }

  // After a scan, checked_in_today flips.
  await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));
  const after = await (await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db))).json();
  assert.equal(after.results[0].checked_in_today, true);
});

test('search: email substrings no longer match at the door (audit H5)', async () => {
  const { db, doorCookie } = await setup();
  await seedRegistration(db);
  for (const q of ['yassir@example', 'example.ma', '@example']) {
    const { results } = await (await handleRequest(
      get(`/api/checkin/search?q=${encodeURIComponent(q)}`, doorCookie),
      makeDeps(db),
    )).json();
    assert.deepEqual(results, [], `q=${q} must not match by email`);
  }
});

test('search: short queries are empty, cancelled registrations are shown', async () => {
  const { db, doorCookie } = await setup();
  await seedRegistration(db, { status: 'cancelled' });
  for (const q of ['', 'y', 'ya', ' ']) {
    const { results } = await (await handleRequest(
      get(`/api/checkin/search?q=${encodeURIComponent(q)}`, doorCookie),
      makeDeps(db),
    )).json();
    assert.deepEqual(results, [], `q=${JSON.stringify(q)}`);
  }
  const noQ = await (await handleRequest(get('/api/checkin/search', doorCookie), makeDeps(db))).json();
  assert.deepEqual(noQ.results, []);

  const { results } = await (await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db))).json();
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'cancelled');
});

test('search caps at 10 results', async () => {
  const { db, doorCookie } = await setup();
  for (let i = 0; i < 12; i += 1) {
    await seedRegistration(db, { email: `person${i}@example.ma`, first_name: `Testperson${i}`, last_name: 'Match' });
  }
  const { results } = await (await handleRequest(get('/api/checkin/search?q=testperson', doorCookie), makeDeps(db))).json();
  assert.equal(results.length, 10);
});

test('search ?day= override is admin-only', async () => {
  const { db, doorCookie } = await setup();
  await seedRegistration(db);
  const res = await handleRequest(get('/api/checkin/search?q=yassir&day=2027-04-14', doorCookie), makeDeps(db));
  assert.equal(res.status, 403);
});

test('search: per-staff rate limit 30/10min, every search audited without the query (audit H5+M6)', async () => {
  const { db, doorCookie } = await setup();
  await seedRegistration(db);
  for (let i = 0; i < 30; i += 1) {
    const res = await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db));
    assert.equal(res.status, 200, `search ${i + 1}`);
  }
  const limited = await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db));
  assert.equal(limited.status, 429);
  assert.deepEqual(await limited.json(), { error: 'rate_limited' });

  const audit = await db.listAuditLog(100);
  const searches = audit.filter((r) => r.action === 'door_search');
  assert.equal(searches.length, 31);
  assert.ok(searches.every((r) => r.staff_name === 'Door Duty'));
  assert.ok(searches.some((r) => r.detail.result_count === 1));
  assert.ok(searches.some((r) => r.detail.rate_limited === true));
  // The query text itself is never persisted.
  assert.ok(!JSON.stringify(audit).includes('yassir'));
});

test('re-entry and walk-in write audit rows with ids only (audit M6)', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db));
  const reentry = await handleRequest(
    post('/api/checkin/reentry', { registration_id: seeded.registration.id }, doorCookie),
    makeDeps(db),
  );
  assert.equal(reentry.status, 200);

  const created = await handleRequest(post('/api/checkin/walkin', walkinBody(), doorCookie), makeDeps(db));
  assert.equal(created.status, 201);
  const duplicate = await handleRequest(post('/api/checkin/walkin', walkinBody(), doorCookie), makeDeps(db));
  assert.equal(duplicate.status, 200);

  const audit = await db.listAuditLog(100);
  const byAction = (action) => audit.filter((r) => r.action === action);
  assert.equal(byAction('reentry').length, 1);
  assert.equal(byAction('reentry')[0].detail.registration_id, seeded.registration.id);
  assert.equal(byAction('reentry')[0].detail.reentries, 1);
  assert.equal(byAction('walkin_create').length, 1);
  assert.equal(byAction('walkin_duplicate').length, 1);
  assert.ok(!JSON.stringify(audit).includes('walkin@example.ma'));
  assert.ok(!JSON.stringify(audit).includes('yassir@example.ma'));
});

// --- walk-in ---

const walkinBody = (overrides = {}) => ({
  first_name: 'Walk',
  last_name: 'In',
  email: 'walkin@example.ma',
  phone: '+212 600 000 001',
  city: 'Tangier',
  profile: 'student',
  organization: '',
  days: ['2027-04-13', '2027-04-14'],
  workshop_am: 'w-am-1',
  workshop_pm: 'w-pm-2',
  consent: true,
  locale: 'fr',
  ...overrides,
});

test('walk-in: registers, checks in for today, enqueues confirmation', async () => {
  const { db, doorCookie } = await setup();
  const res = await handleRequest(post('/api/checkin/walkin', walkinBody(), doorCookie), makeDeps(db));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.match(body.reference, /^SLW-2027-[A-Z2-9]{6}$/);
  assert.equal(verifyQrToken(body.reference, body.qr_token, QR_SECRET), true);
  assert.equal(body.checkin.result, 'welcome');
  assert.deepEqual(body.checkin.attendee, { name: 'Walk In' });

  const reg = await db.findRegistrationByReference(body.reference);
  assert.equal(reg.is_test, false);
  assert.equal(reg.status, 'active');
  const row = await db.findCheckin(reg.id, '2027-04-13');
  assert.equal(row.staff_id, 'staff-door');
  const emails = [...db.tables.email_outbox.values()];
  assert.equal(emails.filter((e) => e.kind === 'confirmation' && e.registration_id === reg.id).length, 1);
});

test('walk-in for a later day only: registered, checkin null', async () => {
  const { db, doorCookie } = await setup();
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ days: ['2027-04-15'], workshop_am: null, workshop_pm: null }), doorCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.equal(body.checkin, null);
  assert.equal(db.tables.checkins.size, 0);
});

test('walk-in with an already-registered email: already_registered + check-in outcome', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ email: 'yassir@example.ma' }), doorCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result, 'already_registered');
  assert.equal(body.reference, seeded.reference);
  assert.equal(body.checkin.result, 'welcome');
  // No second registration, and the attendee row was not overwritten.
  assert.equal((await db.findRegistrationsByAttendeeId(seeded.attendee.id)).length, 1);
  assert.equal((await db.findAttendeeById(seeded.attendee.id)).first_name, 'Yassir');
});

test('walk-in duplicate whose booking excludes today: wrong_day outcome', async () => {
  const { db, doorCookie } = await setup();
  await seedRegistration(db, { days: ['2027-04-16'], choices: [] });
  const body = await (await handleRequest(
    post('/api/checkin/walkin', walkinBody({ email: 'yassir@example.ma', days: ['2027-04-13'], workshop_am: null, workshop_pm: null }), doorCookie),
    makeDeps(db),
  )).json();
  assert.equal(body.result, 'already_registered');
  assert.equal(body.checkin.result, 'wrong_day');
  assert.deepEqual(body.checkin.days, ['2027-04-16']);
});

test('walk-in after a cancelled registration: fresh registration, old QR stays cancelled', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { status: 'cancelled' });
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ email: 'yassir@example.ma' }), doorCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.notEqual(body.reference, seeded.reference);
  assert.equal(body.checkin.result, 'welcome');
  const oldScan = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(oldScan.result, 'cancelled');
});

test('walk-in validation: consent and phone enforced, gate and honeypot bypassed', async () => {
  const { db, doorCookie } = await setup();

  const noConsent = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ consent: false }), doorCookie),
    makeDeps(db),
  );
  assert.equal(noConsent.status, 422);
  assert.ok((await noConsent.json()).errors.some((e) => e.code === 'consent_required'));

  const noPhone = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ phone: '' }), doorCookie),
    makeDeps(db),
  );
  assert.equal(noPhone.status, 422);

  // Public gate closed + honeypot filled: staff walk-in still succeeds.
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ website: 'autofilled-junk' }), doorCookie),
    makeDeps(db, DAY1, { registrationOpen: false, testModePin: undefined }),
  );
  assert.equal(res.status, 201);
});

// --- door robustness: welcome un-failable, is_test surfaced ---

test('workshop lookup failure degrades to null titles, welcome still recorded', async () => {
  const { db, doorCookie } = await setup(DAY2);
  const seeded = await seedRegistration(db);
  db.listWorkshopChoices = async () => {
    throw new Error('workshop lookup down');
  };
  const res = await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db, DAY2));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result, 'welcome');
  assert.equal(body.today_workshops, null);
  const row = await db.findCheckin(seeded.registration.id, '2027-04-14');
  assert.equal(row.staff_id, 'staff-door');
  assert.equal(db.tables.checkins.size, 1);
});

test('test registration: is_test true on scan outcomes and search', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { is_test: true });

  const welcome = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(welcome.result, 'welcome');
  assert.equal(welcome.is_test, true);

  const again = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(again.result, 'already_in');
  assert.equal(again.is_test, true);

  const { results } = await (await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db))).json();
  assert.equal(results.length, 1);
  assert.equal(results[0].is_test, true);
});

test('test registration: is_test true on wrong_day and cancelled outcomes', async () => {
  const { db, doorCookie } = await setup();
  const wrongDay = await seedRegistration(db, { is_test: true, days: ['2027-04-16'], choices: [] });
  const wrongBody = await (await handleRequest(post('/api/checkin/scan', { t: wrongDay.t }, doorCookie), makeDeps(db))).json();
  assert.equal(wrongBody.result, 'wrong_day');
  assert.equal(wrongBody.is_test, true);

  const cancelled = await seedRegistration(db, { email: 'c@example.ma', is_test: true, status: 'cancelled' });
  const cancelledBody = await (await handleRequest(post('/api/checkin/scan', { t: cancelled.t }, doorCookie), makeDeps(db))).json();
  assert.equal(cancelledBody.result, 'cancelled');
  assert.equal(cancelledBody.is_test, true);
});

// --- door outcomes carry reference + team (UI redesign Task 1) ---

async function seedTeamRegistration(db, { isLeader = true, ...overrides } = {}) {
  const seeded = await seedRegistration(db, {
    days: ['2027-04-13', '2027-04-16'],
    choices: [],
    ...overrides,
  });
  const team = await db.createTeam({
    name: 'Code Atlas',
    leader_registration_id: seeded.registration.id,
  });
  await db.updateRegistration(seeded.registration.id, {
    team_id: team.id,
    is_team_leader: isLeader,
  });
  return { ...seeded, team };
}

test('team leader scan: welcome carries reference and team with is_leader true', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedTeamRegistration(db);
  const body = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(body.result, 'welcome');
  assert.equal(body.reference, seeded.reference);
  assert.deepEqual(body.team, { name: 'Code Atlas', is_leader: true });
});

test('team member scan: welcome and already_in carry team with is_leader false', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedTeamRegistration(db, { isLeader: false, email: 'member@example.ma' });
  const welcome = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(welcome.result, 'welcome');
  assert.equal(welcome.reference, seeded.reference);
  assert.deepEqual(welcome.team, { name: 'Code Atlas', is_leader: false });

  const again = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(again.result, 'already_in');
  assert.equal(again.reference, seeded.reference);
  assert.deepEqual(again.team, { name: 'Code Atlas', is_leader: false });
});

test('team-less scan: welcome and wrong_day carry reference with team null', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db);
  const welcome = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(welcome.result, 'welcome');
  assert.equal(welcome.reference, seeded.reference);
  assert.equal(welcome.team, null);

  const other = await seedRegistration(db, { email: 'other@example.ma', days: ['2027-04-16'], choices: [] });
  const wrongDay = await (await handleRequest(post('/api/checkin/scan', { t: other.t }, doorCookie), makeDeps(db))).json();
  assert.equal(wrongDay.result, 'wrong_day');
  assert.equal(wrongDay.reference, other.reference);
  assert.equal(wrongDay.team, null);
});

test('cancelled team registration: cancelled outcome carries team and stored cancelled_at', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedTeamRegistration(db, { status: 'cancelled' });
  await db.updateRegistration(seeded.registration.id, { cancelled_at: '2027-04-10T08:30:00.000Z' });
  const body = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(body.result, 'cancelled');
  assert.equal(body.reference, seeded.reference);
  assert.deepEqual(body.team, { name: 'Code Atlas', is_leader: true });
  assert.equal(body.cancelled_at, '2027-04-10T08:30:00.000Z');
});

test('legacy cancelled registration without cancelled_at: outcome reports null', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { status: 'cancelled' });
  const body = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(body.result, 'cancelled');
  assert.equal(body.cancelled_at, null);
  assert.equal(body.team, null);
});

test('team lookup failure degrades to team null, welcome still recorded', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedTeamRegistration(db);
  const brokenDb = {
    ...db,
    findTeamById: async () => {
      throw new Error('team lookup down');
    },
  };
  const body = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(brokenDb))).json();
  assert.equal(body.result, 'welcome');
  assert.equal(body.team, null);
  assert.ok(await db.findCheckin(seeded.registration.id, '2027-04-13'));
});

test('search: team member result carries team; team-less result carries null', async () => {
  const { db, doorCookie } = await setup();
  await seedTeamRegistration(db, {
    isLeader: false,
    email: 'membre@example.ma',
    first_name: 'Membre',
    last_name: 'Atlas',
  });
  await seedRegistration(db);

  const memberSearch = await (await handleRequest(get('/api/checkin/search?q=membre', doorCookie), makeDeps(db))).json();
  assert.equal(memberSearch.results.length, 1);
  assert.deepEqual(memberSearch.results[0].team, { name: 'Code Atlas', is_leader: false });

  const soloSearch = await (await handleRequest(get('/api/checkin/search?q=yassir', doorCookie), makeDeps(db))).json();
  assert.equal(soloSearch.results.length, 1);
  assert.equal(soloSearch.results[0].team, null);
});

test('walk-in: is_test false on registered, true when duplicate is a test registration', async () => {
  const { db, doorCookie } = await setup();
  const fresh = await (await handleRequest(post('/api/checkin/walkin', walkinBody(), doorCookie), makeDeps(db))).json();
  assert.equal(fresh.result, 'registered');
  assert.equal(fresh.is_test, false);
  assert.equal(fresh.checkin.is_test, false);

  await seedRegistration(db, { is_test: true });
  const dup = await (await handleRequest(
    post('/api/checkin/walkin', walkinBody({ email: 'yassir@example.ma' }), doorCookie),
    makeDeps(db),
  )).json();
  assert.equal(dup.result, 'already_registered');
  assert.equal(dup.is_test, true);
  assert.equal(dup.checkin.is_test, true);
});

test('walk-in during the closed period is test data (purged before opening)', async () => {
  const { db, doorCookie } = await setup();
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody(), doorCookie),
    makeDeps(db, DAY1, { registrationOpen: false }),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.equal(body.is_test, true);
  const stored = await db.findRegistrationByReference(body.reference);
  assert.equal(stored.is_test, true);
});

// --- walk-in hackathon teams (spec 2026-12-16) ---

const DAY4 = new Date('2027-04-16T09:00:00Z');

const teamWalkinBody = (overrides = {}) => walkinBody({
  days: ['2027-04-16'],
  workshop_am: null,
  workshop_pm: null,
  team: {
    name: 'Door Team',
    members: [
      {
        first_name: 'Mina',
        last_name: 'Member',
        email: 'mina@example.ma',
        phone: '+212 600 000 002',
        city: 'Tangier',
        profile: 'developer',
        organization: '',
      },
    ],
  },
  ...overrides,
});

test('walk-in team of 2: team + members created, outcomes, both checked in', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const res = await handleRequest(post('/api/checkin/walkin', teamWalkinBody(), doorCookie), makeDeps(db, DAY4));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.equal(body.team.name, 'Door Team');
  assert.equal(body.team.members.length, 2);
  assert.equal(body.team.members[0].status, 'registered');
  assert.equal(body.team.members[0].reference, body.reference);
  assert.equal(body.team.members[0].checkin.result, 'welcome');
  assert.equal(body.team.members[1].name, 'Mina Member');
  assert.equal(body.team.members[1].status, 'registered');
  assert.match(body.team.members[1].reference, /^SLW-2027-[A-Z2-9]{6}$/);
  assert.equal(body.team.members[1].checkin.result, 'welcome');
  assert.equal(body.checkin.result, 'welcome');

  const teams = await db.listTeams();
  assert.equal(teams.length, 1);
  const leader = await db.findRegistrationByReference(body.reference);
  assert.equal(leader.team_id, teams[0].id);
  assert.equal(leader.is_team_leader, true);
  const member = await db.findRegistrationByReference(body.team.members[1].reference);
  assert.equal(member.team_id, teams[0].id);
  assert.equal(member.is_team_leader, false);
  assert.deepEqual(await db.listRegistrationDays(member.id), ['2027-04-16']);
  assert.ok(await db.findCheckin(leader.id, '2027-04-16'));
  assert.ok(await db.findCheckin(member.id, '2027-04-16'));
  const emails = [...db.tables.email_outbox.values()];
  assert.equal(emails.filter((e) => e.kind === 'confirmation').length, 2);
});

test('walk-in Day 4 without a team: 422 team_required, nothing created', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const res = await handleRequest(
    post('/api/checkin/walkin', walkinBody({ days: ['2027-04-16'], workshop_am: null, workshop_pm: null }), doorCookie),
    makeDeps(db, DAY4),
  );
  assert.equal(res.status, 422);
  assert.ok((await res.json()).errors.some((e) => e.field === 'team' && e.code === 'team_required'));
  assert.equal(db.tables.registrations.size, 0);
  assert.equal((await db.listTeams()).length, 0);
});

test('walk-in team with a duplicate member: already_registered outcome, no duplicate row', async () => {
  const { db, doorCookie } = await setup(DAY4);
  // Seeded WITHOUT Day 4: at the door the duplicate member attaches to
  // the team (staff-authenticated), gains Day 4, and is admitted.
  const seeded = await seedRegistration(db, { email: 'mina@example.ma', days: ['2027-04-13'], choices: [] });
  const res = await handleRequest(post('/api/checkin/walkin', teamWalkinBody(), doorCookie), makeDeps(db, DAY4));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.team.members[1].status, 'already_registered');
  assert.equal(body.team.members[1].reference, seeded.reference);
  assert.equal(body.team.members[1].checkin.result, 'welcome');
  assert.equal((await db.findRegistrationsByAttendeeId(seeded.attendee.id)).length, 1);
  const member = await db.findRegistrationById(seeded.registration.id);
  const teams = await db.listTeams();
  assert.equal(teams.length, 1);
  assert.equal(member.team_id, teams[0].id);
  assert.equal(member.is_team_leader, false);
  assert.deepEqual(await db.listRegistrationDays(member.id), ['2027-04-13', '2027-04-16']);
  assert.ok(await db.findCheckin(member.id, '2027-04-16'));
  const emails = [...db.tables.email_outbox.values()];
  // Leader + attached member each get a confirmation (team line);
  // no manage-link email at the door.
  assert.equal(emails.filter((e) => e.kind === 'confirmation').length, 2);
  assert.equal(emails.filter((e) => e.kind === 'manage_link').length, 0);
});

test('walk-in team duplicate member already in another team: link untouched', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const seeded = await seedRegistration(db, { email: 'mina@example.ma', days: ['2027-04-16'], choices: [] });
  const otherTeam = await db.createTeam({ name: 'Other Team', leader_registration_id: seeded.registration.id });
  await db.updateRegistration(seeded.registration.id, { team_id: otherTeam.id, is_team_leader: true });
  const res = await handleRequest(post('/api/checkin/walkin', teamWalkinBody(), doorCookie), makeDeps(db, DAY4));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.team.members[1].status, 'already_registered');
  assert.equal(body.team.members[1].checkin.result, 'welcome');
  const member = await db.findRegistrationById(seeded.registration.id);
  assert.equal(member.team_id, otherTeam.id);
  assert.equal(member.is_team_leader, true);
});

test('walk-in team whose leader is already registered (teamless): team attaches, Day 4 added', async () => {
  const { db, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { email: 'walkin@example.ma', days: ['2027-04-13'], choices: [] });
  const res = await handleRequest(
    post('/api/checkin/walkin', teamWalkinBody({ days: ['2027-04-13', '2027-04-16'] }), doorCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.result, 'registered');
  assert.equal(body.reference, seeded.reference);
  assert.equal(body.team.members[0].status, 'already_registered');
  assert.equal(body.team.members[0].checkin.result, 'welcome');
  assert.equal(body.team.members[1].status, 'registered');
  const leader = await db.findRegistrationById(seeded.registration.id);
  assert.ok(leader.team_id);
  assert.equal(leader.is_team_leader, true);
  assert.deepEqual(await db.listRegistrationDays(leader.id), ['2027-04-13', '2027-04-16']);
  const teams = await db.listTeams();
  assert.equal(teams.length, 1);
  assert.equal(teams[0].leader_registration_id, leader.id);
});

test('walk-in team attach: submitted Day-2 choices replace the leader prior choices', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const seeded = await seedRegistration(db, {
    email: 'walkin@example.ma',
    days: ['2027-04-13', '2027-04-14'],
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
  });
  const res = await handleRequest(
    post(
      '/api/checkin/walkin',
      teamWalkinBody({ days: ['2027-04-14', '2027-04-16'], workshop_am: 'w-am-2', workshop_pm: 'w-pm-1' }),
      doorCookie,
    ),
    makeDeps(db, DAY4),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.team.members[0].status, 'already_registered');
  const leaderChoices = (await db.listWorkshopChoices(seeded.registration.id))
    .map((c) => `${c.slot}:${c.workshop_id}`)
    .sort();
  assert.deepEqual(leaderChoices, ['am:w-am-2', 'pm:w-pm-1']);
  const member = await db.findRegistrationByReference(body.team.members[1].reference);
  const memberChoices = (await db.listWorkshopChoices(member.id))
    .map((c) => `${c.slot}:${c.workshop_id}`)
    .sort();
  assert.deepEqual(memberChoices, ['am:w-am-2', 'pm:w-pm-1']);
});

test('walk-in team attach: without Day 2 submitted the leader keeps prior choices', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const seeded = await seedRegistration(db, {
    email: 'walkin@example.ma',
    days: ['2027-04-13', '2027-04-14'],
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
  });
  const res = await handleRequest(
    post(
      '/api/checkin/walkin',
      teamWalkinBody({ days: ['2027-04-13', '2027-04-16'], workshop_am: null, workshop_pm: null }),
      doorCookie,
    ),
    makeDeps(db, DAY4),
  );
  assert.equal(res.status, 201);
  const leaderChoices = (await db.listWorkshopChoices(seeded.registration.id))
    .map((c) => `${c.slot}:${c.workshop_id}`)
    .sort();
  assert.deepEqual(leaderChoices, ['am:w-am-1', 'pm:w-pm-2']);
});

test('walk-in team attach failure rolls back leader choices and member link', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const leader = await seedRegistration(db, {
    email: 'walkin@example.ma',
    days: ['2027-04-13', '2027-04-14'],
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
  });
  const mina = await seedRegistration(db, { email: 'mina@example.ma', days: ['2027-04-13'], choices: [] });
  // Omar (second member) is the first createRegistration call: leader
  // and Mina are duplicates. Fail it after both attaches happened.
  const failingDb = {
    ...db,
    createRegistration: async () => {
      throw new Error('db exploded on member 2');
    },
  };
  const body = teamWalkinBody({
    days: ['2027-04-14', '2027-04-16'],
    workshop_am: 'w-am-2',
    workshop_pm: 'w-pm-1',
    team: {
      name: 'Door Team',
      members: [
        {
          first_name: 'Mina', last_name: 'Member', email: 'mina@example.ma',
          phone: '+212 600 000 002', city: 'Tangier', profile: 'developer', organization: '',
        },
        {
          first_name: 'Omar', last_name: 'Haddad', email: 'omar@example.ma',
          phone: '+212 600 000 003', city: 'Tangier', profile: 'student', organization: '',
        },
      ],
    },
  });
  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(post('/api/checkin/walkin', body, doorCookie), makeDeps(failingDb, DAY4));
  } finally {
    console.error = originalError;
  }
  assert.equal(res.status, 500);
  assert.equal((await db.listTeams()).length, 0);
  const leaderAfter = await db.findRegistrationById(leader.registration.id);
  assert.equal(leaderAfter.team_id ?? null, null);
  assert.equal(leaderAfter.is_team_leader, false);
  assert.deepEqual(await db.listRegistrationDays(leaderAfter.id), ['2027-04-13', '2027-04-14']);
  const leaderChoices = (await db.listWorkshopChoices(leaderAfter.id))
    .map((c) => `${c.slot}:${c.workshop_id}`)
    .sort();
  assert.deepEqual(leaderChoices, ['am:w-am-1', 'pm:w-pm-2']);
  const minaAfter = await db.findRegistrationById(mina.registration.id);
  assert.equal(minaAfter.team_id ?? null, null);
  assert.deepEqual(await db.listRegistrationDays(minaAfter.id), ['2027-04-13']);
  assert.equal(await db.findAttendeeByEmail('omar@example.ma'), null);
});

test('walk-in team whose leader already has a team: already_registered, nothing created', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const seeded = await seedRegistration(db, { email: 'walkin@example.ma', days: ['2027-04-16'], choices: [] });
  const existingTeam = await db.createTeam({ name: 'Old Team', leader_registration_id: seeded.registration.id });
  await db.updateRegistration(seeded.registration.id, { team_id: existingTeam.id, is_team_leader: true });
  const res = await handleRequest(post('/api/checkin/walkin', teamWalkinBody(), doorCookie), makeDeps(db, DAY4));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.result, 'already_registered');
  assert.equal(body.reference, seeded.reference);
  assert.equal(body.checkin.result, 'welcome');
  assert.equal((await db.listTeams()).length, 1);
  assert.equal(await db.findAttendeeByEmail('mina@example.ma'), null);
});

test('walk-in team during the closed period: every member is test data', async () => {
  const { db, doorCookie } = await setup(DAY4);
  const res = await handleRequest(
    post('/api/checkin/walkin', teamWalkinBody(), doorCookie),
    makeDeps(db, DAY4, { registrationOpen: false }),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.is_test, true);
  const member = await db.findRegistrationByReference(body.team.members[1].reference);
  assert.equal(member.is_test, true);
});
