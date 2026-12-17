import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { issueManageToken, hashManageToken } from '../api/_lib/tokens.js';
import { resetManageRateLimits, FREEZE_AT } from '../api/_lib/handlers/manage.js';
import { validateManageUpdate } from '../api/_lib/validate.js';

const BEFORE_FREEZE = new Date('2027-04-01T10:00:00Z');
const EXPIRES_AT = '2027-04-17T23:59:59Z';

beforeEach(() => resetManageRateLimits());

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Web', title_en: 'Web', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-am-2', slug: 'ai', title_fr: 'IA', title_en: 'AI', slot: 'am', sort_order: 2 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'sec', title_fr: 'Secu', title_en: 'Security', slot: 'pm', sort_order: 3 });
  await db.createWorkshop({ id: 'w-pm-2', slug: 'n8n', title_fr: 'n8n', title_en: 'n8n', slot: 'pm', sort_order: 4 });
}

// Creates an attendee + active registration with a known manage token.
async function seedRegistration(db, { days = ['2027-04-13', '2027-04-14'], choices = [], status = 'active', expiresAt = EXPIRES_AT } = {}) {
  const attendee = await db.createAttendee({
    first_name: 'Yassir',
    last_name: 'Test',
    email: 'yassir@example.ma',
    phone: '+212 613 623 407',
    city: 'Tangier',
    profile: 'developer',
    organization: 'Aurasoli',
    locale: 'fr',
    consent_version: 'v1-2026-12',
  });
  const manage = issueManageToken();
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference: 'SLW-2027-ABCDEF',
    status,
    qr_token_hash: 'qr-hash',
    manage_token_hash: manage.hash,
    manage_token_expires_at: expiresAt,
    is_test: false,
  });
  await db.setRegistrationDays(registration.id, days);
  if (choices.length) await db.setWorkshopChoices(registration.id, choices);
  return { attendee, registration, token: manage.token };
}

function makeDeps(db, now = BEFORE_FREEZE) {
  return { db, now: () => new Date(now) };
}

const getReq = (token) => new Request(`http://x/api/manage/${token}`);
const postReq = (token, body) =>
  new Request(`http://x/api/manage/${token}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const cancelReq = (token) =>
  new Request(`http://x/api/manage/${token}/cancel`, { method: 'POST' });

const codes = (body) => (body.errors ?? []).map((e) => `${e.field}:${e.code}`);

// --- GET ---

test('GET returns the registration summary with editable=true before the freeze', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db, {
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
  });
  const res = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.reference, 'SLW-2027-ABCDEF');
  assert.equal(body.status, 'active');
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(body.workshops, { am: 'w-am-1', pm: 'w-pm-2' });
  assert.deepEqual(body.attendee, {
    first_name: 'Yassir',
    last_name: 'Test',
    email: 'yassir@example.ma',
    phone: '+212 613 623 407',
    city: 'Tangier',
    profile: 'developer',
    organization: 'Aurasoli',
    locale: 'fr',
  });
  assert.equal(body.editable, true);
});

test('GET with an unknown token -> 401 invalid_token', async () => {
  const db = createFakeDb();
  await seedRegistration(db);
  const res = await handleRequest(getReq('not-a-real-token'), makeDeps(db));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'invalid_token');
});

test('GET with an expired token -> 401 invalid_token (same as unknown)', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db);
  const afterExpiry = new Date('2027-04-18T00:00:00Z');
  const res = await handleRequest(getReq(token), makeDeps(db, afterExpiry));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'invalid_token');
});

// Fail closed: a missing expiry must never make the bearer token
// immortal — the expiry is its only time bound.
test('missing or unparseable token expiry -> 401 on GET and POST', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db, { expiresAt: null });

  const get = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(get.status, 401);
  assert.equal((await get.json()).error, 'invalid_token');

  const post = await handleRequest(postReq(token, { city: 'Rabat' }), makeDeps(db));
  assert.equal(post.status, 401);
  assert.equal((await post.json()).error, 'invalid_token');

  await db.updateRegistration(registration.id, { manage_token_expires_at: 'not-a-date' });
  const garbage = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(garbage.status, 401);
});

