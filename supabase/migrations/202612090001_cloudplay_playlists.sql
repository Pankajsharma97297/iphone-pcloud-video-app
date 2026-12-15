-- CloudPlay playlist storage (server-side Supabase service_role only)
create extension if not exists pgcrypto;

create table if not exists public.cloudplay_playlists (
  id uuid primary key default gen_random_uuid(),
  pcloud_user_id text not null,
  name text not null check (char_length(name) between 1 and 100),
  entries jsonb not null default '[]'::jsonb check (jsonb_typeof(entries) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists cloudplay_playlists_owner_updated_idx
  on public.cloudplay_playlists (pcloud_user_id, updated_at desc);

alter table public.cloudplay_playlists enable row level security;
revoke all on public.cloudplay_playlists from anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on public.cloudplay_playlists to service_role;