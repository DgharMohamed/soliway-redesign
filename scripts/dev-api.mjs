// Local dev server for the registration pages: serves frontend/
// statically and routes /api/* through handleRequest with the in-memory
// fake db seeded with the six workshops. No Supabase, no email sends
// (Resend is unconfigured, so confirmations stay pending in the outbox).
//
// Usage: node scripts/dev-api.mjs [port]
//   REGISTRATION_OPEN=1 node scripts/dev-api.mjs   -> public form
//   (default: closed; use /inscription?test=1 with PIN dev-test-pin-1234)
//   DEV_NOW=2027-04-13T09:00:00Z node scripts/dev-api.mjs
//     -> pins "today" to an event day so door flows (check-in,
//        walk-in) can be rehearsed before April 2027.
// Staff seeds (dev only): admin PIN 1234, check-in PIN 5678.
// Registration seeds: SLW-2027-DEV001..DEV005 (see below).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRequest } from '../api/index.js';
import { createFakeDb } from '../tests/helpers/fake-db.js';
import { hashPin } from '../api/_lib/auth.js';
import { signQrToken, hashManageToken } from '../api/_lib/tokens.js';

const ROOT = fileURLToPath(new URL('../frontend/', import.meta.url));
const PORT = Number(process.argv[2] ?? 4173);
const QR_SECRET = 'dev-qr-secret';
const DEV_NOW = process.env.DEV_NOW ? new Date(process.env.DEV_NOW) : null;

const db = createFakeDb();
const workshops = [
  ['web', 'Développement Web', 'Web Development', 'am', 1],
  ['ai', 'Intelligence Artificielle', 'Artificial Intelligence', 'am', 2],
  ['cyber', 'Cybersécurité', 'Cybersecurity', 'am', 3],
  ['agents', 'AI Agents', 'AI Agents', 'pm', 4],
  ['freelance', 'Freelance & Entrepreneuriat IT', 'Freelance & IT Entrepreneurship', 'pm', 5],
  ['n8n', 'AI Automation — n8n', 'AI Automation — n8n', 'pm', 6],
];
for (const [slug, title_fr, title_en, slot, sort_order] of workshops) {
  await db.createWorkshop({ id: `w-${slug}`, slug, title_fr, title_en, slot, sort_order });
}

// Staff seeds for the check-in/admin pages (dev PINs, documented in
// the startup log; never real credentials).
await db.createStaff({ id: 'staff-admin', name: 'Admin Démo', role: 'admin', pin_hash: await hashPin('1234') });
await db.createStaff({ id: 'staff-door', name: 'Accueil Démo', role: 'checkin', pin_hash: await hashPin('5678') });

// Registration seeds covering every door outcome: welcome (DEV001),
// wrong_day on Day 1 (DEV002), cancelled (DEV003), test badge
// (DEV004), already_in + search marker (DEV005, pre-checked Day 1).
async function seedRegistration({ reference, first_name, last_name, email, days, choices = [], status = 'active', is_test = false, checkedInDays = [] }) {
  const attendee = await db.createAttendee({
    first_name,
    last_name,
    email,
    phone: '+212600000000',
    city: 'Tanger',
    profile: 'student',
    locale: 'fr',
    consent_version: 'v1-2026-12',
    consent_at: '2027-03-20T10:00:00.000Z',
  });
  const registration = await db.createRegistration({
    attendee_id: attendee.id,
    reference,
    status,
    qr_token_hash: hashManageToken(signQrToken(reference, QR_SECRET)),
    manage_token_hash: null,
    manage_token_expires_at: '2027-04-17T23:59:59Z',
    is_test,
  });
  await db.setRegistrationDays(registration.id, days);
  if (choices.length) await db.setWorkshopChoices(registration.id, choices);
  for (const day of checkedInDays) {
    await db.insertCheckin({
      registration_id: registration.id,
      day,
      checked_in_at: `${day}T09:05:00.000Z`,
      staff_id: 'staff-door',
    });
  }
  return registration;
}

await seedRegistration({
  reference: 'SLW-2027-DEV001',
  first_name: 'Amina',
  last_name: 'El Amrani',
  email: 'amina.dev@example.ma',
  days: ['2027-04-13', '2027-04-14'],
  choices: [
    { workshop_id: 'w-web', slot: 'am' },
    { workshop_id: 'w-n8n', slot: 'pm' },
  ],
});
await seedRegistration({
  reference: 'SLW-2027-DEV002',
  first_name: 'Yassir',
  last_name: 'Test',
  email: 'yassir.dev@example.ma',
  days: ['2027-04-15'],
});
const dev003 = await seedRegistration({
  reference: 'SLW-2027-DEV003',
  first_name: 'Sara',
  last_name: 'Bennani',
  email: 'sara.dev@example.ma',
  days: ['2027-04-13'],
  status: 'cancelled',
});
// Cancellation date so the door smoke can pin the cancelled outcome's
// date line (migration 008 field).
await db.updateRegistration(dev003.id, { cancelled_at: '2027-04-02T10:00:00.000Z' });
const dev004 = await seedRegistration({
  reference: 'SLW-2027-DEV004',
  first_name: 'Test',
  last_name: 'Participant',
  email: 'test.dev@example.ma',
  days: ['2027-04-13', '2027-04-16'],
  is_test: true,
});
const dev005 = await seedRegistration({
  reference: 'SLW-2027-DEV005',
  first_name: 'Omar',
  last_name: 'Farouk',
  email: 'omar.dev@example.ma',
  days: ['2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'],
  checkedInDays: ['2027-04-13'],
});

// Mixed real+test hackathon team (admin UI smoke): with the
// include-test toggle off the teams list shows only Omar (1 active
// -> below minimum) while his attendee chip must still name the
// team via the include_test=1 join.
const devTeam = await db.createTeam({ name: 'Dev Test Team', leader_registration_id: dev005.id });
await db.updateRegistration(dev005.id, { team_id: devTeam.id, is_team_leader: true });
await db.updateRegistration(dev004.id, { team_id: devTeam.id, is_team_leader: false });

// Deterministic manage tokens (dev only) so the manage page can be
// opened without email: leader DEV005, member DEV004. URLs are
// printed at startup.
await db.updateRegistration(dev005.id, { manage_token_hash: hashManageToken('dev-manage-leader-token') });
await db.updateRegistration(dev004.id, { manage_token_hash: hashManageToken('dev-manage-member-token') });

const deps = {
  db,
  now: () => (DEV_NOW ? new Date(DEV_NOW) : new Date()),
  qrSecret: QR_SECRET,
  registrationOpen: process.env.REGISTRATION_OPEN === '1',
  testModePin: 'dev-test-pin-1234',
  staffSessionSecret: 'dev-staff-secret',
  cronSecret: 'dev-cron-secret',
  fetchImpl: fetch,
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith('/api/')) {
      const body = req.method === 'GET' ? undefined : await readBody(req);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: body || undefined,
      });
      const response = await handleRequest(request, deps);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!extname(path)) path += '.html';
    const file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`dev server: http://localhost:${PORT}/inscription (open=${deps.registrationOpen})`);
  console.log(
    `staff: /checkin + /admin — admin PIN 1234, accueil PIN 5678; seeds SLW-2027-DEV001..005` +
      (DEV_NOW ? `; DEV_NOW=${DEV_NOW.toISOString()}` : ''),
  );
  console.log(
    `manage (dev tokens): /inscription?manage=dev-manage-leader-token (DEV005, team leader)` +
      ` · /inscription?manage=dev-manage-member-token (DEV004, team member)`,
  );
});
