import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { resetRateLimits } from '../api/_lib/handlers/register.js';
import { verifyQrToken, signQrToken, hashManageToken } from '../api/_lib/tokens.js';
import {
  renderConfirmationEmail,
  renderReminderEmail,
  renderManageLinkEmail,
  sendEmail,
  processOutbox,
  drainOutbox,
} from '../api/_lib/email.js';
import { buildCheckinUrl, qrPngBuffer } from '../api/_lib/qr.js';

const NOW = new Date('2027-03-20T10:00:00Z');
const QR_SECRET = 'test-qr-secret';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

beforeEach(() => resetRateLimits());

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Développement Web', title_en: 'Web Development', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'n8n', title_fr: 'Automatisation n8n', title_en: 'n8n Automation', slot: 'pm', sort_order: 2 });
}

function makeDeps(db, overrides = {}) {
  return {
    db,
    now: () => new Date(NOW),
    qrSecret: QR_SECRET,
    registrationOpen: true,
    testModePin: 'test-pin-4242-long',
    resendApiKey: 'test-resend-key',
    emailFrom: 'SOLIWAYS <inscription@soli-ways.online>',
    fetchImpl: okFetch([]),
    ...overrides,
  };
}

function okFetch(calls) {
  return async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ id: 'msg_1' }) };
  };
}

function failingFetch(calls, status = 429) {
  return async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: false, status, json: async () => ({ message: 'rate limited' }) };
  };
}

// Seeds an attendee + active registration with days/choices and returns them.
// With `team: { name, isLeader }`, also creates a team row and links the
// registration to it (hackathon team registration).
async function seedRegistration(db, { locale = 'fr', status = 'active', days = ['2027-04-13', '2027-04-14'], team = null } = {}) {
  const attendee = await db.createAttendee({
    first_name: 'Yassir',
    last_name: 'Test',
    email: 'yassir@example.ma',
    phone: '+212 613 623 407',
    city: 'Tangier',
    profile: 'developer',
    locale,
    consent_version: 'v1-2026-12',
    consent_at: NOW.toISOString(),
  });
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference: 'SLW-2027-ABC234',
    status,
    qr_token_hash: 'unused-in-tests',
    manage_token_hash: 'initial-hash',
    manage_token_expires_at: '2027-04-17T23:59:59Z',
    is_test: false,
  });
  await db.setRegistrationDays(registration.id, days);
  if (days.includes('2027-04-14')) {
    await db.setWorkshopChoices(registration.id, [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-1', slot: 'pm' },
    ]);
  }
  let teamRow = null;
  if (team) {
    teamRow = await db.createTeam({
      name: team.name,
      leader_registration_id: team.isLeader ? registration.id : null,
    });
    await db.updateRegistration(registration.id, {
      team_id: teamRow.id,
      is_team_leader: team.isLeader === true,
    });
  }
  const stored = teamRow ? await db.findRegistrationById(registration.id) : registration;
  return { attendee, registration: stored, team: teamRow };
}

async function enqueueConfirmation(db, registration, attendee, payload = { locale: 'fr' }) {
  return db.enqueueEmail({
    kind: 'confirmation',
    to_email: attendee.email,
    registration_id: registration.id,
    payload,
  });
}

const outboxRows = (db) => [...db.tables.email_outbox.values()];

test('confirmation with a kept manage token reuses it and clears it from the payload', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await db.updateRegistration(registration.id, {
    manage_token_hash: hashManageToken('kept-token-123'),
  });
  await enqueueConfirmation(db, registration, attendee, {
    locale: 'fr',
    manage_token: 'kept-token-123',
  });
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.ok(calls[0].body.html.includes('manage=kept-token-123'));
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.manage_token_hash, hashManageToken('kept-token-123'));
  assert.deepEqual(outboxRows(db)[0].payload, { locale: 'fr' });
});

test('confirmation with a stale kept token falls back to rotation', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee, {
    locale: 'fr',
    manage_token: 'stale-token-999',
  });
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.ok(!calls[0].body.html.includes('manage=stale-token-999'));
  const match = calls[0].body.html.match(/manage=([A-Za-z0-9_-]+)/);
  assert.ok(match);
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.manage_token_hash, hashManageToken(match[1]));
  assert.deepEqual(outboxRows(db)[0].payload, { locale: 'fr' });
});

