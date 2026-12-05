-- ============================================================================
-- Vacantless - S862: the daily dark form check (REVIEW-S857-TECHNICAL #7 item 2).
-- ============================================================================
-- Once a day the robot opens a site's post form on Noam's own account (Davis
-- Muscovitch Rentals) for a fixed test rental, fills it, and stops BEFORE Post
-- (worker src/form-check.ts; Kijiji daily, Zumper on Mondays). One row per
-- site holds the latest answer; the 8 AM health email flags a failed or a
-- missing check, so a site redesign is found before a landlord's post fails.
-- Written and read by the service role only (worker and cron). Additive.
-- ============================================================================

create table if not exists public.form_checks (
  channel      text primary key check (char_length(channel) between 1 and 40),
  checked_at   timestamptz not null default now(),
  ok           boolean not null,
  outcome      text not null check (char_length(outcome) between 1 and 60),
  filled_count integer,
  detail       text check (detail is null or char_length(detail) <= 300),
  updated_at   timestamptz not null default now()
);

alter table public.form_checks enable row level security;
revoke all on public.form_checks from anon, authenticated;
grant select, insert, update on public.form_checks to service_role;

comment on table public.form_checks is
  'S862: latest daily dark form check per site (worker src/form-check.ts). Service role only.';
