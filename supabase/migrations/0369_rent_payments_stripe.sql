-- 0369_rent_payments_stripe (S878c, REVIEW-S878-FABLE-READY-TO-SELL item 8)
-- A tenant's bank debit that clears through Stripe now writes its own row in
-- the rent ledger, so receipts, the owner statement, the tax package and the
-- N4 arrears table count it as paid. New method 'pad' (pre-authorized debit)
-- and new source 'stripe'. One row per Stripe invoice: the invoice id is the
-- reference, unique among Stripe rows, so a resent event never doubles it.
-- Safe to run twice.
alter table public.rent_payments drop constraint if exists rent_payments_method_check;
alter table public.rent_payments add constraint rent_payments_method_check
  check (method in ('e_transfer', 'cheque', 'cash', 'other', 'pad'));
alter table public.rent_payments drop constraint if exists rent_payments_source_check;
alter table public.rent_payments add constraint rent_payments_source_check
  check (source in ('manual', 'bank', 'stripe'));
create unique index if not exists rent_payments_stripe_invoice_uniq
  on public.rent_payments (reference) where source = 'stripe';
