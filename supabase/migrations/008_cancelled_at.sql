-- SOLIWAYS 2027 registration: cancellation timestamp.
-- Spec: docs/superpowers/specs/2026-12-16-registration-ui-redesign-design.md
-- The door check-in outcome for a cancelled registration shows when it
-- was cancelled. Set by every cancel write (manage cancel, admin
-- anonymize, failed-registration compensation). No backfill: rows
-- cancelled before this migration keep null and the door omits the
-- date for them.

alter table public.registrations
  add column cancelled_at timestamptz;

comment on column public.registrations.cancelled_at is
  'When the registration was cancelled; null while active or for rows cancelled before migration 008.';
