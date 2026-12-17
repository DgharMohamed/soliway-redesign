// Audit log writer (audit M6, migration 010).
//
// Every staff/admin action that touches attendee data or changes
// state leaves an append-only registration_audit_log row: who (staff_id), what
// (action), and a detail object of ids/counts only. The detail is
// sanitized here — the single choke point — so no caller can
// accidentally persist attendee PII, a PIN, a token, or a search
// query into the trail: only primitive values and arrays of
// primitives survive, and keys naming sensitive fields are dropped
// outright.
const SENSITIVE_KEY = /email|phone|pin|token|secret|query|name|address|password/i;

function sanitizeValue(value) {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 200);
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeValue(item))
      .filter((item) => item == null || typeof item !== 'object');
  }
  return undefined;
}

export function sanitizeAuditDetail(detail) {
  const clean = {};
  if (!detail || typeof detail !== 'object') return clean;
  for (const [key, value] of Object.entries(detail)) {
    if (SENSITIVE_KEY.test(key)) continue;
    const sanitized = sanitizeValue(value);
    if (sanitized !== undefined) clean[key] = sanitized;
  }
  return clean;
}

// Writes one audit row. Throws on db failure by default: callers on
// retry-safe or pre-disclosure paths (login, export, search) let the
// throw fail the request closed — an action that cannot be audited
// does not happen. Callers whose side effects cannot be safely
// retried (walk-in creation, re-entry) pass { bestEffort: true } so
// an audit outage never duplicates a registration; the failure is
// logged loudly instead.
export async function writeAudit(db, staffId, action, detail, options = {}) {
  const entry = {
    staff_id: staffId ?? null,
    action,
    detail: sanitizeAuditDetail(detail),
  };
  try {
    return await db.insertAuditLog(entry);
  } catch (err) {
    if (!options.bestEffort) throw err;
    console.error(`audit write failed (best-effort): ${action}: ${err?.message ?? err}`);
    return null;
  }
}
