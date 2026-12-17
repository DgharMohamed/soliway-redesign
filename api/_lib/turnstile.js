// Optional Cloudflare Turnstile verification (audit H7).
//
// Active only when TURNSTILE_SECRET is configured (deps.turnstileSecret):
// register + resend-QR then require a token the browser obtained from
// the widget, verified here against Cloudflare's siteverify endpoint.
// Fail closed on every defect — missing token, network error, non-OK
// response, unparseable body, success !== true — because the point
// is to keep scripted abuse from burning the Resend daily quota and
// spamming attendees. When the secret is unset, verification is
// skipped entirely and behavior is exactly as before.
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 5000;

export function turnstileEnabled(deps) {
  return typeof deps?.turnstileSecret === 'string' && deps.turnstileSecret !== '';
}

export async function verifyTurnstile(deps, token, ip) {
  if (!turnstileEnabled(deps)) return true;
  if (typeof token !== 'string' || token === '') return false;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const params = new URLSearchParams({
    secret: deps.turnstileSecret,
    response: token,
  });
  if (ip && ip !== 'unknown') params.set('remoteip', ip);
  try {
    const res = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    });
    if (!res?.ok) return false;
    const body = await res.json();
    return body?.success === true;
  } catch {
    return false;
  }
}
