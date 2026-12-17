import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeDb } from './helpers/fake-db.js';
import { createDb } from '../api/_lib/db.js';

const isUniqueViolation = (err) => err && err.code === 'unique_violation';
const isNotFound = (err) => err && err.code === 'not_found';

test('attendee + registration round-trip, findAttendeeByEmail is case-insensitive', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ first_name: 'Amina', last_name: 'Test', email: 'Amina@X.ma', phone: '+212600000000', city: 'Tangier', profile: 'student', locale: 'fr', consent_version: 'v1' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  assert.equal(r.status, 'active');
  assert.equal(r.is_test, false);
  const found = await db.findAttendeeByEmail('amina@x.ma');
  assert.equal(found.id, a.id);
  assert.equal((await db.findRegistrationByReference('SLW-2027-AAAAAA')).id, r.id);
  assert.equal(await db.findAttendeeByEmail('nobody@x.ma'), null);
});

test('duplicate email (any case) is a unique_violation', async () => {
  const db = createFakeDb();
  await db.createAttendee({ email: 'a@x.ma' });
  await assert.rejects(db.createAttendee({ email: 'A@X.MA' }), isUniqueViolation);
});

test('duplicate reference is a unique_violation', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await assert.rejects(db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' }), isUniqueViolation);
});

test('second active registration for one attendee is a unique_violation (migration 002 mirror)', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await assert.rejects(
    db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-BBBBBB' }),
    isUniqueViolation,
  );
  // A cancelled registration alongside the active one is fine.
  const cancelled = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-CCCCCC', status: 'cancelled' });
  assert.equal(cancelled.status, 'cancelled');
  // Flipping the cancelled one to active while another is active violates.
  await assert.rejects(db.updateRegistration(cancelled.id, { status: 'active' }), isUniqueViolation);
  // After the first is cancelled, the flip succeeds.
  const active = await db.findRegistrationByReference('SLW-2027-AAAAAA');
  await db.updateRegistration(active.id, { status: 'cancelled' });
  const flipped = await db.updateRegistration(cancelled.id, { status: 'active' });
  assert.equal(flipped.status, 'active');
});

test('workshop counts exclude test registrations', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA', is_test: true });
  await db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w1', slot: 'am' });
  assert.deepEqual(await db.countWorkshopChoices(), {});
});

test('workshop counts include active real registrations, exclude cancelled', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r1 = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.addWorkshopChoice({ registration_id: r1.id, workshop_id: 'w1', slot: 'am' });
  const b = await db.createAttendee({ email: 'b@x.ma' });
  const r2 = await db.createRegistration({ attendee_id: b.id, reference: 'SLW-2027-BBBBBB', status: 'cancelled' });
  await db.addWorkshopChoice({ registration_id: r2.id, workshop_id: 'w1', slot: 'am' });
  assert.deepEqual(await db.countWorkshopChoices(), { w1: 1 });
});

test('duplicate (registration_id, slot) choice is a unique_violation', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w1', slot: 'am' });
  await assert.rejects(db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w2', slot: 'am' }), isUniqueViolation);
  await assert.rejects(db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w1', slot: 'pm' }), isUniqueViolation);
});

test('updateRegistration, setRegistrationDays, setWorkshopChoices replace state', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA', manage_token_hash: 'h1' });
  assert.equal((await db.findRegistrationByManageTokenHash('h1')).id, r.id);
  const updated = await db.updateRegistration(r.id, { status: 'cancelled', manage_token_hash: 'h2' });
  assert.equal(updated.status, 'cancelled');
  assert.equal(await db.findRegistrationByManageTokenHash('h1'), null);
  assert.equal((await db.findRegistrationByManageTokenHash('h2')).id, r.id);
  await db.setRegistrationDays(r.id, ['2027-04-14', '2027-04-13']);
  assert.deepEqual(await db.listRegistrationDays(r.id), ['2027-04-13', '2027-04-14']);
  await db.setRegistrationDays(r.id, ['2027-04-15']);
  assert.deepEqual(await db.listRegistrationDays(r.id), ['2027-04-15']);
  await db.setWorkshopChoices(r.id, [{ workshop_id: 'w1', slot: 'am' }, { workshop_id: 'w2', slot: 'pm' }]);
  assert.deepEqual(await db.listWorkshopChoices(r.id), [
    { registration_id: r.id, workshop_id: 'w1', slot: 'am' },
    { registration_id: r.id, workshop_id: 'w2', slot: 'pm' },
  ]);
  await assert.rejects(
    db.setWorkshopChoices(r.id, [{ workshop_id: 'w1', slot: 'am' }, { workshop_id: 'w3', slot: 'am' }]),
    isUniqueViolation,
  );
});

