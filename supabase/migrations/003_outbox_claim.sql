-- Outbox row claiming (Task 6 fix round 1).
--
-- processOutbox now claims a row before sending (status 'sending' with a
-- 5-minute lease in next_attempt_at) so concurrent processors cannot
-- double-send the same email or race manage-token issuance. Rows for
-- cancelled registrations are marked 'skipped' instead of 'sent' (nothing
-- was sent). Widen the status check to allow both new statuses.
--
-- Migration 001 declared the check inline, so Postgres auto-named it
-- (email_outbox_status_check); find it by definition rather than assuming
-- the name, drop it, and re-add under an explicit name.

do $$
declare
  constraint_name text;
begin
  select conname into constraint_name
  from pg_constraint
  where conrelid = 'public.email_outbox'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%status%';
  if constraint_name is not null then
    execute format('alter table public.email_outbox drop constraint %I', constraint_name);
  end if;
end $$;

alter table public.email_outbox
  add constraint email_outbox_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'skipped'));