test('GET on an active registration after the freeze returns editable=false', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db);
  const res = await handleRequest(getReq(token), makeDeps(db, new Date(FREEZE_AT + 1)));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'active');
  assert.equal(body.editable, false);
});

test('GET on a cancelled registration returns the minimal summary only (audit M4)', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db, { status: 'cancelled' });
  const res = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  // Minimal cancelled summary: status + reference + day count, and
  // no attendee/team PII behind a link that outlives cancellation.
  assert.deepEqual(Object.keys(body).sort(), ['days_count', 'reference', 'status']);
  assert.equal(body.status, 'cancelled');
  assert.equal(body.reference, 'SLW-2027-ABCDEF');
  assert.equal(body.days_count, 2);
  assert.equal('attendee' in body, false);
  assert.equal('team' in body, false);
});

test('GET is rate-limited per IP at 60/hour (audit L14)', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db);
  for (let i = 0; i < 60; i += 1) {
    const res = await handleRequest(getReq(token), makeDeps(db));
    assert.equal(res.status, 200, `GET #${i + 1} should pass`);
  }
  const limited = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, 'rate_limited');
});

test('GET with no db -> 500 server_config', async () => {
  const res = await handleRequest(getReq('whatever'), { db: null, now: () => new Date(BEFORE_FREEZE) });
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'server_config');
});

// --- POST update ---

test('update before freeze changes days and workshops, persists, enqueues confirmation', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db, {
    choices: [{ workshop_id: 'w-am-1', slot: 'am' }],
  });
  const res = await handleRequest(
    postReq(token, {
      days: ['2027-04-13', '2027-04-14', '2027-04-15'],
      workshops: { am: 'w-am-2', pm: 'w-pm-1' },
    }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14', '2027-04-15']);
  assert.deepEqual(body.workshops, { am: 'w-am-2', pm: 'w-pm-1' });
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-14', '2027-04-15']);
  const choices = await db.listWorkshopChoices(registration.id);
  assert.deepEqual(choices.map((c) => `${c.slot}:${c.workshop_id}`).sort(), ['am:w-am-2', 'pm:w-pm-1']);

  const outbox = [...db.tables.email_outbox.values()];
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].kind, 'confirmation');
  assert.equal(outbox[0].registration_id, registration.id);
  assert.deepEqual(outbox[0].payload, { locale: 'fr', manage_token: token });
});

test('two saves with the same token both succeed (save does not rotate the active link)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);
  // Email deps so the inline outbox fire actually sends (and would
  // rotate the token if the sender did not keep it).
  const calls = [];
  const deps = {
    ...makeDeps(db),
    qrSecret: 'test-qr-secret',
    resendApiKey: 'test-resend-key',
    emailFrom: 'SOLIWAYS <inscription@soli-ways.online>',
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ id: 'msg_1' }) };
    },
  };
  const first = await handleRequest(postReq(token, { days: ['2027-04-13'] }), deps);
  assert.equal(first.status, 200);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].body.html.includes(`manage=${token}`));
  const second = await handleRequest(postReq(token, { days: ['2027-04-13', '2027-04-15'] }), deps);
  assert.equal(second.status, 200);
  const get = await handleRequest(getReq(token), deps);
  assert.equal(get.status, 200);
  const outbox = [...db.tables.email_outbox.values()];
  assert.ok(outbox.every((row) => !('manage_token' in (row.payload ?? {}))));
});

test('update of attendee fields persists (phone, city, profile, organization)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, token } = await seedRegistration(db);
  const res = await handleRequest(
    postReq(token, { phone: '+212 700 000 000', city: 'Rabat', profile: 'student', organization: '' }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  const updated = await db.findAttendeeById(attendee.id);
  assert.equal(updated.phone, '+212 700 000 000');
  assert.equal(updated.city, 'Rabat');
  assert.equal(updated.profile, 'student');
  assert.equal(updated.organization, null);
});

test('partial update keeps untouched days and workshop picks', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db, {
    choices: [{ workshop_id: 'w-pm-2', slot: 'pm' }],
  });
  const res = await handleRequest(postReq(token, { city: 'Agadir' }), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(body.workshops, { am: null, pm: 'w-pm-2' });
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-14']);
});

