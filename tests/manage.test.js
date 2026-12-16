import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { issueManageToken, hashManageToken } from '../api/_lib/tokens.js';
import { resetManageRateLimits, FREEZE_AT } from '../api/_lib/handlers/manage.js';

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

test('GET on a cancelled registration still returns 200, read-only', async () => {
  const db = createFakeDb();
  const { token } = await seedRegistration(db, { status: 'cancelled' });
  const res = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'cancelled');
  assert.equal(body.editable, false);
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
      days: ['2027-04-14', '2027-04-15', '2027-04-16'],
      workshops: { am: 'w-am-2', pm: 'w-pm-1' },
    }),
    makeDeps(db),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body.days, ['2027-04-14', '2027-04-15', '2027-04-16']);
  assert.deepEqual(body.workshops, { am: 'w-am-2', pm: 'w-pm-1' });
  assert.deepEqual(await db.listRegistrationDays(registration.id), ['2027-04-14', '2027-04-15', '2027-04-16']);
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

test('cancel sets status cancelled; GET then read-only; second cancel -> 403 cancelled', async () => {
  const db = createFakeDb();
  const { registration, token } = await seedRegistration(db);
  const res = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'cancelled' });
  assert.equal((await db.findRegistrationById(registration.id)).status, 'cancelled');

  const get = await handleRequest(getReq(token), makeDeps(db));
  assert.equal(get.status, 200);
  assert.equal((await get.json()).editable, false);

  const again = await handleRequest(cancelReq(token), makeDeps(db));
  assert.equal(again.status, 403);
  assert.equal((await again.json()).error, 'cancelled');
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
