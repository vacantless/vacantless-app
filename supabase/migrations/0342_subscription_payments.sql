-- ============================================================================
-- Vacantless - S855b: one row per Vacantless subscription payment.
-- ============================================================================
-- Until now the app kept only each account's current plan and status; the
-- payment history lived in Stripe alone. Sales partner commission (signing
-- bonus = the landlord's first 2 paid months, then 20% for 12 months, 60-day
-- clawback, bug bonus cap tied to the month's commission) needs each payment:
-- who paid, how much, when, and whether it was refunded.
--   Written by the Stripe webhook (invoice.paid / invoice.payment_succeeded,
--   charge.refunded) through the service role: lib/subscription-payments-server.ts.
--   Read by the monthly partner payout task. Nobody signed in reads or writes it.
-- Additive: one new table. Nothing existing changes.
-- ============================================================================

create table if not exists public.subscription_payments (
  id                        uuid primary key default gen_random_uuid(),
  organization_id           uuid not null references public.organizations(id) on delete cascade,
  stripe_invoice_id         text not null unique check (char_length(stripe_invoice_id) between 1 and 255),
  stripe_subscription_id    text,
  stripe_payment_intent_id  text,
  amount_paid_cents         integer not null default 0 check (amount_paid_cents >= 0),
  -- The part of amount_paid that was the CA$49 Posting add-on (no commission).
  posting_addon_cents       integer not null default 0 check (posting_addon_cents >= 0),
  currency                  text,
  plan                      text,
  billing_interval          text,
  billing_reason            text,
  paid_at                   timestamptz not null,
  refunded_cents            integer not null default 0 check (refunded_cents >= 0),
  refunded_at               timestamptz,
  created_at                timestamptz not null default now()
);

create index if not exists subscription_payments_org_paid_idx
  on public.subscription_payments (organization_id, paid_at);
create index if not exists subscription_payments_intent_idx
  on public.subscription_payments (stripe_payment_intent_id);

alter table public.subscription_payments enable row level security;
revoke all on public.subscription_payments from anon, authenticated;
grant select, insert, update on public.subscription_payments to service_role;
