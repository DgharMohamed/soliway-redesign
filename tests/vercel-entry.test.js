// The Vercel entry point must use the Web-handler form
// (`export default { fetch }`). A bare default-exported function is
// invoked by @vercel/node with a Node-style req whose `url` is relative
// ('/api/health?...path=health'), which crashed production with
// TypeError: Invalid URL on 2026-12-16. Handlers throughout _lib use
// the Web Request API (req.headers.get, req.json), so the entry must
// guarantee a Web Request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

import entry from '../api/index.js';

test('vercel entry default-exports a Web handler object with fetch', () => {
  assert.equal(typeof entry, 'object');
  assert.equal(typeof entry.fetch, 'function');
});

test('vercel entry fetch serves /api/health with a Web Request', async () => {
  const res = await entry.fetch(new Request('https://www.soli-ways.online/api/health'));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

// Audit M1: the CSP in vercel.json allowlists inline scripts by
// sha256 hash. If a page's inline block changes (e.g. SW_STRINGS
// copy edits) without recomputing the hash, the browser silently
// blocks it — this test recomputes every hash from the served
// pages and fails until vercel.json matches.
test('CSP hashes cover every inline script on served pages (audit M1)', () => {
  const cfg = JSON.parse(
    readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'),
  );
  const cspValues = cfg.headers.flatMap((rule) =>
    rule.headers.filter((h) => h.key === 'Content-Security-Policy').map((h) => h.value),
  );
  assert.ok(cspValues.length >= 2, 'expected site + strict CSP rules');
  const siteCsp = cspValues.find((v) => v.includes('cdn.jsdelivr.net'));
  const strictCsp = cspValues.find((v) => !v.includes('cdn.jsdelivr.net'));
  assert.ok(siteCsp && strictCsp, 'both CSP variants present');
  for (const directive of ["default-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"]) {
    assert.ok(siteCsp.includes(directive), `site CSP missing ${directive}`);
    assert.ok(strictCsp.includes(directive), `strict CSP missing ${directive}`);
  }
  // The strict (registration/staff) policy must not allow eval or CDNs.
  assert.equal(strictCsp.includes("'unsafe-eval'"), false);
  assert.equal(strictCsp.includes('googletagmanager'), false);

  const sha = (text) =>
    `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  const frontendDir = new URL('../frontend/', import.meta.url);
  const walk = (dir, prefix = '') =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (entry.name === 'ui-kit') return []; // 404'd by vercel routes
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return walk(new URL(`${rel}/`, frontendDir), rel);
      return entry.name.endsWith('.html') ? [rel] : [];
    });
  const strictPages = new Set(['inscription.html', 'en/registration.html']);
  for (const rel of walk(frontendDir)) {
    const html = readFileSync(new URL(rel, frontendDir), 'utf8');
    for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      const hash = sha(match[1]);
      assert.ok(siteCsp.includes(hash), `${rel}: inline script hash missing from site CSP`);
      if (strictPages.has(rel)) {
        assert.ok(strictCsp.includes(hash), `${rel}: inline script hash missing from strict CSP`);
      }
    }
    // The one inline event handler in use (font preload swap) must
    // stay allowlisted via unsafe-hashes on both policies.
    if (html.includes(`onload="this.media='all'"`)) {
      assert.ok(siteCsp.includes(sha("this.media='all'")), `${rel}: onload hash missing from site CSP`);
      if (strictPages.has(rel)) {
        assert.ok(strictCsp.includes(sha("this.media='all'")), `${rel}: onload hash missing from strict CSP`);
      }
    }
  }
});
