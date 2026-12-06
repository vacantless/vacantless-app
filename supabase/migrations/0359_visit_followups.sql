-- S865: phase 2 item 2 of REVIEW-S864-SCHEDULING-ENGINE (automatic follow-ups
-- before a building visit is booked). The repair-visit reminder sweep:
-- 1. reminds a unit that has not answered its link, 2 days after it was sent
--    and again 2 days later (never more than 2);
-- 2. once the trade's windows are in, asks the units that answered but block
--    the best window, once per window, whether they can be home or are OK
--    with entry while out. Asking is never a yes.
-- organizations.visit_followup_enabled turns both off (Every message we send).
-- Additive only.

alter table public.work_order_appointment_units
  add column if not exists followup_count    smallint not null default 0
    check (followup_count between 0 and 10),
  add column if not exists followup_last_at  timestamptz,
  add column if not exists blocker_asked_key text
    check (blocker_asked_key is null or char_length(blocker_asked_key) between 1 and 40),
  add column if not exists blocker_asked_at  timestamptz;

comment on column public.work_order_appointment_units.followup_count is
  'S865: automatic reminders sent to a unit that has not answered its link (max 2).';
comment on column public.work_order_appointment_units.blocker_asked_key is
  'S865: the trade window (date|start|end) this unit was last asked about because it blocked the best window. Asked once per window.';

alter table public.organizations
  add column if not exists visit_followup_enabled boolean not null default true;

comment on column public.organizations.visit_followup_enabled is
  'S865: building-visit follow-ups (reminders to units that have not answered; asks to units blocking the best window). On by default.';