test('setWorkshopChoices duplicate slot/workshop input leaves prior choices intact', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.setWorkshopChoices(r.id, [{ workshop_id: 'w1', slot: 'am' }, { workshop_id: 'w2', slot: 'pm' }]);
  const prior = await db.listWorkshopChoices(r.id);
  await assert.rejects(
    db.setWorkshopChoices(r.id, [{ workshop_id: 'w3', slot: 'am' }, { workshop_id: 'w4', slot: 'am' }]),
    isUniqueViolation,
  );
  assert.deepEqual(await db.listWorkshopChoices(r.id), prior);
  await assert.rejects(
    db.setWorkshopChoices(r.id, [{ workshop_id: 'w3', slot: 'am' }, { workshop_id: 'w3', slot: 'pm' }]),
    isUniqueViolation,
  );
  assert.deepEqual(await db.listWorkshopChoices(r.id), prior);
});

test('replace methods on a missing registration are not_found and touch nothing', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.setRegistrationDays(r.id, ['2027-04-13']);
  await db.setWorkshopChoices(r.id, [{ workshop_id: 'w1', slot: 'am' }]);
  await assert.rejects(db.setRegistrationDays('missing-id', ['2027-04-14']), isNotFound);
  await assert.rejects(db.setWorkshopChoices('missing-id', [{ workshop_id: 'w2', slot: 'pm' }]), isNotFound);
  // Existence is checked before input validation (missing beats duplicate).
  await assert.rejects(
    db.setWorkshopChoices('missing-id', [{ workshop_id: 'w2', slot: 'am' }, { workshop_id: 'w3', slot: 'am' }]),
    isNotFound,
  );
  assert.deepEqual(await db.listRegistrationDays(r.id), ['2027-04-13']);
  assert.deepEqual(await db.listWorkshopChoices(r.id), [
    { registration_id: r.id, workshop_id: 'w1', slot: 'am' },
  ]);
});

test('setRegistrationDays dedupes duplicate days in the input', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  const days = await db.setRegistrationDays(r.id, ['2027-04-14', '2027-04-13', '2027-04-14']);
  assert.deepEqual(days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(await db.listRegistrationDays(r.id), ['2027-04-13', '2027-04-14']);
});

test('searchAttendees tokenizes full-name queries (either order, all tokens must match)', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ first_name: 'Amina', last_name: 'Test', email: 'amina@x.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  const b = await db.createAttendee({ first_name: 'Amina', last_name: 'Other', email: 'other@x.ma' });
  await db.createRegistration({ attendee_id: b.id, reference: 'SLW-2027-BBBBBB' });

  const byFullName = await db.searchAttendees('Amina Test');
  assert.deepEqual(byFullName.map((row) => row.id), [a.id]);
  const reversed = await db.searchAttendees('Test Amina');
  assert.deepEqual(reversed.map((row) => row.id), [a.id]);
  // Tokens intersect: one unmatched token excludes the attendee.
  assert.equal((await db.searchAttendees('Amina Zzz')).length, 0);
  // A single shared token still matches both.
  assert.equal((await db.searchAttendees('amina')).length, 2);
});

test('check-in is unique per day; re-entry increments the same row', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  const c = await db.insertCheckin({ registration_id: r.id, day: '2027-04-13', staff_id: 's1' });
  assert.equal(c.reentries, 0);
  await assert.rejects(db.insertCheckin({ registration_id: r.id, day: '2027-04-13' }), isUniqueViolation);
  const again = await db.recordReentry(r.id, '2027-04-13');
  assert.equal(again.id, c.id);
  assert.equal(again.reentries, 1);
  assert.equal((await db.findCheckin(r.id, '2027-04-13')).reentries, 1);
  assert.equal(await db.findCheckin(r.id, '2027-04-14'), null);
});

test('concurrent re-entries lose no increment (audit L2)', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'race@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-RACE01' });
  await db.insertCheckin({ registration_id: r.id, day: '2027-04-13', staff_id: 's1' });
  const results = await Promise.all(
    Array.from({ length: 5 }, () => db.recordReentry(r.id, '2027-04-13')),
  );
  assert.deepEqual(
    results.map((row) => row.reentries).sort((x, y) => x - y),
    [1, 2, 3, 4, 5],
  );
  assert.equal((await db.findCheckin(r.id, '2027-04-13')).reentries, 5);
  await assert.rejects(db.recordReentry(r.id, '2027-04-14'), (err) => err?.code === 'not_found');
});