test('processOutbox confirmation for a team leader carries the team line', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db, {
    team: { name: 'Les Hackers', isLeader: true },
  });
  await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.match(calls[0].body.html, /Équipe : Les Hackers \(chef d'équipe\)/);
  assert.match(calls[0].body.text, /Équipe : Les Hackers \(chef d'équipe\)/);
});

test('processOutbox reminder for a team member carries the team line', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db, {
    locale: 'en',
    team: { name: 'Les Hackers', isLeader: false },
  });
  await db.enqueueEmail({
    kind: 'reminder',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale: 'en' },
  });
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.match(calls[0].body.html, /Team: Les Hackers \(member\)/);
  assert.match(calls[0].body.text, /Team: Les Hackers \(member\)/);
});

test('processOutbox confirmation still sends when the linked team row is gone', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration, team } = await seedRegistration(db, {
    team: { name: 'Les Hackers', isLeader: true },
  });
  // Simulate the team row disappearing under a live team_id (the FK is
  // on delete set null, so this is a race, not a state): the send must
  // degrade to no team line, never fail.
  db.tables.teams.delete(team.id);
  await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(summary.sent, 1);
  assert.doesNotMatch(calls[0].body.html, /Équipe :/);
  assert.doesNotMatch(calls[0].body.text, /Équipe :/);
});

// --- qr.js ---

test('buildCheckinUrl formats the staff check-in URL', () => {
  assert.equal(
    buildCheckinUrl('SLW-2027-ABC234', 'tok123'),
    'https://www.soli-ways.online/checkin?t=SLW-2027-ABC234.tok123',
  );
});

test('qrPngBuffer returns a PNG buffer', async () => {
  const buf = await qrPngBuffer('https://www.soli-ways.online/checkin?t=SLW-2027-ABC234.tok123');
  assert.equal(Buffer.isBuffer(buf), true);
  assert.deepEqual(buf.subarray(0, 4), PNG_MAGIC);
});

// --- templates ---

const templateArgs = (overrides = {}) => ({
  attendee: { first_name: 'Yassir', last_name: 'Test', email: 'yassir@example.ma', locale: 'fr' },
  registration: { reference: 'SLW-2027-ABC234' },
  days: ['2027-04-13', '2027-04-14'],
  workshops: [
    { slot: 'am', title_fr: 'Développement Web', title_en: 'Web Development' },
    { slot: 'pm', title_fr: 'Automatisation n8n', title_en: 'n8n Automation' },
  ],
  locale: 'fr',
  manageUrl: 'https://www.soli-ways.online/inscription?manage=tok-abc',
  checkinUrl: 'https://www.soli-ways.online/checkin?t=SLW-2027-ABC234.qr-tok',
  ...overrides,
});

test('FR confirmation: subject, reference, days, workshops, venue, opening, freeze, links', () => {
  const email = renderConfirmationEmail(templateArgs());
  assert.equal(email.subject, 'SOLIWAYS 2027 — votre inscription SLW-2027-ABC234');
  for (const content of [email.html, email.text]) {
    assert.match(content, /SLW-2027-ABC234/);
    assert.match(content, /13 avril 2027/);
    assert.match(content, /14 avril 2027/);
    assert.match(content, /Développement Web/);
    assert.match(content, /Automatisation n8n/);
    assert.match(content, /SOLICODE/);
    assert.match(content, /14:00/);
    assert.match(content, /11 avril 2027/);
    assert.match(content, /manage=tok-abc/);
    // The badge is the QR attachment; the staff check-in URL itself is
    // never emailed as an attendee link (fix wave item 7).
    assert.doesNotMatch(content, /checkin\?t=/);
    assert.match(content, /QR code/);
  }
  // Branded HTML: inline QR (cid) + hosted logo + manage CTA.
  assert.match(email.html, /src="cid:qr"/);
  assert.match(email.html, /logo-wordmark-dark\.png/);
  assert.match(email.html, /Gérer mon inscription/);
  assert.match(email.text, /[Mm]atin/);
  assert.match(email.text, /[Aa]près-midi/);
});

test('EN confirmation differs: EN subject, day labels, workshop titles, EN manage link', () => {
  const email = renderConfirmationEmail(
    templateArgs({
      locale: 'en',
      manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok-abc',
    }),
  );
  assert.equal(email.subject, 'SOLIWAYS 2027 — your registration SLW-2027-ABC234');
  assert.match(email.text, /13 April 2027/);
  assert.match(email.text, /Web Development/);
  assert.match(email.text, /n8n Automation/);
  assert.match(email.text, /Morning/);
  assert.match(email.text, /Afternoon/);
  assert.match(email.text, /11 April 2027/);
  assert.match(email.text, /\/en\/registration\?manage=tok-abc/);
  assert.doesNotMatch(email.text, /avril/);
});

