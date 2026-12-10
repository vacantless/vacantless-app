-- S875 (REVIEW-S875-FABLE finding 10): the "See a live account" demo login is a
-- real member (role operator) of the Lakeview test account. The app refuses its
-- non-GET requests in proxy.ts, but its session token sits in a browser-readable
-- cookie (the app uses the browser Supabase client), so a visitor could call the
-- database API directly and change or delete Lakeview's data or photos.
-- This makes the demo login read-only in the database itself: a restrictive
-- policy on every public table with row security, plus storage. Reads are
-- unchanged. Keyed on the email (DEMO_ACCOUNT_EMAIL in Vercel), so it still
-- holds if /demo ever recreates the user. The service role is not affected.

create or replace function public.is_demo_login()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(lower(auth.jwt() ->> 'email') = 'demo@vacantless.com', false);
$$;

revoke all on function public.is_demo_login() from public;
grant execute on function public.is_demo_login() to authenticated, anon, service_role;

do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity
  loop
    execute format('drop policy if exists demo_read_only_write on public.%I', t.relname);
    execute format('drop policy if exists demo_read_only_delete on public.%I', t.relname);
    -- insert and update: the new row must not come from the demo login
    execute format(
      'create policy demo_read_only_write on public.%I as restrictive for all to authenticated using (true) with check (not (select public.is_demo_login()))',
      t.relname
    );
    -- delete: no row is deletable by the demo login
    execute format(
      'create policy demo_read_only_delete on public.%I as restrictive for delete to authenticated using (not (select public.is_demo_login()))',
      t.relname
    );
  end loop;
end $$;

drop policy if exists demo_read_only_write on storage.objects;
drop policy if exists demo_read_only_delete on storage.objects;
create policy demo_read_only_write on storage.objects as restrictive for all to authenticated
  using (true) with check (not (select public.is_demo_login()));
create policy demo_read_only_delete on storage.objects as restrictive for delete to authenticated
  using (not (select public.is_demo_login()));