test('staff round-trip and auth patch', async () => {
  const db = createFakeDb();
  const s = await db.createStaff({ name: 'Door One', role: 'checkin', pin_hash: 'scrypt$x$y' });
  assert.equal(s.failed_attempts, 0);
  assert.equal((await db.findStaffById(s.id)).name, 'Door One');
  assert.equal((await db.listStaff()).length, 1);
  const patched = await db.updateStaffAuth(s.id, { failed_attempts: 3, locked_until: '2027-04-13T10:00:00Z' });
  assert.equal(patched.failed_attempts, 3);
  assert.equal(patched.locked_until, '2027-04-13T10:00:00Z');
});

test('recordPinFailure: atomic increment, lock at 5, expired lock restarts', async () => {
  const db = createFakeDb();
  const s = await db.createStaff({ name: 'Door One', role: 'checkin', pin_hash: 'scrypt$x$y' });
  const now = '2027-04-13T08:00:00Z';

  let row = await db.recordPinFailure(s.id, now);
  assert.equal(row.failed_attempts, 1);
  assert.equal(row.locked_until, null);

  for (let i = 0; i < 3; i += 1) row = await db.recordPinFailure(s.id, now);
  assert.equal(row.failed_attempts, 4);
  assert.equal(row.locked_until, null);

  row = await db.recordPinFailure(s.id, now);
  assert.equal(row.failed_attempts, 5);
  assert.equal(row.locked_until, '2027-04-13T08:15:00.000Z');

  // At the exact expiry instant the lock has expired: the next failure
  // restarts the counter at 1 and clears the lock instead of extending it.
  row = await db.recordPinFailure(s.id, '2027-04-13T08:15:00.000Z');
  assert.equal(row.failed_attempts, 1);
  assert.equal(row.locked_until, null);

  await assert.rejects(
    () => db.recordPinFailure('no-such-staff', now),
    (err) => err.code === 'not_found',
  );
});

test('recordPinFailure: exponential lockout levels 15m → 1h → 4h → 16h → 24h cap (audit H3)', async () => {
  const db = createFakeDb();
  const s = await db.createStaff({ name: 'Door One', role: 'checkin', pin_hash: 'scrypt$x$y' });
  assert.equal(s.lockout_level, 0);
  assert.equal(s.session_version, 1);
  const t0 = Date.parse('2027-04-13T08:00:00Z');
  const at = (ms) => new Date(ms).toISOString();
  const fail5 = async (ms) => {
    let row;
    for (let i = 0; i < 5; i += 1) row = await db.recordPinFailure(s.id, at(ms));
    return row;
  };

  let row = await fail5(t0);
  assert.equal(row.locked_until, at(t0 + 15 * 60 * 1000));
  assert.equal(row.lockout_level, 1);

  row = await fail5(t0 + 16 * 60 * 1000);
  assert.equal(row.locked_until, at(t0 + 16 * 60 * 1000 + 60 * 60 * 1000));
  assert.equal(row.lockout_level, 2);

  row = await fail5(t0 + 77 * 60 * 1000);
  assert.equal(row.locked_until, at(t0 + 77 * 60 * 1000 + 240 * 60 * 1000));
  assert.equal(row.lockout_level, 3);

  row = await fail5(t0 + 318 * 60 * 1000);
  assert.equal(row.locked_until, at(t0 + 318 * 60 * 1000 + 960 * 60 * 1000));
  assert.equal(row.lockout_level, 4);

  // Level 4 would be 64h uncapped: the cap holds it at 24h, and the
  // level stops growing.
  row = await fail5(t0 + 1279 * 60 * 1000);
  assert.equal(row.locked_until, at(t0 + 1279 * 60 * 1000 + 24 * 60 * 60 * 1000));
  assert.equal(row.lockout_level, 4);
});

test('bumpStaffSessionVersion increments atomically (audit M2)', async () => {
  const db = createFakeDb();
  const s = await db.createStaff({ name: 'Door One', role: 'checkin', pin_hash: 'scrypt$x$y' });
  const bumped = await db.bumpStaffSessionVersion(s.id);
  assert.equal(bumped.session_version, 2);
  const again = await db.bumpStaffSessionVersion(s.id);
  assert.equal(again.session_version, 3);
  await assert.rejects(
    () => db.bumpStaffSessionVersion('no-such-staff'),
    (err) => err.code === 'not_found',
  );
});

