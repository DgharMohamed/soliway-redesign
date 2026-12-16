import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// Unambiguous alphabet: no 0/O/1/I, so references survive being read aloud
// or typed from a printed list at the door.
const REFERENCE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const REFERENCE_PREFIX = 'SLW-2027-';
const REFERENCE_SUFFIX_LENGTH = 6;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export function generateReference() {
  let suffix = '';
  for (let i = 0; i < REFERENCE_SUFFIX_LENGTH; i++) {
    suffix += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  }
  return REFERENCE_PREFIX + suffix;
}

// The QR token is an HMAC of the reference under QR_SECRET. It carries no
// data of its own; staff-side verification recomputes it. The signed message
// is domain-separated with a `qr:` prefix so the same secret can never mint
// a token valid for another purpose.
export function signQrToken(reference, secret) {
  return createHmac('sha256', secret).update(`qr:${reference}`).digest('base64url');
}

export function verifyQrToken(reference, token, secret) {
  try {
    if (typeof reference !== 'string') return false;
    if (typeof token !== 'string' || !BASE64URL_RE.test(token)) return false;
    const expected = createHmac('sha256', secret).update(`qr:${reference}`).digest();
    const provided = Buffer.from(token, 'base64url');
    if (provided.length !== expected.length) return false;
    // Require canonical base64url: 43 chars encode 258 bits for a 256-bit
    // digest, and the decoder ignores the final char's pad bits, so without
    // this check up to 16 distinct strings would verify for one reference.
    if (provided.toString('base64url') !== token) return false;
    return timingSafeEqual(provided, expected);
  } catch {
    return false;
  }
}

// The manage token is independent randomness (never derived from the QR
// token or reference). Only its SHA-256 hash is stored; the token itself
// travels by email.
export function issueManageToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashManageToken(token) };
}

export function hashManageToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
