-- SOLIWAYS 2027 hackathon teams.
-- Spec: docs/superpowers/specs/2026-12-16-hackathon-team-registration-design.md
-- Day-4 (hackathon) registration requires a team of 2-3; the leader
-- registers the whole team. Each member keeps their own registration
-- row, linked to the team. Access model unchanged: service-role only.

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  leader_registration_id uuid references public.registrations (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.registrations
  add column team_id uuid references public.teams (id) on delete set null,
  add column is_team_leader boolean not null default false;
create index registrations_team_id_idx on public.registrations (team_id);

alter table public.teams enable row level security;
-- No policies are created: with RLS enabled and no policy, anon and
-- authenticated roles get no access. The service role bypasses RLS.