test('consumeRateLimit: fixed window counts, cap, and reset at the boundary (audit M8)', async () => {
  const db = createFakeDb();
  const t0 = '2027-03-20T10:00:00.000Z';
  assert.deepEqual(await db.consumeRateLimit('k', 3, 3600, t0), {
    allowed: true,
    count: 1,
    window_start: t0,
  });
  assert.equal((await db.consumeRateLimit('k', 3, 3600, '2027-03-20T10:10:00.000Z')).count, 2);
  assert.equal((await db.consumeRateLimit('k', 3, 3600, '2027-03-20T10:20:00.000Z')).allowed, true);
  const over = await db.consumeRateLimit('k', 3, 3600, '2027-03-20T10:30:00.000Z');
  assert.equal(over.allowed, false);
  assert.equal(over.count, 4);
  assert.equal(over.window_start, t0);
  // A different key has its own window.
  assert.equal((await db.consumeRateLimit('other', 3, 3600, t0)).count, 1);
  // At the exact window end the counter resets to a fresh window.
  const reset = await db.consumeRateLimit('k', 3, 3600, '2027-03-20T11:00:00.000Z');
  assert.deepEqual(reset, { allowed: true, count: 1, window_start: '2027-03-20T11:00:00.000Z' });
});

test('audit log: insert + newest-first list with staff names (audit M6)', async () => {
  const db = createFakeDb();
  const s = await db.createStaff({ name: 'Door One', role: 'checkin', pin_hash: 'scrypt$x$y' });
  await db.insertAuditLog({ staff_id: s.id, action: 'door_search', detail: { result_count: 2 } });
  await db.insertAuditLog({ staff_id: null, action: 'staff_login_failure', detail: { reason: 'invalid_pin' } });
  const rows = await db.listAuditLog(50);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].action, 'staff_login_failure');
  assert.equal(rows[0].staff_name, null);
  assert.equal(rows[1].action, 'door_search');
  assert.equal(rows[1].staff_name, 'Door One');
  assert.deepEqual(rows[1].detail, { result_count: 2 });
  assert.ok(rows[1].created_at);
  assert.equal((await db.listAuditLog(1)).length, 1);
});

test('batch uniques (migration 005 mirror): one reminder per registration ever', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.enqueueEmail({ kind: 'reminder', to_email: 'a@x.ma', registration_id: r.id });
  await assert.rejects(
    db.enqueueEmail({ kind: 'reminder', to_email: 'a@x.ma', registration_id: r.id }),
    isUniqueViolation,
  );
  // Even a failed reminder blocks a second one: failed reminders are
  // never re-enqueued (skipped_failed semantics).
  const a2 = await db.createAttendee({ email: 'b@x.ma' });
  const r2 = await db.createRegistration({ attendee_id: a2.id, reference: 'SLW-2027-BBBBBB' });
  await db.enqueueEmail({ kind: 'reminder', to_email: 'b@x.ma', registration_id: r2.id, status: 'failed', attempts: 5 });
  await assert.rejects(
    db.enqueueEmail({ kind: 'reminder', to_email: 'b@x.ma', registration_id: r2.id }),
    isUniqueViolation,
  );
  // Other kinds for the same registration are unaffected.
  await db.enqueueEmail({ kind: 'confirmation', to_email: 'a@x.ma', registration_id: r.id });
});

test('batch uniques (migration 005 mirror): one live announcement per address', async () => {
  const db = createFakeDb();
  await db.enqueueEmail({ kind: 'announcement', to_email: 'Amina@X.ma' });
  await assert.rejects(
    db.enqueueEmail({ kind: 'announcement', to_email: 'amina@x.ma' }),
    isUniqueViolation,
  );
  // A permanently failed announcement frees the address for a re-run.
  const failed = await db.enqueueEmail({ kind: 'announcement', to_email: 'omar@x.ma' });
  await db.markEmail(failed.id, { status: 'failed', attempts: 5 });
  await db.enqueueEmail({ kind: 'announcement', to_email: 'OMAR@x.ma' });
});

test('outbox: enqueue, pending respects next_attempt_at, markEmail updates', async () => {
  const db = createFakeDb();
  const e1 = await db.enqueueEmail({ kind: 'confirmation', to_email: 'a@x.ma', payload: { reference: 'SLW-2027-AAAAAA' } });
  assert.equal(e1.status, 'pending');
  assert.equal(e1.attempts, 0);
  const e2 = await db.enqueueEmail({ kind: 'confirmation', to_email: 'b@x.ma', next_attempt_at: '2999-01-01T00:00:00Z' });
  const pending = await db.pendingEmails(10);
  assert.deepEqual(pending.map((e) => e.id), [e1.id]);
  const marked = await db.markEmail(e1.id, { status: 'sent', sent_at: '2027-03-20T00:00:00Z' });
  assert.equal(marked.status, 'sent');
  assert.deepEqual(await db.pendingEmails(10), []);
  assert.ok(e2.id);
});

