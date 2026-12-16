-- SOLIWAYS 2027 registration system — atomic batch-send idempotence.
--
-- The launch batch handlers (send-reminders, send-announcement) check
-- listEmailsByKind before enqueueing, but that check-then-act is not
-- atomic: two concurrent calls (two organizers, phone + PC) both see
-- "not covered" and both insert. Duplicate reminder rows are worse
-- than duplicate emails — the second send rotates the manage token
-- again, silently killing the manage link in the first email.
--
-- These partial unique indexes are the atomic guard (same pattern as
-- migration 002): the losing insert fails with a unique violation,
-- which the handlers count as skipped_existing.
--
-- Reminder: one row per registration EVER (all statuses, including
-- 'failed' and 'skipped') — failed reminders are never re-enqueued
-- by ruling, so the constraint backs that semantics completely.
-- Announcement: one LIVE row per address; a permanently failed
-- announcement may be re-enqueued on a later run (ruling), so
-- 'failed' is excluded from the predicate.

create unique index email_outbox_reminder_unique
  on public.email_outbox (registration_id)
  where kind = 'reminder'
    and status in ('pending', 'sending', 'sent', 'skipped', 'failed');

create unique index email_outbox_announcement_unique
  on public.email_outbox (lower(to_email))
  where kind = 'announcement'
    and status in ('pending', 'sending', 'sent');
