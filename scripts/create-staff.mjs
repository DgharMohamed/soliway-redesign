#!/usr/bin/env node
// Creates one staff account (check-in or admin PIN) for the SOLIWAYS
// 2027 registration system. Ops script: run it locally, once per
// person, at PIN issuance (see docs/registration-launch-checklist.md).
//
// Usage:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/create-staff.mjs
//   node scripts/create-staff.mjs --dry-run
//
// The service-role key comes from the environment only — never commit
// it, never paste it into chat. The PIN is hashed with the exact
// scrypt format api/_lib/auth.js verifies (hashPin) and is never
// printed. --dry-run needs no env and writes nothing: it validates
// the input and prints the row that WOULD be inserted, hash redacted.
// Run it in a private terminal: the PIN prompt echoes like any
// readline prompt.
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { hashPin, isValidPinForRole, MIN_PIN_LENGTH, MAX_PIN_LENGTH } from '../api/_lib/auth.js';

export const STAFF_ROLES = ['checkin', 'admin'];

// Pure validation, unit-tested (tests/launch.test.js). PIN policy
// (audit H3): new PINs need 6+ digits for checkin, 8+ for admin —
// verification of pre-policy PINs stays permissive in auth.js.
export function validateStaffInput({ name, role, pin, pinConfirm } = {}) {
  const errors = [];
  if (typeof name !== 'string' || !name.trim()) errors.push('name_required');
  if (!STAFF_ROLES.includes(role)) errors.push('role_invalid');
  if (!isValidPinForRole(pin, role)) errors.push('pin_invalid');
  else if (pin !== pinConfirm) errors.push('pin_mismatch');
  return { ok: errors.length === 0, errors };
}

// The row a real run would insert, with the hash computed but
// redacted for display. The PIN itself never appears.
export async function buildStaffDryRun({ name, role, pin }) {
  await hashPin(pin); // prove the PIN hashes cleanly; discard the value
  return { name: name.trim(), role, pin_hash: '<scrypt hash redacted>' };
}

async function insertStaff({ supabaseUrl, serviceKey, name, role, pinHash }) {
  const base = supabaseUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/rest/v1/staff`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'content-type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({ name: name.trim(), role, pin_hash: pinHash }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase insert failed: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  const rows = JSON.parse(text);
  return rows[0];
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dryRun && (!supabaseUrl || !serviceKey)) {
    console.error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (or use --dry-run).',
    );
    process.exit(1);
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  // rl.question() never resolves when piped stdin hits EOF mid-prompt
  // (the process would exit 0 having done nothing). Iterating lines
  // works for both a TTY and a pipe, and EOF becomes a loud error.
  const lines = rl[Symbol.asyncIterator]();
  const ask = async (prompt) => {
    process.stdout.write(prompt);
    const next = await lines.next();
    if (next.done) throw new Error('input ended before all answers were given');
    return next.value;
  };
  try {
    const name = await ask('Staff name (as shown in the picker): ');
    const role = (await ask('Role (checkin|admin): ')).trim().toLowerCase();
    const minPin = MIN_PIN_LENGTH[role] ?? MIN_PIN_LENGTH.checkin;
    const pin = await ask(`PIN (${minPin}-${MAX_PIN_LENGTH} digits for ${role || 'checkin'}): `);
    const pinConfirm = await ask('PIN again: ');

    const validation = validateStaffInput({ name, role, pin, pinConfirm });
    if (!validation.ok) {
      console.error(`Invalid input: ${validation.errors.join(', ')}`);
      process.exit(1);
    }

    if (dryRun) {
      const row = await buildStaffDryRun({ name, role, pin });
      console.log('Dry run — would insert:', JSON.stringify(row));
      return;
    }

    const pinHash = await hashPin(pin);
    const created = await insertStaff({ supabaseUrl, serviceKey, name, role, pinHash });
    console.log(`Created staff: id=${created.id} name=${created.name} role=${created.role}`);
    console.log('Hand the PIN to this person in person. It is not stored anywhere readable.');
  } finally {
    rl.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
