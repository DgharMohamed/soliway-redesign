-- SOLIWAYS 2027 registration system — one active registration per attendee.
-- Spec: docs/superpowers/specs/2026-12-16-soliways-registration-design.md
-- ("One active registration per email; duplicate submissions never overwrite.")
--
-- The handler checks for an active registration before creating one, but two
-- concurrent submissions can both pass that check. This partial unique index
-- is the atomic guard: the second insert fails with a unique violation, and
-- the handler re-checks and takes the manage-link path instead of creating a
-- second active registration (two QRs, double counts, two valid door entries).

create unique index registrations_one_active_per_attendee
  on public.registrations (attendee_id)
  where status = 'active';
