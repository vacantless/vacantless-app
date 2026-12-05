-- S860: the money and privacy rules that live in Postgres, run against a
-- database rebuilt from supabase/migrations (REVIEW-S857-TECHNICAL item 5).
--
-- Runs in ONE transaction and ROLLS BACK: nothing is kept. Any failed check
-- raises 'FAIL: ...' and psql (ON_ERROR_STOP) exits non-zero, which fails CI.
--
-- Run:  psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls-money.sql
-- Never point this at production: it inserts users and accounts (then rolls back).

\set QUIET on
begin;

-- Refuse to run anywhere that already holds real accounts.
do $$ begin
  if (select count(*) from public.organizations) > 0 then
    raise exception 'REFUSED: organizations is not empty; run this only on a fresh CI database';
  end if;
end $$;

-- ---------------------------------------------------------------- fixtures --
-- Two landlords (A and B), each with one account, rental, active tenancy,
-- rent payment, NSF charge, Stripe link, Rotessa link and document.
insert into auth.users (id, email, aud, role, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'rls-a@example.com', 'authenticated', 'authenticated', now(), '{}', '{}'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'rls-b@example.com', 'authenticated', 'authenticated', now(), '{}', '{}'),
  ('cccccccc-0000-4000-8000-000000000001', 'rls-c@example.com', 'authenticated', 'authenticated', now(), '{}', '{}');

-- A sign-up trigger may already have made accounts for these users; start clean.
delete from public.memberships where user_id in (
  'aaaaaaaa-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'cccccccc-0000-4000-8000-000000000001');
delete from public.organizations where id not in (select organization_id from public.memberships);

insert into public.organizations (id, name, slug) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'RLS Test A', 'rls-test-a'),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'RLS Test B', 'rls-test-b');

insert into public.memberships (organization_id, user_id, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'aaaaaaaa-0000-4000-8000-000000000001', 'owner_admin'),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner_admin'),
  -- C is a showing helper on A's account (a teammate, not an owner).
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'cccccccc-0000-4000-8000-000000000001', 'showing_helper');

insert into public.properties (id, organization_id, address) values
  ('aaaaaaaa-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-0000000000a0', '1 Test Ave A, Toronto, ON'),
  ('bbbbbbbb-0000-4000-8000-0000000000b1', 'bbbbbbbb-0000-4000-8000-0000000000b0', '2 Test Ave B, Toronto, ON');

insert into public.tenancies (id, organization_id, property_id, start_date, status, rent_cents, confirm_token) values
  ('aaaaaaaa-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-0000000000a0', 'aaaaaaaa-0000-4000-8000-0000000000a1', current_date - 30, 'active', 150000, 'aaaaaaaa-0000-4000-8000-00000000c0de'),
  ('bbbbbbbb-0000-4000-8000-0000000000b2', 'bbbbbbbb-0000-4000-8000-0000000000b0', 'bbbbbbbb-0000-4000-8000-0000000000b1', current_date - 30, 'active', 160000, 'bbbbbbbb-0000-4000-8000-00000000c0de');

insert into public.rent_payments (organization_id, tenancy_id, amount_cents, method, paid_on) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'aaaaaaaa-0000-4000-8000-0000000000a2', 150000, 'e_transfer', current_date),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'bbbbbbbb-0000-4000-8000-0000000000b2', 160000, 'e_transfer', current_date);

insert into public.tenancy_nsf_charges (organization_id, tenancy_id, incurred_on) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'aaaaaaaa-0000-4000-8000-0000000000a2', current_date),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'bbbbbbbb-0000-4000-8000-0000000000b2', current_date);

insert into public.stripe_connect_accounts (organization_id, connected_account_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'acct_test_a'),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'acct_test_b');

insert into public.rotessa_accounts (organization_id) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0'),
  ('bbbbbbbb-0000-4000-8000-0000000000b0');

insert into public.documents (organization_id, title, storage_path, mime_type, size_bytes) values
  ('aaaaaaaa-0000-4000-8000-0000000000a0', 'Lease A', 'aaaaaaaa-0000-4000-8000-0000000000a0/lease-a.pdf', 'application/pdf', 10),
  ('bbbbbbbb-0000-4000-8000-0000000000b0', 'Lease B', 'bbbbbbbb-0000-4000-8000-0000000000b0/lease-b.pdf', 'application/pdf', 10);

