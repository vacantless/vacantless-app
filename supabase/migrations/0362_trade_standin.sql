-- S867 (phase 2 item 5 of REVIEW-S864-SCHEDULING-ENGINE): a stand-in trade
-- for urgent jobs. When the usual trade declines an urgent job, has not
-- accepted it within an hour, or offers a date later than tomorrow, the
-- Repairs page offers ONE TAP to send the job to that trade's stand-in, and
-- the landlord's phone gets one alert per dispatch. Nothing is sent to the
-- stand-in without the landlord pressing Send (Noam, 2026-12-06).
-- Additive; no backfill.

alter table public.trade_contacts
  add column if not exists standin_trade_contact_id uuid
    references public.trade_contacts(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'trade_contacts_standin_not_self'
  ) then
    alter table public.trade_contacts
      add constraint trade_contacts_standin_not_self
      check (standin_trade_contact_id is null or standin_trade_contact_id <> id);
  end if;
end $$;

comment on column public.trade_contacts.standin_trade_contact_id is
  'S867: another trade of the same account offered (one tap, never automatic) when this trade cannot take an urgent job. Same-org is checked by the server action.';

alter table public.work_order_dispatches
  add column if not exists standin_alerted_at timestamptz;

comment on column public.work_order_dispatches.standin_alerted_at is
  'S867: when the landlord was alerted that this urgent dispatch needs a stand-in. One alert per dispatch.';
