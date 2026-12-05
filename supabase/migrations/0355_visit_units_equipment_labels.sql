-- S864: ownership items 4 and 5 (REVIEW-S861-OWNERSHIP-STRATEGY).
--
-- 1. work_order_appointment_units: a building-wide repair job (work_orders
--    building_key set, no unit) can ask every rented unit for the times its
--    tenants can be home, in one visit. One row per unit, with its own link and
--    its own times. The app writes the overlap of the units that answered into
--    work_order_appointments.tenant_availability, so the existing match and
--    confirm steps work unchanged. A unit that does not answer does not block
--    the visit (the landlord can give 24 hours' written notice instead).
-- 2. make, model and serial on unit_equipment (furnaces, water heaters), typed
--    or read from a photo of the label; the owner checks them before saving.
--
-- All additive. The unit rows hold date and minute windows only, no tenant
-- details (tenants are read through tenancy_id under the usual RLS).

-- 1. One visit, several units -------------------------------------------------
create table if not exists public.work_order_appointment_units (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  appointment_id    uuid not null references public.work_order_appointments(id) on delete cascade,
  property_id       uuid not null references public.properties(id) on delete cascade,
  tenancy_id        uuid references public.tenancies(id) on delete set null,
  availability      jsonb not null default '[]'::jsonb
                      check (jsonb_typeof(availability) = 'array'),
  answered_at       timestamptz,
  access_token      text check (access_token is null or char_length(access_token) between 20 and 100),
  token_expires_at  timestamptz,
  link_sent_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (appointment_id, property_id)
);

create unique index if not exists uq_wo_appt_units_token
  on public.work_order_appointment_units (access_token)
  where access_token is not null;
create index if not exists wo_appt_units_org_idx
  on public.work_order_appointment_units (organization_id);

comment on table public.work_order_appointment_units is
  'S864: per-unit tenant times for a building-wide repair visit. Each unit has its own /repair/<token> link; the overlap of answered units is written to work_order_appointments.tenant_availability.';

alter table public.work_order_appointment_units enable row level security;

drop policy if exists work_order_appointment_units_all on public.work_order_appointment_units;
create policy work_order_appointment_units_all on public.work_order_appointment_units
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.work_order_appointment_units from anon;
grant select, insert, update, delete on public.work_order_appointment_units to authenticated;
grant select, insert, update, delete on public.work_order_appointment_units to service_role;

-- 2. Make, model, serial on equipment ----------------------------------------
alter table public.unit_equipment
  add column if not exists make   text check (make   is null or char_length(make)   between 1 and 80),
  add column if not exists model  text check (model  is null or char_length(model)  between 1 and 80),
  add column if not exists serial text check (serial is null or char_length(serial) between 1 and 80);

comment on column public.unit_equipment.make is 'S864: brand on the label (e.g. GSW, Lennox). Typed or read from a label photo and confirmed by the owner.';
comment on column public.unit_equipment.model is 'S864: model number on the label.';
comment on column public.unit_equipment.serial is 'S864: serial number on the label (often encodes the build year).';
