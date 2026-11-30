-- ============================================================================
-- Vacantless - S853b: calls to an account's texting number can ring its
-- emergency phone (Noam, 2026-11-30, for managed buildings like Abbas's).
-- ============================================================================
-- Off by default on every account: today a call to the texting number hears
-- "this number only takes text messages". With the switch on, the call rings the
-- emergency phone (lib/tenant-emergency emergencyTextTarget); a missed call gets
-- a short message and the emergency phone gets a text with the caller's number.
-- Additive: one column, default false. Nothing existing changes.
-- ============================================================================

alter table public.organizations
  add column if not exists calls_ring_emergency_phone boolean not null default false;

comment on column public.organizations.calls_ring_emergency_phone is
  'Calls to the account''s texting number ring the emergency phone (S853b). Off by default.';
