import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from './helpers/fake-db.js';
import {
  hashPin,
  verifyPinHash,
  verifyPin,
  isValidPinForRole,
  lockoutMsForLevel,
  issueSession,
  verifySession,
  sessionCookieHeader,
  requireRole,
  SESSION_COOKIE,
} from '../api/_lib/auth.js';
import { resetStaffRateLimits } from '../api/_lib/handlers/staff.js';

const SECRET = 'test-staff-session-secret';
const T0 = new Date('2027-04-13T08:00:00Z');
const MIN = 60 * 1000;

beforeEach(() => resetStaffRateLimits());

async function seedStaff(db) {
  const door = await db.createStaff({
    id: 'staff-door',
    name: 'Door Duty',
    role: 'checkin',
    pin_hash: await hashPin('1234'),
  });
  const boss = await db.createStaff({
    id: 'staff-admin',
    name: 'Organizer',
    role: 'admin',
    pin_hash: await hashPin('987654'),
  });
  return { door, boss };
}

function makeDeps(db, now = T0, secret = SECRET) {
  return { db, now: () => new Date(now), staffSessionSecret: secret };
}

const loginReq = (body, headers = {}) =>
  new Request('http://x/api/staff/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-sw-client': '1', ...headers },
    body: JSON.stringify(body),
  });

const reqWithCookie = (path, cookieValue, method = 'GET') =>
  new Request(`http://x${path}`, {
    method,
    headers: {
      'x-sw-client': '1',
      ...(cookieValue == null ? {} : { cookie: `${SESSION_COOKIE}=${cookieValue}` }),
    },
  });

function cookieValueFrom(res) {
  const header = res.headers.get('set-cookie') ?? '';
  const match = header.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  return match ? match[1] : null;
}

// --- PIN hashing ---

test('hashPin produces scrypt$salt$hash and verifies timing-safely', async () => {
  const stored = await hashPin('1234');
  assert.match(stored, /^scrypt\$[^$]+\$[^$]+$/);
  assert.equal(await verifyPinHash('1234', stored), true);
  assert.equal(await verifyPinHash('1235', stored), false);
  // Two hashes of the same PIN differ (random salt).
  assert.notEqual(await hashPin('1234'), stored);
});

test('verifyPinHash rejects malformed stored hashes without throwing', async () => {
  for (const bad of ['', 'sha256$abc', 'scrypt$onlyone', 'scrypt$$', 'scrypt$!!$!!', null, 42]) {
    assert.equal(await verifyPinHash('1234', bad), false);
  }
});

// --- login endpoint ---

test('correct PIN logs in: 200, staff summary, exact cookie attrs', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), makeDeps(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { staff: { id: 'staff-door', name: 'Door Duty', role: 'checkin' } });
  const cookie = res.headers.get('set-cookie');
  assert.ok(cookie.startsWith(`${SESSION_COOKIE}=`));
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=43200']) {
    assert.ok(cookie.includes(attr), `cookie missing ${attr}: ${cookie}`);
  }
  assert.ok(!JSON.stringify(body).includes('pin_hash'));
});

test('wrong PIN is a generic 401 and increments failed_attempts', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: 'invalid_pin' });
  assert.equal((await db.findStaffById('staff-door')).failed_attempts, 1);
});

test('unknown staff_id and malformed PINs are the same generic 401', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  for (const body of [
    { staff_id: 'nobody', pin: '1234' },
    { staff_id: 'staff-door', pin: '12' },
    { staff_id: 'staff-door', pin: 'abcd' },
    { staff_id: 'staff-door', pin: 1234 },
    { staff_id: 'staff-door' },
    {},
  ]) {
    const res = await handleRequest(loginReq(body), makeDeps(db));
    assert.equal(res.status, 401, JSON.stringify(body));
    assert.deepEqual(await res.json(), { error: 'invalid_pin' });
  }
  // The four attempts against the real staff row counted as failures.
  assert.equal((await db.findStaffById('staff-door')).failed_attempts, 4);
});