test('claimEmail: one winner, 5-minute lease, expired lease re-claimable', async () => {
  const db = createFakeDb();
  const e = await db.enqueueEmail({ kind: 'confirmation', to_email: 'a@x.ma' });
  const now = '2027-03-20T10:00:00Z';

  assert.equal(await db.claimEmail(e.id, now), true);
  const claimed = [...db.tables.email_outbox.values()][0];
  assert.equal(claimed.status, 'sending');
  assert.equal(claimed.next_attempt_at, '2027-03-20T10:05:00.000Z');

  // Second caller loses while the lease is live.
  assert.equal(await db.claimEmail(e.id, now), false);
  // Active-lease rows are not due.
  assert.deepEqual(await db.pendingEmails(10), []);

  // Lease expired (claiming processor died): row is due again and the
  // next claim wins, re-leasing from the new now.
  const later = '2027-03-20T10:06:00Z';
  assert.equal(await db.claimEmail(e.id, later), true);
  assert.equal(claimed.next_attempt_at, '2027-03-20T10:11:00.000Z');

  // Terminal rows are never claimable.
  await db.markEmail(e.id, { status: 'sent', sent_at: later });
  assert.equal(await db.claimEmail(e.id, later), false);
  await db.markEmail(e.id, { status: 'skipped' });
  assert.equal(await db.claimEmail(e.id, later), false);
  // Unknown id: false, not a throw.
  assert.equal(await db.claimEmail('no-such-id', later), false);
});

test('pendingEmails surfaces expired-lease sending rows oldest-first', async () => {
  const db = createFakeDb();
  const e1 = await db.enqueueEmail({ kind: 'confirmation', to_email: 'a@x.ma' });
  const e2 = await db.enqueueEmail({ kind: 'confirmation', to_email: 'b@x.ma' });
  await db.markEmail(e1.id, { status: 'sending', next_attempt_at: '2026-01-01T00:00:00Z' });
  const pending = await db.pendingEmails(10);
  assert.deepEqual(pending.map((e) => e.id), [e1.id, e2.id]);
});

test('searchAttendees matches name, email and reference; exportRows excludes test', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ first_name: 'Amina', last_name: 'Test', email: 'amina@x.ma', phone: '0600', city: 'Tangier', profile: 'student', locale: 'fr' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.setRegistrationDays(r.id, ['2027-04-13', '2027-04-14']);
  await db.addWorkshopChoice({ registration_id: r.id, workshop_id: 'w1', slot: 'am' });
  const t = await db.createAttendee({ first_name: 'Team', last_name: 'Tester', email: 'team@x.ma' });
  await db.createRegistration({ attendee_id: t.id, reference: 'SLW-2027-TTTTTT', is_test: true });

  assert.equal((await db.searchAttendees('amina')).length, 1);
  assert.equal((await db.searchAttendees('SLW-2027-AAAA')).length, 1);
  assert.equal((await db.searchAttendees('zzz')).length, 0);

  const rows = await db.exportRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].reference, 'SLW-2027-AAAAAA');
  assert.equal(rows[0].email, 'amina@x.ma');
  assert.deepEqual(rows[0].days, ['2027-04-13', '2027-04-14']);
  assert.deepEqual(rows[0].workshops, [{ workshop_id: 'w1', slot: 'am' }]);
});

test('anonymizeAttendee scrubs PII and drops their outbox rows', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ first_name: 'Amina', last_name: 'Test', email: 'amina@x.ma', phone: '0600', city: 'Tangier' });
  const r = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.enqueueEmail({ kind: 'confirmation', to_email: 'amina@x.ma', registration_id: r.id });
  const anon = await db.anonymizeAttendee(a.id);
  assert.notEqual(anon.email, 'amina@x.ma');
  assert.equal(anon.phone, null);
  assert.ok(anon.anonymized_at);
  assert.deepEqual(await db.pendingEmails(10), []);
  assert.equal((await db.searchAttendees('amina@x.ma')).length, 0);
});

test('purgeTestData removes test registrations and their dependents only', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const real = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  const t = await db.createAttendee({ email: 't@x.ma' });
  const testReg = await db.createRegistration({ attendee_id: t.id, reference: 'SLW-2027-TTTTTT', is_test: true });
  await db.setRegistrationDays(testReg.id, ['2027-04-13']);
  await db.insertCheckin({ registration_id: testReg.id, day: '2027-04-13' });
  const purged = await db.purgeTestData();
  assert.equal(purged, 1);
  assert.equal(await db.findRegistrationByReference('SLW-2027-TTTTTT'), null);
  assert.equal((await db.findRegistrationByReference('SLW-2027-AAAAAA')).id, real.id);
  assert.equal(await db.findCheckin(testReg.id, '2027-04-13'), null);
});

