-- Saved ad campaigns, one row per finished run. Each user sees only their own rows (RLS).
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  brand_name text not null,
  brand_url text not null,
  angle_count int not null default 0,
  verified_count int not null default 0,
  review_rounds int not null default 0,
  angles jsonb not null default '[]'::jsonb,
  result jsonb not null
);

create index if not exists campaigns_user_created_idx on public.campaigns (user_id, created_at desc);

alter table public.campaigns enable row level security;

create policy "campaigns: read own" on public.campaigns
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "campaigns: insert own" on public.campaigns
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "campaigns: delete own" on public.campaigns
  for delete to authenticated using ((select auth.uid()) = user_id);