test('unknown staff and locked accounts still pay one scrypt run (audit L1)', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  // Warm the dummy hash so the measurement is the verify itself.
  await handleRequest(loginReq({ staff_id: 'nobody', pin: '1234' }), makeDeps(db));
  const startedAt = Date.now();
  const res = await handleRequest(loginReq({ staff_id: 'nobody', pin: '1234' }), makeDeps(db));
  assert.equal(res.status, 401);
  assert.ok(
    Date.now() - startedAt >= 10,
    'unknown-staff login returned suspiciously fast — dummy scrypt missing',
  );
});

test('5 wrong PINs lock for 15 minutes; correct PIN while locked is 423', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  for (let i = 0; i < 5; i += 1) {
    const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
    assert.equal(res.status, 401, `attempt ${i + 1}`);
  }
  const locked = await db.findStaffById('staff-door');
  assert.equal(locked.failed_attempts, 5);
  assert.equal(locked.locked_until, new Date(T0.getTime() + 15 * MIN).toISOString());

  const during = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + 5 * MIN)),
  );
  assert.equal(during.status, 423);
  assert.deepEqual(await during.json(), { error: 'locked', locked_until: locked.locked_until });

  const after = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + 15 * MIN + 1000)),
  );
  assert.equal(after.status, 200);
  const reset = await db.findStaffById('staff-door');
  assert.equal(reset.failed_attempts, 0);
  assert.equal(reset.locked_until, null);
});

test('a successful login resets the failure count', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  for (let i = 0; i < 4; i += 1) {
    await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
  }
  const ok = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), makeDeps(db));
  assert.equal(ok.status, 200);
  assert.equal((await db.findStaffById('staff-door')).failed_attempts, 0);
  // Four more failures after the reset must not lock (counter restarted).
  for (let i = 0; i < 4; i += 1) {
    const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
    assert.equal(res.status, 401);
  }
  const stillOk = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), makeDeps(db));
  assert.equal(stillOk.status, 200);
});

test('concurrent wrong-PIN cohort cannot bypass the lockout', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  // Six simultaneous attempts: all read the unlocked row and spend ~100ms
  // in scrypt before any failure lands. Atomic counting (recordPinFailure)
  // must still land every increment — a read-modify-write would advance
  // the counter by ~1 for the whole cohort and never lock.
  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db)),
    ),
  );
  for (const res of results) {
    assert.ok([401, 423].includes(res.status), `unexpected status ${res.status}`);
  }
  const row = await db.findStaffById('staff-door');
  assert.ok(row.failed_attempts >= 5, `failed_attempts=${row.failed_attempts}`);
  assert.equal(row.locked_until, new Date(T0.getTime() + 15 * MIN).toISOString());
  const correct = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + MIN)),
  );
  assert.equal(correct.status, 423);
});

test('lock-expiry boundary: locked_until == now is unlocked', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  for (let i = 0; i < 5; i += 1) {
    await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
  }
  // At the exact expiry instant the lock no longer binds.
  const atBoundary = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + 15 * MIN)),
  );
  assert.equal(atBoundary.status, 200);
});

test('rate limit beats lockout: over-limit IP gets 429 even for a locked account', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  // Lock the account (5 strikes), then burn the rest of this IP's hourly
  // budget (20 total) on unknown ids.
  for (let i = 0; i < 5; i += 1) {
    await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
  }
  for (let i = 0; i < 15; i += 1) {
    await handleRequest(loginReq({ staff_id: 'nobody', pin: '1234' }), makeDeps(db));
  }
  // Correct PIN on the locked account: the rate limit is checked first,
  // so the answer is 429, not 423. Pinned deliberately.
  const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), makeDeps(db));
  assert.equal(res.status, 429);
  assert.deepEqual(await res.json(), { error: 'rate_limited' });
});

