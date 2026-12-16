-- Atomic PIN failure counting (Task 8 fix round 1).
--
-- verifyPin used to read failed_attempts, spend ~100ms in scrypt, then
-- write failed_attempts + 1 back. A cohort of concurrent attempts inside
-- that window all read the same counter, all got their PIN checked, and
-- the counter advanced by ~1 per cohort — a parallel burst largely
-- bypassed the 5-strike lockout. record_pin_failure performs the
-- increment and the lock decision in ONE atomic UPDATE, so concurrent
-- calls serialize on the row and no increment is ever lost.
--
-- Semantics (mirrored exactly by tests/helpers/fake-db.js):
--   new_count = 1 when a previous lock has expired (locked_until <= p_now),
--               else failed_attempts + 1
--   locked_until = p_now + 15 minutes when new_count >= 5,
--                  NULL when the previous lock had expired,
--                  otherwise unchanged
-- Returns the updated staff row; an unknown staff id returns no row
-- (the db layer maps that to not_found).

create or replace function public.record_pin_failure(p_staff_id uuid, p_now timestamptz)
returns setof public.staff
language plpgsql
as $$
begin
  return query
  update public.staff s
  set
    failed_attempts = case
      when s.locked_until is not null and s.locked_until <= p_now then 1
      else s.failed_attempts + 1
    end,
    locked_until = case
      when (case
              when s.locked_until is not null and s.locked_until <= p_now then 1
              else s.failed_attempts + 1
            end) >= 5
        then p_now + interval '15 minutes'
      when s.locked_until is not null and s.locked_until <= p_now then null
      else s.locked_until
    end
  where s.id = p_staff_id
  returning s.*;
end;
$$;

-- Service-role only, like every other write path in this schema: the
-- function is security-invoker and RLS already blocks anon writes, but
-- there is no reason to leave EXECUTE open to the public roles.
revoke all on function public.record_pin_failure(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.record_pin_failure(uuid, timestamptz) to service_role;
