import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { signQrToken, hashManageToken } from '../api/_lib/tokens.js';
import { issueSession, SESSION_COOKIE } from '../api/_lib/auth.js';
import { processOutbox } from '../api/_lib/email.js';
import { buildRegistrationsCsv } from '../api/_lib/csv.js';

const QR_SECRET = 'test-qr-secret';
const SESSION_SECRET = 'test-staff-session-secret';
const CRON_SECRET = 'test-cron-secret';
const NOW = new Date('2027-04-13T09:00:00Z');
const CSV_HEADER =
  'reference,first_name,last_name,email,phone,city,profile,organization,locale,status,is_test,days,workshop_am,workshop_pm,consent_at,created_at,checked_in_days,team_name,team_role';

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Web FR', title_en: 'Web EN', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-am-2', slug: 'ai', title_fr: 'IA FR', title_en: 'AI EN', slot: 'am', sort_order: 2 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'security', title_fr: 'Secu FR', title_en: 'Security EN', slot: 'pm', sort_order: 3 });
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
    phone = '+212600000000',
    city = 'Tangier',
    profile = 'developer',
    organization = 'Aurasoli',
    locale = 'fr',
    days = ['2027-04-13', '2027-04-14'],
    choices = [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
    status = 'active',
    is_test = false,
    checkins = [],
  } = overrides;
  const attendee = await db.createAttendee({
    email,
    first_name,
    last_name,
    phone,
    city,
    profile,
    organization,
    locale,
    consent_version: 'v1-2026-12',
    consent_at: '2027-03-20T10:00:00.000Z',
  });
  refCounter += 1;
  const reference = `SLW-2027-A${String(refCounter).padStart(5, '0')}`;
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference,
    status,
    qr_token_hash: hashManageToken(signQrToken(reference, QR_SECRET)),
    manage_token_hash: `manage-hash-${refCounter}`,
    manage_token_expires_at: '2027-04-17T23:59:59Z',
    is_test,
  });
  await db.setRegistrationDays(registration.id, days);
  if (choices.length) await db.setWorkshopChoices(registration.id, choices);
  for (const day of checkins) {
    await db.insertCheckin({
      registration_id: registration.id,
      day,
      checked_in_at: `${day}T09:05:00.000Z`,
      staff_id: 'staff-door',
    });
  }
  return { attendee, registration, reference, t: `${reference}.${signQrToken(reference, QR_SECRET)}` };
}

function okResendFetch(calls = []) {
  return async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ id: 'email-1' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

function makeDeps(db, overrides = {}) {
  return {
    db,
    now: () => new Date(NOW),
    qrSecret: QR_SECRET,
    staffSessionSecret: SESSION_SECRET,
    registrationOpen: true,
    testModePin: 'test-pin-4242-long',
    resendApiKey: 'test-resend-key',
    emailFrom: 'soli-ways@soli-ways.online',
    cronSecret: CRON_SECRET,
    backupEmail: 'backup@example.ma',
    supabaseUrl: 'https://example.supabase.co',
    supabaseServiceKey: 'service-role-key',
    fetchImpl: okResendFetch(),
    ...overrides,
  };
}

const cookieFor = (staff) => issueSession(staff, SESSION_SECRET, new Date(NOW));

const get = (path, cookie, headers = {}) =>
  new Request(`http://x${path}`, {
    headers: {
      ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}),
      ...headers,
    },
  });

