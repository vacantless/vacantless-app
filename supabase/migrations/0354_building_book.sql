-- S863: the building book (REVIEW-S861-OWNERSHIP-STRATEGY items 1 to 3).
--
-- 1. building_notes: "how the building works" lines per building, e.g.
--    "Thermostat: on the Main floor; it runs the basement furnace that heats
--    the Lower and Main floor units". Shown on the repair job (dashboard), the
--    trade's job link (/job/<token>) and the crew link (/crew/<token>).
-- 2. Battery and filter fields on unit_detectors and unit_equipment, so the
--    yearly visit can show one "buy before the visit" list per building.
-- 3. coverage_plans: service plans and warranties (provider, what it covers,
--    renewal date, claim phone). A repair job checks them first.
--
-- All additive. No tenant details in any of these tables.

-- 1. How the building works ---------------------------------------------------
create table if not exists public.building_notes (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  building_key     text not null check (char_length(building_key) between 1 and 300),
  label            text not null check (char_length(label) between 1 and 60),
  body             text not null check (char_length(body) between 1 and 500),
  sort             smallint not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists building_notes_org_building_idx
  on public.building_notes (organization_id, building_key);

comment on table public.building_notes is
  'S863: how a building works, one line per thing (thermostat, water shutoff, outdoor tap, filters). Per building_key. Shown to the landlord on repair jobs, to the trade on the job link and to the crew link. No tenant details.';

alter table public.building_notes enable row level security;

drop policy if exists building_notes_all on public.building_notes;
create policy building_notes_all on public.building_notes
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.building_notes from anon;
grant select, insert, update, delete on public.building_notes to authenticated;
grant select, insert, update, delete on public.building_notes to service_role;

-- 2. Batteries and filters ----------------------------------------------------
alter table public.unit_detectors
  add column if not exists battery_type  text
    check (battery_type is null or char_length(battery_type) between 1 and 40),
  add column if not exists battery_count integer
    check (battery_count is null or battery_count between 1 and 20);

comment on column public.unit_detectors.battery_type is
  'S863: battery the detector takes (e.g. AA, 9V, sealed 10-year). Feeds the buy-before-the-visit list.';
comment on column public.unit_detectors.battery_count is
  'S863: batteries per detector; the list multiplies by quantity. NULL = 1.';

alter table public.unit_equipment
  add column if not exists filter_size  text
    check (filter_size is null or char_length(filter_size) between 1 and 40),
  add column if not exists filter_count integer
    check (filter_count is null or filter_count between 1 and 20);

comment on column public.unit_equipment.filter_size is
  'S863: furnace filter size (e.g. 16x25x1). Feeds the buy-before-the-visit list.';
comment on column public.unit_equipment.filter_count is
  'S863: filters per unit of equipment; the list multiplies by quantity. NULL = 1.';

-- 3. Coverage records -----------------------------------------------------------
create table if not exists public.coverage_plans (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  -- NULL = every building in the account.
  building_key     text check (building_key is null or char_length(building_key) between 1 and 300),
  provider         text not null check (char_length(provider) between 1 and 80),
  covers           text not null check (char_length(covers) between 1 and 300),
  -- Repair job categories this plan answers for; empty = any job.
  categories       text[] not null default '{}' check (cardinality(categories) <= 12),
  renewal_on       date,
  claim_phone      text check (claim_phone is null or char_length(claim_phone) <= 40),
  account_number   text check (account_number is null or char_length(account_number) <= 60),
  notes            text check (notes is null or char_length(notes) <= 500),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists coverage_plans_org_idx on public.coverage_plans (organization_id);

comment on table public.coverage_plans is
  'S863: service plans and warranties (e.g. Enercare water heater rental, a furnace protection plan). A repair job shows the matching plan and its claim phone before a trade is sent. No tenant details.';

alter table public.coverage_plans enable row level security;

drop policy if exists coverage_plans_all on public.coverage_plans;
create policy coverage_plans_all on public.coverage_plans
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.coverage_plans from anon;
grant select, insert, update, delete on public.coverage_plans to authenticated;
grant select, insert, update, delete on public.coverage_plans to service_role;

-- 4. The trade's job link reads the building notes ---------------------------
-- Same token rules as get_dispatch_context: the token re-derives the job, an
-- expired link gets nothing, and only label and body leave the database.
create or replace function public.get_building_notes_for_dispatch(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org      uuid;
  v_expires  timestamptz;
  v_wo       uuid;
  v_building text;
begin
  if p_token is null or btrim(p_token) = '' then
    return '[]'::jsonb;
  end if;
  select d.organization_id, d.token_expires_at, d.work_order_id
    into v_org, v_expires, v_wo
  from public.work_order_dispatches d
  where d.trade_access_token = p_token;
  if v_org is null or v_expires is null or v_expires <= now() then
    return '[]'::jsonb;
  end if;
  select coalesce(p.building_key, nullif(btrim(w.building_key), ''))
    into v_building
  from public.work_orders w
  left join public.properties p on p.id = w.property_id
  where w.id = v_wo and w.organization_id = v_org;
  if v_building is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('label', n.label, 'body', n.body)
                     order by n.sort, n.created_at)
    from public.building_notes n
    where n.organization_id = v_org and n.building_key = v_building
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_building_notes_for_dispatch(text) from public;
grant execute on function public.get_building_notes_for_dispatch(text) to anon, authenticated, service_role;
