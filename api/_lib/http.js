// Shared JSON response helper for the registration API handlers.
//
// Every API response defaults to `Cache-Control: private, no-store`:
// most payloads carry attendee PII or session state, and the site-wide
// vercel.json rule (`public, max-age=0, must-revalidate`) would
// otherwise let shared caches store them (audit H4). A handler may
// override via `headers` only for non-PII payloads (availability).
export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      ...headers,
    },
  });
}
