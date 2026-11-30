-- ============================================================================
-- Vacantless - S854: the monthly owner invoice ("Who handles what" part 2).
-- ============================================================================
-- One tick on a repair job: was it an after-hours call-out? The owner invoice
-- (lib/owner-invoice.ts) adds the account's after-hours fee for each ticked,
-- finished job. Additive: one new column with a default. Nothing else changes.
-- ============================================================================

alter table public.work_orders
  add column if not exists after_hours boolean not null default false;