-- ------------------------------------------------- 1. the shape of security --
do $$
declare v text;
begin
  select string_agg(c.relname, ', ') into v
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity;
  if v is not null then raise exception 'FAIL: row security is off on: %', v; end if;

  -- The public key reaches data only through functions, never a table.
  select string_agg(distinct c.relname, ', ') into v
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   cross join unnest(array['SELECT','INSERT','UPDATE','DELETE']) p(priv)
   where n.nspname = 'public' and c.relkind in ('r','p','v','m')
     and has_table_privilege('anon', c.oid, p.priv);
  if v is not null then raise exception 'FAIL: the public (anon) role can read or write tables: %', v; end if;

  -- Every security-definer function pins its search path.
  select string_agg(p.proname, ', ') into v
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prosecdef
     and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
  if v is not null then raise exception 'FAIL: security-definer functions without a fixed search path: %', v; end if;

  -- The worker claim function is service-only (0298).
  if has_function_privilege('anon', 'public.claim_approved_distribution_run_item_for_worker(uuid, uuid, text, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.claim_approved_distribution_run_item_for_worker(uuid, uuid, text, uuid)', 'execute') then
    raise exception 'FAIL: claim_approved_distribution_run_item_for_worker is callable outside the service role';
  end if;
  if has_function_privilege('anon', 'public.sweep_trigger_secret_matches(text)', 'execute') then
    raise exception 'FAIL: sweep_trigger_secret_matches is callable by the public key';
  end if;
  raise notice 'ok  1. row security on every table; anon has no table rights; definer functions pinned';
end $$;

-- ------------------------------------------- 2. landlord A sees only A's data --
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';

do $$
declare t text; n int; foreign_n int;
begin
  foreach t in array array['properties','tenancies','rent_payments','tenancy_nsf_charges',
                           'stripe_connect_accounts','rotessa_accounts','documents','memberships']
  loop
    execute format('select count(*) from public.%I', t) into n;
    execute format('select count(*) from public.%I where organization_id = %L', t, 'bbbbbbbb-0000-4000-8000-0000000000b0') into foreign_n;
    if foreign_n <> 0 then raise exception 'FAIL: landlord A can read % row(s) of B''s %', foreign_n, t; end if;
    if n = 0 then raise exception 'FAIL: landlord A cannot read own % (test would be vacuous)', t; end if;
  end loop;
  if exists (select 1 from public.organizations where id = 'bbbbbbbb-0000-4000-8000-0000000000b0') then
    raise exception 'FAIL: landlord A can read B''s organization row';
  end if;
  raise notice 'ok  2. landlord A reads own rows and none of B''s (8 tables + organizations)';
end $$;

-- ------------------------------------------ 3. A cannot change B's data --
do $$
declare t text; n int;
begin
  update public.tenancies set rent_cents = 1 where organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: A updated B''s tenancy'; end if;

  update public.rent_payments set amount_cents = 1 where organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: A updated B''s rent payment'; end if;

  delete from public.tenancy_nsf_charges where organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: A deleted B''s NSF charge'; end if;

  delete from public.documents where organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: A deleted B''s document'; end if;

  begin
    insert into public.rent_payments (organization_id, tenancy_id, amount_cents, method, paid_on)
    values ('bbbbbbbb-0000-4000-8000-0000000000b0', 'bbbbbbbb-0000-4000-8000-0000000000b2', 1, 'cash', current_date);
    raise exception 'FAIL: A inserted a rent payment into B''s account';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.documents (organization_id, title, storage_path, mime_type, size_bytes)
    values ('bbbbbbbb-0000-4000-8000-0000000000b0', 'x', 'x', 'application/pdf', 1);
    raise exception 'FAIL: A inserted a document into B''s account';
  exception when insufficient_privilege then null;
  end;

  -- Moving A's own row into B's account must be refused too.
  begin
    update public.tenancies set organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0'
     where id = 'aaaaaaaa-0000-4000-8000-0000000000a2';
    raise exception 'FAIL: A moved a tenancy into B''s account';
  exception when insufficient_privilege then null;
  end;
  raise notice 'ok  3. A cannot update, delete, insert into, or move rows into B''s account';
end $$;

-- ------------------- 4. nobody signed in writes the Stripe / Rotessa links --
do $$
declare n int;
begin
  begin
    insert into public.stripe_connect_accounts (organization_id, connected_account_id)
    values ('aaaaaaaa-0000-4000-8000-0000000000a0', 'acct_someone_else');
    raise exception 'FAIL: a signed-in owner inserted a Stripe account link (0327)';
  exception when insufficient_privilege then null;
  end;
  update public.stripe_connect_accounts set connected_account_id = 'acct_someone_else'
   where organization_id = 'aaaaaaaa-0000-4000-8000-0000000000a0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: a signed-in owner changed the Stripe account link (0327)'; end if;
  delete from public.stripe_connect_accounts where organization_id = 'aaaaaaaa-0000-4000-8000-0000000000a0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: a signed-in owner deleted the Stripe account link (0327)'; end if;

  begin
    insert into public.rotessa_accounts (organization_id) values ('aaaaaaaa-0000-4000-8000-0000000000a0');
    raise exception 'FAIL: a signed-in owner inserted a Rotessa link (0327)';
  exception when insufficient_privilege or unique_violation then null;
  end;
  update public.rotessa_accounts set environment = 'sandbox' where organization_id = 'aaaaaaaa-0000-4000-8000-0000000000a0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: a signed-in owner changed the Rotessa link (0327)'; end if;
  delete from public.rotessa_accounts where organization_id = 'aaaaaaaa-0000-4000-8000-0000000000a0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: a signed-in owner deleted the Rotessa link (0327)'; end if;
  raise notice 'ok  4. Stripe and Rotessa links refuse insert, update and delete from a signed-in session';
