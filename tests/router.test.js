import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest, matchPattern } from '../api/index.js';

test('GET /api/health returns ok', async () => {
  const res = await handleRequest(new Request('http://x/api/health'), { db: {}, now: () => new Date() });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('rewritten multi-segment path routes via ?path= (Vercel /api/index rewrite)', async () => {
  const res = await handleRequest(new Request('http://x/api/index?path=staff%2Fme'), {
    db: {},
    now: () => new Date(),
    staffSessionSecret: 'test-secret',
  });
  assert.equal(res.status, 401);
});

test('unknown route returns 404 json', async () => {
  const res = await handleRequest(new Request('http://x/api/nope'), { db: {}, now: () => new Date() });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error, 'not_found');
});

test('matchPattern parses :param segments', () => {
  assert.deepEqual(matchPattern('/api/manage/:token', '/api/manage/abc123'), { token: 'abc123' });
  assert.deepEqual(matchPattern('/api/manage/:token/cancel', '/api/manage/abc123/cancel'), { token: 'abc123' });
  assert.equal(matchPattern('/api/manage/:token', '/api/manage'), null);
  assert.equal(matchPattern('/api/manage/:token', '/api/other/abc123'), null);
  assert.deepEqual(matchPattern('/api/health', '/api/health'), {});
});

test('API responses default to Cache-Control private, no-store (audit H4)', async () => {
  const health = await handleRequest(new Request('http://x/api/health'), {
    db: {},
    now: () => new Date(),
  });
  assert.equal(health.headers.get('cache-control'), 'private, no-store');
  const denied = await handleRequest(new Request('http://x/api/admin/stats'), {
    db: {},
    now: () => new Date(),
    staffSessionSecret: 'test-secret',
  });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  const missing = await handleRequest(new Request('http://x/api/nope'), {
    db: {},
    now: () => new Date(),
  });
  assert.equal(missing.headers.get('cache-control'), 'private, no-store');
});

test('staff POSTs require the x-sw-client header; public POSTs do not (audit M3)', async () => {
  const deps = { db: {}, now: () => new Date(), staffSessionSecret: 'test-secret' };
  const noHeader = await handleRequest(
    new Request('http://x/api/staff/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staff_id: 'x', pin: '1234' }),
    }),
    deps,
  );
  assert.equal(noHeader.status, 403);
  assert.equal((await noHeader.json()).error, 'missing_client_header');

  const checkinNoHeader = await handleRequest(
    new Request('http://x/api/checkin/scan', { method: 'POST', body: '{}' }),
    deps,
  );
  assert.equal(checkinNoHeader.status, 403);

  const withHeader = await handleRequest(
    new Request('http://x/api/staff/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-sw-client': '1' },
      body: JSON.stringify({ staff_id: 'x', pin: '1234' }),
    }),
    { db: null, now: () => new Date(), staffSessionSecret: 'test-secret' },
  );
  // Past the gate: the handler itself answers (server_config, no db).
  assert.equal(withHeader.status, 500);
  assert.equal((await withHeader.json()).error, 'server_config');

  const publicPost = await handleRequest(
    new Request('http://x/api/resend-qr', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.ma', reference: 'SLW-2027-AAAAAA' }),
    }),
    { db: null, now: () => new Date() },
  );
  assert.equal(publicPost.status, 200);
});

test('oversized POST bodies are rejected 413; announcement keeps its higher guard (audit L5)', async () => {
  const deps = { db: {}, now: () => new Date(), staffSessionSecret: 'test-secret' };
  const big = await handleRequest(
    new Request('http://x/api/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': String(300 * 1024) },
      body: '{}',
    }),
    deps,
  );
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error, 'payload_too_large');

  const announcement = await handleRequest(
    new Request('http://x/api/admin/send-announcement', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(300 * 1024),
        'x-sw-client': '1',
      },
      body: '{}',
    }),
    deps,
  );
  // Under the announcement guard: reaches the handler (401, no session).
  assert.equal(announcement.status, 401);

  const announcementHuge = await handleRequest(
    new Request('http://x/api/admin/send-announcement', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(3 * 1024 * 1024),
        'x-sw-client': '1',
      },
      body: '{}',
    }),
    deps,
  );
  assert.equal(announcementHuge.status, 413);
});

test('default handler with malformed Supabase env fails closed as server_config, never throws', async () => {
  const { default: entry } = await import('../api/index.js');
  const handler = entry.fetch;
  const saved = {
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.SUPABASE_URL = 'not-a-valid-url';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
  try {
    const res = await handler(new Request('http://x/api/availability'));
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, 'server_config');
  } finally {
    if (saved.SUPABASE_URL === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = saved.SUPABASE_URL;
    if (saved.SUPABASE_SERVICE_ROLE_KEY === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.SUPABASE_SERVICE_ROLE_KEY;
  }
});