test('days update keeping Day 2 without a workshops key keeps existing picks', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db, {
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-2', slot: 'pm' },
    ],
  });
  const res = await handleRequest(
    postReq(token, { days: ['2027-04-13', '2027-04-14', '2027-04-15'] }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14', '2027-04-15']);
  assert.deepEqual(body.workshops, { am: 'w-am-1', pm: 'w-pm-2' });
  const choices = await db.listWorkshopChoices(registration.id);
  assert.deepEqual(choices.map((c) => `${c.slot}:${c.workshop_id}`).sort(), ['am:w-am-1', 'pm:w-pm-2']);
});

// Rollback: if a write fails midway, the registration must return to its
// pre-update state and no confirmation email may go out.
test('failed write rolls back days, choices and attendee fields; no email enqueued', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { attendee, registration, token } = await seedRegistration(db, {
    choices: [{ workshop_id: 'w-am-1', slot: 'am' }],
  });

  // The update path writes attendee patch + days first, then choices;
  // make that choices write throw once (the rollback write succeeds).
  const realSetChoices = db.setWorkshopChoices.bind(db);
  let setChoicesCalls = 0;
  db.setWorkshopChoices = async (id, choices) => {
    setChoicesCalls += 1;
    if (setChoicesCalls === 1) throw new Error('simulated write failure');
    return realSetChoices(id, choices);
  };

  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(
      postReq(token, {
        city: 'Rabat',
        phone: '+212 700 000 000',
        days: ['2027-04-14', '2027-04-15'],
        workshops: { am: 'w-am-2', pm: 'w-pm-1' },
      }),
      makeDeps(db),
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'internal');
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-14']);
  const choices = await db.listWorkshopChoices(registration.id);
  assert.deepEqual(choices.map((c) => `${c.slot}:${c.workshop_id}`), ['am:w-am-1']);
  const restored = await db.findAttendeeById(attendee.id);
  assert.equal(restored.city, 'Tangier');
  assert.equal(restored.phone, '+212 613 623 407');
  assert.equal([...db.tables.email_outbox.values()].length, 0);
});

test('removing Day 2 clears workshop choices', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db, {
    choices: [
      { workshop_id: 'w-am-1', slot: 'am' },
      { workshop_id: 'w-pm-1', slot: 'pm' },
    ],
  });
  const res = await handleRequest(postReq(token, { days: ['2027-04-13', '2027-04-15'] }), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).workshops, { am: null, pm: null });
  assert.deepEqual(await db.listWorkshopChoices(registration.id), []);
});

test('workshop picks without Day 2 -> 422 workshop_without_day2', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);
  const res = await handleRequest(
    postReq(token, { days: ['2027-04-13'], workshops: { am: 'w-am-1', pm: null } }),
    makeDeps(db),
  );
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('workshops:workshop_without_day2'));
});

test('update after freeze -> 403 frozen; exactly at FREEZE_AT still editable; 1ms later frozen', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);

  const atFreeze = await handleRequest(postReq(token, { city: 'Rabat' }), makeDeps(db, new Date(FREEZE_AT)));
  assert.equal(atFreeze.status, 200);

  const justAfter = await handleRequest(
    postReq(token, { city: 'Fes' }),
    makeDeps(db, new Date(FREEZE_AT + 1)),
  );
  assert.equal(justAfter.status, 403);
  assert.equal((await justAfter.json()).error, 'frozen');

  const later = await handleRequest(
    postReq(token, { city: 'Fes' }),
    makeDeps(db, new Date('2027-04-12T00:00:00Z')),
  );
  assert.equal(later.status, 403);
});

test('removing a checked-in day -> 422 day_checked_in, days unchanged', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db);
  await db.insertCheckin({ registration_id: registration.id, day: '2027-04-13', staff_id: 'staff-1' });
  const res = await handleRequest(postReq(token, { days: ['2027-04-14'] }), makeDeps(db));
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'day_checked_in');
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-14']);
});