test('exportRows teams embed carries the FK hint (PostgREST ambiguity guard)', async () => {
  // registrations<->teams has two relationships (team_id +
  // teams.leader_registration_id); a bare teams(name) embed is rejected
  // by PostgREST and silently killed the 2026-12-17 nightly backup.
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../api/_lib/db.js', import.meta.url), 'utf8');
  assert.ok(source.includes('teams!team_id(name)'), 'exportRows must hint the team_id FK');
  assert.ok(!source.includes(', teams(name)'), 'bare teams(name) embed must not return');
});

test('exportRows includeTest option, listCheckins, and email status counts', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma', consent_at: '2027-03-20T10:00:00.000Z' });
  const real = await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  const t = await db.createAttendee({ email: 't@x.ma' });
  const testReg = await db.createRegistration({ attendee_id: t.id, reference: 'SLW-2027-TTTTTT', is_test: true });
  await db.insertCheckin({ registration_id: real.id, day: '2027-04-14', checked_in_at: '2027-04-14T09:00:00.000Z' });
  await db.insertCheckin({ registration_id: testReg.id, day: '2027-04-13', checked_in_at: '2027-04-13T09:00:00.000Z' });
  await db.enqueueEmail({ kind: 'confirmation', to_email: 'a@x.ma', registration_id: real.id });
  await db.enqueueEmail({ kind: 'confirmation', to_email: 't@x.ma', registration_id: testReg.id });
  const sent = await db.enqueueEmail({ kind: 'backup', to_email: 'backup@x.ma' });
  await db.markEmail(sent.id, { status: 'sent' });

  const withTest = await db.exportRows({ includeTest: true });
  assert.equal(withTest.length, 2);
  const realRow = withTest.find((r) => r.reference === 'SLW-2027-AAAAAA');
  assert.equal(realRow.attendee_id, a.id);
  assert.equal(realRow.is_test, false);
  assert.equal(realRow.consent_at, '2027-03-20T10:00:00.000Z');
  assert.equal(withTest.find((r) => r.reference === 'SLW-2027-TTTTTT').is_test, true);

  assert.deepEqual(
    (await db.listCheckins()).map((c) => [c.registration_id, c.day]),
    [[testReg.id, '2027-04-13'], [real.id, '2027-04-14']],
  );
  assert.deepEqual(await db.countEmailsByStatus(), { pending: 1, sending: 0, sent: 1, failed: 0, skipped: 0 });
  assert.deepEqual(await db.countEmailsByStatus({ includeTest: true }), { pending: 2, sending: 0, sent: 1, failed: 0, skipped: 0 });
});

test('anonymizeAttendee honors a replacement email; deleteTestRegistrations purges', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const anon = await db.anonymizeAttendee(a.id, { email: 'anon-SLW-2027-AAAAAA@deleted.invalid' });
  assert.equal(anon.email, 'anon-SLW-2027-AAAAAA@deleted.invalid');

  const t = await db.createAttendee({ email: 't@x.ma' });
  await db.createRegistration({ attendee_id: t.id, reference: 'SLW-2027-TTTTTT', is_test: true });
  assert.equal(await db.deleteTestRegistrations(), 1);
  assert.equal(await db.findRegistrationByReference('SLW-2027-TTTTTT'), null);
});

test('listWorkshops returns seeded workshops ordered by sort_order', async () => {
  const db = createFakeDb();
  await db.createWorkshop({ id: 'w2', slug: 'b', title_fr: 'B', title_en: 'B', slot: 'pm', sort_order: 2 });
  await db.createWorkshop({ id: 'w1', slug: 'a', title_fr: 'A', title_en: 'A', slot: 'am', sort_order: 1 });
  const list = await db.listWorkshops();
  assert.deepEqual(list.map((w) => w.id), ['w1', 'w2']);
  assert.equal(list[0].capacity, null);
});

// --- fix wave: PostgREST pagination, last_error default, anonymize ---

// Minimal PostgREST-like stub: chainable select/eq/in/order/range/limit
// with a max-rows cap applied when no range() is given — exactly the
// truncation the real layer must paginate past.
function stubClient(tables, cap) {
  class Query {
    constructor(table) {
      this.table = table;
      this.rows = [...(tables[table] ?? [])];
      this.orders = [];
      this.rangeSpec = null;
      this.limitN = null;
      this.deleteMode = false;
    }
    select() { return this; }
    delete() { this.deleteMode = true; return this; }
    eq(col, val) { this.rows = this.rows.filter((r) => r[col] === val); return this; }
    in(col, vals) { this.rows = this.rows.filter((r) => vals.includes(r[col])); return this; }
    ilike() { return this; }
    order(col, opts = {}) { this.orders.push([col, opts.ascending !== false]); return this; }
    limit(n) { this.limitN = n; return this; }
    range(from, to) { this.rangeSpec = [from, to]; return this; }
    then(resolve) {
      if (this.deleteMode) {
        const doomed = new Set(this.rows);
        tables[this.table] = (tables[this.table] ?? []).filter((r) => !doomed.has(r));
        resolve({ data: null, error: null });
        return;
      }
      let rows = [...this.rows];
      for (const [col, asc] of [...this.orders].reverse()) {
        rows.sort((a, b) => {
          const c = a[col] < b[col] ? -1 : a[col] > b[col] ? 1 : 0;
          return asc ? c : -c;
        });
      }
      rows = this.rangeSpec
        ? rows.slice(this.rangeSpec[0], this.rangeSpec[1] + 1)
        : rows.slice(0, this.limitN ?? cap);
      resolve({ data: rows, error: null });
    }
  }
  return { from: (table) => new Query(table) };
}

