-- Outbox failure diagnosability: keep the most recent send failure
-- reason on the row (truncated to 500 chars by the processor), so
-- reminder-day failures can be inspected in the database instead of
-- only counted. Cleared on successful send.
alter table public.email_outbox
  add column if not exists last_error text;
