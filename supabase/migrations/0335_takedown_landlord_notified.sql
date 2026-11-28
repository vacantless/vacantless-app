-- S846e (REVIEW-S846-TAKEDOWN-FABLE): a robot takedown that fails for good
-- (error_code takedown_failed) or is never picked up emails the landlord
-- once. This stamp is the "once". Additive; nothing reads it as required.
alter table public.distribution_run_items
  add column if not exists landlord_notified_at timestamptz;

create index if not exists distribution_run_items_takedown_alert_idx
  on public.distribution_run_items (transport, publish_status)
  where transport = 'takedown' and landlord_notified_at is null;
