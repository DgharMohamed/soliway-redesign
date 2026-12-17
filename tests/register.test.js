import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import { validateRegistration } from '../api/_lib/validate.js';
import { resetRateLimits } from '../api/_lib/handlers/register.js';
import { verifyQrToken } from '../api/_lib/tokens.js';

const NOW = new Date('2027-03-20T10:00:00Z');
const QR_SECRET = 'test-qr-secret';

beforeEach(() => resetRateLimits());

async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Web', title_en: 'Web', slot: 'am', sort_order: 1 });
  await db.createWorkshop({ id: 'w-am-2', slug: 'ai', title_fr: 'IA', title_en: 'AI', slot: 'am', sort_order: 2 });
  await db.createWorkshop({ id: 'w-pm-1', slug: 'sec', title_fr: 'Secu', title_en: 'Security', slot: 'pm', sort_order: 3 });
  await db.createWorkshop({ id: 'w-pm-2', slug: 'n8n', title_fr: 'n8n', title_en: 'n8n', slot: 'pm', sort_order: 4 });
  return db.listWorkshops();
}

function makeDeps(db, overrides = {}) {
  return {
    db,
    now: () => new Date(NOW),
    qrSecret: QR_SECRET,
    registrationOpen: true,
    testModePin: 'test-pin-4242-long',
    ...overrides,
  };
}

function registerRequest(body, headers = {}) {
  return new Request('http://x/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const validBody = (overrides = {}) => ({
  first_name: 'Yassir',
  last_name: 'Test',
  email: 'yassir@example.ma',
  phone: '+212 613 623 407',
  city: 'Tangier',
  profile: 'developer',
  organization: '',
  days: ['2027-04-13', '2027-04-14'],
  workshop_am: 'w-am-1',
  workshop_pm: 'w-pm-2',
  consent: true,
  locale: 'fr',
  ...overrides,
});

const codes = (body) => (body.errors ?? []).map((e) => e.code);

// --- handler: happy path ---

test('happy path: 201 with reference (no QR token, audit H1), persisted days/choices, confirmation enqueued', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.match(body.reference, /^SLW-2027-[A-Z2-9]{6}$/);
  // Audit H1: the QR token is a door credential delivered by email
  // only — the register response must never carry it.
  assert.equal('qr_token' in body, false);
  assert.deepEqual(body.days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(body.workshops, { am: 'w-am-1', pm: 'w-pm-2' });

  const reg = await db.findRegistrationByReference(body.reference);
  assert.equal(reg.status, 'active');
  assert.equal(reg.is_test, false);
  assert.equal(reg.manage_token_expires_at, '2027-04-17T23:59:59Z');
  assert.deepEqual(await db.listRegistrationDays(reg.id), ['2027-04-13', '2027-04-14']);
  const choices = await db.listWorkshopChoices(reg.id);
  assert.deepEqual(
    choices.map((c) => `${c.slot}:${c.workshop_id}`).sort(),
    ['am:w-am-1', 'pm:w-pm-2'],
  );

  const attendee = await db.findAttendeeByEmail('yassir@example.ma');
  assert.equal(attendee.consent_version, 'v1-2026-12');
  assert.equal(attendee.consent_at, NOW.toISOString());

  const outbox = [...db.tables.email_outbox.values()];
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].kind, 'confirmation');
  assert.equal(outbox[0].to_email, 'yassir@example.ma');
  assert.equal(outbox[0].payload.locale, 'fr');
  // Issue-at-send: no raw manage token is ever persisted in the outbox.
  assert.equal('manage_token' in outbox[0].payload, false);
  assert.deepEqual(outbox[0].payload, { locale: 'fr' });
});

test('registration without Day 2 and without workshops succeeds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(validBody({ days: ['2027-04-15'], workshop_am: null, workshop_pm: null })),
    makeDeps(db),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.deepEqual(body.workshops, { am: null, pm: null });
});

// --- handler: validation failures ---

test('workshop choice without Day 2 -> 422 workshop_without_day2, nothing persisted', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(validBody({ days: ['2027-04-13'], workshop_pm: null })),
    makeDeps(db),
  );
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('workshop_without_day2'));
  assert.equal(db.tables.registrations.size, 0);
  assert.equal(db.tables.attendees.size, 0);
});

test('two am choices -> 422 workshop_slot_limit', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(validBody({ workshop_am: ['w-am-1', 'w-am-2'] })),
    makeDeps(db),
  );
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('workshop_slot_limit'));
  assert.equal(db.tables.registrations.size, 0);
});

test('missing phone -> 422 phone_required; too-short phone -> phone_invalid', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const missing = validBody();
  delete missing.phone;
  const res1 = await handleRequest(registerRequest(missing), makeDeps(db));
  assert.equal(res1.status, 422);
  assert.ok(codes(await res1.json()).includes('phone_required'));

  const res2 = await handleRequest(registerRequest(validBody({ phone: '12345' })), makeDeps(db));
  assert.equal(res2.status, 422);
  assert.ok(codes(await res2.json()).includes('phone_invalid'));
  assert.equal(db.tables.registrations.size, 0);
});

test('honeypot filled -> 422', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(validBody({ website: 'http://spam.example' })),
    makeDeps(db),
  );
  assert.equal(res.status, 422);
  assert.ok(codes(await res.json()).includes('honeypot'));
  assert.equal(db.tables.registrations.size, 0);
});

test('invalid JSON body -> 400 invalid_json', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const req = new Request('http://x/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not json',
  });
  const res = await handleRequest(req, makeDeps(db));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_json');
});