test('confirmation without Day 1 omits the opening line', () => {
  const email = renderConfirmationEmail(templateArgs({ days: ['2027-04-15'] }));
  assert.match(email.text, /15 avril 2027/);
  assert.doesNotMatch(email.text, /14:00/);
});

test('confirmation HTML escapes attendee-provided names', () => {
  const email = renderConfirmationEmail(
    templateArgs({
      attendee: {
        first_name: '<script>alert(1)</script>',
        last_name: 'Test & "Co"',
        email: 'yassir@example.ma',
        locale: 'fr',
      },
    }),
  );
  assert.doesNotMatch(email.html, /<script>alert/);
  assert.match(email.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(email.html, /Test &amp; &quot;Co&quot;/);
});

test('confirmation with a team shows the team line (FR leader/member, EN leader/member)', () => {
  const frLeader = renderConfirmationEmail(
    templateArgs({ team: { name: 'Les Hackers', isLeader: true } }),
  );
  assert.match(frLeader.html, /Équipe : Les Hackers \(chef d'équipe\)/);
  assert.match(frLeader.text, /Équipe : Les Hackers \(chef d'équipe\)/);
  const frMember = renderConfirmationEmail(
    templateArgs({ team: { name: 'Les Hackers', isLeader: false } }),
  );
  assert.match(frMember.html, /Équipe : Les Hackers \(membre\)/);
  assert.match(frMember.text, /Équipe : Les Hackers \(membre\)/);
  const enArgs = {
    locale: 'en',
    manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok-abc',
  };
  const enLeader = renderConfirmationEmail(
    templateArgs({ ...enArgs, team: { name: 'Les Hackers', isLeader: true } }),
  );
  assert.match(enLeader.html, /Team: Les Hackers \(team leader\)/);
  assert.match(enLeader.text, /Team: Les Hackers \(team leader\)/);
  const enMember = renderConfirmationEmail(
    templateArgs({ ...enArgs, team: { name: 'Les Hackers', isLeader: false } }),
  );
  assert.match(enMember.html, /Team: Les Hackers \(member\)/);
  assert.match(enMember.text, /Team: Les Hackers \(member\)/);
});

test('confirmation without a team has no team line', () => {
  const fr = renderConfirmationEmail(templateArgs());
  assert.doesNotMatch(fr.html, /Équipe :/);
  assert.doesNotMatch(fr.text, /Équipe :/);
  const en = renderConfirmationEmail(
    templateArgs({
      locale: 'en',
      manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok-abc',
    }),
  );
  assert.doesNotMatch(en.html, /Team: /);
  assert.doesNotMatch(en.text, /Team: /);
});

test('confirmation HTML escapes the team name', () => {
  const email = renderConfirmationEmail(
    templateArgs({ team: { name: '<script>alert(1)</script>', isLeader: true } }),
  );
  assert.doesNotMatch(email.html, /<script>alert/);
  assert.match(email.html, /Équipe : &lt;script&gt;alert\(1\)&lt;\/script&gt; \(chef d'équipe\)/);
});

test('reminder with a team shows the team line (FR member, EN leader)', () => {
  const fr = renderReminderEmail(
    templateArgs({ team: { name: 'Les Hackers', isLeader: false } }),
  );
  assert.match(fr.html, /Équipe : Les Hackers \(membre\)/);
  assert.match(fr.text, /Équipe : Les Hackers \(membre\)/);
  const en = renderReminderEmail(
    templateArgs({
      locale: 'en',
      manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok-abc',
      team: { name: 'Les Hackers', isLeader: true },
    }),
  );
  assert.match(en.html, /Team: Les Hackers \(team leader\)/);
  assert.match(en.text, /Team: Les Hackers \(team leader\)/);
  const noTeam = renderReminderEmail(templateArgs());
  assert.doesNotMatch(noTeam.html, /Équipe :/);
  assert.doesNotMatch(noTeam.text, /Équipe :/);
});

test('manage-link email FR/EN subjects and link', () => {
  const fr = renderManageLinkEmail(templateArgs());
  assert.equal(fr.subject, 'SOLIWAYS 2027 — gérer votre inscription');
  assert.match(fr.text, /manage=tok-abc/);
  const en = renderManageLinkEmail(
    templateArgs({
      locale: 'en',
      manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok-abc',
    }),
  );
  assert.equal(en.subject, 'SOLIWAYS 2027 — manage your registration');
  assert.match(en.text, /\/en\/registration\?manage=tok-abc/);
});

// --- sendEmail ---

test('sendEmail posts to Resend with bearer auth, from, and base64 attachment', async () => {
  const calls = [];
  const deps = makeDeps(createFakeDb(), { fetchImpl: okFetch(calls) });
  await sendEmail(
    {
      to: 'yassir@example.ma',
      subject: 'Sujet',
      html: '<p>Bonjour</p>',
      text: 'Bonjour',
      attachments: [
        { filename: 'qr.png', content: Buffer.from('png-bytes'), content_type: 'image/png' },
      ],
    },
    deps,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer test-resend-key');
  assert.equal(calls[0].body.from, 'SOLIWAYS <inscription@soli-ways.online>');
  assert.deepEqual(calls[0].body.to, ['yassir@example.ma']);
  assert.equal(calls[0].body.subject, 'Sujet');
  assert.equal(calls[0].body.attachments[0].filename, 'qr.png');
  assert.equal(calls[0].body.attachments[0].content_type, 'image/png');
  assert.equal(
    Buffer.from(calls[0].body.attachments[0].content, 'base64').toString(),
    'png-bytes',
  );
});

test('sendEmail without API key throws a typed config error', async () => {
  const deps = makeDeps(createFakeDb(), { resendApiKey: undefined });
  await assert.rejects(
    sendEmail({ to: 'a@b.ma', subject: 's', html: 'h', text: 't' }, deps),
    (err) => err.code === 'email_config',
  );
});

test('sendEmail on non-2xx throws with the status', async () => {
  const deps = makeDeps(createFakeDb(), { fetchImpl: failingFetch([], 500) });
  await assert.rejects(
    sendEmail({ to: 'a@b.ma', subject: 's', html: 'h', text: 't' }, deps),
    (err) => err.status === 500,
  );
});

// --- processOutbox ---

test('processOutbox ok fetch: sent, QR attachment + verifiable token, manage hash rotated to emailed token', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));

  assert.equal(summary.sent, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'sent');
  assert.equal(row.sent_at, NOW.toISOString());

  assert.equal(calls.length, 1);
  const body = calls[0].body;
  assert.deepEqual(body.to, ['yassir@example.ma']);
  assert.equal(body.subject, 'SOLIWAYS 2027 — votre inscription SLW-2027-ABC234');
  assert.equal(body.attachments[0].filename, 'qr.png');
  assert.equal(body.attachments[0].content_type, 'image/png');
  // Inline (cid) copy for the HTML body + regular attachment copy.
  assert.equal(body.attachments[0].content_id, 'qr');
  assert.equal(body.attachments[1].filename, 'qr.png');
  assert.equal(body.attachments[1].content_id, undefined);
  assert.deepEqual(
    Buffer.from(body.attachments[0].content, 'base64').subarray(0, 4),
    PNG_MAGIC,
  );
  // The badge travels as the QR attachment (the staff check-in URL
  // is not an attendee link): the PNG must encode the check-in URL
  // carrying a verifiable token for this reference.
  assert.doesNotMatch(body.text, /checkin\?t=/);
  const expectedPng = await qrPngBuffer(
    buildCheckinUrl('SLW-2027-ABC234', signQrToken('SLW-2027-ABC234', QR_SECRET)),
  );
  assert.deepEqual(Buffer.from(body.attachments[0].content, 'base64'), expectedPng);

  const manageMatch = body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/);
  assert.ok(manageMatch, 'manage link in email text');
  const stored = await db.findRegistrationById(registration.id);
  assert.notEqual(stored.manage_token_hash, 'initial-hash');
  assert.equal(stored.manage_token_hash, hashManageToken(manageMatch[1]));
  // Dual-token window (audit H6): the replaced hash survives as prev
  // so the previously emailed link keeps working.
  assert.equal(stored.manage_token_prev_hash, 'initial-hash');
  assert.equal(stored.manage_token_expires_at, '2027-04-17T23:59:59Z');
  // The raw token is never persisted in the outbox payload.
  assert.deepEqual(row.payload, { locale: 'fr' });
});

test('processOutbox failing fetch (500): row pending attempts=1 with backoff + last_error, registration untouched', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 500) }));

  assert.equal(summary.sent, 0);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
  assert.equal(row.next_attempt_at, new Date(NOW.getTime() + 2 * 60 * 1000).toISOString());
  assert.match(row.last_error, /HTTP 500/);
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.status, 'active');
  assert.equal(stored.manage_token_hash, 'initial-hash');
});

