-- ============================================================================
-- Vacantless - S859g: the robot's "last seen" times (REVIEW-S857-TECHNICAL #7).
-- ============================================================================
-- The home computer (self-hosted GitHub runner, label vacantless-home) runs the
-- Rentals.ca posts and the home sign-in windows. If it sleeps or the runner
-- stops, its jobs wait in GitHub's queue and nobody is told. Each home job now
-- writes a row here when it starts; the 8 AM health email flags a home computer
-- that has been silent for more than 6 hours while a home post is waiting.
-- Written and read by the service role only (worker and cron). Additive.
-- ============================================================================

create table if not exists public.worker_heartbeats (
  runner       text primary key check (char_length(runner) between 1 and 40),
  last_seen_at timestamptz not null default now(),
  last_job     text check (last_job is null or char_length(last_job) <= 80),
  updated_at   timestamptz not null default now()
);

alter table public.worker_heartbeats enable row level security;
revoke all on public.worker_heartbeats from anon, authenticated;
grant select, insert, update on public.worker_heartbeats to service_role;