const post = (path, body = {}, cookie) =>
  new Request(`http://x${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-sw-client': '1',
      ...(cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function setup() {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { door, boss } = await seedStaff(db);
  return { db, door, boss, doorCookie: cookieFor(door), bossCookie: cookieFor(boss) };
}

async function seedStatsData(db) {
  const a = await seedRegistration(db, { checkins: ['2027-04-13'] });
  const b = await seedRegistration(db, {
    email: 'b@example.ma',
    first_name: 'Badr',
    days: ['2027-04-14', '2027-04-15'],
    choices: [
      { workshop_id: 'w-am-2', slot: 'am' },
      { workshop_id: 'w-pm-1', slot: 'pm' },
    ],
    checkins: ['2027-04-14'],
  });
  const c = await seedRegistration(db, {
    email: 'c@example.ma',
    first_name: 'Cancelled',
    status: 'cancelled',
    days: ['2027-04-13', '2027-04-16'],
    choices: [{ workshop_id: 'w-am-1', slot: 'am' }],
    checkins: ['2027-04-13'],
  });
  const d = await seedRegistration(db, {
    email: 'test@example.ma',
    first_name: 'Team',
    is_test: true,
    checkins: ['2027-04-13'],
  });
  const e = await seedRegistration(db, {
    email: 'hostile@example.ma',
    first_name: 'Amina, "QA"',
    last_name: 'Line\nBreak',
    organization: 'Org, Inc',
    days: ['2027-04-16'],
    choices: [],
  });
  await db.enqueueEmail({ kind: 'confirmation', to_email: a.attendee.email, registration_id: a.registration.id });
  const sent = await db.enqueueEmail({ kind: 'confirmation', to_email: b.attendee.email, registration_id: b.registration.id });
  await db.markEmail(sent.id, { status: 'sent', sent_at: NOW.toISOString() });
  const failed = await db.enqueueEmail({ kind: 'confirmation', to_email: c.attendee.email, registration_id: c.registration.id });
  await db.markEmail(failed.id, { status: 'failed', attempts: 5 });
  const skipped = await db.enqueueEmail({ kind: 'manage_link', to_email: b.attendee.email, registration_id: b.registration.id });
  await db.markEmail(skipped.id, { status: 'skipped' });
  await db.enqueueEmail({ kind: 'confirmation', to_email: d.attendee.email, registration_id: d.registration.id });
  return { a, b, c, d, e };
}

// --- auth ---

test('admin endpoints: checkin role gets 403, anonymous 401, missing db 500', async () => {
  const { db, doorCookie, bossCookie } = await setup();
  const forbidden = await handleRequest(get('/api/admin/stats', doorCookie), makeDeps(db));
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: 'forbidden' });

  const anonymous = await handleRequest(get('/api/admin/stats'), makeDeps(db));
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { error: 'unauthorized' });

  const noDb = await handleRequest(get('/api/admin/stats', bossCookie), makeDeps(db, { db: null }));
  assert.equal(noDb.status, 500);
  assert.deepEqual(await noDb.json(), { error: 'server_config' });
});

// --- stats ---

test('stats exclude test rows by default and include them with include_test=1', async () => {
  const { db, bossCookie } = await setup();
  await seedStatsData(db);

  const res = await handleRequest(get('/api/admin/stats', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.include_test, false);
  assert.equal(body.total_active, 3);
  assert.equal(body.total_cancelled, 1);
  assert.deepEqual(body.by_day, {
    '2027-04-13': 1,
    '2027-04-14': 2,
    '2027-04-15': 1,
    '2027-04-16': 1,
  });
  assert.deepEqual(body.checkins_by_day, {
    '2027-04-13': 2,
    '2027-04-14': 1,
    '2027-04-15': 0,
    '2027-04-16': 0,
  });
  assert.deepEqual(body.emails, { pending: 1, sending: 0, sent: 1, failed: 1, skipped: 1 });
  assert.deepEqual(
    body.workshops.map((w) => [w.slug, w.count]),
    [['web', 1], ['ai', 1], ['security', 1], ['n8n', 1]],
  );

  const withTest = await (await handleRequest(get('/api/admin/stats?include_test=1', bossCookie), makeDeps(db))).json();
  assert.equal(withTest.include_test, true);
  assert.equal(withTest.total_active, 4);
  assert.equal(withTest.by_day['2027-04-13'], 2);
  assert.equal(withTest.checkins_by_day['2027-04-13'], 3);
  assert.equal(withTest.emails.pending, 2);
  assert.equal(withTest.workshops.find((w) => w.slug === 'web').count, 2);
  assert.equal(withTest.workshops.find((w) => w.slug === 'n8n').count, 2);
});

// --- attendees ---

test('attendees: search, day/status filters, pagination, checked-in days', async () => {
  const { db, bossCookie } = await setup();
  const { a, b, c, d } = await seedStatsData(db);

  const searched = await (await handleRequest(get('/api/admin/attendees?q=amina', bossCookie), makeDeps(db))).json();
  assert.equal(searched.total, 1);
  assert.equal(searched.attendees[0].email, 'hostile@example.ma');
  assert.deepEqual(searched.attendees[0].workshops, { am: null, pm: null });

  const day2 = await (await handleRequest(get('/api/admin/attendees?day=2027-04-14', bossCookie), makeDeps(db))).json();
  assert.equal(day2.total, 3);
  assert.deepEqual(new Set(day2.attendees.map((r) => r.registration_id)), new Set([a.registration.id, b.registration.id, d.registration.id]));
  assert.equal(day2.attendees.find((r) => r.registration_id === d.registration.id).is_test, true);

  const cancelled = await (await handleRequest(get('/api/admin/attendees?status=cancelled', bossCookie), makeDeps(db))).json();
  assert.equal(cancelled.total, 1);
  assert.equal(cancelled.attendees[0].registration_id, c.registration.id);
  assert.deepEqual(cancelled.attendees[0].checked_in_days, ['2027-04-13']);

  const page = await (await handleRequest(get('/api/admin/attendees?limit=2&offset=1', bossCookie), makeDeps(db))).json();
  assert.equal(page.total, 5);
  assert.equal(page.attendees.length, 2);
  assert.deepEqual(page.attendees.find((r) => r.registration_id === a.registration.id)?.checked_in_days ?? ['2027-04-13'], ['2027-04-13']);

  const badDay = await handleRequest(get('/api/admin/attendees?day=2027-04-20', bossCookie), makeDeps(db));
  assert.equal(badDay.status, 400);
  assert.deepEqual(await badDay.json(), { error: 'invalid_day' });
});

// --- CSV export ---

test('export.csv: BOM, exact header, hostile escaping, test excluded unless requested', async () => {
  const { db, bossCookie } = await setup();
  const { a, d } = await seedStatsData(db);

  const res = await handleRequest(get('/api/admin/export.csv', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
  // Full PII export: never storable by shared caches (audit H4).
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.equal(
    res.headers.get('content-disposition'),
    'attachment; filename="soliways-registrations-2027-04-13.csv"',
  );
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]); // UTF-8 BOM
  const csv = new TextDecoder().decode(bytes);
  assert.equal(csv.split('\r\n')[0], CSV_HEADER);
  assert.ok(csv.includes(a.reference));
  assert.ok(!csv.includes(d.reference));
  assert.ok(csv.includes('"Amina, ""QA"""'));
  assert.ok(csv.includes('"Line\nBreak"'));
  assert.ok(csv.includes('"Org, Inc"'));
  assert.ok(csv.includes('2027-04-13;2027-04-14'));
  assert.ok(csv.includes(',web,n8n,'));

  const withTest = await (await handleRequest(get('/api/admin/export.csv?include_test=1', bossCookie), makeDeps(db))).text();
  assert.ok(withTest.includes(d.reference));
  assert.ok(withTest.includes(',true,'));
});

test('CSV builder neutralizes spreadsheet formula injection in registrant fields', () => {
  const csv = buildRegistrationsCsv(
    [
      {
        reference: 'SLW-2027-FORM1',
        first_name: '=2+5',
        last_name: '+cmd',
        email: 'formula@example.ma',
        phone: '+212600000000',
        city: '-2+3',
        profile: 'developer',
        organization: '@SUM(A1)',
        locale: 'fr',
        status: 'active',
        is_test: false,
        days: ['2027-04-13'],
        workshops: [],
        consent_at: '2027-03-20T10:00:00.000Z',
        created_at: '2027-03-20T10:00:00.000Z',
        checked_in_days: [],
      },
      {
        reference: 'SLW-2027-FORM2',
        first_name: ' =x',
        last_name: 'Amina, "QA"',
        email: 'normal@example.ma',
        phone: '0600000000',
        city: 'Tangier',
        profile: 'student',
        organization: 'Org, Inc',
        locale: 'en',
        status: 'active',
        is_test: false,
        days: ['2027-04-16'],
        workshops: [],
        consent_at: '2027-03-20T10:00:00.000Z',
        created_at: '2027-03-20T10:00:00.000Z',
        checked_in_days: [],
      },
    ],
    new Map(),
  );

  for (const neutralized of ["'=2+5", "'+cmd", "'-2+3", "'@SUM(A1)", "' =x", "'+212600000000"]) {
    assert.ok(csv.includes(neutralized), `expected ${neutralized} to be neutralized`);
  }
  for (const raw of [',=2+5,', ',+cmd,', ',-2+3,', ',@SUM(A1),', ', =x,', ',+212600000000,']) {
    assert.ok(!csv.includes(raw), `expected raw formula field ${raw} to be absent`);
  }
  // Normal values and existing quote-escaping behavior are unchanged.
  assert.ok(csv.includes('Tangier'));
  assert.ok(csv.includes('"Amina, ""QA"""'));
  assert.ok(csv.includes('"Org, Inc"'));
});

// --- anonymize / purge / outbox ---

test('anonymize scrubs PII, kills admission and manage token, keeps history', async () => {
  const { db, bossCookie, doorCookie } = await setup();
  const seeded = await seedRegistration(db, { checkins: ['2027-04-13'] });
  await db.enqueueEmail({ kind: 'confirmation', to_email: seeded.attendee.email, registration_id: seeded.registration.id });

  const res = await handleRequest(
    post('/api/admin/anonymize', { registration_id: seeded.registration.id }, bossCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'anonymized', reference: seeded.reference });

  const attendee = await db.findAttendeeById(seeded.attendee.id);
  assert.equal(attendee.first_name, 'Anonymized');
  assert.equal(attendee.last_name, 'Anonymized');
  assert.equal(attendee.email, `anon-${seeded.reference}@deleted.invalid`);
  assert.equal(attendee.phone, null);
  assert.equal(attendee.city, null);
  assert.equal(attendee.organization, null);
  assert.ok(attendee.anonymized_at);
  assert.equal((await db.searchAttendees('yassir@example.ma')).length, 0);
  assert.deepEqual(await db.pendingEmails(10), []);

  const registration = await db.findRegistrationById(seeded.registration.id);
  assert.equal(registration.status, 'cancelled');
  assert.equal(registration.manage_token_hash, null);
  assert.ok(registration.cancelled_at);

  const scan = await (await handleRequest(post('/api/checkin/scan', { t: seeded.t }, doorCookie), makeDeps(db))).json();
  assert.equal(scan.result, 'cancelled');
  assert.equal(scan.cancelled_at, registration.cancelled_at);

  const csv = await (await handleRequest(get('/api/admin/export.csv', bossCookie), makeDeps(db))).text();
  assert.ok(csv.includes(seeded.reference));
  assert.ok(csv.includes(`anon-${seeded.reference}@deleted.invalid`));
  assert.ok(csv.includes('2027-04-13;2027-04-14'));
  // checked_in_days, then empty team_name/team_role for a non-team row.
  assert.ok(csv.trimEnd().endsWith('2027-04-13,,'));
});

test('anonymize preserves an existing cancelled_at (real cancellation date survives)', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db, { email: 'cancelled-before@example.ma', status: 'cancelled' });
  await db.updateRegistration(seeded.registration.id, { cancelled_at: '2027-04-10T08:30:00.000Z' });

  const res = await handleRequest(
    post('/api/admin/anonymize', { registration_id: seeded.registration.id }, bossCookie),
    makeDeps(db),
  );
  assert.equal(res.status, 200);

  const registration = await db.findRegistrationById(seeded.registration.id);
  assert.equal(registration.status, 'cancelled');
  // The door shows "Annulée le …" from cancelled_at: anonymizing must
  // not rewrite the real cancellation date with the anonymize instant.
  assert.equal(registration.cancelled_at, '2027-04-10T08:30:00.000Z');
  assert.equal(registration.manage_token_hash, null);
});

test('anonymize accepts attendee_id and 404s unknown registrations', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db, { email: 'attendee-id@example.ma' });
  const res = await handleRequest(post('/api/admin/anonymize', { attendee_id: seeded.attendee.id }, bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).reference, seeded.reference);

  const missing = await handleRequest(post('/api/admin/anonymize', { registration_id: 'nope' }, bossCookie), makeDeps(db));
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), { error: 'not_found' });
});

test('audit: export, anonymize, purge, reminders, announcement write audit rows (audit M6)', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db);
  await seedRegistration(db, { email: 'test@example.ma', is_test: true });

  const exported = await handleRequest(get('/api/admin/export.csv', bossCookie), makeDeps(db));
  assert.equal(exported.status, 200);
  await handleRequest(
    post('/api/admin/anonymize', { registration_id: seeded.registration.id }, bossCookie),
    makeDeps(db),
  );
  await handleRequest(post('/api/admin/purge-test', {}, bossCookie), makeDeps(db));
  await handleRequest(post('/api/admin/send-reminders', {}, bossCookie), makeDeps(db));
  await handleRequest(
    post('/api/admin/send-announcement', { csv: 'someone@example.ma' }, bossCookie),
    makeDeps(db),
  );

  const audit = await db.listAuditLog(100);
  const byAction = (action) => audit.filter((r) => r.action === action);
  assert.equal(byAction('csv_export').length, 1);
  assert.equal(byAction('csv_export')[0].detail.row_count, 1);
  assert.equal(byAction('anonymize').length, 1);
  assert.equal(byAction('anonymize')[0].detail.registration_id, seeded.registration.id);
  assert.equal(byAction('anonymize')[0].detail.registrations_cancelled, 1);
  assert.equal(byAction('purge_test').length, 1);
  assert.equal(byAction('purge_test')[0].detail.deleted, 1);
  assert.equal(byAction('send_reminders').length, 1);
  assert.equal(byAction('send_announcement').length, 1);
  assert.equal(byAction('send_announcement')[0].detail.enqueued, 1);
  assert.ok(audit.every((r) => r.staff_name === 'Organizer'));
  // No attendee PII in the trail.
  const serialized = JSON.stringify(audit);
  assert.ok(!serialized.includes('yassir@example.ma'));
  assert.ok(!serialized.includes('someone@example.ma'));
  assert.ok(!serialized.includes('Yassir'));
});

test('GET /api/admin/audit: admin-only, newest first, limit clamped (audit M6)', async () => {
  const { db, bossCookie, doorCookie } = await setup();
  await db.insertAuditLog({ staff_id: 'staff-door', action: 'door_search', detail: { result_count: 3 } });
  await db.insertAuditLog({ staff_id: 'staff-admin', action: 'csv_export', detail: { row_count: 2 } });

  const anon = await handleRequest(get('/api/admin/audit'), makeDeps(db));
  assert.equal(anon.status, 401);
  const door = await handleRequest(get('/api/admin/audit', doorCookie), makeDeps(db));
  assert.equal(door.status, 403);

  const res = await handleRequest(get('/api/admin/audit?limit=1', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.audit.length, 1);
  assert.equal(body.audit[0].action, 'csv_export');
  assert.equal(body.audit[0].staff_name, 'Organizer');
  assert.deepEqual(body.audit[0].detail, { row_count: 2 });

  const clamped = await handleRequest(get('/api/admin/audit?limit=9999', bossCookie), makeDeps(db));
  assert.equal((await clamped.json()).audit.length, 2);
  const fallback = await handleRequest(get('/api/admin/audit?limit=abc', bossCookie), makeDeps(db));
  assert.equal((await fallback.json()).audit.length, 2);
});

test('purge-test deletes only test registrations', async () => {
  const { db, bossCookie } = await setup();
  const { a, d } = await seedStatsData(db);
  const res = await handleRequest(post('/api/admin/purge-test', {}, bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { deleted: 1 });
  assert.equal(await db.findRegistrationById(d.registration.id), null);
  assert.ok(await db.findRegistrationById(a.registration.id));
});

test('process-outbox drains pending mail and reports the summary', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db);
  await db.enqueueEmail({ kind: 'confirmation', to_email: seeded.attendee.email, registration_id: seeded.registration.id, payload: { locale: 'fr' } });
  const calls = [];
  const res = await handleRequest(
    post('/api/admin/process-outbox', {}, bossCookie),
    makeDeps(db, { fetchImpl: okResendFetch(calls) }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { processed: 1, sent: 1, failed: 0, skipped: 0, retried: 0 });
  assert.equal(calls.length, 1);
  assert.equal([...db.tables.email_outbox.values()][0].status, 'sent');
});

// --- cron ---

test('cron auth: missing secret config 500, wrong or missing bearer 401', async () => {
  const { db } = await setup();
  const noConfig = await handleRequest(
    get('/api/cron/daily', null, { authorization: `Bearer ${CRON_SECRET}` }),
    makeDeps(db, { cronSecret: undefined }),
  );
  assert.equal(noConfig.status, 500);
  assert.deepEqual(await noConfig.json(), { error: 'server_config' });

  const wrong = await handleRequest(get('/api/cron/daily', null, { authorization: 'Bearer wrong' }), makeDeps(db));
  assert.equal(wrong.status, 401);
  assert.deepEqual(await wrong.json(), { error: 'unauthorized' });

  const missing = await handleRequest(get('/api/cron/daily'), makeDeps(db));
  assert.equal(missing.status, 401);
  assert.deepEqual(await missing.json(), { error: 'unauthorized' });
});

test('cron: keepalive reads db, outbox processed, backup uploaded to storage', async () => {
  const { db } = await setup();
  const seeded = await seedRegistration(db);
  await db.enqueueEmail({ kind: 'confirmation', to_email: seeded.attendee.email, registration_id: seeded.registration.id, payload: { locale: 'fr' } });

  let workshopReads = 0;
  const origListWorkshops = db.listWorkshops.bind(db);
  db.listWorkshops = async () => {
    workshopReads += 1;
    return origListWorkshops();
  };

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes('/storage/v1/object/backups/')) {
      return new Response(JSON.stringify({ Key: 'backups/registrations-2027-04-13.csv' }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const res = await handleRequest(
    get('/api/cron/daily', null, { authorization: `Bearer ${CRON_SECRET}` }),
    makeDeps(db, { fetchImpl }),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.keepalive, 'ok');
  assert.equal(body.backup, 'storage');
  assert.equal(body.date, '2027-04-13');
  assert.equal(body.outbox.sent, 1);
  assert.ok(workshopReads >= 1);

  const upload = calls.find((c) => String(c.url).includes('/storage/v1/object/backups/'));
  assert.equal(upload.url, 'https://example.supabase.co/storage/v1/object/backups/registrations-2027-04-13.csv');
  assert.equal(upload.init.method, 'POST');
  assert.equal(upload.init.headers['x-upsert'], 'true');
  assert.equal(upload.init.headers.Authorization, 'Bearer service-role-key');
  assert.equal(upload.init.headers.apikey, 'service-role-key');
  assert.ok(String(upload.init.body).includes(seeded.reference));
});

test('cron: storage failure falls back to a backup email with CSV attachment', async () => {
  const { db } = await setup();
  const seeded = await seedRegistration(db);
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init?.body && String(init.body).startsWith('{') ? JSON.parse(init.body) : init?.body });
    if (String(url).includes('/storage/v1/object/backups/')) {
      return new Response(JSON.stringify({ message: 'bucket not found' }), { status: 404 });
    }
    return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const res = await handleRequest(
    get('/api/cron/daily', null, { authorization: `Bearer ${CRON_SECRET}` }),
    makeDeps(db, { fetchImpl }),
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).backup, 'email');

  const backupRow = [...db.tables.email_outbox.values()].find((r) => r.kind === 'backup');
  assert.ok(backupRow);
  assert.equal(backupRow.status, 'sent');
  assert.equal(backupRow.to_email, 'backup@example.ma');
  assert.deepEqual(backupRow.payload, {}); // CSV cleared from the outbox after delivery

  const resendCall = calls.find((c) => String(c.url).includes('api.resend.com'));
  assert.ok(resendCall);
  assert.equal(resendCall.body.subject, 'SOLIWAYS backup 2027-04-13');
  assert.equal(resendCall.body.attachments[0].filename, 'registrations-2027-04-13.csv');
  assert.equal(resendCall.body.attachments[0].content_type, 'text/csv');
  const csv = Buffer.from(resendCall.body.attachments[0].content, 'base64').toString('utf8');
  assert.ok(csv.includes(seeded.reference));
});

test('cron: a keepalive failure does not skip outbox or backup', async () => {
  const { db } = await setup();
  const seeded = await seedRegistration(db);
  await db.enqueueEmail({ kind: 'confirmation', to_email: seeded.attendee.email, registration_id: seeded.registration.id, payload: { locale: 'fr' } });
  const origListWorkshops = db.listWorkshops.bind(db);
  let calls = 0;
  db.listWorkshops = async () => {
    calls += 1;
    if (calls === 1) throw new Error('db asleep');
    return origListWorkshops();
  };
  const fetchImpl = async (url) => {
    if (String(url).includes('/storage/v1/object/backups/')) return new Response('{}', { status: 200 });
    return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res = await handleRequest(
    get('/api/cron/daily', null, { authorization: `Bearer ${CRON_SECRET}` }),
    makeDeps(db, { fetchImpl }),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.keepalive, 'failed');
  assert.equal(body.outbox.sent, 1);
  assert.equal(body.backup, 'storage');
});

test('cron: an outbox drain failure is reported as failed without skipping backup', async () => {
  const { db } = await setup();
  await seedRegistration(db);
  db.pendingEmails = async () => {
    throw new Error('outbox read failed');
  };
  const fetchImpl = async (url) => {
    if (String(url).includes('/storage/v1/object/backups/')) return new Response('{}', { status: 200 });
    return new Response(JSON.stringify({ id: 'email-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const res = await handleRequest(
    get('/api/cron/daily', null, { authorization: `Bearer ${CRON_SECRET}` }),
    makeDeps(db, { fetchImpl }),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.keepalive, 'ok');
  assert.equal(body.outbox, 'failed');
  assert.equal(body.backup, 'storage');
});

test('backup outbox kind with a malformed payload fails permanently', async () => {
  const { db } = await setup();
  const row = await db.enqueueEmail({ kind: 'backup', to_email: 'backup@example.ma', payload: { filename: 'x.csv' } });
  const summary = await processOutbox(db, makeDeps(db));
  assert.equal(summary.failed, 1);
  const updated = [...db.tables.email_outbox.values()].find((r) => r.id === row.id);
  assert.equal(updated.status, 'failed');
  assert.deepEqual(updated.payload, {});
});

// --- fix wave: check-in log + budgeted drain looping ---

test('admin checkins log: day filter, order, staff names, test flag', async () => {
  const { db, bossCookie } = await setup();
  const a = await seedRegistration(db, { checkins: ['2027-04-13'] });
  const b = await seedRegistration(db, {
    email: 'b@example.ma',
    first_name: 'Badr',
    is_test: true,
    checkins: ['2027-04-14'],
  });
  // A later same-day entry by the admin, with a re-entry.
  await db.insertCheckin({
    registration_id: b.registration.id,
    day: '2027-04-13',
    checked_in_at: '2027-04-13T10:30:00.000Z',
    staff_id: 'staff-admin',
  });
  await db.recordReentry(b.registration.id, '2027-04-13');

  const res = await handleRequest(get('/api/admin/checkins?day=2027-04-13', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const { checkins } = await res.json();
  assert.equal(checkins.length, 2);
  assert.equal(checkins[0].reference, a.reference);
  assert.equal(checkins[0].name, 'Yassir Test');
  assert.equal(checkins[0].day, '2027-04-13');
  assert.equal(checkins[0].first_entry_at, '2027-04-13T09:05:00.000Z');
  assert.equal(checkins[0].reentries, 0);
  assert.equal(checkins[0].staff_name, 'Door Duty');
  assert.equal(checkins[0].is_test, false);
  assert.equal(checkins[1].reference, b.reference);
  assert.equal(checkins[1].staff_name, 'Organizer');
  assert.equal(checkins[1].reentries, 1);
  assert.equal(checkins[1].is_test, true);

  const day2 = await handleRequest(get('/api/admin/checkins?day=2027-04-14', bossCookie), makeDeps(db));
  assert.equal((await day2.json()).checkins.length, 1);
});

test('admin checkins log: default day is today (UTC), invalid day 400, checkin role 403', async () => {
  const { db, bossCookie, doorCookie } = await setup();
  await seedRegistration(db, { checkins: ['2027-04-13'] });
  // NOW is 2027-04-13T09:00Z in this suite.
  const today = await handleRequest(get('/api/admin/checkins', bossCookie), makeDeps(db));
  assert.equal(today.status, 200);
  assert.equal((await today.json()).checkins.length, 1);

  const invalid = await handleRequest(get('/api/admin/checkins?day=2027-04-20', bossCookie), makeDeps(db));
  assert.equal(invalid.status, 400);

  const forbidden = await handleRequest(get('/api/admin/checkins', doorCookie), makeDeps(db));
  assert.equal(forbidden.status, 403);
});

test('admin checkins log: anonymized attendee name collapses to "Anonymized"', async () => {
  const { db, bossCookie } = await setup();
  const seeded = await seedRegistration(db, { checkins: ['2027-04-13'] });
  const anonymized = await handleRequest(
    post('/api/admin/anonymize', { registration_id: seeded.registration.id }, bossCookie),
    makeDeps(db),
  );
  assert.equal(anonymized.status, 200);

  const res = await handleRequest(get('/api/admin/checkins?day=2027-04-13', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const { checkins } = await res.json();
  assert.equal(checkins.length, 1);
  assert.equal(checkins[0].reference, seeded.reference);
  assert.equal(checkins[0].name, 'Anonymized');
});

test('admin process-outbox loops rounds until a >100-row backlog drains', async () => {
  const { db, bossCookie } = await setup();
  for (let i = 0; i < 150; i += 1) {
    await db.enqueueEmail({ kind: 'announcement', to_email: `person${i}@example.ma`, payload: { locale: 'fr' } });
  }
  const res = await handleRequest(post('/api/admin/process-outbox', {}, bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const summary = await res.json();
  assert.equal(summary.sent, 150);
  assert.equal(summary.processed, 150);
  const counts = await db.countEmailsByStatus();
  assert.equal(counts.sent, 150);
  assert.equal(counts.pending, 0);
});

// --- hackathon teams (Task 6) ---

async function seedTeam(db, { name = 'Team Alpha', memberCount = 2, is_test = false } = {}) {
  const leader = await seedRegistration(db, {
    email: `leader-${name.replace(/\W+/g, '').toLowerCase()}@example.ma`,
    first_name: 'Leader',
    days: ['2027-04-16'],
    choices: [],
    is_test,
  });
  const team = await db.createTeam({ name, leader_registration_id: leader.registration.id });
  await db.updateRegistration(leader.registration.id, { team_id: team.id, is_team_leader: true });
  const members = [];
  for (let i = 1; i <= memberCount; i += 1) {
    const member = await seedRegistration(db, {
      email: `member${i}-${name.replace(/\W+/g, '').toLowerCase()}@example.ma`,
      first_name: `Member${i}`,
      days: ['2027-04-16'],
      choices: [],
      is_test,
    });
    await db.updateRegistration(member.registration.id, { team_id: team.id, is_team_leader: false });
    members.push(member);
  }
  return { team, leader, members };
}

test('admin teams: shape with leader, members, active count', async () => {
  const { db, bossCookie } = await setup();
  const { team, leader, members } = await seedTeam(db, { name: 'Team Alpha', memberCount: 2 });
  await seedRegistration(db, { email: 'solo@example.ma', days: ['2027-04-13'], choices: [] });

  const res = await handleRequest(get('/api/admin/teams', bossCookie), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.teams.length, 1);
  const [listed] = body.teams;
  assert.equal(listed.id, team.id);
  assert.equal(listed.name, 'Team Alpha');
  assert.deepEqual(listed.leader, { name: 'Leader Test', reference: leader.reference, status: 'active' });
  assert.equal(listed.active_count, 3);
  assert.equal(listed.below_minimum, false);
  assert.equal(listed.members.length, 3);
  assert.deepEqual(listed.members[0], { name: 'Leader Test', reference: leader.reference, status: 'active', is_leader: true });
  assert.deepEqual(
    new Set(listed.members.slice(1).map((m) => m.reference)),
    new Set(members.map((m) => m.reference)),
  );
  assert.ok(listed.members.slice(1).every((m) => m.is_leader === false && m.status === 'active'));
});

test('admin teams: below_minimum after cancellations, cancelled leader still listed', async () => {
  const { db, bossCookie } = await setup();
  const { leader, members } = await seedTeam(db, { name: 'Team Beta', memberCount: 2 });
  await db.updateRegistration(leader.registration.id, { status: 'cancelled' });
  await db.updateRegistration(members[0].registration.id, { status: 'cancelled' });

  const body = await (await handleRequest(get('/api/admin/teams', bossCookie), makeDeps(db))).json();
  assert.equal(body.teams.length, 1);
  const [listed] = body.teams;
  assert.equal(listed.active_count, 1);
  assert.equal(listed.below_minimum, true);
  assert.deepEqual(listed.leader, { name: 'Leader Test', reference: leader.reference, status: 'cancelled' });
  assert.equal(listed.members.find((m) => m.reference === members[1].reference).status, 'active');
});

test('admin teams: checkin role 403, anonymous 401', async () => {
  const { db, doorCookie } = await setup();
  const forbidden = await handleRequest(get('/api/admin/teams', doorCookie), makeDeps(db));
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: 'forbidden' });

  const anonymous = await handleRequest(get('/api/admin/teams'), makeDeps(db));
  assert.equal(anonymous.status, 401);
  assert.deepEqual(await anonymous.json(), { error: 'unauthorized' });
});

test('admin teams: test teams excluded unless include_test=1', async () => {
  const { db, bossCookie } = await setup();
  await seedTeam(db, { name: 'Real Team', memberCount: 1 });
  await seedTeam(db, { name: 'Test Team', memberCount: 1, is_test: true });

  const body = await (await handleRequest(get('/api/admin/teams', bossCookie), makeDeps(db))).json();
  assert.deepEqual(body.teams.map((t) => t.name), ['Real Team']);

  const withTest = await (await handleRequest(get('/api/admin/teams?include_test=1', bossCookie), makeDeps(db))).json();
  assert.deepEqual(new Set(withTest.teams.map((t) => t.name)), new Set(['Real Team', 'Test Team']));
});

test('stats hackathon_teams counts only teams with at least one active member', async () => {
  const { db, bossCookie } = await setup();
  await seedTeam(db, { name: 'Team One', memberCount: 1 });
  const gone = await seedTeam(db, { name: 'Team Gone', memberCount: 1 });
  await db.updateRegistration(gone.leader.registration.id, { status: 'cancelled' });
  await db.updateRegistration(gone.members[0].registration.id, { status: 'cancelled' });
  await seedTeam(db, { name: 'Team Test', memberCount: 1, is_test: true });

  const body = await (await handleRequest(get('/api/admin/stats', bossCookie), makeDeps(db))).json();
  assert.equal(body.hackathon_teams, 1);

  const withTest = await (await handleRequest(get('/api/admin/stats?include_test=1', bossCookie), makeDeps(db))).json();
  assert.equal(withTest.hackathon_teams, 2);
});

test('export.csv carries team_name and team_role, formula guard applies to team names', async () => {
  const { db, bossCookie } = await setup();
  const { leader, members } = await seedTeam(db, { name: '=HACK', memberCount: 1 });
  const solo = await seedRegistration(db, { email: 'solo2@example.ma', days: ['2027-04-13'], choices: [] });

  const csv = await (await handleRequest(get('/api/admin/export.csv', bossCookie), makeDeps(db))).text();
  assert.equal(csv.split('\r\n')[0], CSV_HEADER);
  const leaderLine = csv.split('\r\n').find((line) => line.startsWith(leader.reference));
  const memberLine = csv.split('\r\n').find((line) => line.startsWith(members[0].reference));
  const soloLine = csv.split('\r\n').find((line) => line.startsWith(solo.reference));
  assert.ok(leaderLine.endsWith("'=HACK,leader"), leaderLine);
  assert.ok(memberLine.endsWith("'=HACK,member"), memberLine);
  assert.ok(soloLine.endsWith(',,'), soloLine);
});
