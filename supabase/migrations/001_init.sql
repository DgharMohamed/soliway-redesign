-- SOLIWAYS 2027 registration system — initial schema.
-- Spec: docs/superpowers/specs/2026-12-16-soliways-registration-design.md
-- Access model: service-role only. RLS is enabled on every table with NO
-- anon/authenticated policies; the API (service role) is the only client.

create extension if not exists pgcrypto;

create table public.attendees (
  id uuid primary key default gen_random_uuid(),
  first_name text,
  last_name text,
  email text not null,
  phone text,
  city text,
  profile text,
  organization text,
  locale text not null default 'fr' check (locale in ('fr', 'en')),
  consent_version text,
  consent_at timestamptz,
  anonymized_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index attendees_email_lower_unique on public.attendees (lower(email));

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  attendee_id uuid not null references public.attendees (id) on delete cascade,
  reference text not null unique,
  status text not null default 'active' check (status in ('active', 'cancelled')),
  qr_token_hash text,
  manage_token_hash text,
  manage_token_expires_at timestamptz,
  is_test boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index registrations_attendee_id_idx on public.registrations (attendee_id);
create unique index registrations_manage_token_hash_unique
  on public.registrations (manage_token_hash)
  where manage_token_hash is not null;

create table public.registration_days (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  day date not null,
  primary key (registration_id, day)
);

create table public.workshops (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title_fr text not null,
  title_en text not null,
  slot text not null check (slot in ('am', 'pm')),
  capacity int,
  sort_order int not null default 0
);

create table public.workshop_choices (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  workshop_id uuid not null references public.workshops (id) on delete cascade,
  slot text not null check (slot in ('am', 'pm')),
  unique (registration_id, slot),
  unique (registration_id, workshop_id)
);
create index workshop_choices_workshop_id_idx on public.workshop_choices (workshop_id);

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null check (role in ('checkin', 'admin')),
  pin_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table public.checkins (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  day date not null,
  checked_in_at timestamptz not null default now(),
  staff_id uuid references public.staff (id) on delete set null,
  reentries int not null default 0,
  unique (registration_id, day)
);
create index checkins_day_idx on public.checkins (day);

create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  to_email text not null,
  registration_id uuid references public.registrations (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index email_outbox_pending_idx
  on public.email_outbox (status, next_attempt_at, created_at);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger registrations_set_updated_at
  before update on public.registrations
  for each row execute function public.set_updated_at();

alter table public.attendees enable row level security;
alter table public.registrations enable row level security;
alter table public.registration_days enable row level security;
alter table public.workshops enable row level security;
alter table public.workshop_choices enable row level security;
alter table public.staff enable row level security;
alter table public.checkins enable row level security;
alter table public.email_outbox enable row level security;
-- No policies are created: with RLS enabled and no policy, anon and
-- authenticated roles get no access. The service role bypasses RLS.
