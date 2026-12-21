-- 0374_rent_payments_rotessa (S881a)
-- A tenant's bank debit that settles through Rotessa now writes its own row
-- in the rent ledger, the way a Stripe debit has since 0369. New source
-- 'rotessa'. One row per Rotessa transaction: the reference is
-- 'rotessa:<transaction id>', unique among an account's Rotessa rows, so reading the same
-- report again never doubles it. Only the allowed values widen.
-- Safe to run twice.
alter table public.rent_payments drop constraint if exists rent_payments_source_check;
alter table public.rent_payments add constraint rent_payments_source_check
  check (source in ('manual', 'bank', 'stripe', 'etransfer', 'rotessa'));
create unique index if not exists rent_payments_rotessa_txn_uniq
  on public.rent_payments (organization_id, reference) where source = 'rotessa';
