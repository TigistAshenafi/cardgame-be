-- supabase sql for card game

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  name varchar(20) not null,
  phone varchar(20) unique not null,
  is_verified boolean default false,
  risk_score int default 0,
  created_at timestamp default now()
);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete cascade,
  fingerprint text not null,
  ip_address inet,
  user_agent text,
  trust_score int default 100,
  last_seen timestamp default now(),
  created_at timestamp default now()
);

create unique index unique_device_per_user
on devices(user_id, fingerprint);

create table public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete cascade,
  status varchar(20) default 'active',
  score int default 0,
  started_at timestamp default now(),
  ended_at timestamp
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  status varchar(20) default 'waiting',
  created_at timestamp default now()
);

create table public.match_players (
  match_id uuid references public.matches(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  joined_at timestamp default now(),
  primary key (match_id, user_id)
);

create table public.turnstile_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id),
  device_fingerprint text,
  success boolean,
  ip_address inet,
  created_at timestamp default now()
);

create table public.kyc_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id),
  status varchar(20) default 'pending',
  created_at timestamp default now(),
  reviewed_at timestamp
);


alter table public.users enable row level security;
alter table public.devices enable row level security;
alter table public.game_sessions enable row level security;
alter table public.matches enable row level security;
alter table public.match_players enable row level security;
alter table public.turnstile_logs enable row level security;
alter table public.kyc_requests enable row level security;



create policy "Users can read own data"
on public.users
for select
using (auth.uid() = id);

create policy "Users update limited profile fields"
on public.users
for update
using (auth.uid() = id)
with check (
  auth.uid() = id
);


create policy "Users access own devices"
on public.devices
for all
using (auth.uid() = user_id);

create policy "Users read own devices"
on public.devices
for select
using (auth.uid() = user_id);

create policy "Users register device"
on public.devices
for insert
with check (auth.uid() = user_id);

create policy "Users update own device"
on public.devices
for update
using (auth.uid() = user_id);


create policy "Users access own sessions"
on public.game_sessions
for all
using (auth.uid() = user_id);

create policy "Users read own sessions"
on public.game_sessions
for select
using (auth.uid() = user_id);

create policy "Users update own sessions"
on public.game_sessions
for update
using (auth.uid() = user_id);


create policy "Users read their matches"
on public.match_players
for select
using (auth.uid() = user_id);

create policy "Users read own KYC status"
on public.kyc_requests
for select
using (auth.uid() = user_id);


alter table public.users
add column updated_at timestamp default now();

alter table public.devices
add column updated_at timestamp default now();