test('keeping a checked-in day while changing others succeeds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db);
  await db.insertCheckin({ registration_id: registration.id, day: '2027-04-13', staff_id: 'staff-1' });
  const res = await handleRequest(
    postReq(token, { days: ['2027-04-13', '2027-04-15'] }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-15']);
});

test('email or name change attempt -> 422 immutable', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);

  const emailRes = await handleRequest(postReq(token, { email: 'other@example.ma' }), makeDeps(db));
  assert.equal(emailRes.status, 422);
  assert.ok(codes(await emailRes.json()).includes('email:immutable'));

  const nameRes = await handleRequest(postReq(token, { first_name: 'Someone' }), makeDeps(db));
  assert.equal(nameRes.status, 422);
  assert.ok(codes(await nameRes.json()).includes('first_name:immutable'));

  // Same values (email case-insensitive) are not a change attempt.
  const sameRes = await handleRequest(
    postReq(token, { email: 'YASSIR@example.ma', first_name: 'Yassir', city: 'Rabat' }),
    makeDeps(db),
  );
  assert.equal(sameRes.status, 200);
});

test('invalid update fields -> 422 with field codes', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);

  const cases = [
    [{ phone: '123' }, 'phone:phone_invalid'],
    [{ profile: 'wizard' }, 'profile:profile_invalid'],
    [{ city: '   ' }, 'city:city_required'],
    [{ days: [] }, 'days:days_required'],
    [{ days: ['2027-04-20'] }, 'days:day_invalid'],
    [{ workshops: { am: 'nope', pm: null } }, 'workshop_am:workshop_not_found'],
    [{ workshops: { am: 'w-pm-1', pm: null } }, 'workshop_am:workshop_slot_mismatch'],
    [{ workshops: { am: ['w-am-1', 'w-am-2'], pm: null } }, 'workshop_am:workshop_slot_limit'],
  ];
  for (const [body, expected] of cases) {
    const res = await handleRequest(postReq(token, body), makeDeps(db));
    assert.equal(res.status, 422, `expected 422 for ${expected}`);
    assert.ok(codes(await res.json()).includes(expected), `expected ${expected}`);
  }
});

test('update on a cancelled registration -> 403 cancelled', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db, { status: 'cancelled' });
  const res = await handleRequest(postReq(token, { city: 'Rabat' }), makeDeps(db));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'cancelled');
});

test('update with a wrong token -> 401 invalid_token', async () => {
  const db = createFakeDb();
  await seedRegistration(db);
  const res = await handleRequest(postReq('bogus-token', { city: 'Rabat' }), makeDeps(db));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'invalid_token');
});

test('POST rate limit: 30 per hour per token, 31st -> 429', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);
  for (let i = 0; i < 30; i += 1) {
    const res = await handleRequest(postReq(token, { city: `City${i}` }), makeDeps(db));
    assert.equal(res.status, 200, `request ${i + 1} should pass`);
  }
  const limited = await handleRequest(postReq(token, { city: 'OneTooMany' }), makeDeps(db));
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, 'rate_limited');
  // GET stays unlimited.
  const get = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(get.status, 200);
});

// Guard order: cancelled/frozen are checked before the rate limit, so an
// exhausted token still reports its real state instead of 429.
test('cancelled or frozen past the rate limit still returns 403, not 429', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db);
  for (let i = 0; i < 30; i += 1) {
    const res = await handleRequest(postReq(token, { city: `City${i}` }), makeDeps(db));
    assert.equal(res.status, 200, `request ${i + 1} should pass`);
  }

  const frozen = await handleRequest(
    postReq(token, { city: 'Fes' }),
    makeDeps(db, new Date(FREEZE_AT + 1)),
  );
  assert.equal(frozen.status, 403);
  assert.equal((await frozen.json()).error, 'frozen');

  await db.updateRegistration(registration.id, { status: 'cancelled' });
  const cancelled = await handleRequest(postReq(token, { city: 'Fes' }), makeDeps(db));
  assert.equal(cancelled.status, 403);
  assert.equal((await cancelled.json()).error, 'cancelled');
});

// --- cancel ---

