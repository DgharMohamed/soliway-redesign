import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateReference,
  signQrToken,
  verifyQrToken,
  issueManageToken,
  hashManageToken,
} from '../api/_lib/tokens.js';

const SECRET = 'test-qr-secret';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

test('generateReference matches SLW-2027-XXXXXX over 500 samples', () => {
  for (let i = 0; i < 500; i++) {
    const ref = generateReference();
    assert.match(ref, /^SLW-2027-[A-Z2-9]{6}$/);
    const suffix = ref.slice('SLW-2027-'.length);
    for (const ch of suffix) {
      assert.ok(ALPHABET.includes(ch), `char ${ch} not in alphabet`);
      assert.ok(!'0O1I'.includes(ch), `ambiguous char ${ch} present`);
    }
  }
});

test('signQrToken/verifyQrToken round-trip', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.equal(verifyQrToken(ref, token, SECRET), true);
});

test('verifyQrToken rejects tampered token', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  const flipped = (token[0] === 'A' ? 'B' : 'A') + token.slice(1);
  assert.equal(verifyQrToken(ref, flipped, SECRET), false);
});

test('verifyQrToken rejects wrong secret and wrong reference', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  assert.equal(verifyQrToken(ref, token, 'other-secret'), false);
  assert.equal(verifyQrToken(generateReference(), token, SECRET), false);
});

test('verifyQrToken rejects non-canonical base64url (pad-bit mutation)', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  // 43 chars encode 258 bits for a 256-bit digest: the final char carries
  // only 2 significant bits, so flipping a pad bit yields a different string
  // that decodes to the identical bytes.
  const lastIdx = B64URL.indexOf(token[token.length - 1]);
  const mutated = token.slice(0, -1) + B64URL[lastIdx + 1];
  assert.notEqual(mutated, token);
  assert.ok(Buffer.from(mutated, 'base64url').equals(Buffer.from(token, 'base64url')));
  assert.equal(verifyQrToken(ref, mutated, SECRET), false);
});

test('verifyQrToken returns false (never throws) on malformed reference or secret', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  for (const badRef of [null, undefined, 42, {}, ['x']]) {
    assert.equal(verifyQrToken(badRef, token, SECRET), false);
  }
  for (const badSecret of [null, undefined, '', 42, {}]) {
    assert.equal(verifyQrToken(ref, token, badSecret), false);
  }
});

test('verifyQrToken returns false (never throws) on malformed tokens', () => {
  const ref = generateReference();
  const token = signQrToken(ref, SECRET);
  const malformed = [
    '',
    '!!!not-base64url!!!',
    token.slice(0, 10),
    token + 'AAAA',
    null,
    undefined,
    42,
    {},
    ['x'],
  ];
  for (const bad of malformed) {
    assert.equal(verifyQrToken(ref, bad, SECRET), false);
  }
});

test('issueManageToken returns 256-bit token and its 64-hex SHA-256 hash', () => {
  const { token, hash } = issueManageToken();
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(hash, hashManageToken(token));
  assert.match(token, /^[A-Za-z0-9_-]+$/);
  assert.equal(Buffer.from(token, 'base64url').length, 32);
});

test('issueManageToken issues distinct tokens', () => {
  const a = issueManageToken();
  const b = issueManageToken();
  assert.notEqual(a.token, b.token);
  assert.notEqual(a.hash, b.hash);
});

test('hashManageToken is deterministic', () => {
  assert.equal(hashManageToken('some-token'), hashManageToken('some-token'));
  assert.notEqual(hashManageToken('some-token'), hashManageToken('other-token'));
});