test('real db paginates past the PostgREST row cap (exportRows, counts, checkins, emails)', async () => {
  const regRow = (n) => ({
    id: `reg-${n}`,
    attendee_id: `att-${n}`,
    reference: `SLW-2027-00000${n}`,
    status: 'active',
    is_test: false,
    created_at: `2027-03-20T10:00:0${n}Z`,
    attendees: { first_name: 'A', last_name: 'B', email: `u${n}@x.ma`, phone: null, city: null, profile: null, organization: null, locale: 'fr', consent_at: null },
    registration_days: [{ day: '2027-04-13' }],
    workshop_choices: [{ workshop_id: 'w1', slot: 'am' }],
  });
  const tables = {
    registrations: [1, 2, 3, 4, 5].map(regRow),
    workshop_choices: [1, 2, 3, 4, 5].map((n) => ({
      registration_id: `reg-${n}`,
      workshop_id: 'w1',
      slot: 'am',
      registrations: { is_test: false, status: 'active' },
    })),
    checkins: [1, 2, 3, 4, 5].map((n) => ({
      id: `chk-${n}`,
      registration_id: `reg-${n}`,
      day: '2027-04-13',
      checked_in_at: `2027-04-13T09:0${n}:00Z`,
      staff_id: null,
      reentries: 0,
    })),
    email_outbox: [1, 2, 3, 4, 5].map((n) => ({
      id: `em-${n}`,
      status: 'sent',
      registration_id: `reg-${n}`,
      created_at: `2027-03-20T10:00:0${n}Z`,
    })),
  };
  const db = createDb(stubClient(tables, 2), { pageSize: 2 });

  const exported = await db.exportRows();
  assert.equal(exported.length, 5);
  assert.equal(exported[4].reference, 'SLW-2027-000005');

  assert.deepEqual(await db.countWorkshopChoices(), { w1: 5 });
  assert.equal((await db.listCheckins()).length, 5);
  const counts = await db.countEmailsByStatus();
  assert.equal(counts.sent, 5);
});

test('real db purgeTestData sees test registrations past the row cap', async () => {
  const tables = {
    registrations: [1, 2, 3].map((n) => ({
      id: `reg-${n}`,
      attendee_id: `att-${n}`,
      is_test: true,
    })),
    attendees: [1, 2, 3].map((n) => ({ id: `att-${n}` })),
  };
  const db = createDb(stubClient(tables, 2), { pageSize: 2 });
  assert.equal(await db.purgeTestData(), 3);
  assert.equal(tables.registrations.length, 0);
  assert.equal(tables.attendees.length, 0);
});

test('fake outbox rows carry last_error: null by default', async () => {
  const db = createFakeDb();
  const row = await db.enqueueEmail({ kind: 'announcement', to_email: 'a@x.ma' });
  assert.equal(row.last_error, null);
});

test('anonymizeAttendee deletes announcement rows for the attendee email (any case)', async () => {
  const db = createFakeDb();
  const a = await db.createAttendee({ email: 'Amina@X.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA' });
  await db.enqueueEmail({ kind: 'announcement', to_email: 'amina@x.ma' });
  await db.enqueueEmail({ kind: 'announcement', to_email: 'other@x.ma' });
  await db.anonymizeAttendee(a.id);
  const rows = await db.listEmailsByKind('announcement');
  assert.deepEqual(rows.map((r) => r.to_email), ['other@x.ma']);
});

// --- hackathon teams (migration 007) ---

