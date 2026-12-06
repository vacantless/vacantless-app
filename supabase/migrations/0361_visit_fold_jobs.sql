-- S866: phase 2 item 4 of REVIEW-S864-SCHEDULING-ENGINE. Fold other open jobs
-- at the building (filters, batteries, a small repair in one unit) into a
-- booked building visit, so the trade does them on the same trip.
-- visit_appointment_id: the building visit this job rides on.
-- visit_enters_units: for a building-wide job, whether it goes into the units
--   (then every rented unit's notice names it) or stays in common areas.
-- visit_fold_status: what the units were told when it was added:
--   notice    = a fresh written notice naming it (24 hours or more ahead)
--   ask       = under 24 hours: only if the tenant is home or agrees
--   common    = common areas only, no unit notice
--   no_tenant = a unit with no tenant, no notice needed
-- Additive only.

alter table public.work_orders
  add column if not exists visit_appointment_id uuid
    references public.work_order_appointments(id) on delete set null,
  add column if not exists visit_folded_at timestamptz,
  add column if not exists visit_enters_units boolean not null default false,
  add column if not exists visit_fold_status text
    check (visit_fold_status is null or visit_fold_status in ('notice', 'ask', 'common', 'no_tenant'));

create index if not exists work_orders_visit_appointment_idx
  on public.work_orders (visit_appointment_id)
  where visit_appointment_id is not null;

comment on column public.work_orders.visit_appointment_id is
  'S866: the booked building visit (work_order_appointments) this job was added to, so the same trade does it on the same trip.';

-- The under-24-hour message about an added job is logged as its own kind, so
-- the notice log keeps showing each unit's real notice.
alter table public.entry_notices drop constraint if exists entry_notices_kind_check;
alter table public.entry_notices
  add constraint entry_notices_kind_check
  check (kind in ('notice', 'info', 'update', 'cancel', 'move_ask', 'heads_up', 'added_ask'));
