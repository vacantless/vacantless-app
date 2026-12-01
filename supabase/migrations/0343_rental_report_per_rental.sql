-- ============================================================================
-- Vacantless - S855c: the report for each rental gets its own switch.
-- ============================================================================
-- Until now one switch (rental_report_enabled) sent both the monthly account
-- summary and one report per advertised rental. For an account with many units
-- the per-rental emails repeat the summary and are harder to read (Noam,
-- 2026-12-01). The per-rental report now needs its own switch, off by default;
-- rental_report_enabled keeps controlling the summary.
-- Additive: one new column. Nothing existing changes.
-- ============================================================================

alter table public.organizations
  add column if not exists rental_report_per_rental_enabled boolean not null default false;