test('processOutbox Resend 429: rescheduled to next UTC day 00:05 without consuming an attempt', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 429) }));

  assert.equal(summary.sent, 0);
  assert.equal(summary.retried, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  // The daily-cap 429 must not burn one of the 5 attempts: the row
  // queues across days (spec D10) instead of dying on opening day.
  assert.equal(row.attempts, 0);
  assert.equal(row.next_attempt_at, '2027-03-21T00:05:00.000Z');
  assert.match(row.last_error, /HTTP 429/);
});

test('processOutbox Resend 429: a transient manage token is dropped from the parked payload (audit M5)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  // Manage-save style payload: carries the just-authenticated token.
  await db.enqueueEmail({
    kind: 'confirmation',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale: 'fr', manage_token: 'kept-token-123' },
  });
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 429) }));
  assert.equal(summary.retried, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 0);
  // The bearer secret must not rest in the outbox while the row is
  // parked until tomorrow: the next send rotates normally.
  assert.equal('manage_token' in (row.payload ?? {}), false);
  assert.equal(row.payload.locale, 'fr');
});

test('processOutbox: successful send after a failure clears last_error', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  const enqueued = await enqueueConfirmation(db, registration, attendee);
  await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 500) }));
  assert.match(outboxRows(db)[0].last_error, /HTTP 500/);
  await db.markEmail(enqueued.id, { next_attempt_at: null });
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch([]) }));
  assert.equal(summary.sent, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'sent');
  assert.equal(row.last_error, null);
});