// --- handler: gate ---

test('closed gate: no pin -> 403, wrong pin -> 403, valid pin -> 201 is_test', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db, { registrationOpen: false });

  const noPin = await handleRequest(registerRequest(validBody()), deps);
  assert.equal(noPin.status, 403);
  assert.equal((await noPin.json()).error, 'registration_closed');

  const wrongPin = await handleRequest(
    registerRequest(validBody(), { 'x-test-pin': '0000' }),
    deps,
  );
  assert.equal(wrongPin.status, 403);

  const ok = await handleRequest(
    registerRequest(validBody(), { 'x-test-pin': 'test-pin-4242-long' }),
    deps,
  );
  assert.equal(ok.status, 201);
  const reg = await db.findRegistrationByReference((await ok.json()).reference);
  assert.equal(reg.is_test, true);
});

// --- handler: duplicate email ---

test('duplicate active email -> 200 manage_link_sent, original untouched, token rotates only at send', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const first = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(first.status, 201);
  const { reference } = await first.json();
  const before = await db.findRegistrationByReference(reference);

  const second = await handleRequest(
    registerRequest(
      validBody({
        days: ['2027-04-16'],
        workshop_am: null,
        workshop_pm: null,
        city: 'Rabat',
        team: { name: 'Dup Team', members: [memberBody()] },
      }),
    ),
    makeDeps(db),
  );
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { status: 'manage_link_sent' });

  const after = await db.findRegistrationByReference(reference);
  assert.deepEqual(await db.listRegistrationDays(after.id), ['2027-04-13', '2027-04-14']);
  assert.equal((await db.listWorkshopChoices(after.id)).length, 2);
  // No Resend key in these deps, so the manage-link email cannot send:
  // the stored hash must stay untouched (issue-at-send), keeping the
  // attendee's previous link valid until a replacement is delivered.
  assert.equal(after.manage_token_hash, before.manage_token_hash);
  assert.equal(db.tables.registrations.size, 1);
  const attendee = await db.findAttendeeByEmail('yassir@example.ma');
  assert.equal(attendee.city, 'Tangier'); // never overwritten by the duplicate

  const kinds = [...db.tables.email_outbox.values()].map((e) => e.kind);
  assert.deepEqual(kinds.sort(), ['confirmation', 'manage_link']);
  // Issue-at-send: neither payload carries a raw manage token.
  for (const email of db.tables.email_outbox.values()) {
    assert.equal('manage_token' in email.payload, false, `${email.kind} payload leaked a token`);
  }
  const manageLink = [...db.tables.email_outbox.values()].find((e) => e.kind === 'manage_link');
  assert.deepEqual(manageLink.payload, { locale: 'fr' });
});

test('cancelled registration re-registering creates a new registration and updates contact fields', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const first = await handleRequest(registerRequest(validBody()), makeDeps(db));
  const { reference: oldRef } = await first.json();
  const old = await db.findRegistrationByReference(oldRef);
  await db.updateRegistration(old.id, { status: 'cancelled' });

  const second = await handleRequest(
    registerRequest(validBody({ city: 'Agadir', phone: '+212 600 000 000' })),
    makeDeps(db),
  );
  assert.equal(second.status, 201);
  const body = await second.json();
  assert.notEqual(body.reference, oldRef);
  assert.equal((await db.findRegistrationByReference(oldRef)).status, 'cancelled');
  const attendee = await db.findAttendeeByEmail('yassir@example.ma');
  assert.equal(attendee.city, 'Agadir');
  assert.equal(attendee.phone, '+212 600 000 000');
  assert.equal(db.tables.attendees.size, 1);
  assert.equal(db.tables.registrations.size, 2);
});

test('attendee-create race (unique_violation) falls into the duplicate path', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const first = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(first.status, 201);

  let lookups = 0;
  const racyDb = {
    ...db,
    findAttendeeByEmail: async (email) => {
      lookups += 1;
      if (lookups === 1) return null; // concurrent insert not yet visible
      return db.findAttendeeByEmail(email);
    },
  };
  const res = await handleRequest(registerRequest(validBody()), makeDeps(racyDb));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'manage_link_sent' });
  assert.equal(db.tables.registrations.size, 1);
});

test('registration-create race (active unique_violation) takes the manage-link path, one active registration', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const first = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(first.status, 201);

  // Simulate a concurrent double-submit: the duplicate check runs before
  // the winner's registration is visible, so resolveAttendee sees no
  // active registration; the create then hits migration 002's partial
  // unique index (mirrored by the fake) and must fall into the
  // manage-link path rather than retrying into a second active row.
  let regLookups = 0;
  const racyDb = {
    ...db,
    findRegistrationsByAttendeeId: async (attendeeId) => {
      regLookups += 1;
      if (regLookups === 1) return []; // winner not yet visible at resolve time
      return db.findRegistrationsByAttendeeId(attendeeId);
    },
  };
  const res = await handleRequest(
    registerRequest(
      validBody({
        days: ['2027-04-16'],
        workshop_am: null,
        workshop_pm: null,
        team: { name: 'Race Team', members: [memberBody()] },
      }),
    ),
    makeDeps(racyDb),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'manage_link_sent' });

  const attendee = await db.findAttendeeByEmail('yassir@example.ma');
  const registrations = await db.findRegistrationsByAttendeeId(attendee.id);
  assert.equal(registrations.filter((r) => r.status === 'active').length, 1);
  assert.equal(db.tables.registrations.size, 1);
  // The winner's days were not overwritten by the losing submission.
  assert.deepEqual(await db.listRegistrationDays(registrations[0].id), ['2027-04-13', '2027-04-14']);
  const manageLink = [...db.tables.email_outbox.values()].find((e) => e.kind === 'manage_link');
  assert.ok(manageLink);
  assert.equal('manage_token' in manageLink.payload, false);
});

