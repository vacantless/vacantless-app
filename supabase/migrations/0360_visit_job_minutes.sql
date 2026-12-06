-- S866: phase 2 item 3 of REVIEW-S864-SCHEDULING-ENGINE. How long the trade
-- needs at each unit of a building visit, so the repair job can warn when the
-- visit order and the units' start times cannot fit the trade's window
-- (lib/visit-plan.ts). Blank means "same as the unit before it". Additive only.

alter table public.work_order_appointment_units
  add column if not exists job_minutes smallint
    check (job_minutes is null or job_minutes between 5 and 480);

comment on column public.work_order_appointment_units.job_minutes is
  'S866: minutes the trade needs at this unit (5 to 480). Used only to estimate whether the visit fits the window; never sent to tenants.';