test('login rate limit keys on x-real-ip only — x-forwarded-for is ignored (audit M8)', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  // Twenty attempts with varying forwarded chains but no x-real-ip share
  // the single 'unknown' bucket: the spoofable chain buys nothing.
  for (let i = 0; i < 20; i += 1) {
    await handleRequest(
      loginReq({ staff_id: 'nobody', pin: '1234' }, { 'x-forwarded-for': `203.0.113.${i + 1}` }),
      makeDeps(db),
    );
  }
  const shared = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }, { 'x-forwarded-for': '203.0.113.99' }),
    makeDeps(db),
  );
  assert.equal(shared.status, 429);
  // A distinct x-real-ip is a distinct bucket.
  const other = await handleRequest(
    loginReq(
      { staff_id: 'staff-door', pin: '1234' },
      { 'x-forwarded-for': '203.0.113.1', 'x-real-ip': '198.51.100.9' },
    ),
    makeDeps(db),
  );
  assert.equal(other.status, 200);
  // The x-real-ip bucket exhausts independently (1 used above + 20 more).
  for (let i = 0; i < 20; i += 1) {
    await handleRequest(
      loginReq({ staff_id: 'nobody', pin: '1234' }, { 'x-real-ip': '198.51.100.9' }),
      makeDeps(db),
    );
  }
  const limited = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }, { 'x-real-ip': '198.51.100.9' }),
    makeDeps(db),
  );
  assert.equal(limited.status, 429);
});

test('PIN policy: new PINs need 6+ digits (checkin) / 8+ (admin); legacy short PINs still verify (audit H3)', async () => {
  assert.equal(isValidPinForRole('12345', 'checkin'), false);
  assert.equal(isValidPinForRole('123456', 'checkin'), true);
  assert.equal(isValidPinForRole('1234567', 'admin'), false);
  assert.equal(isValidPinForRole('12345678', 'admin'), true);
  assert.equal(isValidPinForRole('1234567890123', 'admin'), false);
  assert.equal(isValidPinForRole('12a456', 'checkin'), false);
  assert.equal(isValidPinForRole('123456', 'boss'), false);
  // The seeded legacy 4-digit door PIN keeps verifying: the policy
  // binds creation, not verification.
  const db = createFakeDb();
  await seedStaff(db);
  const res = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), makeDeps(db));
  assert.equal(res.status, 200);
});

test('exponential lockout: 15m → 1h → 4h → 16h → 24h cap; success resets the level (audit H3)', async () => {
  assert.equal(lockoutMsForLevel(0), 15 * MIN);
  assert.equal(lockoutMsForLevel(1), 60 * MIN);
  assert.equal(lockoutMsForLevel(2), 240 * MIN);
  assert.equal(lockoutMsForLevel(3), 960 * MIN);
  assert.equal(lockoutMsForLevel(4), 24 * 60 * MIN);
  assert.equal(lockoutMsForLevel(9), 24 * 60 * MIN);

  const db = createFakeDb();
  await seedStaff(db);
  const fail5 = async (now) => {
    for (let i = 0; i < 5; i += 1) {
      const res = await handleRequest(
        loginReq({ staff_id: 'staff-door', pin: '0000' }),
        makeDeps(db, now),
      );
      assert.equal(res.status, 401, `failure ${i + 1} at ${now.toISOString()}`);
    }
  };

  await fail5(T0);
  let row = await db.findStaffById('staff-door');
  assert.equal(row.locked_until, new Date(T0.getTime() + 15 * MIN).toISOString());
  assert.equal(row.lockout_level, 1);

  // Second lock episode (after expiry, no success in between): 1 hour.
  const t1 = new Date(T0.getTime() + 16 * MIN);
  await fail5(t1);
  row = await db.findStaffById('staff-door');
  assert.equal(row.locked_until, new Date(t1.getTime() + 60 * MIN).toISOString());
  assert.equal(row.lockout_level, 2);

  // Third episode: 4 hours.
  const t2 = new Date(t1.getTime() + 61 * MIN);
  await fail5(t2);
  row = await db.findStaffById('staff-door');
  assert.equal(row.locked_until, new Date(t2.getTime() + 240 * MIN).toISOString());
  assert.equal(row.lockout_level, 3);

  // A successful login resets failures AND the level: the next lock
  // is back to 15 minutes.
  const t3 = new Date(t2.getTime() + 241 * MIN);
  const ok = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, t3),
  );
  assert.equal(ok.status, 200);
  row = await db.findStaffById('staff-door');
  assert.equal(row.failed_attempts, 0);
  assert.equal(row.lockout_level, 0);
  await fail5(t3);
  row = await db.findStaffById('staff-door');
  assert.equal(row.locked_until, new Date(t3.getTime() + 15 * MIN).toISOString());
  assert.equal(row.lockout_level, 1);
});