// --- handler: collision retry + server config ---

test('reference collision is retried and succeeds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let collided = false;
  const flakyDb = {
    ...db,
    createRegistration: async (r) => {
      if (!collided) {
        collided = true;
        const err = new Error('unique_violation: registrations reference');
        err.code = 'unique_violation';
        throw err;
      }
      return db.createRegistration(r);
    },
  };
  const res = await handleRequest(registerRequest(validBody()), makeDeps(flakyDb));
  assert.equal(res.status, 201);
  assert.equal(db.tables.registrations.size, 1);
});

test('persistent reference collision -> 500 internal after retries', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let attempts = 0;
  const stuckDb = {
    ...db,
    createRegistration: async () => {
      attempts += 1;
      const err = new Error('unique_violation: registrations reference');
      err.code = 'unique_violation';
      throw err;
    },
  };
  const res = await handleRequest(registerRequest(validBody()), makeDeps(stuckDb));
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'internal');
  assert.equal(attempts, 5);
});

test('missing qrSecret -> 500 server_config and no registration created', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  for (const qrSecret of ['', undefined]) {
    const res = await handleRequest(registerRequest(validBody()), makeDeps(db, { qrSecret }));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, 'server_config');
  }
  assert.equal(db.tables.registrations.size, 0);
  assert.equal(db.tables.attendees.size, 0);
});

test('confirmation enqueue failure does not fail the registration', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const brokenMailDb = {
    ...db,
    enqueueEmail: async () => {
      throw new Error('outbox unavailable');
    },
  };
  const originalError = console.error;
  console.error = () => {}; // the handler logs the enqueue failure; keep output pristine
  try {
    const res = await handleRequest(registerRequest(validBody()), makeDeps(brokenMailDb));
    assert.equal(res.status, 201);
  } finally {
    console.error = originalError;
  }
  assert.equal(db.tables.registrations.size, 1);
});

test('day-write failure cancels the half-written registration so a retry succeeds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let failOnce = true;
  const flakyDb = {
    ...db,
    setRegistrationDays: async (id, days) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('db write failed');
      }
      return db.setRegistrationDays(id, days);
    },
  };
  const originalError = console.error;
  console.error = () => {};
  let first;
  try {
    first = await handleRequest(registerRequest(validBody()), makeDeps(flakyDb));
  } finally {
    console.error = originalError;
  }
  assert.equal(first.status, 500);
  const regs = [...db.tables.registrations.values()];
  assert.equal(regs.length, 1);
  assert.equal(regs[0].status, 'cancelled');

  const retry = await handleRequest(registerRequest(validBody()), makeDeps(flakyDb));
  assert.equal(retry.status, 201);
  const active = [...db.tables.registrations.values()].filter((r) => r.status === 'active');
  assert.equal(active.length, 1);
  assert.deepEqual(await db.listRegistrationDays(active[0].id), ['2027-04-13', '2027-04-14']);
});

test('deps.enqueueConfirmation hook is used when provided', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const calls = [];
  const deps = makeDeps(db, { enqueueConfirmation: async (ctx) => calls.push(ctx) });
  const res = await handleRequest(registerRequest(validBody()), deps);
  assert.equal(res.status, 201);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].registration.reference, (await res.clone().json()).reference);
  // Issue-at-send: the hook never receives a raw manage token either.
  assert.equal('manageToken' in calls[0], false);
  assert.equal(db.tables.email_outbox.size, 0); // hook replaces the default enqueue
});

// --- handler: rate limits ---

test('IP rate limit: 6th registration from one IP within the hour -> 429', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const headers = { 'x-real-ip': '203.0.113.7' };
  for (let i = 0; i < 5; i += 1) {
    const res = await handleRequest(
      registerRequest(validBody({ email: `user${i}@example.ma` }), headers),
      makeDeps(db),
    );
    assert.equal(res.status, 201, `request ${i + 1}`);
  }
  const sixth = await handleRequest(
    registerRequest(validBody({ email: 'user6@example.ma' }), headers),
    makeDeps(db),
  );
  assert.equal(sixth.status, 429);
  assert.equal((await sixth.json()).error, 'rate_limited');
});

test('email rate limit: 4th submission for one email within the hour -> 429 (durable, window resets)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  for (let i = 0; i < 3; i += 1) {
    const res = await handleRequest(
      registerRequest(validBody(), { 'x-real-ip': `198.51.100.${i + 1}` }),
      makeDeps(db),
    );
    assert.ok([200, 201].includes(res.status), `request ${i + 1}: ${res.status}`);
  }
  const fourth = await handleRequest(
    registerRequest(validBody(), { 'x-real-ip': '198.51.100.99' }),
    makeDeps(db),
  );
  assert.equal(fourth.status, 429);
  // The limiter is DB-backed (audit M8): its state survives a fresh
  // module-level reset, and the fixed window frees the email after
  // the hour elapses.
  resetRateLimits();
  const stillLimited = await handleRequest(
    registerRequest(validBody(), { 'x-real-ip': '198.51.100.100' }),
    makeDeps(db),
  );
  assert.equal(stillLimited.status, 429);
  const afterWindow = await handleRequest(
    registerRequest(validBody(), { 'x-real-ip': '198.51.100.101' }),
    makeDeps(db, { now: () => new Date(NOW.getTime() + 61 * 60 * 1000) }),
  );
  assert.ok([200, 201].includes(afterWindow.status), `after window: ${afterWindow.status}`);
});