test('cancel nulls both token hashes: the link dies with the cancellation (audit H6)', async () => {
  const db = createFakeDb();
  const { registration, token } = await seedRegistration(db);
  const res = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'cancelled' });
  const row = await db.findRegistrationById(registration.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.manage_token_hash, null);
  assert.equal(row.manage_token_prev_hash, null);

  // Both slots dead: GET and a second cancel answer invalid_token.
  const get = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(get.status, 401);
  assert.equal((await get.json()).error, 'invalid_token');
  const again = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(again.status, 401);
});

test('dual token: previous emailed link still works after a rotation (audit H6)', async () => {
  const db = createFakeDb();
  const { registration, token: oldToken } = await seedRegistration(db);
  // Simulate a sender rotation (resend/duplicate): current -> prev,
  // fresh token becomes current.
  const fresh = issueManageToken();
  await db.updateRegistration(registration.id, {
    manage_token_prev_hash: hashManageToken(oldToken),
    manage_token_hash: fresh.hash,
  });

  const oldGet = await handleRequest(getReq(oldToken), makeDeps(db));
  assert.equal(oldGet.status, 200);
  assert.equal((await oldGet.json()).reference, registration.reference);
  const freshGet = await handleRequest(getReq(fresh.token), makeDeps(db));
  assert.equal(freshGet.status, 200);
});

test('dual token: a prev-token save promotes — fresh current, prev = token used (audit H6)', async () => {
  const db = createFakeDb();
  const { registration, token: oldToken } = await seedRegistration(db);
  const fresh = issueManageToken();
  await db.updateRegistration(registration.id, {
    manage_token_prev_hash: hashManageToken(oldToken),
    manage_token_hash: fresh.hash,
  });

  const save = await handleRequest(postReq(oldToken, { city: 'Fes' }), makeDeps(db));
  assert.equal(save.status, 200);

  const row = await db.findRegistrationById(registration.id);
  assert.equal(row.manage_token_prev_hash, hashManageToken(oldToken));
  assert.notEqual(row.manage_token_hash, fresh.hash);
  assert.notEqual(row.manage_token_hash, hashManageToken(oldToken));
  // The link just used keeps working (now prev); the superseded
  // current is dead; the fresh current is the one emailed by the
  // save confirmation (sender keep-alive matches it).
  assert.equal((await handleRequest(getReq(oldToken), makeDeps(db))).status, 200);
  assert.equal((await handleRequest(getReq(fresh.token), makeDeps(db))).status, 401);
  const [confirmation] = [...db.tables.email_outbox.values()];
  assert.equal(confirmation.kind, 'confirmation');
  // The confirmation carries the promoted fresh token, so the sender
  // keep-alive matches the new current hash (payload token may
  // already be scrubbed if the drain completed the send).
  if (confirmation.payload?.manage_token) {
    assert.equal(hashManageToken(confirmation.payload.manage_token), row.manage_token_hash);
  }
});

test('dual token: a current-token save does not rotate (keep-alive unchanged)', async () => {
  const db = createFakeDb();
  const { registration, token } = await seedRegistration(db);
  const before = await db.findRegistrationById(registration.id);
  const save = await handleRequest(postReq(token, { city: 'Fes' }), makeDeps(db));
  assert.equal(save.status, 200);
  const after = await db.findRegistrationById(registration.id);
  assert.equal(after.manage_token_hash, before.manage_token_hash);
  assert.equal(after.manage_token_prev_hash, before.manage_token_prev_hash);
});

test('cancel stamps cancelled_at with the cancel instant', async () => {
  const db = createFakeDb();
  const { registration, token } = await seedRegistration(db);
  assert.equal((await db.findRegistrationById(registration.id)).cancelled_at, null);
  const res = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  const row = await db.findRegistrationById(registration.id);
  assert.equal(row.status, 'cancelled');
  assert.equal(row.cancelled_at, BEFORE_FREEZE.toISOString());
});

test('cancel after a check-in -> 403 checked_in, status unchanged', async () => {
  const db = createFakeDb();
  const { registration, token } = await seedRegistration(db);
  await db.insertCheckin({ registration_id: registration.id, day: '2027-04-14', staff_id: 'staff-1' });
  const res = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'checked_in');
  assert.equal((await db.findRegistrationById(registration.id)).status, 'active');
});