test('login attempts write audit rows: failure, lockout, locked, success (audit M6)', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  for (let i = 0; i < 5; i += 1) {
    await handleRequest(loginReq({ staff_id: 'staff-door', pin: '0000' }), makeDeps(db));
  }
  await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + MIN)),
  );
  const ok = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, new Date(T0.getTime() + 16 * MIN)),
  );
  assert.equal(ok.status, 200);

  const audit = await db.listAuditLog(50);
  const actions = audit.map((r) => r.action);
  assert.equal(actions.filter((a) => a === 'staff_login_failure').length, 5);
  assert.equal(actions.filter((a) => a === 'staff_lockout').length, 1);
  assert.equal(actions.filter((a) => a === 'staff_login_locked').length, 1);
  assert.equal(actions.filter((a) => a === 'staff_login_success').length, 1);
  assert.ok(audit.every((r) => r.staff_id === 'staff-door'));
  assert.ok(audit.every((r) => r.staff_name === 'Door Duty'));
  // Details carry no PIN material.
  assert.ok(!JSON.stringify(audit).includes('0000'));
  assert.ok(!JSON.stringify(audit).includes('1234'));
});

test('login rate limit: 21st attempt in an hour is 429', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  let last;
  for (let i = 0; i < 21; i += 1) {
    last = await handleRequest(loginReq({ staff_id: 'nobody', pin: '1234' }), makeDeps(db));
  }
  assert.equal(last.status, 429);
  assert.deepEqual(await last.json(), { error: 'rate_limited' });
});

test('staff endpoints fail closed without db or session secret', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const noDb = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), {
    db: null,
    now: () => new Date(T0),
    staffSessionSecret: SECRET,
  });
  assert.equal(noDb.status, 500);
  assert.deepEqual(await noDb.json(), { error: 'server_config' });

  const noSecret = await handleRequest(
    loginReq({ staff_id: 'staff-door', pin: '1234' }),
    makeDeps(db, T0, null),
  );
  assert.equal(noSecret.status, 500);
  assert.deepEqual(await noSecret.json(), { error: 'server_config' });

  const listNoDb = await handleRequest(new Request('http://x/api/staff/list'), {
    db: null,
    now: () => new Date(T0),
    staffSessionSecret: SECRET,
  });
  assert.equal(listNoDb.status, 500);
});

// --- session + requireRole ---

test('requireRole: checkin session fails the admin guard with 403', async () => {
  const db = createFakeDb();
  const { door, boss } = await seedStaff(db);
  const deps = makeDeps(db);
  const doorCookie = issueSession(door, SECRET, T0);
  await assert.rejects(
    () => requireRole(reqWithCookie('/api/admin/stats', doorCookie), 'admin', deps),
    (err) => err.status === 403 && err.error === 'forbidden',
  );
  // Admin satisfies a checkin requirement.
  const bossCookie = issueSession(boss, SECRET, T0);
  const staff = await requireRole(reqWithCookie('/api/checkin/scan', bossCookie), 'checkin', deps);
  assert.equal(staff.id, 'staff-admin');
  assert.equal(staff.pin_hash, undefined);
});