test('processOutbox time budget: stops claiming once the budget is spent', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  for (const email of ['a@example.ma', 'b@example.ma', 'c@example.ma']) {
    await db.enqueueEmail({ kind: 'announcement', to_email: email, payload: { locale: 'fr' } });
  }
  let clockMs = 0;
  const slowFetch = async () => {
    clockMs += 5000;
    return { ok: true, status: 200, json: async () => ({ id: 'msg' }) };
  };
  const summary = await processOutbox(
    db,
    makeDeps(db, { fetchImpl: slowFetch, nowMs: () => clockMs }),
    20,
    { budgetMs: 8000 },
  );
  // Row 1 claims at 0ms, row 2 at 5000ms; after row 2 the clock reads
  // 10000ms, past the 8000ms budget, so row 3 is never claimed.
  assert.equal(summary.sent, 2);
  const pending = outboxRows(db).filter((r) => r.status === 'pending');
  assert.equal(pending.length, 1);
});

test('confirmation copy: QR presented at the entrance, resend guidance, no staff link', () => {
  const fr = renderConfirmationEmail({
    ...templateArgs(),
    manageUrl: 'https://www.soli-ways.online/inscription?manage=tok',
    checkinUrl: 'https://www.soli-ways.online/checkin?t=SLW-2027-ABC234.qr-tok',
  });
  assert.match(fr.text, /Présentez ce QR code à l'entrée/);
  assert.match(fr.text, /https:\/\/www\.soli-ways\.online\/inscription/);
  assert.doesNotMatch(fr.text, /checkin\?t=/);
  assert.doesNotMatch(fr.text, /utilisez ce lien/);

  const en = renderConfirmationEmail({
    ...templateArgs({ locale: 'en' }),
    manageUrl: 'https://www.soli-ways.online/en/registration?manage=tok',
    checkinUrl: 'https://www.soli-ways.online/checkin?t=SLW-2027-ABC234.qr-tok',
  });
  assert.match(en.text, /Show this QR code at the entrance/);
  assert.match(en.text, /https:\/\/www\.soli-ways\.online\/en\/registration/);
  assert.doesNotMatch(en.text, /checkin\?t=/);
  assert.doesNotMatch(en.text, /use this link/);
});

test('processOutbox: fifth failure marks the row failed', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  const row = await enqueueConfirmation(db, registration, attendee);
  await db.markEmail(row.id, { attempts: 4 });
  await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 500) }));
  const [updated] = outboxRows(db);
  assert.equal(updated.attempts, 5);
  assert.equal(updated.status, 'failed');
});

test('processOutbox: backup fifth failure clears the CSV payload', async () => {
  const db = createFakeDb();
  const csvBase64 = Buffer.from('reference,email\r\nSLW-2027-ABC234,yassir@example.ma\r\n', 'utf8').toString('base64');
  const row = await db.enqueueEmail({
    kind: 'backup',
    to_email: 'backup@example.ma',
    payload: {
      filename: 'registrations-2027-03-20.csv',
      date: '2027-03-20',
      csv_base64: csvBase64,
    },
  });
  await db.markEmail(row.id, { attempts: 4 });

  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: failingFetch([], 500) }));

  assert.equal(summary.failed, 1);
  const [updated] = outboxRows(db);
  assert.equal(updated.attempts, 5);
  assert.equal(updated.status, 'failed');
  assert.deepEqual(updated.payload, {});
});

