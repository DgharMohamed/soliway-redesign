-- SOLIWAYS 2027 registration: security hardening Wave B
-- (audit 2026-12-17: H3, H5, H6, H7 support, M2, M6, M8).
--
-- Apply BEFORE deploying the Wave B code: the API reads/writes the
-- new columns and RPCs below, and fails closed without them.
--
-- Contents:
--   1. staff.lockout_level + exponential record_pin_failure (H3)
--   2. staff.session_version + bump RPC for session revocation (M2)
--   3. registrations.manage_token_prev_hash dual-token window (H6)
--   4. registration_audit_log append-only staff action trail (M6)
--      (NOT audit_log: the shared project already has a legacy table
--      by that name from the old platform — leave it untouched)
--   5. rate_limits durable fixed-window counters (M8)
-- Access model unchanged: service-role only, RLS deny-all.

-- 1. Exponential lockout -------------------------------------------------
-- lockout_level counts consecutive lock episodes since the last
-- successful login. record_pin_failure locks for
-- 15min * 4^level (15m -> 1h -> 4h -> 16h), capped at 24h, and
-- increments the level once per episode. A successful login resets
-- failed_attempts AND lockout_level (auth.js updateStaffAuth).
alter table public.staff
  add column if not exists lockout_level int not null default 0;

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
        and (s.locked_until is null or s.locked_until <= p_now)
        then p_now + make_interval(mins =>
          case s.lockout_level
            when 0 then 15
            when 1 then 60
            when 2 then 240
            when 3 then 960
            else 1440
          end)
      when s.locked_until is not null and s.locked_until <= p_now then null
      else s.locked_until
    end,
    lockout_level = case
      when (case
              when s.locked_until is not null and s.locked_until <= p_now then 1
              else s.failed_attempts + 1
            end) >= 5
        and (s.locked_until is null or s.locked_until <= p_now)
        then least(s.lockout_level + 1, 4)
      else s.lockout_level
    end
  where s.id = p_staff_id
  returning s.*;
end;
$$;

revoke all on function public.record_pin_failure(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.record_pin_failure(uuid, timestamptz) to service_role;

-- 2. Session revocation ---------------------------------------------------
-- Session cookies carry the version they were issued under; requireRole
-- rejects any cookie whose version no longer matches the staff row.
-- Logout bumps the version, revoking every outstanding session.
alter table public.staff
  add column if not exists session_version int not null default 1;

create or replace function public.bump_staff_session_version(p_staff_id uuid)
returns setof public.staff
language plpgsql
as $$
begin
  return query
  update public.staff s
  set session_version = s.session_version + 1
  where s.id = p_staff_id
  returning s.*;
end;
$$;

revoke all on function public.bump_staff_session_version(uuid) from public, anon, authenticated;
grant execute on function public.bump_staff_session_version(uuid) to service_role;

-- 3. Dual manage token ------------------------------------------------------
-- Issue-at-send rotation moves the current hash to prev instead of
-- destroying it, so the attendee's previous emailed link keeps working
-- until the replacement is first used (then it promotes). Cancel and
-- anonymize null both hashes.
alter table public.registrations
  add column if not exists manage_token_prev_hash text;

create unique index if not exists registrations_manage_token_prev_hash_unique
  on public.registrations (manage_token_prev_hash)
  where manage_token_prev_hash is not null;

comment on column public.registrations.manage_token_prev_hash is
  'Previous manage-token hash kept valid across one rotation (audit H6); null after cancel/anonymize.';

-- 4. Audit log ---------------------------------------------------------------
-- Append-only who-did-what trail for staff/admin actions. detail
-- carries ids and counts only — never attendee PII values, PINs, or
-- tokens (enforced by api/_lib/audit.js sanitization).
create table if not exists public.registration_audit_log (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid references public.staff (id) on delete set null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists registration_audit_log_created_at_idx
  on public.registration_audit_log (created_at desc, id desc);

alter table public.registration_audit_log enable row level security;
-- No policies: anon/authenticated get no access; service role bypasses.

-- 5. Durable rate limits -----------------------------------------------------
-- Fixed-window counters keyed by hashed scope+subject (the API hashes
-- emails/IPs before keying, so this table holds no raw PII).
-- consume_rate_limit is one atomic upsert: insert starts a window at
-- count 1; conflict increments, or resets to a fresh window when the
-- stored window has elapsed. Returns allowed = count <= limit after
-- the increment, so concurrent callers cannot both slip past the cap.
create table if not exists public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count int not null default 0
);

alter table public.rate_limits enable row level security;

create or replace function public.consume_rate_limit(
  p_key text,
  p_limit int,
  p_window_seconds int,
  p_now timestamptz
)
returns table (allowed boolean, hit_count int, window_start timestamptz)
language plpgsql
as $$
begin
  return query
  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, p_now, 1)
  on conflict (key) do update
  set
    window_start = case
      when rl.window_start + make_interval(secs => p_window_seconds) <= p_now
        then p_now
      else rl.window_start
    end,
    count = case
      when rl.window_start + make_interval(secs => p_window_seconds) <= p_now
        then 1
      else rl.count + 1
    end
  returning (rl.count <= p_limit) as allowed, rl.count as hit_count, rl.window_start;
end;
$$;

revoke all on function public.consume_rate_limit(text, int, int, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, int, int, timestamptz) to service_role;