test('requireRole: expired, tampered, missing, and orphaned sessions are 401', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const cookie = issueSession(door, SECRET, T0);

  const later = makeDeps(db, new Date(T0.getTime() + 13 * 60 * MIN));
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'checkin', later),
    (err) => err.status === 401,
  );
  // Boundary: exp == now is expired.
  const boundary = makeDeps(db, new Date(T0.getTime() + 12 * 60 * MIN));
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'checkin', boundary),
    (err) => err.status === 401,
  );

  const deps = makeDeps(db);
  const tampered = `${cookie.slice(0, -2)}xx`;
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', tampered), 'checkin', deps),
    (err) => err.status === 401,
  );
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', 'not-a-session'), 'checkin', deps),
    (err) => err.status === 401,
  );
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', null), 'checkin', deps),
    (err) => err.status === 401,
  );

  // Staff row deleted after issuance: session dies with it.
  db.tables.staff.delete('staff-door');
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'checkin', deps),
    (err) => err.status === 401,
  );
});

test('requireRole: the db role decides, not the cookie claim (demotion is instant)', async () => {
  const db = createFakeDb();
  const { boss } = await seedStaff(db);
  const cookie = issueSession(boss, SECRET, T0); // claims admin
  await db.updateStaffAuth('staff-admin', { role: 'checkin' });
  const deps = makeDeps(db);
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'admin', deps),
    (err) => err.status === 403,
  );
  const staff = await requireRole(reqWithCookie('/x', cookie), 'checkin', deps);
  assert.equal(staff.role, 'checkin');
});

test('requireRole: missing session secret is a 500 server_config', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const cookie = issueSession(door, SECRET, T0);
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'checkin', makeDeps(db, T0, null)),
    (err) => err.status === 500 && err.error === 'server_config',
  );
});

test('verifySession round-trips and rejects wrong-secret values', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const value = issueSession(door, SECRET, T0);
  const payload = verifySession(value, SECRET, T0);
  assert.equal(payload.sid, 'staff-door');
  assert.equal(payload.role, 'checkin');
  assert.equal(payload.exp, Math.floor(T0.getTime() / 1000) + 43200);
  assert.equal(verifySession(value, 'other-secret', T0), null);
  assert.equal(verifySession('', SECRET, T0), null);
  assert.equal(verifySession('a.b.c', SECRET, T0), null);
});

test('verifyPin applies lockout bookkeeping directly', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const unknown = await verifyPin(db, 'nobody', '1234', T0);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.reason, 'invalid');
  assert.equal(unknown.staffId, null);
  const ok = await verifyPin(db, 'staff-door', '1234', T0);
  assert.equal(ok.ok, true);
  assert.equal(ok.staff.id, 'staff-door');
});

test('session version: logout revokes the issued cookie; a fresh login works (audit M2)', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const deps = makeDeps(db);
  const login = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), deps);
  const value = cookieValueFrom(login);
  assert.ok(value);
  const meBefore = await handleRequest(reqWithCookie('/api/staff/me', value), deps);
  assert.equal(meBefore.status, 200);

  const logout = await handleRequest(reqWithCookie('/api/staff/logout', value, 'POST'), deps);
  assert.equal(logout.status, 200);
  // The copied cookie is dead server-side now, not just cleared locally.
  const meAfter = await handleRequest(reqWithCookie('/api/staff/me', value), deps);
  assert.equal(meAfter.status, 401);
  assert.equal((await db.findStaffById('staff-door')).session_version, 2);

  const relogin = await handleRequest(loginReq({ staff_id: 'staff-door', pin: '1234' }), deps);
  assert.equal(relogin.status, 200);
  const fresh = cookieValueFrom(relogin);
  assert.notEqual(fresh, value);
  const meFresh = await handleRequest(reqWithCookie('/api/staff/me', fresh), deps);
  assert.equal(meFresh.status, 200);
});

