-- Let a user update their own saved campaign (used to store regenerated ad images).
create policy "campaigns: update own" on public.campaigns
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