test('cancel after freeze -> 403 frozen', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db);
  const res = await handleRequest(cancelReq(token), makeDeps(db, new Date(FREEZE_AT + 1)));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'frozen');
});

test('cancel with a wrong token -> 401 invalid_token', async () => {
  const db = createFakeDb();
  await seedRegistration(db);
  const res = await handleRequest(cancelReq('bogus-token'), makeDeps(db));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'invalid_token');
});

// --- hackathon team name validation (unit) ---

const manageCurrent = {
  days: ['2027-04-14', '2027-04-16'],
  workshops: { am: null, pm: null },
  email: 'yassir@example.ma',
  first_name: 'Yassir',
  last_name: 'Test',
};

test('validateManageUpdate: valid team_name trims into value.teamName; absent -> null', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const workshops = await db.listWorkshops();

  const renamed = validateManageUpdate({ team_name: '  Code Warriors  ' }, workshops, manageCurrent);
  assert.equal(renamed.ok, true, JSON.stringify(renamed.errors));
  assert.equal(renamed.value.teamName, 'Code Warriors');

  const untouched = validateManageUpdate({}, workshops, manageCurrent);
  assert.equal(untouched.ok, true, JSON.stringify(untouched.errors));
  assert.equal(untouched.value.teamName, null);
});

test('validateManageUpdate: invalid team_name -> team_name_invalid', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const workshops = await db.listWorkshops();
  for (const team_name of ['x', '   ', 'a'.repeat(61), 42, null, '']) {
    const result = validateManageUpdate({ team_name }, workshops, manageCurrent);
    assert.equal(result.ok, false, `team_name=${JSON.stringify(team_name)}`);
    assert.ok(
      result.errors.some((e) => e.field === 'team_name' && e.code === 'team_name_invalid'),
      `team_name=${JSON.stringify(team_name)} errors=${JSON.stringify(result.errors)}`,
    );
  }
});

// --- hackathon team in manage ---

// Creates one team-linked registration (leader or member) with Day 4.
async function seedTeamMember(db, teamId, { first, last, email, reference, leader = false, status = 'active', days = ['2027-04-14', '2027-04-16'] }) {
  const attendee = await db.createAttendee({
    first_name: first,
    last_name: last,
    email,
    phone: '+212 613 623 407',
    city: 'Tangier',
    profile: 'developer',
    organization: null,
    locale: 'fr',
    consent_version: 'v1-2026-12',
  });
  const manage = issueManageToken();
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference,
    status,
    qr_token_hash: 'qr-hash',
    manage_token_hash: manage.hash,
    manage_token_expires_at: EXPIRES_AT,
    is_test: false,
    team_id: teamId,
    is_team_leader: leader,
  });
  await db.setRegistrationDays(registration.id, days);
  return { attendee, registration, token: manage.token };
}

// A 3-person team: leader + two members, all on Days 2 and 4.
async function seedTeam(db) {
  const team = await db.createTeam({ name: 'Code Warriors', leader_registration_id: null });
  const leader = await seedTeamMember(db, team.id, {
    first: 'Lina', last: 'Leader', email: 'lina@example.ma', reference: 'SLW-2027-LEAD01', leader: true,
  });
  await db.updateTeam(team.id, { leader_registration_id: leader.registration.id });
  const member = await seedTeamMember(db, team.id, {
    first: 'Omar', last: 'Member', email: 'omar@example.ma', reference: 'SLW-2027-MEMB01',
  });
  const member2 = await seedTeamMember(db, team.id, {
    first: 'Sara', last: 'Third', email: 'sara@example.ma', reference: 'SLW-2027-MEMB02',
  });
  return { team, leader, member, member2 };
}

test('GET summary includes the team with names and statuses, never emails', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { leader } = await seedTeam(db);
  const res = await handleRequest(getReq(leader.token), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.team.name, 'Code Warriors');
  assert.equal(body.team.is_leader, true);
  assert.deepEqual(body.team.members, [
    { name: 'Lina Leader', is_leader: true, status: 'active' },
    { name: 'Omar Member', is_leader: false, status: 'active' },
    { name: 'Sara Third', is_leader: false, status: 'active' },
  ]);
  assert.ok(!JSON.stringify(body.team).includes('@'), 'team summary must not leak emails');
});

