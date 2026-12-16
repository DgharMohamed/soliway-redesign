import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../api/[...path].js';
import { createFakeDb } from './helpers/fake-db.js';

// Seed six workshops with sort_order interleaved across slots so the
// slot-then-sort_order ordering is actually exercised: listWorkshops()
// returns sort_order order (pm-1 first), the handler must reorder.
async function seedWorkshops(db) {
  await db.createWorkshop({ id: 'w-pm-1', slug: 'sec', title_fr: 'Cybersécurité', title_en: 'Cybersecurity', slot: 'pm', sort_order: 1 });
  await db.createWorkshop({ id: 'w-am-2', slug: 'ai', title_fr: 'IA', title_en: 'AI', slot: 'am', sort_order: 2 });
  await db.createWorkshop({ id: 'w-am-1', slug: 'web', title_fr: 'Web', title_en: 'Web', slot: 'am', sort_order: 3 });
  await db.createWorkshop({ id: 'w-pm-2', slug: 'n8n', title_fr: 'n8n', title_en: 'n8n', slot: 'pm', sort_order: 4 });
  await db.createWorkshop({ id: 'w-am-3', slug: 'agents', title_fr: 'Agents IA', title_en: 'AI Agents', slot: 'am', sort_order: 5 });
  await db.createWorkshop({ id: 'w-pm-3', slug: 'freelance', title_fr: 'Freelance', title_en: 'Freelance', slot: 'pm', sort_order: 6 });
}

let refSeq = 0;
async function addChoice(db, workshopId, slot, { isTest = false } = {}) {
  refSeq += 1;
  const attendee = await db.createAttendee({ email: `person${refSeq}@example.ma` });
  const reg = await db.createRegistration({
    attendee_id: attendee.id,
    reference: `SLW-2027-T${String(refSeq).padStart(5, '0')}`,
    is_test: isTest,
  });
  await db.addWorkshopChoice({ registration_id: reg.id, workshop_id: workshopId, slot });
  return reg;
}

function availabilityRequest() {
  return new Request('http://x/api/availability', { method: 'GET' });
}

test('lists all six workshops with contract fields, ordered am before pm then sort_order', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(availabilityRequest(), { db, now: () => new Date() });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.workshops.length, 6);
  assert.deepEqual(
    body.workshops.map((w) => w.id),
    ['w-am-2', 'w-am-1', 'w-am-3', 'w-pm-1', 'w-pm-2', 'w-pm-3'],
  );
  for (const w of body.workshops) {
    assert.deepEqual(Object.keys(w).sort(), ['count', 'id', 'slot', 'slug', 'title_en', 'title_fr']);
  }
  const web = body.workshops.find((w) => w.id === 'w-am-1');
  assert.deepEqual(web, {
    id: 'w-am-1',
    slug: 'web',
    slot: 'am',
    title_fr: 'Web',
    title_en: 'Web',
    count: 0,
  });
});

test('counts exclude test registrations and include zero-count workshops', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  await addChoice(db, 'w-am-1', 'am');
  await addChoice(db, 'w-am-1', 'am');
  await addChoice(db, 'w-am-1', 'am', { isTest: true });
  await addChoice(db, 'w-pm-1', 'pm');

  const res = await handleRequest(availabilityRequest(), { db, now: () => new Date() });
  assert.equal(res.status, 200);
  const body = await res.json();
  const byId = Object.fromEntries(body.workshops.map((w) => [w.id, w.count]));
  assert.deepEqual(byId, {
    'w-am-1': 2,
    'w-am-2': 0,
    'w-am-3': 0,
    'w-pm-1': 1,
    'w-pm-2': 0,
    'w-pm-3': 0,
  });
});

test('response carries the public cache header', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const res = await handleRequest(availabilityRequest(), { db, now: () => new Date() });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=30');
});

test('cancelled registrations do not count', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);
  const reg = await addChoice(db, 'w-am-2', 'am');
  await db.updateRegistration(reg.id, { status: 'cancelled' });

  const res = await handleRequest(availabilityRequest(), { db, now: () => new Date() });
  const body = await res.json();
  assert.equal(body.workshops.find((w) => w.id === 'w-am-2').count, 0);
});

test('reports registration_open so the form can show its closed state', async () => {
  const db = createFakeDb();
  await seedWorkshops(db);

  const closed = await handleRequest(availabilityRequest(), {
    db,
    now: () => new Date(),
    registrationOpen: false,
  });
  assert.equal((await closed.json()).registration_open, false);

  const open = await handleRequest(availabilityRequest(), {
    db,
    now: () => new Date(),
    registrationOpen: true,
  });
  assert.equal((await open.json()).registration_open, true);
});

test('unconfigured db fails closed with server_config', async () => {
  const res = await handleRequest(availabilityRequest(), { db: null, now: () => new Date() });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'server_config' });
});