test('processOutbox missing API key: retryable, no crash', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  const summary = await processOutbox(db, makeDeps(db, { resendApiKey: undefined }));
  assert.equal(summary.sent, 0);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
});

test('processOutbox skips cancelled registrations without calling Resend', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db, { status: 'cancelled' });
  await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  const summary = await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(calls.length, 0);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.sent, 0);
  const [row] = outboxRows(db);
  // Nothing was sent, so the row is 'skipped', never 'sent'.
  assert.equal(row.status, 'skipped');
  assert.equal(row.sent_at, null);
});

test('drainOutbox: backlog of only-skipped rows drains fully across rounds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  // Five confirmations for cancelled registrations: every row skips,
  // so no round ever sends or retries. With a 2-row round limit the
  // backlog needs three rounds; skips must count as progress or the
  // drain stops after round one with rows still pending.
  for (let i = 0; i < 5; i += 1) {
    const attendee = await db.createAttendee({
      first_name: 'Cancelled',
      last_name: `Person ${i}`,
      email: `cancelled${i}@example.ma`,
      phone: '+212600000000',
      city: 'Tangier',
      profile: 'developer',
      locale: 'fr',
      consent_version: 'v1-2026-12',
      consent_at: NOW.toISOString(),
    });
    const registration = await db.createRegistration({
      attendee_id: attendee.id,
      reference: `SLW-2027-CAN00${i}`,
      status: 'cancelled',
      qr_token_hash: 'unused-in-tests',
      manage_token_hash: 'initial-hash',
      manage_token_expires_at: '2027-04-17T23:59:59Z',
      is_test: false,
    });
    await enqueueConfirmation(db, registration, attendee);
  }
  const calls = [];
  const summary = await drainOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }), { limit: 2 });
  assert.equal(summary.skipped, 5);
  assert.equal(summary.sent, 0);
  assert.equal(summary.failed, 0);
  assert.equal(summary.retried, 0);
  assert.equal(calls.length, 0);
  assert.equal(outboxRows(db).filter((r) => r.status === 'pending').length, 0);
  assert.equal(outboxRows(db).filter((r) => r.status === 'skipped').length, 5);
});

test('processOutbox sends manage_link kind with fresh token, no QR attachment', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db, { locale: 'en' });
  await db.enqueueEmail({
    kind: 'manage_link',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: { locale: 'en' },
  });
  const calls = [];
  await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.subject, 'SOLIWAYS 2027 — manage your registration');
  assert.equal(calls[0].body.attachments, undefined);
  const manageMatch = calls[0].body.text.match(/\/en\/registration\?manage=([A-Za-z0-9_-]+)/);
  assert.ok(manageMatch);
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.manage_token_hash, hashManageToken(manageMatch[1]));
});

test('processOutbox falls back to attendee locale when payload has none', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db, { locale: 'en' });
  await enqueueConfirmation(db, registration, attendee, {});
  const calls = [];
  await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(calls[0].body.subject, 'SOLIWAYS 2027 — your registration SLW-2027-ABC234');
});

test('processOutbox marks unknown kinds failed without calling Resend', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await db.enqueueEmail({
    kind: 'bogus',
    to_email: attendee.email,
    registration_id: registration.id,
    payload: {},
  });
  const calls = [];
  await processOutbox(db, makeDeps(db, { fetchImpl: okFetch(calls) }));
  assert.equal(calls.length, 0);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'failed');
});

// --- fix round 1: claiming, lease recovery, persist-after-send ---

test('two concurrent processOutbox calls send a row exactly once', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  // Both processors fetch the same due snapshot (the race the reviewer
  // found); the claim must decide the single sender.
  const snapshot = await db.pendingEmails(20);
  const racingDb = { ...db, pendingEmails: async () => snapshot.map((r) => ({ ...r })) };
  const calls = [];
  const deps = makeDeps(db, { fetchImpl: okFetch(calls) });
  const [s1, s2] = await Promise.all([
    processOutbox(racingDb, deps),
    processOutbox(racingDb, deps),
  ]);

  assert.equal(calls.length, 1, 'exactly one Resend call');
  assert.equal(s1.sent + s2.sent, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'sent');
  assert.equal(row.sent_at, NOW.toISOString());
  // The one delivered email carries the token whose hash was persisted.
  const manageMatch = calls[0].body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/);
  assert.ok(manageMatch);
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.manage_token_hash, hashManageToken(manageMatch[1]));
});

