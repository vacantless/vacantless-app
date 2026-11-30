-- ============================================================================
-- Vacantless - S852: "Who handles what" (repair coverage), part 1.
-- ============================================================================
-- One row per account (building_key null) plus an optional row per building
-- that overrides it. Each row holds the terms (managed for an owner or not,
-- management fee %, coordination % on on-site work, emergency spending limit,
-- after-hours fee) and a jsonb list of jobs: who goes, who pays, how billed,
-- response time (shape in lib/repair-coverage.ts).
--
-- Two public reads by token, both SECURITY DEFINER:
--   get_repair_coverage_owner(token)       the owner's read-only link: all of it.
--   get_repair_coverage_for_report(token)  the tenant's repair link token: only
--                                          job, who and response. Never a cost,
--                                          never the payer, never the fee.
-- Additive: a new table and two new functions. Nothing existing changes.
-- ============================================================================

create table if not exists public.repair_coverage (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  building_key           text,
  managed_for_owner      boolean not null default false,
  owner_name             text check (owner_name is null or char_length(owner_name) <= 120),
  management_fee_pct     numeric(5,2) check (management_fee_pct is null or (management_fee_pct >= 0 and management_fee_pct <= 50)),
  coordination_pct       numeric(5,2) not null default 10 check (coordination_pct >= 0 and coordination_pct <= 50),
  emergency_limit_cents  integer check (emergency_limit_cents is null or emergency_limit_cents >= 0),
  after_hours_fee_cents  integer check (after_hours_fee_cents is null or after_hours_fee_cents >= 0),
  business_hours         text check (business_hours is null or char_length(business_hours) <= 120),
  jobs                   jsonb not null default '[]'::jsonb check (jsonb_typeof(jobs) = 'array'),
  owner_token            text unique check (owner_token is null or char_length(owner_token) >= 24),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create unique index if not exists repair_coverage_org_building_uidx
  on public.repair_coverage (organization_id, coalesce(building_key, ''));

alter table public.repair_coverage enable row level security;

create policy repair_coverage_select_own on public.repair_coverage
  for select to authenticated
  using (organization_id in (select public.user_org_ids()));

create policy repair_coverage_insert_own on public.repair_coverage
  for insert to authenticated
  with check (organization_id in (select public.user_org_ids()));

create policy repair_coverage_update_own on public.repair_coverage
  for update to authenticated
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

create policy repair_coverage_delete_own on public.repair_coverage
  for delete to authenticated
  using (organization_id in (select public.user_org_ids()));

grant select, insert, update, delete on public.repair_coverage to authenticated;
grant select, insert, update, delete on public.repair_coverage to service_role;

-- The owner's read-only link. Everything on the row, plus the account's name
-- and brand and one address in the building for the heading.
create or replace function public.get_repair_coverage_owner(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.repair_coverage%rowtype;
  v_org record;
  v_address text;
begin
  if p_token is null or char_length(btrim(p_token)) < 24 then
    return null;
  end if;
  select * into v_row from public.repair_coverage where owner_token = p_token;
  if v_row.id is null then
    return null;
  end if;
  select o.name, o.brand_color, o.brand_color_secondary, o.logo_url
    into v_org
  from public.organizations o where o.id = v_row.organization_id;
  if v_row.building_key is not null then
    select p.address into v_address
    from public.properties p
    where p.organization_id = v_row.organization_id
      and p.building_key = v_row.building_key
    order by p.created_at asc
    limit 1;
  end if;
  return jsonb_build_object(
    'org_name',              v_org.name,
    'brand_color',           v_org.brand_color,
    'brand_color_secondary', v_org.brand_color_secondary,
    'logo_url',              v_org.logo_url,
    'building_key',          v_row.building_key,
    'building_address',      v_address,
    'managed_for_owner',     v_row.managed_for_owner,
    'owner_name',            v_row.owner_name,
    'management_fee_pct',    v_row.management_fee_pct,
    'coordination_pct',      v_row.coordination_pct,
    'emergency_limit_cents', v_row.emergency_limit_cents,
    'after_hours_fee_cents', v_row.after_hours_fee_cents,
    'business_hours',        v_row.business_hours,
    'jobs',                  v_row.jobs,
    'updated_at',            v_row.updated_at
  );
end;
$$;

revoke all on function public.get_repair_coverage_owner(text) from public;
grant execute on function public.get_repair_coverage_owner(text) to anon, authenticated, service_role;

-- The tenant's repair link: who comes and how fast, for the tenancy's building
-- (its own row, else the account's). Only job, who and response leave here.
create or replace function public.get_repair_coverage_for_report(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_building text;
  v_jobs jsonb;
begin
  if p_token is null or btrim(p_token) = '' then
    return null;
  end if;
  select t.organization_id, p.building_key
    into v_org, v_building
  from public.tenancies t
  left join public.properties p on p.id = t.property_id
  where t.report_token = p_token
    and t.status in ('active', 'upcoming');
  if v_org is null then
    return null;
  end if;
  select c.jobs into v_jobs
  from public.repair_coverage c
  where c.organization_id = v_org
    and (c.building_key = v_building or c.building_key is null)
  order by (c.building_key is null) asc
  limit 1;
  if v_jobs is null then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'job',      j->>'job',
             'who',      left(coalesce(j->>'who', ''), 120),
             'response', left(coalesce(j->>'response', ''), 120)))
    from jsonb_array_elements(v_jobs) j
    where jsonb_typeof(j) = 'object'
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_repair_coverage_for_report(text) from public;
grant execute on function public.get_repair_coverage_for_report(text) to anon, authenticated, service_role;