test('GET summary team is null for a registration without a team', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db);
  const res = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team, null);
});

test('leader rename persists and members see the new name', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, leader, member } = await seedTeam(db);
  const res = await handleRequest(postReq(leader.token, { team_name: '  Desert Hackers  ' }), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team.name, 'Desert Hackers');
  assert.equal((await db.findTeamById(team.id)).name, 'Desert Hackers');

  const memberGet = await handleRequest(getReq(member.token), makeDeps(db));
  const memberBody = await memberGet.json();
  assert.equal(memberBody.team.name, 'Desert Hackers');
  assert.equal(memberBody.team.is_leader, false);
});

test('member rename attempt -> 422 team_name_leader_only, name unchanged', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, member } = await seedTeam(db);
  const res = await handleRequest(postReq(member.token, { team_name: 'Hijacked' }), makeDeps(db));
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('team_name:team_name_leader_only'));
  assert.equal((await db.findTeamById(team.id)).name, 'Code Warriors');
});

test('team_name from a registration without a team -> 422 team_name_leader_only', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { token } = await seedRegistration(db);
  const res = await handleRequest(postReq(token, { team_name: 'Solo Team' }), makeDeps(db));
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('team_name:team_name_leader_only'));
});

test('member removing Day 4 leaves the team; leader list no longer shows them', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { leader, member } = await seedTeam(db);
  const res = await handleRequest(postReq(member.token, { days: ['2027-04-14'] }), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team, null);
  const stored = await db.findRegistrationById(member.registration.id);
  assert.equal(stored.team_id, null);
  assert.equal(stored.is_team_leader, false);

  const leaderGet = await handleRequest(getReq(leader.token), makeDeps(db));
  assert.deepEqual((await leaderGet.json()).team.members, [
    { name: 'Lina Leader', is_leader: true, status: 'active' },
    { name: 'Sara Third', is_leader: false, status: 'active' },
  ]);
});

test('leader removing Day 4 leaves the team; the team persists for members', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, leader, member } = await seedTeam(db);
  const res = await handleRequest(postReq(leader.token, { days: ['2027-04-14'] }), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team, null);
  const stored = await db.findRegistrationById(leader.registration.id);
  assert.equal(stored.team_id, null);
  assert.equal(stored.is_team_leader, false);
  assert.ok(await db.findTeamById(team.id), 'team row persists');

  const memberGet = await handleRequest(getReq(member.token), makeDeps(db));
  const memberBody = await memberGet.json();
  assert.equal(memberBody.team.name, 'Code Warriors');
  assert.deepEqual(memberBody.team.members, [
    { name: 'Omar Member', is_leader: false, status: 'active' },
    { name: 'Sara Third', is_leader: false, status: 'active' },
  ]);
});

test('team-linked registration whose days lack Day 4 leaves the team on save', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const team = await db.createTeam({ name: 'Code Warriors', leader_registration_id: null });
  // Team link without Day 4 in the stored days (invariant broken by a
  // manual edit or a future path): a save that keeps Day 4 out must
  // still clear the link instead of leaving a phantom member.
  const member = await seedTeamMember(db, team.id, {
    first: 'Omar', last: 'Member', email: 'omar@example.ma', reference: 'SLW-2027-MEMB01',
    days: ['2027-04-14'],
  });
  const res = await handleRequest(postReq(member.token, { days: ['2027-04-14'] }), makeDeps(db));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team, null);
  const stored = await db.findRegistrationById(member.registration.id);
  assert.equal(stored.team_id, null);
  assert.equal(stored.is_team_leader, false);
});

test('member with a Day-4 check-in removing Day 4 -> 422 day_checked_in, still in team', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { member } = await seedTeam(db);
  await db.insertCheckin({ registration_id: member.registration.id, day: '2027-04-16', staff_id: 'staff-1' });
  const res = await handleRequest(postReq(member.token, { days: ['2027-04-14'] }), makeDeps(db));
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error, 'day_checked_in');
  const stored = await db.findRegistrationById(member.registration.id);
  assert.notEqual(stored.team_id, null);
  assert.deepEqual(await db.listRegistrationDays(member.registration.id), ['2027-04-14', '2027-04-16']);
});