end $$;

-- --------------------------------- 5. a teammate cannot reach the other account --
set local request.jwt.claims = '{"sub":"cccccccc-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
do $$
declare n int;
begin
  select count(*) into n from public.tenancies where organization_id = 'bbbbbbbb-0000-4000-8000-0000000000b0';
  if n <> 0 then raise exception 'FAIL: A''s teammate can read B''s tenancies'; end if;
  update public.stripe_connect_accounts set connected_account_id = 'acct_x'
   where organization_id = 'aaaaaaaa-0000-4000-8000-0000000000a0';
  get diagnostics n = row_count; if n <> 0 then raise exception 'FAIL: A''s teammate changed the Stripe account link'; end if;
  raise notice 'ok  5. a teammate on A cannot read B, and cannot change A''s Stripe link';
end $$;

-- ------------------------------------------------- 6. two-step sign-in holds --
reset role;
-- Real auth.mfa_factors has no default id and needs both dates (CI run #3).
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), 'aaaaaaaa-0000-4000-8000-000000000001', 'rls-test', 'totp', 'verified', now(), now());
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}';
do $$
declare n int;
begin
  select count(*) into n from public.tenancies;
  if n <> 0 then raise exception 'FAIL: with two-step on, a one-step session still reads tenancies (%)', n; end if;
end $$;
set local request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated","aal":"aal2"}';
do $$
declare n int;
begin
  select count(*) into n from public.tenancies;
  if n <> 1 then raise exception 'FAIL: with two-step done, A should read 1 tenancy, read %', n; end if;
  raise notice 'ok  6. two-step sign-in: one-step session sees nothing, two-step session sees own rows';
end $$;
reset role;

-- ----------------------------- 7. the public key: no tables, tokens must match --
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$
declare r jsonb; n int;
begin
  begin
    select count(*) into n from public.tenancies;
    raise exception 'FAIL: the public key read the tenancies table';
  exception when insufficient_privilege then null;
  end;

  -- A right token works (so the wrong-token checks below are not vacuous).
  r := public.get_rent_confirm_context('aaaaaaaa-0000-4000-8000-00000000c0de');
  if coalesce((r->>'ok')::boolean, false) is not true then
    raise exception 'FAIL: rent confirm context refused the right token: %', r;
  end if;

  -- Wrong tokens: every token function must refuse.
  foreach r in array array[
    public.accept_dispatch('wrong-token', true),
    public.accept_reschedule_proposal(gen_random_uuid(), now()),
    public.accept_viewing_offer(gen_random_uuid(), now()),
    public.cancel_showing_from_token(gen_random_uuid()),
    public.confirm_rent_from_token(gen_random_uuid(), 'unchanged', 150000, current_date),
    public.confirm_showing_from_token(gen_random_uuid(), gen_random_uuid()),
    public.decline_dispatch('wrong-token'),
    public.get_application_offer_by_token(gen_random_uuid()),
    public.get_rent_confirm_context(gen_random_uuid()),
    public.get_rental_application_by_token(gen_random_uuid()),
    public.get_reschedule_proposal(gen_random_uuid()),
    public.get_viewing_offer(gen_random_uuid()),
    public.post_dispatch_question('wrong-token', 'hi'),
    public.record_renewal_intent(gen_random_uuid(), 'staying'),
    public.record_showing_outcome_from_agent_token(gen_random_uuid(), gen_random_uuid(), 'attended'),
    public.record_showing_outcome_from_token(gen_random_uuid(), 'attended'),
    public.release_showing_from_agent_token(gen_random_uuid(), gen_random_uuid()),
    public.sign_application_offer(gen_random_uuid(), 'X', true),
    public.sign_lease_document('wrong-token', 'X', 'typed', 'X', true),
    public.submit_dispatch_quote('wrong-token', 100)
  ] loop
    if coalesce((r->>'ok')::boolean, false) then
      raise exception 'FAIL: a token function accepted a wrong token: %', r;
    end if;
  end loop;

  -- Read-context functions that return nothing for an unknown token.
  if public.get_dispatch_context('wrong-token') is not null
     or public.get_incident_report_context('wrong-token') is not null
     or public.get_lease_signing_context('wrong-token') is not null
     or public.get_repair_coverage_owner('wrong-token') is not null then
    raise exception 'FAIL: a context function returned data for a wrong token';
  end if;

  -- A's confirm token must not open B's tenancy, and B's rent stays untouched.
  r := public.confirm_rent_from_token('aaaaaaaa-0000-4000-8000-00000000c0de', 'unchanged', 150000, current_date);
  raise notice 'ok  7. public key has no table access; 24 token functions refuse a wrong token; a right token works';
end $$;
reset role;

do $$ begin
  if (select rent_cents from public.tenancies where id = 'bbbbbbbb-0000-4000-8000-0000000000b2') <> 160000 then
    raise exception 'FAIL: B''s rent changed during the public-key checks';
  end if;
end $$;

rollback;
\echo 'rls-money: ALL CHECKS PASSED'