test('short TEST_MODE_PIN is treated as unset: test mode unavailable (audit M11)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db, { registrationOpen: false, testModePin: '4242' });
  const res = await handleRequest(
    registerRequest(validBody(), { 'x-test-pin': '4242' }),
    deps,
  );
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error, 'registration_closed');
  // A long PIN works as before.
  const longDeps = makeDeps(db, { registrationOpen: false, testModePin: 'a-long-random-pin' });
  const ok = await handleRequest(
    registerRequest(validBody(), { 'x-test-pin': 'a-long-random-pin' }),
    longDeps,
  );
  assert.equal(ok.status, 201);
});

// --- Turnstile (audit H7) ---

function turnstileDeps(db, siteverify) {
  return makeDeps(db, {
    turnstileSecret: 'test-turnstile-secret',
    turnstileSiteKey: 'test-site-key',
    fetchImpl: async (url, init) => {
      if (String(url).includes('challenges.cloudflare.com')) return siteverify(url, init);
      return { ok: true, status: 200, json: async () => ({ id: 'email-1' }) };
    },
  });
}

const siteverifyOk = async () => ({ ok: true, status: 200, json: async () => ({ success: true }) });

test('Turnstile: secret set + missing token -> 400 captcha_failed, nothing persisted', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(registerRequest(validBody()), turnstileDeps(db, siteverifyOk));
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'captcha_failed');
  assert.equal(db.tables.registrations.size, 0);
  assert.equal(db.tables.attendees.size, 0);
});

test('Turnstile: valid token verified against siteverify -> 201', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const seen = [];
  const deps = turnstileDeps(db, async (url, init) => {
    seen.push({ url: String(url), body: String(init.body) });
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  });
  const res = await handleRequest(
    registerRequest(validBody({ turnstile_token: 'tok-123' }), { 'x-real-ip': '203.0.113.5' }),
    deps,
  );
  assert.equal(res.status, 201);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].url.includes('turnstile/v0/siteverify'));
  assert.ok(seen[0].body.includes('response=tok-123'));
  assert.ok(seen[0].body.includes('remoteip=203.0.113.5'));
});

test('Turnstile: siteverify rejection or error fails closed -> 400', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const rejected = await handleRequest(
    registerRequest(validBody({ turnstile_token: 'tok-bad' })),
    turnstileDeps(db, async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
    })),
  );
  assert.equal(rejected.status, 400);
  const errored = await handleRequest(
    registerRequest(validBody({ turnstile_token: 'tok-x' })),
    turnstileDeps(db, async () => {
      throw new Error('network down');
    }),
  );
  assert.equal(errored.status, 400);
  assert.equal(db.tables.registrations.size, 0);
});

test('Turnstile: no secret configured -> behavior unchanged (no token needed)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(res.status, 201);
});

test('Turnstile: resend-qr with invalid token stays neutral and sends nothing', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = turnstileDeps(db, async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: false }),
  }));
  const registered = await handleRequest(
    registerRequest(validBody({ turnstile_token: 'tok-1' })),
    turnstileDeps(db, siteverifyOk),
  );
  assert.equal(registered.status, 201);
  const reference = (await registered.json()).reference;
  const before = db.tables.email_outbox.size;
  const res = await handleRequest(
    new Request('http://x/api/resend-qr', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'yassir@example.ma', reference, turnstile_token: 'tok-bad' }),
    }),
    deps,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok' });
  assert.equal(db.tables.email_outbox.size, before);
});

test('GET /api/config exposes only the Turnstile site key (or null)', async () => {
  const db = createFakeDb();
  const bare = await handleRequest(new Request('http://x/api/config'), makeDeps(db));
  assert.equal(bare.status, 200);
  assert.deepEqual(await bare.json(), { turnstile_site_key: null });

  const configured = await handleRequest(
    new Request('http://x/api/config'),
    makeDeps(db, { turnstileSecret: 's3cret', turnstileSiteKey: 'site-key-1' }),
  );
  const body = await configured.json();
  assert.deepEqual(body, { turnstile_site_key: 'site-key-1' });
  assert.ok(!JSON.stringify(body).includes('s3cret'));

  // Site key without the secret would render a widget the server
  // never verifies: config stays null until both are set.
  const half = await handleRequest(
    new Request('http://x/api/config'),
    makeDeps(db, { turnstileSiteKey: 'site-key-1' }),
  );
  assert.deepEqual(await half.json(), { turnstile_site_key: null });
});

// --- availability ---

test('availability returns workshop counts excluding test registrations', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const real = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(real.status, 201);
  const testReg = await handleRequest(
    registerRequest(validBody({ email: 'team@example.ma' }), { 'x-test-pin': 'test-pin-4242-long' }),
    makeDeps(db, { registrationOpen: false }),
  );
  assert.equal(testReg.status, 201);

  const res = await handleRequest(new Request('http://x/api/availability'), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  const byId = Object.fromEntries(body.workshops.map((w) => [w.id, w]));
  assert.equal(byId['w-am-1'].count, 1);
  assert.equal(byId['w-am-1'].slot, 'am');
  assert.equal(byId['w-pm-2'].count, 1);
  assert.equal(byId['w-am-2'].count, 0);
});

