-- S864: ownership items 4 and 5 (REVIEW-S861-OWNERSHIP-STRATEGY).
--
-- 1. work_order_appointment_units: a building-wide repair job (work_orders
--    building_key set, no unit) can ask every rented unit for the times its
--    tenants can be home, in one visit. One row per unit, with its own link and
--    its own times. The repair job shows, for each of the trade's windows,
--    which units are free (the trade goes unit to unit, so they need not be
--    free at once); any window can be booked and the booking email is the
--    notice for units that won't be home. The union of answered times is
--    written to work_order_appointments.tenant_availability.
-- 2. What each unit told us (OK to enter if out, text before arrival, notes
--    for the trade such as pets or an alarm), the visit order, a "must reach"
--    tick for shared equipment, and the answer when a visit moves.
-- 3. entry_notices: every notice of entry or visit update sent, per unit, with
--    the exact text, window and method (Landlord and Tenant Board evidence).
-- 4. tenancies.email_notice_consent: the tenant agreed in writing to get
--    notices by email; without it the landlord posts or hands a printed notice.
-- 5. work_order_appointments: when the trade confirmed, and earlier times kept.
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
  'S864: per-unit tenant times for a building-wide repair visit. Each unit has its own /repair/<token> link; the union of answered times is written to work_order_appointments.tenant_availability.';

alter table public.work_order_appointment_units enable row level security;

drop policy if exists work_order_appointment_units_all on public.work_order_appointment_units;
create policy work_order_appointment_units_all on public.work_order_appointment_units
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.work_order_appointment_units from anon;
grant select, insert, update, delete on public.work_order_appointment_units to authenticated;
grant select, insert, update, delete on public.work_order_appointment_units to service_role;

-- 2. What each unit told us, order, must-reach, move answer ------------------
alter table public.work_order_appointment_units
  add column if not exists entry_ok       boolean,
  add column if not exists heads_up       boolean not null default false,
  add column if not exists access_note    text check (access_note is null or char_length(access_note) between 1 and 300),
  add column if not exists must_access    boolean not null default false,
  add column if not exists visit_order    smallint check (visit_order is null or visit_order between 1 and 50),
  add column if not exists expected_minute smallint check (expected_minute is null or expected_minute between 0 and 1440),
  add column if not exists move_asked_at  timestamptz,
  add column if not exists move_answer    text check (move_answer is null or move_answer in ('yes', 'no'));

comment on column public.work_order_appointment_units.entry_ok is
  'S864: tenant said it is OK to enter if they are out. Preference only: never replaces the written notice of entry.';

-- 3. Notice log ---------------------------------------------------------------
create table if not exists public.entry_notices (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  appointment_id   uuid not null references public.work_order_appointments(id) on delete cascade,
  unit_id          uuid references public.work_order_appointment_units(id) on delete set null,
  property_id      uuid references public.properties(id) on delete set null,
  kind             text not null check (kind in ('notice', 'info', 'update', 'cancel', 'move_ask')),
  valid_notice     boolean not null default false,
  entry_date       date,
  window_start_minute smallint,
  window_end_minute   smallint,
  method           text not null check (method in ('email', 'print')),
  sent_to          integer not null default 0,
  subject          text not null check (char_length(subject) between 1 and 300),
  body             text not null check (char_length(body) between 1 and 6000),
  reason           text,
  created_at       timestamptz not null default now()
);

create index if not exists entry_notices_appt_idx on public.entry_notices (appointment_id, created_at);
create index if not exists entry_notices_org_idx on public.entry_notices (organization_id);

comment on table public.entry_notices is
  'S864: every notice of entry or visit update sent to a unit (exact text, window, email or print). valid_notice is true only when it was sent 24 hours or more ahead with a window inside 8 am to 8 pm.';

alter table public.entry_notices enable row level security;
drop policy if exists entry_notices_all on public.entry_notices;
create policy entry_notices_all on public.entry_notices
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));
revoke all on public.entry_notices from anon;
grant select, insert, update, delete on public.entry_notices to authenticated;
grant select, insert, update, delete on public.entry_notices to service_role;

-- 4. Email service consent ------------------------------------------------------
alter table public.tenancies
  add column if not exists email_notice_consent boolean not null default false;

comment on column public.tenancies.email_notice_consent is
  'S864: the tenant agreed in writing (e.g. in the lease) to receive notices by email. Without it, a notice of entry is printed and posted or handed over.';

-- 5. Trade confirmed + earlier times ------------------------------------------
alter table public.work_order_appointments
  add column if not exists trade_confirmed_at timestamptz,
  add column if not exists history jsonb not null default '[]'::jsonb
    check (jsonb_typeof(history) = 'array');
