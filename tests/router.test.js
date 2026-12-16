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