// --- validation unit tests ---

test('validateRegistration: collects field errors with stable codes', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const result = validateRegistration(
    validBody({ email: 'not-an-email', consent: false, profile: 'alien', days: ['2027-04-17'] }),
    workshops,
  );
  assert.equal(result.ok, false);
  const found = codes(result);
  for (const code of ['email_invalid', 'consent_required', 'profile_invalid', 'day_invalid']) {
    assert.ok(found.includes(code), `expected ${code} in ${found}`);
  }
});

test('validateRegistration: slot mismatch and unknown workshop', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const mismatch = validateRegistration(validBody({ workshop_am: 'w-pm-1' }), workshops);
  assert.equal(mismatch.ok, false);
  assert.ok(codes(mismatch).includes('workshop_slot_mismatch'));

  const unknown = validateRegistration(validBody({ workshop_pm: 'w-nope' }), workshops);
  assert.equal(unknown.ok, false);
  assert.ok(codes(unknown).includes('workshop_not_found'));
});

test('validateRegistration: normalizes locale default, email case, duplicate days', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const input = validBody({ email: '  Mixed@Example.MA ', days: ['2027-04-14', '2027-04-13', '2027-04-14'] });
  delete input.locale;
  const result = validateRegistration(input, workshops);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.value.locale, 'fr');
  assert.equal(result.value.email, 'mixed@example.ma');
  assert.deepEqual(result.value.days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(result.value.choices, [
    { workshop_id: 'w-am-1', slot: 'am' },
    { workshop_id: 'w-pm-2', slot: 'pm' },
  ]);

  const badLocale = validateRegistration(validBody({ locale: 'ar' }), workshops);
  assert.equal(badLocale.ok, false);
  assert.ok(codes(badLocale).includes('locale_invalid'));

  const noDays = validateRegistration(validBody({ days: [] }), workshops);
  assert.equal(noDays.ok, false);
  assert.ok(codes(noDays).includes('days_required'));
});

// --- hackathon team validation ---

const memberBody = (overrides = {}) => ({
  first_name: 'Amina',
  last_name: 'Bennani',
  email: 'amina@example.ma',
  phone: '+212 600 000 001',
  city: 'Rabat',
  profile: 'designer',
  organization: '',
  ...overrides,
});

const teamBody = (overrides = {}) =>
  validBody({
    days: ['2027-04-14', '2027-04-16'],
    team: { name: 'Code Warriors', members: [memberBody()] },
    ...overrides,
  });

const fieldCodes = (result) => (result.errors ?? []).map((e) => `${e.field}:${e.code}`);

test('validateRegistration: Day 4 without a team -> team_required', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const result = validateRegistration(
    validBody({ days: ['2027-04-16'], workshop_am: null, workshop_pm: null }),
    workshops,
  );
  assert.equal(result.ok, false);
  assert.ok(fieldCodes(result).includes('team:team_required'), JSON.stringify(result.errors));
});

test('validateRegistration: team size must be leader + 1-2 members', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const zero = validateRegistration(teamBody({ team: { name: 'Solo', members: [] } }), workshops);
  assert.equal(zero.ok, false);
  assert.ok(fieldCodes(zero).includes('team.members:team_size_invalid'), JSON.stringify(zero.errors));

  const three = validateRegistration(
    teamBody({
      team: {
        name: 'Too Big',
        members: [
          memberBody(),
          memberBody({ email: 'omar@example.ma' }),
          memberBody({ email: 'sara@example.ma' }),
        ],
      },
    }),
    workshops,
  );
  assert.equal(three.ok, false);
  assert.ok(fieldCodes(three).includes('team.members:team_size_invalid'), JSON.stringify(three.errors));

  const notArray = validateRegistration(teamBody({ team: { name: 'Nope', members: 'amina' } }), workshops);
  assert.equal(notArray.ok, false);
  assert.ok(fieldCodes(notArray).includes('team.members:team_size_invalid'), JSON.stringify(notArray.errors));
});

test('validateRegistration: team name must be 2-60 chars after trim', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  for (const name of ['   ', 'x', 'a'.repeat(61), 42, undefined]) {
    const result = validateRegistration(teamBody({ team: { name, members: [memberBody()] } }), workshops);
    assert.equal(result.ok, false, `name=${JSON.stringify(name)}`);
    assert.ok(
      fieldCodes(result).includes('team.name:team_name_invalid'),
      `name=${JSON.stringify(name)} errors=${JSON.stringify(result.errors)}`,
    );
  }
});

test('validateRegistration: duplicate member emails -> member_email_duplicate', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const dup = validateRegistration(
    teamBody({
      team: {
        name: 'Twins',
        members: [memberBody(), memberBody({ email: '  AMINA@example.ma ' })],
      },
    }),
    workshops,
  );
  assert.equal(dup.ok, false);
  assert.ok(
    fieldCodes(dup).includes('team.members[1].email:member_email_duplicate'),
    JSON.stringify(dup.errors),
  );

  const leaderDup = validateRegistration(
    teamBody({ team: { name: 'Leader Twin', members: [memberBody({ email: 'Yassir@Example.MA' })] } }),
    workshops,
  );
  assert.equal(leaderDup.ok, false);
  assert.ok(
    fieldCodes(leaderDup).includes('team.members[0].email:member_email_duplicate'),
    JSON.stringify(leaderDup.errors),
  );
});

