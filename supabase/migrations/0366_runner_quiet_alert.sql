-- ============================================================================
-- Vacantless - S871: one email when the home computer goes quiet.
-- ============================================================================
-- The home computer (self-hosted GitHub runner noam-mac) runs Rentals.ca posts,
-- takedowns and renewals. From S871 it checks in every 2 hours (worker
-- home-heartbeat.yml). The 15-minute timer emails staff once when it has been
-- quiet 12 hours; this stamp is the "once" for that quiet spell (a later
-- check-in makes last_seen_at newer than the stamp, so the next spell alerts).
-- Additive. Service role only, like the rest of the table (0351).
-- ============================================================================

alter table public.worker_heartbeats
  add column if not exists quiet_alert_sent_at timestamptz;
