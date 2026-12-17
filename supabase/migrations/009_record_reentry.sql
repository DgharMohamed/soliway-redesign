-- Atomic re-entry counting (security audit L2, Wave A).
--
-- recordReentry used to read the check-in row, add 1 in JS, and
-- write the result back: two door scans racing on the same
-- attendee could both read reentries = n and both write n + 1,
-- losing an increment. record_reentry performs the increment in
-- ONE atomic UPDATE (reentries = reentries + 1), so concurrent
-- calls serialize on the row and no increment is ever lost —
-- the same pattern as record_pin_failure (migration 004).
--
-- Semantics (mirrored by tests/helpers/fake-db.js): returns the
-- updated check-in row; no check-in for (registration, day)
-- returns no row (the db layer maps that to not_found).

create or replace function public.record_reentry(p_registration_id uuid, p_day date)
returns setof public.checkins
language plpgsql
as $$
begin
  return query
  update public.checkins c
  set reentries = c.reentries + 1
  where c.registration_id = p_registration_id
    and c.day = p_day
  returning c.*;
end;
$$;

-- Service-role only, like every other write path in this schema.
revoke all on function public.record_reentry(uuid, date) from public, anon, authenticated;
grant execute on function public.record_reentry(uuid, date) to service_role;