test('validateRegistration: valid 2- and 3-member teams normalize into value.team', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const two = validateRegistration(
    teamBody({ team: { name: '  Code Warriors  ', members: [memberBody({ email: ' Amina@Example.MA ' })] } }),
    workshops,
  );
  assert.equal(two.ok, true, JSON.stringify(two.errors));
  assert.deepEqual(two.value.team, {
    name: 'Code Warriors',
    members: [
      {
        first_name: 'Amina',
        last_name: 'Bennani',
        email: 'amina@example.ma',
        phone: '+212 600 000 001',
        city: 'Rabat',
        profile: 'designer',
        organization: null,
      },
    ],
  });

  const three = validateRegistration(
    teamBody({
      team: {
        name: 'Trio',
        members: [memberBody(), memberBody({ email: 'omar@example.ma', organization: 'SOLICODE' })],
      },
    }),
    workshops,
  );
  assert.equal(three.ok, true, JSON.stringify(three.errors));
  assert.equal(three.value.team.members.length, 2);
  assert.equal(three.value.team.members[1].organization, 'SOLICODE');
});

test('validateRegistration: team without Day 4 -> team_without_day4; no team -> value.team null', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const stray = validateRegistration(
    validBody({ team: { name: 'Early', members: [memberBody()] } }),
    workshops,
  );
  assert.equal(stray.ok, false);
  assert.ok(fieldCodes(stray).includes('team:team_without_day4'), JSON.stringify(stray.errors));

  const plain = validateRegistration(validBody(), workshops);
  assert.equal(plain.ok, true, JSON.stringify(plain.errors));
  assert.equal(plain.value.team, null);
});

test('validateRegistration: member field errors are namespaced team.members[i].<field>', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const result = validateRegistration(
    teamBody({
      team: {
        name: 'Broken',
        members: [memberBody({ phone: '', profile: 'alien', email: 'not-an-email' })],
      },
    }),
    workshops,
  );
  assert.equal(result.ok, false);
  const found = fieldCodes(result);
  for (const expected of [
    'team.members[0].phone:phone_required',
    'team.members[0].profile:profile_invalid',
    'team.members[0].email:email_invalid',
  ]) {
    assert.ok(found.includes(expected), `expected ${expected} in ${found}`);
  }
});

test('validateRegistration: non-object team -> team_invalid', async () => {
  const db = createFakeDb();
  const workshops = await seedWorkshops(db);
  const result = validateRegistration(teamBody({ team: 'Code Warriors' }), workshops);
  assert.equal(result.ok, false);
  assert.ok(fieldCodes(result).includes('team:team_invalid'), JSON.stringify(result.errors));
});

// --- fix wave: test-PIN throttling, x-real-ip, duplicate locale ---

test('test-PIN gate: wrong PINs throttled per IP after 10 failures; correct PIN still works', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db, { registrationOpen: false });
  for (let i = 0; i < 10; i += 1) {
    const res = await handleRequest(
      registerRequest(validBody({ email: `guess${i}@example.ma` }), { 'x-test-pin': '0000' }),
      deps,
    );
    assert.equal(res.status, 403, `failure ${i + 1} should be 403`);
  }
  const throttled = await handleRequest(
    registerRequest(validBody({ email: 'guess11@example.ma' }), { 'x-test-pin': '0000' }),
    deps,
  );
  assert.equal(throttled.status, 429);
  // A correct PIN is not a failure: it still registers.
  const ok = await handleRequest(
    registerRequest(validBody({ email: 'team@example.ma' }), { 'x-test-pin': 'test-pin-4242-long' }),
    deps,
  );
  assert.equal(ok.status, 201);
});

test('test-PIN gate: correct PIN works after a few failures', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db, { registrationOpen: false });
  for (let i = 0; i < 3; i += 1) {
    const res = await handleRequest(
      registerRequest(validBody(), { 'x-test-pin': '9999' }),
      deps,
    );
    assert.equal(res.status, 403);
  }
  const ok = await handleRequest(
    registerRequest(validBody(), { 'x-test-pin': 'test-pin-4242-long' }),
    deps,
  );
  assert.equal(ok.status, 201);
  const reg = await db.findRegistrationByReference((await ok.json()).reference);
  assert.equal(reg.is_test, true);
});

test('IP rate limit keys on x-real-ip, not the spoofable forwarded chain', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db);
  for (let i = 0; i < 5; i += 1) {
    const res = await handleRequest(
      registerRequest(validBody({ email: `real${i}@example.ma` }), {
        'x-real-ip': '1.2.3.4',
        'x-forwarded-for': `9.9.9.${i}`,
      }),
      deps,
    );
    assert.equal(res.status, 201, `registration ${i + 1} should succeed`);
  }
  const limited = await handleRequest(
    registerRequest(validBody({ email: 'real6@example.ma' }), {
      'x-real-ip': '1.2.3.4',
      'x-forwarded-for': '9.9.9.99',
    }),
    deps,
  );
  assert.equal(limited.status, 429);
});

test('case-variant duplicate email: neutral manage_link_sent, still one registration', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db);
  const first = await handleRequest(
    registerRequest(validBody({ email: 'Case@Example.ma' })),
    deps,
  );
  assert.equal(first.status, 201);
  const second = await handleRequest(
    registerRequest(validBody({ email: 'case@example.MA' })),
    deps,
  );
  assert.equal(second.status, 200);
  assert.equal((await second.json()).status, 'manage_link_sent');
  const attendee = await db.findAttendeeByEmail('case@example.ma');
  const registrations = await db.findRegistrationsByAttendeeId(attendee.id);
  assert.equal(registrations.filter((r) => r.status === 'active').length, 1);
});

