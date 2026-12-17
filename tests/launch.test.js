// Launch-prep tests (Task 13): reminder + announcement outbox kinds,
// admin batch-send endpoints, Resend fetch timeout, create-staff
// script validation, and the registration gate pin.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { resetRateLimits } from '../api/_lib/handlers/register.js';
import { signQrToken, hashManageToken, verifyQrToken } from '../api/_lib/tokens.js';
import { issueSession, SESSION_COOKIE } from '../api/_lib/auth.js';
import {
  renderReminderEmail,
  renderAnnouncementEmail,
  processOutbox,
} from '../api/_lib/email.js';
import { parseAnnouncementCsv } from '../api/_lib/handlers/admin.js';
import { buildCheckinUrl, qrPngBuffer } from '../api/_lib/qr.js';
import { validateStaffInput, buildStaffDryRun } from '../scripts/create-staff.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

const QR_SECRET = 'test-qr-secret';
const SESSION_SECRET = 'test-session-secret';
const NOW = new Date('2027-04-10T09:00:00Z');

beforeEach(() => resetRateLimits());

function okFetch(calls = []) {
  return async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return { ok: true, status: 200, json: async () => ({ id: 'msg_1' }) };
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
    emailFrom: 'SOLIWAYS <soli-ways@soli-ways.online>',
    fetchImpl: okFetch([]),
    ...overrides,
  };
}

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Développement Web', title_en: 'Web Development', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'n8n', title_fr: 'AI Automation — n8n', title_en: 'AI Automation — n8n', slot: 'pm', sort_order: 2 });
}

async function seedStaff(db) {
  const door = await db.createStaff({ id: 'staff-door', name: 'Door Duty', role: 'checkin', pin_hash: 'unused' });
  const boss = await db.createStaff({ id: 'staff-admin', name: 'Organizer', role: 'admin', pin_hash: 'unused' });
  return { door, boss };
}

let refCounter = 0;
async function seedRegistration(db, overrides = {}) {
  const {
    email = `person${++refCounter}@example.ma`,
    locale = 'fr',
    status = 'active',
    is_test = false,
  } = overrides;
  const attendee = await db.createAttendee({
    first_name: 'Amina',
    last_name: 'Test',
    email,
    phone: '+212600000000',
    city: 'Tangier',
    profile: 'student',
    locale,
    consent_version: 'v1-2026-12',
    consent_at: '2027-03-20T10:00:00.000Z',
  });
  const reference = `SLW-2027-L${String(refCounter).padStart(5, '0')}`;
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference,
    status,
    qr_token_hash: hashManageToken(signQrToken(reference, QR_SECRET)),
    manage_token_hash: 'old-manage-hash',
    manage_token_expires_at: '2027-04-17T23:59:59Z',
    is_test,
  });
  await db.setRegistrationDays(registration.id, ['2027-04-13', '2027-04-14']);
  await db.setWorkshopChoices(registration.id, [
    { workshop_id: 'w-am-1', slot: 'am' },
    { workshop_id: 'w-pm-1', slot: 'pm' },
  ]);
  return { attendee, registration, reference };
}

const cookieFor = (staff) => issueSession(staff, SESSION_SECRET, new Date(NOW));

