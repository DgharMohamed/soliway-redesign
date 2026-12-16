// The Vercel entry point must use the Web-handler form
// (`export default { fetch }`). A bare default-exported function is
// invoked by @vercel/node with a Node-style req whose `url` is relative
// ('/api/health?...path=health'), which crashed production with
// TypeError: Invalid URL on 2026-12-16. Handlers throughout _lib use
// the Web Request API (req.headers.get, req.json), so the entry must
// guarantee a Web Request.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import entry from '../api/[...path].js';

test('vercel entry default-exports a Web handler object with fetch', () => {
  assert.equal(typeof entry, 'object');
  assert.equal(typeof entry.fetch, 'function');
});

test('vercel entry fetch serves /api/health with a Web Request', async () => {
  const res = await entry.fetch(new Request('https://www.soli-ways.online/api/health'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});
