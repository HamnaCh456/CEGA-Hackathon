-- Email campaigns: unsubscribe list (per sender) + send log. Ad images: public storage bucket.

-- People who clicked "unsubscribe" in an email from a given app user. Never emailed by that user again.
create table if not exists public.email_unsubscribes (
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, email)
);

alter table public.email_unsubscribes enable row level security;

create policy "email_unsubscribes: read own" on public.email_unsubscribes
  for select to authenticated using ((select auth.uid()) = user_id);

-- Unsubscribe links are opened by recipients who are not signed in. The server verifies the
-- link's HMAC signature, then calls this function with the anon key.
create or replace function public.email_unsubscribe(p_user_id uuid, p_email text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.email_unsubscribes (user_id, email)
  values (p_user_id, lower(trim(p_email)))
  on conflict do nothing;
$$;

revoke all on function public.email_unsubscribe(uuid, text) from public;
grant execute on function public.email_unsubscribe(uuid, text) to anon, authenticated;

-- One row per email sent (or failed), so a user can see what went out and avoid double sends.
create table if not exists public.email_sends (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  campaign_id uuid references public.campaigns (id) on delete set null,
  email text not null,
  name text,
  subject text not null,
  status text not null check (status in ('sent', 'failed', 'skipped_unsubscribed')),
  error text,
  created_at timestamptz not null default now()
);

create index if not exists email_sends_user_created_idx on public.email_sends (user_id, created_at desc);

alter table public.email_sends enable row level security;

create policy "email_sends: read own" on public.email_sends
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "email_sends: insert own" on public.email_sends
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- Generated ad images. Public read so email clients can load them; each user writes only
-- under a folder named with their own user id: ad-images/<uid>/<file>.png
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ad-images', 'ad-images', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "ad-images: insert own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'ad-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "ad-images: update own folder" on storage.objects
  for update to authenticated
  using (bucket_id = 'ad-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "ad-images: delete own folder" on storage.objects
  for delete to authenticated
  using (bucket_id = 'ad-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