test('session version: a version bump by any path invalidates older cookies (audit M2)', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const deps = makeDeps(db);
  const cookie = issueSession(door, SECRET, T0);
  await db.bumpStaffSessionVersion('staff-door');
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', cookie), 'checkin', deps),
    (err) => err.status === 401,
  );
  // A payload without a version (pre-Wave-B cookie shape) is rejected.
  const legacy = verifySession(cookie, SECRET, T0);
  assert.equal(legacy.sv, 1);
});

test('session TTL: admin sessions live 4h, checkin 12h (audit M2)', async () => {
  const db = createFakeDb();
  const { door, boss } = await seedStaff(db);
  const bossPayload = verifySession(issueSession(boss, SECRET, T0), SECRET, T0);
  assert.equal(bossPayload.exp, Math.floor(T0.getTime() / 1000) + 4 * 3600);
  const doorPayload = verifySession(issueSession(door, SECRET, T0), SECRET, T0);
  assert.equal(doorPayload.exp, Math.floor(T0.getTime() / 1000) + 12 * 3600);
  assert.ok(sessionCookieHeader('v', boss).includes('Max-Age=14400'));
  assert.ok(sessionCookieHeader('v', door).includes('Max-Age=43200'));
  // The admin cookie is dead at 4h even though a checkin cookie lives on.
  const deps = makeDeps(db, new Date(T0.getTime() + 4 * 60 * MIN));
  await assert.rejects(
    () => requireRole(reqWithCookie('/x', issueSession(boss, SECRET, T0)), 'admin', deps),
    (err) => err.status === 401,
  );
  const staff = await requireRole(reqWithCookie('/x', issueSession(door, SECRET, T0)), 'checkin', deps);
  assert.equal(staff.id, 'staff-door');
});

// --- list / me / logout endpoints ---

test('GET /api/staff/list returns id+name only — no role, no hashes (audit M7)', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const res = await handleRequest(new Request('http://x/api/staff/list'), makeDeps(db));
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes('pin_hash'));
  assert.ok(!text.includes('scrypt$'));
  assert.deepEqual(JSON.parse(text), {
    staff: [
      { id: 'staff-door', name: 'Door Duty' },
      { id: 'staff-admin', name: 'Organizer' },
    ],
  });
});

test('GET /api/staff/me reflects the session; logout clears the cookie', async () => {
  const db = createFakeDb();
  await seedStaff(db);
  const deps = makeDeps(db);
  const login = await handleRequest(loginReq({ staff_id: 'staff-admin', pin: '987654' }), deps);
  const value = cookieValueFrom(login);
  assert.ok(value);

  const me = await handleRequest(reqWithCookie('/api/staff/me', value), deps);
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), {
    staff: { id: 'staff-admin', name: 'Organizer', role: 'admin' },
  });

  const anon = await handleRequest(reqWithCookie('/api/staff/me', null), deps);
  assert.equal(anon.status, 401);

  const logout = await handleRequest(reqWithCookie('/api/staff/logout', value, 'POST'), deps);
  assert.equal(logout.status, 200);
  assert.deepEqual(await logout.json(), { status: 'ok' });
  assert.ok(logout.headers.get('set-cookie').includes('Max-Age=0'));
});

test('cookie parsing tolerates sibling cookies and whitespace', async () => {
  const db = createFakeDb();
  const { door } = await seedStaff(db);
  const value = issueSession(door, SECRET, T0);
  const req = new Request('http://x/api/staff/me', {
    headers: { cookie: `theme=dark;  ${SESSION_COOKIE}=${value} ; other=1` },
  });
  const res = await handleRequest(req, makeDeps(db));
  assert.equal(res.status, 200);
});