test('duplicate manage-link email uses the attendee locale, not the submitter locale', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const deps = makeDeps(db);
  const first = await handleRequest(registerRequest(validBody({ locale: 'en' })), deps);
  assert.equal(first.status, 201);
  const second = await handleRequest(registerRequest(validBody({ locale: 'fr' })), deps);
  assert.equal(second.status, 200);
  const manageRows = [...db.tables.email_outbox.values()].filter((r) => r.kind === 'manage_link');
  assert.equal(manageRows.length, 1);
  assert.equal(manageRows[0].payload.locale, 'en');
});

// --- handler: hackathon team creation ---

const teamSubmitBody = (overrides = {}) =>
  validBody({
    days: ['2027-04-14', '2027-04-16'],
    team: {
      name: 'Code Warriors',
      members: [
        memberBody(),
        memberBody({ first_name: 'Omar', last_name: 'Haddad', email: 'omar@example.ma' }),
      ],
    },
    ...overrides,
  });

test('team registration: 3-member team creates team + 3 registrations sharing days/choices', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(db));
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.status, 'registered');
  assert.match(body.reference, /^SLW-2027-[A-Z2-9]{6}$/);
  assert.equal(body.team.name, 'Code Warriors');
  assert.equal(body.team.members.length, 3);
  assert.deepEqual(
    body.team.members.map((m) => m.status),
    ['processed', 'processed', 'processed'],
  );
  // Members carry no reference in the response (audit H2).
  assert.equal('reference' in body.team.members[1], false);
  assert.equal('reference' in body.team.members[2], false);
  assert.equal(body.team.members[0].name, 'Yassir Test');
  assert.equal(body.team.members[0].reference, body.reference);
  assert.equal(body.team.members[1].name, 'Amina Bennani');
  assert.equal(body.team.members[2].name, 'Omar Haddad');

  assert.equal(db.tables.teams.size, 1);
  assert.equal(db.tables.attendees.size, 3);
  assert.equal(db.tables.registrations.size, 3);
  const [team] = [...db.tables.teams.values()];
  assert.equal(team.name, 'Code Warriors');

  const leader = await db.findRegistrationByReference(body.reference);
  assert.equal(team.leader_registration_id, leader.id);
  assert.equal(leader.team_id, team.id);
  assert.equal(leader.is_team_leader, true);
  assert.equal(leader.is_test, false);

  const members = await db.listRegistrationsByTeamId(team.id);
  assert.equal(members.length, 3);
  for (const reg of members) {
    assert.equal(reg.status, 'active');
    assert.deepEqual(await db.listRegistrationDays(reg.id), ['2027-04-14', '2027-04-16']);
    const choices = await db.listWorkshopChoices(reg.id);
    assert.deepEqual(
      choices.map((c) => `${c.slot}:${c.workshop_id}`).sort(),
      ['am:w-am-1', 'pm:w-pm-2'],
    );
  }
  const nonLeaders = members.filter((r) => r.id !== leader.id);
  assert.ok(nonLeaders.every((r) => r.is_team_leader === false));

  const outbox = [...db.tables.email_outbox.values()];
  assert.equal(outbox.length, 3);
  assert.ok(outbox.every((e) => e.kind === 'confirmation'));
  assert.deepEqual(
    outbox.map((e) => e.to_email).sort(),
    ['amina@example.ma', 'omar@example.ma', 'yassir@example.ma'],
  );
  for (const email of outbox) {
    assert.equal('manage_token' in email.payload, false);
  }
});

test('team registration: 2-member team (minimum size) succeeds', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(teamSubmitBody({ team: { name: 'Duo', members: [memberBody()] } })),
    makeDeps(db),
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.team.members.length, 2);
  assert.equal(db.tables.registrations.size, 2);
  assert.equal(db.tables.teams.size, 1);
});

test('team registration: duplicate member -> uniform processed outcome + manage link email, no second row (audit H2)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const solo = await handleRequest(
    registerRequest(validBody({ email: 'amina@example.ma', first_name: 'Amina', last_name: 'Bennani' })),
    makeDeps(db),
  );
  assert.equal(solo.status, 201);
  const soloRef = (await solo.json()).reference;

  const res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(db));
  assert.equal(res.status, 201);
  const body = await res.json();
  // Audit H2: member outcomes are uniform — the duplicate member
  // (Amina) is indistinguishable from the fresh one (Omar): same
  // 'processed' status, no reference disclosed for either. Only the
  // leader (the submitter) keeps a reference. No QR token anywhere.
  assert.equal('qr_token' in body, false);
  assert.deepEqual(
    body.team.members.map((m) => [m.name, m.status, 'reference' in m]),
    [
      ['Yassir Test', 'processed', true],
      ['Amina Bennani', 'processed', false],
      ['Omar Haddad', 'processed', false],
    ],
  );

  // Amina keeps only her original registration, unlinked to the team.
  assert.equal(db.tables.registrations.size, 3);
  const aminaReg = await db.findRegistrationByReference(soloRef);
  assert.equal(aminaReg.team_id ?? null, null);
  const [team] = [...db.tables.teams.values()];
  assert.equal((await db.listRegistrationsByTeamId(team.id)).length, 2);

  const outbox = [...db.tables.email_outbox.values()];
  const manageLinks = outbox.filter((e) => e.kind === 'manage_link');
  assert.equal(manageLinks.length, 1);
  assert.equal(manageLinks[0].to_email, 'amina@example.ma');
  assert.equal(manageLinks[0].registration_id, aminaReg.id);
  const confirmations = outbox.filter((e) => e.kind === 'confirmation');
  assert.deepEqual(
    confirmations.map((e) => e.to_email).sort(),
    ['amina@example.ma', 'omar@example.ma', 'yassir@example.ma'],
  );
});