test('expired claim lease is re-claimed and sent; active lease is left alone', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  const row = await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  const deps = makeDeps(db, { fetchImpl: okFetch(calls) });

  // A live lease (another processor mid-send) must not be stolen.
  await db.markEmail(row.id, { status: 'sending', next_attempt_at: '2999-01-01T00:00:00Z' });
  await processOutbox(db, deps);
  assert.equal(calls.length, 0);
  assert.equal(outboxRows(db)[0].status, 'sending');

  // The claiming processor died: lease in the past. The row recovers.
  await db.markEmail(row.id, { status: 'sending', next_attempt_at: '2026-01-01T00:00:00Z' });
  const summary = await processOutbox(db, deps);
  assert.equal(summary.sent, 1);
  assert.equal(calls.length, 1);
  assert.equal(outboxRows(db)[0].status, 'sent');
});

test('persist failure after send: row retries, hash changes only on the successful retry', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration } = await seedRegistration(db);
  await enqueueConfirmation(db, registration, attendee);
  const calls = [];
  let persistFailures = 1;
  const flakyDb = {
    ...db,
    updateRegistration: async (id, patch) => {
      if (persistFailures > 0 && patch.manage_token_hash) {
        persistFailures -= 1;
        throw new Error('db down');
      }
      return db.updateRegistration(id, patch);
    },
  };
  const deps = makeDeps(db, { fetchImpl: okFetch(calls) });

  // Resend accepts, persisting the emailed token's hash throws: the row
  // must go back to pending (its emailed link is dead) and the stored
  // hash must not have moved.
  await processOutbox(flakyDb, deps);
  assert.equal(calls.length, 1);
  let [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
  assert.equal(
    (await db.findRegistrationById(registration.id)).manage_token_hash,
    'initial-hash',
  );

  // Backoff elapsed; the retry sends a fresh token and persists its hash.
  await db.markEmail(row.id, { next_attempt_at: '2026-01-01T00:00:00Z' });
  await processOutbox(flakyDb, deps);
  assert.equal(calls.length, 2);
  [row] = outboxRows(db);
  assert.equal(row.status, 'sent');
  const firstToken = calls[0].body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/)[1];
  const secondToken = calls[1].body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/)[1];
  assert.notEqual(secondToken, firstToken);
  assert.equal(
    (await db.findRegistrationById(registration.id)).manage_token_hash,
    hashManageToken(secondToken),
  );
});

// --- POST /api/resend-qr ---

function resendRequest(body) {
  return new Request('http://x/api/resend-qr', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('resend-qr match: 200 ok, email sent, manage hash rotated to the emailed token', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration } = await seedRegistration(db);
  const calls = [];
  const res = await handleRequest(
    resendRequest({ email: '  YASSIR@Example.MA ', reference: 'SLW-2027-ABC234' }),
    makeDeps(db, { fetchImpl: okFetch(calls) }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
  assert.equal(calls.length, 1);
  const manageMatch = calls[0].body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/);
  assert.ok(manageMatch);
  const stored = await db.findRegistrationById(registration.id);
  assert.equal(stored.manage_token_hash, hashManageToken(manageMatch[1]));
});

test('resend-qr accepts a lowercase-typed reference', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  await seedRegistration(db);
  const calls = [];
  const res = await handleRequest(
    resendRequest({ email: 'yassir@example.ma', reference: ' slw-2027-abc234 ' }),
    makeDeps(db, { fetchImpl: okFetch(calls) }),
  );
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(outboxRows(db)[0].status, 'sent');
});

test('resend-qr with Resend down: still 200, row pending attempts=1', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  await seedRegistration(db);
  const res = await handleRequest(
    resendRequest({ email: 'yassir@example.ma', reference: 'SLW-2027-ABC234' }),
    makeDeps(db, { fetchImpl: failingFetch([], 500) }),
  );
  assert.equal(res.status, 200);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
});

test('resend-qr non-matches stay neutral: wrong reference, wrong email, cancelled, missing fields', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration } = await seedRegistration(db);
  const deps = makeDeps(db);
  for (const body of [
    { email: 'yassir@example.ma', reference: 'SLW-2027-ZZZ999' },
    { email: 'other@example.ma', reference: 'SLW-2027-ABC234' },
    { email: 'yassir@example.ma' },
    {},
  ]) {
    const res = await handleRequest(resendRequest(body), deps);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  }
  await db.updateRegistration(registration.id, { status: 'cancelled' });
  const res = await handleRequest(
    resendRequest({ email: 'yassir@example.ma', reference: 'SLW-2027-ABC234' }),
    deps,
  );
  assert.equal(res.status, 200);
  assert.equal(outboxRows(db).length, 0);
});