// Day 4 cannot be registered without a team (spec rule) — the manage
// path must enforce it too, not just registration.
test('adding Day 4 via manage without a team -> 422 team:team_required, days unchanged', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { registration, token } = await seedRegistration(db);
  const res = await handleRequest(
    postReq(token, { days: ['2027-04-13', '2027-04-14', '2027-04-16'] }),
    makeDeps(db),
  );
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('team:team_required'));
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-13', '2027-04-14']);
  assert.equal([...db.tables.email_outbox.values()].length, 0);
});

// Rename and leave in one POST: the rename applies while the leader
// still leads, then the leader leaves; the team keeps the new name.
test('leader rename + removing Day 4 in one POST: rename applies, leader leaves', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, leader, member } = await seedTeam(db);
  const res = await handleRequest(
    postReq(leader.token, { days: ['2027-04-14'], team_name: 'Renamed Crew' }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  assert.equal((await res.json()).team, null);
  assert.equal((await db.findTeamById(team.id)).name, 'Renamed Crew');
  const stored = await db.findRegistrationById(leader.registration.id);
  assert.equal(stored.team_id, null);
  assert.equal(stored.is_team_leader, false);

  const memberGet = await handleRequest(getReq(member.token), makeDeps(db));
  const memberBody = await memberGet.json();
  assert.equal(memberBody.team.name, 'Renamed Crew');
  assert.deepEqual(memberBody.team.members, [
    { name: 'Omar Member', is_leader: false, status: 'active' },
    { name: 'Sara Third', is_leader: false, status: 'active' },
  ]);
});

test('leader cancels: team persists, members keep their team and can still edit', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, leader, member } = await seedTeam(db);
  const cancel = await handleRequest(cancelReq(leader.token), makeDeps(db));
  assert.equal(cancel.status, 200);
  assert.ok(await db.findTeamById(team.id), 'team row persists after leader cancel');

  const memberGet = await handleRequest(getReq(member.token), makeDeps(db));
  const memberBody = await memberGet.json();
  assert.equal(memberBody.team.name, 'Code Warriors');
  assert.deepEqual(memberBody.team.members, [
    { name: 'Lina Leader', is_leader: true, status: 'cancelled' },
    { name: 'Omar Member', is_leader: false, status: 'active' },
    { name: 'Sara Third', is_leader: false, status: 'active' },
  ]);

  const edit = await handleRequest(postReq(member.token, { city: 'Rabat' }), makeDeps(db));
  assert.equal(edit.status, 200);
});

// Rollback covers the team writes too: a failing rename must restore
// the days written earlier in the same update.
test('failed rename write rolls back days and team name; no email enqueued', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const { team, leader } = await seedTeam(db);
  const realUpdateTeam = db.updateTeam.bind(db);
  let updateTeamCalls = 0;
  db.updateTeam = async (id, patch) => {
    updateTeamCalls += 1;
    if (updateTeamCalls === 1) throw new Error('simulated write failure');
    return realUpdateTeam(id, patch);
  };

  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(
      postReq(leader.token, { days: ['2027-04-13', '2027-04-16'], team_name: 'New Name' }),
      makeDeps(db),
    );
  } finally {
    console.error = originalError;
  }

  assert.equal(res.status, 500);
  assert.deepEqual(await db.listRegistrationDays(leader.registration.id), ['2027-04-14', '2027-04-16']);
  assert.equal((await db.findTeamById(team.id)).name, 'Code Warriors');
  assert.equal([...db.tables.email_outbox.values()].length, 0);
});

// Token resolution must go through the hash, never a raw-token compare:
// a registration whose stored hash does not match the presented token's
// hash is invisible even if the token string resembles a stored value.
test('token resolution hashes the presented token', async () => {
  const db = createFakeDb();
  const { registration } = await seedRegistration(db);
  const stored = await db.findRegistrationById(registration.id);
  // Presenting the stored hash itself as the token must not authenticate.
  const res = await handleRequest(getReq(stored.manage_token_hash), makeDeps(db));
  assert.equal(res.status, 401);
  assert.equal(hashManageToken('x').length, 64);
});
