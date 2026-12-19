-- 0371_rent_payments_etransfer (S878f)
-- A forwarded Interac e-Transfer that clearly matches one tenant now marks the
-- rent paid by itself (lib/etransfer-autopost). Those rows say where they came
-- from: source 'etransfer'. Only the allowed values widen. Safe to run twice.
alter table public.rent_payments drop constraint if exists rent_payments_source_check;
alter table public.rent_payments add constraint rent_payments_source_check
  check (source in ('manual', 'bank', 'stripe', 'etransfer'));