function adminPost(path, staff, body) {
  return new Request(`http://x${path}`, {
    method: 'POST',
    headers: {
      'x-sw-client': '1',
      cookie: `${SESSION_COOKIE}=${cookieFor(staff)}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// --- templates ---

test('FR reminder: ruled subject, QR link, 13 April 14:00 line, venue, freeze', () => {
  const email = renderReminderEmail({
    attendee: { first_name: 'Amina', last_name: 'El Amrani' },
    registration: { reference: 'SLW-2027-ABC123' },
    days: ['2027-04-14', '2027-04-13'],
    workshops: [
      { slot: 'pm', title_fr: 'AI Automation — n8n', title_en: 'AI Automation — n8n' },
      { slot: 'am', title_fr: 'Développement Web', title_en: 'Web Development' },
    ],
    locale: 'fr',
    manageUrl: 'https://www.soli-ways.online/inscription?manage=tok',
    checkinUrl: 'https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.sig',
  });
  assert.equal(email.subject, "SOLIWAYS 2027 — votre badge d'entrée (13–16 avril)");
  assert.ok(email.text.includes('Amina El Amrani'));
  assert.ok(email.text.includes('SLW-2027-ABC123'));
  // Fix wave item 7: the badge is the QR attachment; the staff
  // check-in URL is not emailed as an attendee link.
  assert.ok(!email.text.includes('checkin?t='));
  assert.ok(email.text.includes("Présentez ce QR code à l'entrée"));
  assert.ok(email.text.includes('13 avril 2027 à 14:00 GMT'));
  assert.ok(email.text.includes('SOLICODE, Tanger'));
  assert.ok(email.text.includes('Mardi 13 avril 2027'));
  assert.ok(email.text.includes('Matin : Développement Web'));
  assert.ok(email.text.includes('11 avril 2027 à 23:59 GMT'));
  assert.ok(email.text.includes('https://www.soli-ways.online/inscription?manage=tok'));
});

test('EN reminder: ruled subject and EN strings', () => {
  const email = renderReminderEmail({
    attendee: { first_name: 'Amina', last_name: 'El Amrani' },
    registration: { reference: 'SLW-2027-ABC123' },
    days: ['2027-04-15'],
    workshops: [],
    locale: 'en',
    manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok',
    checkinUrl: 'https://www.soli-ways.online/checkin?t=SLW-2027-ABC123.sig',
  });
  assert.equal(email.subject, 'SOLIWAYS 2027 — your entry badge (13–16 April)');
  assert.ok(email.text.includes('13 April 2027 at 14:00 GMT'));
  assert.ok(email.text.includes('SOLICODE, Tangier'));
  assert.ok(email.text.includes('Thursday 15 April 2027'));
});

test('announcement FR/EN: ruled subjects, registration URL, no price claim', () => {
  const fr = renderAnnouncementEmail({ locale: 'fr' });
  assert.equal(fr.subject, 'SOLIWAYS 2027 — les inscriptions sont ouvertes');
  assert.ok(fr.text.includes('https://www.soli-ways.online/inscription'));
  assert.ok(fr.text.includes('13 au 16 avril 2027'));
  assert.ok(fr.text.includes('SOLICODE, Tanger'));
  assert.ok(!/\bgratuit/i.test(fr.text), 'FR announcement must not claim free');
  assert.ok(!/\b\d+\s?(€|eur|dh|mad)\b/i.test(fr.text), 'FR announcement must not claim a price');

  const en = renderAnnouncementEmail({ locale: 'en' });
  assert.equal(en.subject, 'SOLIWAYS 2027 — registration is now open');
  assert.ok(en.text.includes('https://www.soli-ways.online/en/registration'));
  assert.ok(en.text.includes('13 to 16 April 2027'));
  assert.ok(!/\bfree\b/i.test(en.text), 'EN announcement must not claim free');
});

// --- outbox processing of the new kinds ---

test('processOutbox reminder: sent with QR attachment, manage hash rotated to emailed token', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, reference } = await seedRegistration(db);
  await db.enqueueEmail({
    kind: 'reminder',
    to_email: 'person@example.ma',
    registration_id: registration.id,
    payload: { locale: 'fr' },
  });
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.equal(calls.length, 1);
  const body = calls[0].body;
  assert.equal(body.subject, "SOLIWAYS 2027 — votre badge d'entrée (13–16 avril)");
  // Inline (cid) copy for the HTML body + regular attachment copy.
  assert.equal(body.attachments?.length, 2);
  assert.equal(body.attachments[0].filename, 'qr.png');
  assert.equal(body.attachments[0].content_type, 'image/png');
  assert.equal(body.attachments[0].content_id, 'qr');
  assert.equal(body.attachments[1].filename, 'qr.png');
  // The badge is the QR attachment; the staff check-in URL is not
  // emailed as an attendee link (fix wave item 7). The attachment
  // must encode the check-in URL for this reference.
  assert.ok(!body.text.includes('checkin?t='), 'no staff link in reminder body');
  const expectedPng = await qrPngBuffer(
    buildCheckinUrl(reference, signQrToken(reference, QR_SECRET)),
  );
  assert.deepEqual(Buffer.from(body.attachments[0].content, 'base64'), expectedPng);
  // Manage hash rotated to the token that was emailed.
  const manageMatch = body.text.match(/manage=([A-Za-z0-9_-]+)/);
  assert.ok(manageMatch, 'manage link in reminder body');
  const after = await db.findRegistrationById(registration.id);
  assert.equal(after.manage_token_hash, hashManageToken(manageMatch[1]));
  assert.notEqual(after.manage_token_hash, 'old-manage-hash');
});

test('processOutbox reminder: cancelled and test registrations are skipped, no send', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const cancelled = await seedRegistration(db, { status: 'cancelled' });
  const testReg = await seedRegistration(db, { is_test: true });
  for (const reg of [cancelled.registration, testReg.registration]) {
    await db.enqueueEmail({
      kind: 'reminder',
      to_email: 'x@example.ma',
      registration_id: reg.id,
      payload: { locale: 'fr' },
    });
  }
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 0);
  assert.equal(summary.skipped, 2);
  assert.equal(calls.length, 0);
  const rows = await db.listEmailsByKind('reminder');
  assert.ok(rows.every((r) => r.status === 'skipped'));
});

test('processOutbox announcement: sent to payload address, no attachment, no registration', async () => {
  const db = createFakeDb();
  await db.enqueueEmail({
    kind: 'announcement',
    to_email: 'notify@example.ma',
    registration_id: null,
    payload: { locale: 'en' },
  });
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.to, ['notify@example.ma']);
  assert.equal(calls[0].body.subject, 'SOLIWAYS 2027 — registration is now open');
  assert.equal(calls[0].body.attachments, undefined);
  const rows = await db.listEmailsByKind('announcement');
  assert.equal(rows[0].status, 'sent');
});

test('processOutbox: hanging Resend fetch times out into the retry path (no hang)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration } = await seedRegistration(db);
  await db.enqueueEmail({
    kind: 'reminder',
    to_email: 'person@example.ma',
    registration_id: registration.id,
    payload: { locale: 'fr' },
  });
  // A fetch that never resolves on its own: only the abort signal ends it.
  const hangingFetch = (url, init) =>
    new Promise((resolve, reject) => {
      if (init?.signal) {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }
    });
  const started = Date.now();
  const summary = await processOutbox(
    db,
    makeDeps(db, { fetchImpl: hangingFetch, resendTimeoutMs: 50 }),
  );
  assert.ok(Date.now() - started < 5000, 'processor must not hang on a stuck Resend call');
  assert.equal(summary.retried, 1);
  const rows = await db.listEmailsByKind('reminder');
  assert.equal(rows[0].status, 'pending');
  // attempts is not part of the narrowed listEmailsByKind shape;
  // read the stored row directly.
  assert.equal([...db.tables.email_outbox.values()][0].attempts, 1);
});

// --- db: listEmailsByKind ---

test('listEmailsByKind returns only rows of that kind, narrowed shape', async () => {
  const db = createFakeDb();
  await db.enqueueEmail({ kind: 'reminder', to_email: 'a@example.ma', payload: {} });
  await db.enqueueEmail({ kind: 'confirmation', to_email: 'b@example.ma', payload: {} });
  await db.enqueueEmail({ kind: 'reminder', to_email: 'c@example.ma', payload: {} });
  const rows = await db.listEmailsByKind('reminder');
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.to_email), ['a@example.ma', 'c@example.ma']);
  // Narrowed select (registration_id, to_email, status) — the batch
  // handlers consume nothing else, and pagination keeps the covered
  // set complete past PostgREST's 1000-row cap.
  assert.deepEqual(Object.keys(rows[0]).sort(), ['registration_id', 'status', 'to_email']);
});

// --- admin: send-reminders ---

test('send-reminders: enqueues active non-test only; second call is idempotent', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { boss } = await seedStaff(db);
  await seedRegistration(db);
  await seedRegistration(db);
  await seedRegistration(db, { status: 'cancelled' });
  await seedRegistration(db, { is_test: true });
  const deps = makeDeps(db);

  const res = await handleRequest(adminPost('/api/admin/send-reminders', boss), deps);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { enqueued: 2, skipped_existing: 0, skipped_failed: 0 });

  // The fire drained the outbox: both reminders were sent during the call.
  const rows = await db.listEmailsByKind('reminder');
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === 'sent'));

  const res2 = await handleRequest(adminPost('/api/admin/send-reminders', boss), deps);
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), { enqueued: 0, skipped_existing: 2, skipped_failed: 0 });
  assert.equal((await db.listEmailsByKind('reminder')).length, 2);
});

test('send-reminders: a permanently failed reminder counts as skipped_failed, not re-enqueued', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { boss } = await seedStaff(db);
  const { registration } = await seedRegistration(db);
  await db.enqueueEmail({
    kind: 'reminder',
    to_email: 'x@example.ma',
    registration_id: registration.id,
    payload: { locale: 'fr' },
    status: 'failed',
    attempts: 5,
  });
  const res = await handleRequest(adminPost('/api/admin/send-reminders', boss), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { enqueued: 0, skipped_existing: 0, skipped_failed: 1 });
  assert.equal((await db.listEmailsByKind('reminder')).length, 1);
});

test('send-reminders: checkin role gets 403', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const res = await handleRequest(adminPost('/api/admin/send-reminders', door), makeDeps(db));
  assert.equal(res.status, 403);
});

// --- admin: send-announcement ---

test('parseAnnouncementCsv: header detection, dedupe, invalid rows, locales', () => {
  const csv = [
    'email,locale',
    'Amina@Example.ma,fr',
    'amina@example.ma,en', // case-duplicate of the first
    'omar@example.ma,en',
    'not-an-email,fr',
    '',
    'nadia@example.ma', // no locale -> fr
    'bad row without address',
  ].join('\n');
  const parsed = parseAnnouncementCsv(csv);
  assert.deepEqual(parsed.addresses, [
    { email: 'Amina@Example.ma', locale: 'fr' },
    { email: 'omar@example.ma', locale: 'en' },
    { email: 'nadia@example.ma', locale: 'fr' },
  ]);
  assert.equal(parsed.duplicates, 1);
  assert.equal(parsed.invalid, 2);
});

test('parseAnnouncementCsv: no header, semicolons and quotes tolerated', () => {
  const parsed = parseAnnouncementCsv('"yassir@example.ma";"en"\nsara@example.ma;fr');
  assert.deepEqual(parsed.addresses, [
    { email: 'yassir@example.ma', locale: 'en' },
    { email: 'sara@example.ma', locale: 'fr' },
  ]);
  assert.equal(parsed.invalid, 0);
});

test('send-announcement: enqueues unique valid addresses; re-run skips existing', async () => {
  const db = createFakeDb();
  const { boss } = await seedStaff(db);
  const deps = makeDeps(db);
  const csv = 'email,locale\namina@example.ma,fr\nAMINA@example.ma,en\nomar@example.ma,en\nnope\n';

  const res = await handleRequest(adminPost('/api/admin/send-announcement', boss, { csv }), deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { enqueued: 2, skipped_existing: 1, invalid: 1 });

  const rows = await db.listEmailsByKind('announcement');
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === 'sent'));
  const stored = [...db.tables.email_outbox.values()].filter((r) => r.kind === 'announcement');
  const byEmail = new Map(stored.map((r) => [r.to_email.toLowerCase(), r]));
  assert.equal(byEmail.get('amina@example.ma').payload.locale, 'fr');
  assert.equal(byEmail.get('omar@example.ma').payload.locale, 'en');

  const res2 = await handleRequest(adminPost('/api/admin/send-announcement', boss, { csv }), deps);
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), { enqueued: 0, skipped_existing: 3, invalid: 1 });
});

test('send-announcement: missing csv -> 400; checkin role -> 403', async () => {
  const db = createFakeDb();
  const { boss, door } = await seedStaff(db);
  const deps = makeDeps(db);
  const res = await handleRequest(adminPost('/api/admin/send-announcement', boss, {}), deps);
  assert.equal(res.status, 400);
  const res2 = await handleRequest(adminPost('/api/admin/send-announcement', door, { csv: 'a@b.ma' }), deps);
  assert.equal(res2.status, 403);
});

// --- concurrent batch sends (migration 005 atomic guard) ---

test('send-reminders: concurrent calls enqueue exactly one reminder per registration', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { boss } = await seedStaff(db);
  await seedRegistration(db);
  await seedRegistration(db);
  const deps = makeDeps(db);

  // Two organizers hit the button at the same moment: both snapshot
  // an empty covered set, so only the unique index (fake-mirrored)
  // can stop the double-enqueue.
  const [resA, resB] = await Promise.all([
    handleRequest(adminPost('/api/admin/send-reminders', boss), deps),
    handleRequest(adminPost('/api/admin/send-reminders', boss), deps),
  ]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  const bodies = [await resA.json(), await resB.json()];
  const enqueued = bodies.reduce((n, b) => n + b.enqueued, 0);
  const skipped = bodies.reduce((n, b) => n + b.skipped_existing, 0);
  assert.equal(enqueued, 2);
  assert.equal(skipped, 2);
  assert.equal(enqueued + skipped, 4); // 2 eligible x 2 calls
  assert.equal((await db.listEmailsByKind('reminder')).length, 2);
});

test('send-announcement: concurrent calls enqueue exactly one row per address', async () => {
  const db = createFakeDb();
  const { boss } = await seedStaff(db);
  const deps = makeDeps(db);
  const csv = 'amina@example.ma,fr\nomar@example.ma,en\n';

  const [resA, resB] = await Promise.all([
    handleRequest(adminPost('/api/admin/send-announcement', boss, { csv }), deps),
    handleRequest(adminPost('/api/admin/send-announcement', boss, { csv }), deps),
  ]);
  assert.equal(resA.status, 200);
  assert.equal(resB.status, 200);
  const bodies = [await resA.json(), await resB.json()];
  const enqueued = bodies.reduce((n, b) => n + b.enqueued, 0);
  const skipped = bodies.reduce((n, b) => n + b.skipped_existing, 0);
  assert.equal(enqueued, 2);
  assert.equal(skipped, 2);
  assert.equal((await db.listEmailsByKind('announcement')).length, 2);
});

test('parseAnnouncementCsv: quoted fields with separators and doubled quotes', () => {
  const csv = [
    'courriel,langue', // French header counts as a header, not invalid
    '"amina@example.ma","en"',
    '"Doe, Jane",jane@example.ma,fr',
    '"say ""hi""",omar@example.ma,en',
    'nadia@example.ma;fr',
  ].join('\r\n');
  const parsed = parseAnnouncementCsv('\uFEFF' + csv);
  assert.deepEqual(parsed.addresses, [
    { email: 'amina@example.ma', locale: 'en' },
    { email: 'jane@example.ma', locale: 'fr' },
    { email: 'omar@example.ma', locale: 'en' },
    { email: 'nadia@example.ma', locale: 'fr' },
  ]);
  assert.equal(parsed.invalid, 0);
  assert.equal(parsed.duplicates, 0);
});

// --- registration gate pin (brief Step 1) ---

test('gate: REGISTRATION_OPEN off without pin -> 403; on -> 201', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const payload = {
    first_name: 'Amina',
    last_name: 'Test',
    email: 'gate@example.ma',
    phone: '+212600000000',
    city: 'Tangier',
    profile: 'student',
    days: ['2027-04-13'],
    consent: true,
    website: '',
    locale: 'fr',
  };
  const post = (deps) =>
    handleRequest(
      new Request('http://x/api/register', {
        method: 'POST',
        headers: {
      'x-sw-client': '1', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      deps,
    );
  const closed = await post(makeDeps(db, { registrationOpen: false }));
  assert.equal(closed.status, 403);
  const open = await post(makeDeps(db, { registrationOpen: true }));
  assert.equal(open.status, 201);
});

// --- create-staff script ---

test('create-staff: input validation rejects bad role, bad PIN, mismatch, empty name', () => {
  // PIN policy (audit H3): admin needs 8+ digits, checkin 6+.
  assert.equal(validateStaffInput({ name: 'A', role: 'admin', pin: '12345678', pinConfirm: '12345678' }).ok, true);
  assert.equal(validateStaffInput({ name: 'A', role: 'admin', pin: '1234', pinConfirm: '1234' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'admin', pin: '1234567', pinConfirm: '1234567' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'boss', pin: '12345678', pinConfirm: '12345678' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'admin', pin: '12', pinConfirm: '12' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'admin', pin: '12345678', pinConfirm: '99999999' }).ok, false);
  assert.equal(validateStaffInput({ name: '  ', role: 'admin', pin: '12345678', pinConfirm: '12345678' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'checkin', pin: '12345', pinConfirm: '12345' }).ok, false);
  assert.equal(validateStaffInput({ name: 'A', role: 'checkin', pin: '123456', pinConfirm: '123456' }).ok, true);
  assert.equal(validateStaffInput({ name: 'A', role: 'checkin', pin: '12345678', pinConfirm: '12345678' }).ok, true);
});

test('create-staff: dry-run payload redacts the hash and never carries the PIN', async () => {
  const dry = await buildStaffDryRun({ name: 'Mounir L Maimouni', role: 'admin', pin: '97531' });
  assert.equal(dry.name, 'Mounir L Maimouni');
  assert.equal(dry.role, 'admin');
  assert.ok(!JSON.stringify(dry).includes('97531'), 'dry-run output must not contain the PIN');
  assert.ok(!/^scrypt\$/.test(String(dry.pin_hash)), 'dry-run must redact the hash');
});

// --- admin page controls ---

test('admin page: reminder + announcement controls present', () => {
  const html = read('frontend/admin.html');
  for (const id of [
    'reminders-btn',
    'reminders-result',
    'announcement-file',
    'announcement-btn',
    'announcement-result',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.ok(html.includes('accept=".csv'), 'announcement file input must accept csv');
});

test('admin helpers: batch-send result lines', () => {
  const helpers = require('../frontend/assets/js/admin.js');
  const reminders = helpers.remindersSummaryText({ enqueued: 3, skipped_existing: 1, skipped_failed: 1 });
  assert.ok(reminders.includes('3'));
  assert.ok(reminders.includes('1'));
  const announcement = helpers.announcementSummaryText({ enqueued: 5, skipped_existing: 2, invalid: 1 });
  assert.ok(announcement.includes('5'));
  assert.ok(announcement.includes('2'));
  assert.ok(announcement.includes('1'));
});