test('team registration: leader duplicate -> neutral 200, no team or member rows created', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const first = await handleRequest(registerRequest(validBody()), makeDeps(db));
  assert.equal(first.status, 201);

  const res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(db));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'manage_link_sent' });
  assert.equal(db.tables.teams.size, 0);
  assert.equal(db.tables.registrations.size, 1);
  assert.equal(db.tables.attendees.size, 1);
});

test('team registration: failure on second member write rolls back everything', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let creates = 0;
  const failingDb = {
    ...db,
    createRegistration: async (r) => {
      creates += 1;
      if (creates === 3) throw new Error('db exploded on member 2');
      return db.createRegistration(r);
    },
  };
  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(failingDb));
  } finally {
    console.error = originalError;
  }
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'internal');
  assert.equal(db.tables.teams.size, 0);
  assert.equal(db.tables.registrations.size, 0);
  assert.equal(db.tables.attendees.size, 0);
  assert.equal(db.tables.email_outbox.size, 0);
  assert.equal(db.tables.registration_days.size, 0);
  assert.equal(db.tables.workshop_choices.size, 0);
});

test('team registration: test-mode team registrations are all is_test', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(
    registerRequest(teamSubmitBody(), { 'x-test-pin': 'test-pin-4242-long' }),
    makeDeps(db, { registrationOpen: false }),
  );
  assert.equal(res.status, 201);
  const regs = [...db.tables.registrations.values()];
  assert.equal(regs.length, 3);
  assert.ok(regs.every((r) => r.is_test === true));
  assert.equal(db.tables.teams.size, 1);
});

test('team registration: per-member email rate limit applies (429, nothing created)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  // Burn Amina's 3/hour email budget with duplicate submissions.
  const solo = await handleRequest(
    registerRequest(validBody({ email: 'amina@example.ma', first_name: 'Amina', last_name: 'Bennani' }), {
      'x-forwarded-for': '198.51.100.1',
    }),
    makeDeps(db),
  );
  assert.equal(solo.status, 201);
  for (let i = 0; i < 2; i += 1) {
    const dup = await handleRequest(
      registerRequest(validBody({ email: 'amina@example.ma' }), {
        'x-forwarded-for': `198.51.100.${i + 2}`,
      }),
      makeDeps(db),
    );
    assert.equal(dup.status, 200);
  }
  const res = await handleRequest(
    registerRequest(teamSubmitBody(), { 'x-forwarded-for': '198.51.100.9' }),
    makeDeps(db),
  );
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, 'rate_limited');
  assert.equal(db.tables.teams.size, 0);
  assert.equal(db.tables.registrations.size, 1); // only Amina's solo registration
});

test('team registration: member day-write failure (failed flow) also rolls back fully', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let dayWrites = 0;
  const flakyDb = {
    ...db,
    setRegistrationDays: async (id, days) => {
      dayWrites += 1;
      if (dayWrites === 2) throw new Error('day write failed for member 1');
      return db.setRegistrationDays(id, days);
    },
  };
  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(flakyDb));
  } finally {
    console.error = originalError;
  }
  assert.equal(res.status, 500);
  assert.equal(db.tables.teams.size, 0);
  assert.equal(db.tables.registrations.size, 0);
  assert.equal(db.tables.attendees.size, 0);
  assert.equal(db.tables.email_outbox.size, 0);
});

test('team rollback deletes only ids the submission created, never a concurrent stranger row (audit L3)', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  let dayWrites = 0;
  let strangerInjected = false;
  const racingDb = {
    ...db,
    setRegistrationDays: async (id, days) => {
      dayWrites += 1;
      if (dayWrites === 2) throw new Error('day write failed for member 1');
      return db.setRegistrationDays(id, days);
    },
    updateRegistration: async (id, patch) => {
      const row = await db.updateRegistration(id, patch);
      // The compensation cancel just landed: a concurrent legitimate
      // registration for member 1's email slips in before rollback.
      if (patch.status === 'cancelled' && !strangerInjected) {
        strangerInjected = true;
        const amina = await db.findAttendeeByEmail('amina@example.ma');
        await db.createRegistration({
          attendee_id: amina.id,
          reference: 'SLW-2027-STRANG',
          status: 'active',
          qr_token_hash: 'stranger-qr-hash',
          manage_token_hash: 'stranger-manage-hash',
          manage_token_expires_at: '2027-04-17T23:59:59Z',
          is_test: false,
        });
      }
      return row;
    },
  };
  const originalError = console.error;
  console.error = () => {};
  let res;
  try {
    res = await handleRequest(registerRequest(teamSubmitBody()), makeDeps(racingDb));
  } finally {
    console.error = originalError;
  }
  assert.equal(res.status, 500);
  assert.equal(db.tables.teams.size, 0);
  // The stranger's registration survives rollback untouched; every
  // row this submission created is gone.
  const remaining = [...db.tables.registrations.values()];
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].reference, 'SLW-2027-STRANG');
  assert.equal(remaining[0].status, 'active');
  assert.equal(remaining[0].team_id ?? null, null);
});