test('createTeam/findTeamById round-trip; updateTeam renames; listTeams orders by created_at', async () => {
  const db = createFakeDb();
  const leader = await db.createAttendee({ email: 'leader@x.ma' });
  const leaderReg = await db.createRegistration({ attendee_id: leader.id, reference: 'SLW-2027-AAAAAA' });
  const team = await db.createTeam({ name: 'Byte Force', leader_registration_id: leaderReg.id });
  assert.equal(team.name, 'Byte Force');
  assert.equal(team.leader_registration_id, leaderReg.id);
  assert.ok(team.id);
  assert.ok(team.created_at);
  assert.equal((await db.findTeamById(team.id)).name, 'Byte Force');
  assert.equal(await db.findTeamById('no-such-team'), null);

  const renamed = await db.updateTeam(team.id, { name: 'Byte Force 2' });
  assert.equal(renamed.name, 'Byte Force 2');
  assert.equal((await db.findTeamById(team.id)).name, 'Byte Force 2');
  await assert.rejects(db.updateTeam('no-such-team', { name: 'X' }), isNotFound);

  const second = await db.createTeam({ name: 'Second', leader_registration_id: null });
  assert.equal(second.leader_registration_id, null);
  assert.deepEqual(
    (await db.listTeams()).map((t) => t.id).sort(),
    [team.id, second.id].sort(),
  );
});

test('registrations carry team_id/is_team_leader; listRegistrationsByTeamId is scoped', async () => {
  const db = createFakeDb();
  const team = await db.createTeam({ name: 'Byte Force', leader_registration_id: null });
  const other = await db.createTeam({ name: 'Other', leader_registration_id: null });
  const a = await db.createAttendee({ email: 'a@x.ma' });
  const leaderReg = await db.createRegistration({
    attendee_id: a.id, reference: 'SLW-2027-AAAAAA', team_id: team.id, is_team_leader: true,
  });
  assert.equal(leaderReg.team_id, team.id);
  assert.equal(leaderReg.is_team_leader, true);
  const b = await db.createAttendee({ email: 'b@x.ma' });
  const memberReg = await db.createRegistration({
    attendee_id: b.id, reference: 'SLW-2027-BBBBBB', team_id: team.id,
  });
  assert.equal(memberReg.is_team_leader, false);
  const c = await db.createAttendee({ email: 'c@x.ma' });
  await db.createRegistration({ attendee_id: c.id, reference: 'SLW-2027-CCCCCC', team_id: other.id });
  const d = await db.createAttendee({ email: 'd@x.ma' });
  const solo = await db.createRegistration({ attendee_id: d.id, reference: 'SLW-2027-DDDDDD' });
  assert.equal(solo.team_id, null);
  assert.equal(solo.is_team_leader, false);

  assert.deepEqual(
    (await db.listRegistrationsByTeamId(team.id)).map((r) => r.id).sort(),
    [leaderReg.id, memberReg.id].sort(),
  );
  assert.deepEqual(await db.listRegistrationsByTeamId('no-such-team'), []);

  // Leaving a team via update clears the link.
  const left = await db.updateRegistration(memberReg.id, { team_id: null, is_team_leader: false });
  assert.equal(left.team_id, null);
  assert.deepEqual(
    (await db.listRegistrationsByTeamId(team.id)).map((r) => r.id),
    [leaderReg.id],
  );
});

test('deleteOrphanTeams removes only teams with no registrations', async () => {
  const db = createFakeDb();
  const withMembers = await db.createTeam({ name: 'Kept', leader_registration_id: null });
  const orphan = await db.createTeam({ name: 'Orphan', leader_registration_id: null });
  const a = await db.createAttendee({ email: 'a@x.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA', team_id: withMembers.id });
  assert.equal(await db.deleteOrphanTeams(), 1);
  assert.equal(await db.findTeamById(orphan.id), null);
  assert.equal((await db.findTeamById(withMembers.id)).name, 'Kept');
  assert.equal(await db.deleteOrphanTeams(), 0);
});

test('purgeTestData removes a test team whose registrations were purged, keeps real teams', async () => {
  const db = createFakeDb();
  const realTeam = await db.createTeam({ name: 'Real', leader_registration_id: null });
  const a = await db.createAttendee({ email: 'a@x.ma' });
  await db.createRegistration({ attendee_id: a.id, reference: 'SLW-2027-AAAAAA', team_id: realTeam.id });
  const testTeam = await db.createTeam({ name: 'Testy', leader_registration_id: null });
  const t1 = await db.createAttendee({ email: 't1@x.ma' });
  await db.createRegistration({
    attendee_id: t1.id, reference: 'SLW-2027-TTTTTT', is_test: true, team_id: testTeam.id, is_team_leader: true,
  });
  const t2 = await db.createAttendee({ email: 't2@x.ma' });
  await db.createRegistration({
    attendee_id: t2.id, reference: 'SLW-2027-TTTTTU', is_test: true, team_id: testTeam.id,
  });
  assert.equal(await db.purgeTestData(), 2);
  assert.equal(await db.findTeamById(testTeam.id), null);
  assert.equal((await db.findTeamById(realTeam.id)).name, 'Real');
});