test('resend-qr malformed JSON → 400 invalid_json', async () => {
  const db = createFakeDb();
  const res = await handleRequest(resendRequest('{not json'), makeDeps(db));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_json');
});

test('resend-qr answers no faster than the constant time floor, match or not (audit M12)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  await seedRegistration(db);
  const deps = makeDeps(db, { fetchImpl: okFetch([]) });

  const noMatchStart = Date.now();
  const noMatch = await handleRequest(
    resendRequest({ email: 'nobody@example.ma', reference: 'SLW-2027-ZZZZZZ' }),
    deps,
  );
  const noMatchMs = Date.now() - noMatchStart;
  assert.equal(noMatch.status, 200);
  assert.ok(noMatchMs >= 750, `no-match answered in ${noMatchMs}ms, below the 800ms floor`);

  const matchStart = Date.now();
  const match = await handleRequest(
    resendRequest({ email: 'yassir@example.ma', reference: 'SLW-2027-ABC234' }),
    deps,
  );
  const matchMs = Date.now() - matchStart;
  assert.equal(match.status, 200);
  assert.ok(matchMs >= 750, `match answered in ${matchMs}ms, below the 800ms floor`);
});

test('resend-qr rate limit: 4th request in an hour enqueues nothing', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  await seedRegistration(db);
  const deps = makeDeps(db, { fetchImpl: failingFetch([]) });
  for (let i = 0; i < 4; i += 1) {
    const res = await handleRequest(
      resendRequest({ email: 'yassir@example.ma', reference: 'SLW-2027-ABC234' }),
      deps,
    );
    assert.equal(res.status, 200);
  }
  assert.equal(outboxRows(db).length, 3);
});

// --- register integration (Review Focus pin) ---

function registerRequest(body) {
  return new Request('http://x/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const validBody = {
  first_name: 'Yassir',
  last_name: 'Test',
  email: 'yassir@example.ma',
  phone: '+212 613 623 407',
  city: 'Tangier',
  profile: 'developer',
  organization: '',
  days: ['2027-04-13', '2027-04-14'],
  workshop_am: 'w-am-1',
  workshop_pm: 'w-pm-1',
  consent: true,
  locale: 'fr',
};

test('register with Resend down: still 201, no QR token in response (audit H1), outbox pending attempts=1', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(validBody),
    makeDeps(db, { fetchImpl: failingFetch([], 500) }),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal('qr_token' in body, false);
  const reg = await db.findRegistrationByReference(body.reference);
  assert.equal(reg.status, 'active');
  const [row] = outboxRows(db);
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 1);
});

test('duplicate submission with Resend down leaves the stored manage hash unchanged', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const calls = [];
  const first = await handleRequest(
    registerRequest(validBody),
    makeDeps(db, { fetchImpl: okFetch(calls) }),
  );
  assert.equal(first.status, 201);
  const { reference } = await first.json();
  const before = await db.findRegistrationByReference(reference);
  // The working link from the confirmation email:
  const emailedToken = calls[0].body.text.match(/inscription\?manage=([A-Za-z0-9_-]+)/)[1];
  assert.equal(before.manage_token_hash, hashManageToken(emailedToken));

  // Duplicate submission while Resend is failing: the manage-link email
  // cannot send, so the existing link must stay valid.
  const second = await handleRequest(
    registerRequest(validBody),
    makeDeps(db, { fetchImpl: failingFetch([], 500) }),
  );
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { status: 'manage_link_sent' });
  const after = await db.findRegistrationByReference(reference);
  assert.equal(after.manage_token_hash, before.manage_token_hash);
  const manageRow = outboxRows(db).find((r) => r.kind === 'manage_link');
  assert.equal(manageRow.status, 'pending');
  assert.equal(manageRow.attempts, 1);
});

test('register with Resend up: confirmation email sent during the request', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const calls = [];
  const res = await handleRequest(
    registerRequest(validBody),
    makeDeps(db, { fetchImpl: okFetch(calls) }),
  );
  assert.equal(res.status, 201);
  assert.equal(calls.length, 1);
  const [row] = outboxRows(db);
  assert.equal(row.status, 'sent');
});
