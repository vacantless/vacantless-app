-- 0363_fill_packs.sql
-- S868e (Fable pricing review, Noam's go 2026-12-06). Additive only.
--
-- 1. public.fill_packs: one row per Fill pack bought (CA$59 once, one rental,
--    30 days). Written only by the Stripe webhook (service role) after a paid
--    Checkout with metadata.kind = 'fill_pack'; ended by charge.refunded. The
--    one free 30-day extension is written by a server action with the service
--    role after it checked the signed-in owner. The app reads it with fails-
--    closed code (a missing table reads as "no pack").
-- 2. Landlord (the "starter" key) now covers 9 rentals, not 5. Raise any
--    starter account's stored rental_cap from 5 to 9. Only raises.
-- 3. item_can_use_robot_posting (the worker claim's SQL twin of
--    lib/billing.ts robotPostingAllowedFor). S868j (Noam 2026-12-06): the robot
--    is not sold to new accounts in any form. Exactly 0324's rule (Posting
--    add-on: every rental; otherwise one free robot rental, any plan) for
--    accounts made before 2026-12-07 00:00 Toronto; accounts made from then on
--    get no robot posting without the add-on, on every plan. A Fill pack never
--    grants robot posting. No plan allowance, no fill_packs read here.

create table if not exists public.fill_packs (
  id                     uuid primary key default gen_random_uuid(),
  organization_id        uuid not null references public.organizations(id) on delete cascade,
  property_id            uuid not null references public.properties(id) on delete cascade,
  stripe_payment_intent  text unique,
  amount_cents           integer,
  starts_at              timestamptz not null default now(),
  ends_at                timestamptz not null,
  extended               boolean not null default false,
  refunded_at            timestamptz,
  created_at             timestamptz not null default now()
);

create index if not exists fill_packs_org_property_idx
  on public.fill_packs (organization_id, property_id, ends_at desc);

alter table public.fill_packs enable row level security;

drop policy if exists fill_packs_read on public.fill_packs;
create policy fill_packs_read on public.fill_packs
  for select using (organization_id in (select public.user_org_ids()));

revoke all on public.fill_packs from anon;
revoke all on public.fill_packs from authenticated;
grant select on public.fill_packs to authenticated;
grant select, insert, update on public.fill_packs to service_role;

-- 2. Landlord covers 9 rentals. Only raises a stored 5; null (no limit) and
-- anything above 5 are left alone.
update public.organizations
   set rental_cap = 9
 where plan = 'starter'
   and rental_cap is not null
   and rental_cap < 9;

-- 3. 0324 plus the S868j cutover. Twin of lib/billing.ts
-- ROBOT_ALLOWANCE_CUTOVER ("2026-12-07T00:00:00-05:00").
create or replace function public.item_can_use_robot_posting(p_item_id uuid, p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.org_can_use_robot_posting(p_organization_id)
    or coalesce((
      select r.property_id is not null
         and exists (
           select 1
             from public.organizations o
            where o.id = p_organization_id
              and o.created_at is not null
              and o.created_at < timestamptz '2026-12-07 00:00:00-05'
         )
         and not exists (
           select 1
             from public.listing_posts lp
            where lp.organization_id = p_organization_id
              and lp.status = 'live'
              and lp.portal in ('kijiji', 'rentals_ca', 'zumper')
              and lp.property_id is not null
              and lp.property_id <> r.property_id
         )
         and not exists (
           select 1
             from public.distribution_run_items oi
             join public.distribution_runs orun on orun.id = oi.run_id
            where oi.organization_id = p_organization_id
              and oi.id <> p_item_id
              and oi.status = 'in_progress'
              and oi.channel in ('kijiji', 'rentals_ca', 'zumper')
              and orun.property_id is not null
              and orun.property_id <> r.property_id
         )
        from public.distribution_run_items dri
        join public.distribution_runs r on r.id = dri.run_id
       where dri.id = p_item_id
         and dri.organization_id = p_organization_id
    ), false);
$$;

revoke all on function public.item_can_use_robot_posting(uuid, uuid) from public, anon, authenticated;
grant execute on function public.item_can_use_robot_posting(uuid, uuid) to service_role;
