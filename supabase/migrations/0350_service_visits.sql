-- ============================================================================
-- Vacantless - S859e: yearly service visits per building.
-- ============================================================================
-- A landlord lists the visits a building needs every year (furnace service in
-- October, A/C in May) and the trade who does them. About a month ahead, the
-- compliance-calendar cron opens a repair job for that trade at that building
-- and emails the landlord, who sends it to the trade (the trade books from the
-- job link) and sends the building notice from it. One job per visit per year:
-- last_created_on is the once-a-season stamp. Written by the signed-in
-- landlord (RLS, own org); read and stamped by the cron (service role).
-- Additive: one new table.
-- ============================================================================

create table if not exists public.service_visits (
  id                 uuid primary key default gen_random_uuid(),
  organization_id    uuid not null references public.organizations(id) on delete cascade,
  building_key       text not null check (char_length(building_key) between 1 and 300),
  label              text not null check (char_length(label) between 1 and 80),
  category           text not null default 'hvac',
  trade_contact_id   uuid references public.trade_contacts(id) on delete set null,
  due_month          smallint not null check (due_month between 1 and 12),
  notes              text check (notes is null or char_length(notes) <= 1000),
  active             boolean not null default true,
  last_created_on    date,
  last_work_order_id uuid references public.work_orders(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists service_visits_org_idx on public.service_visits (organization_id);

alter table public.service_visits enable row level security;

drop policy if exists service_visits_all on public.service_visits;
create policy service_visits_all on public.service_visits
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.service_visits from anon;
grant select, insert, update, delete on public.service_visits to authenticated;
grant select, insert, update, delete on public.service_visits to service_role;
