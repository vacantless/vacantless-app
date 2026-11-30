-- ============================================================================
-- Vacantless - S853c: emergency calls, press 1 and a backup phone.
-- ============================================================================
-- 1. organizations.emergency_backup_phone: rung when the emergency phone does
--    not take the call (S853b rang one phone only).
-- 2. emergency_call_accepts: the phone leg that pressed 1. A call counts as
--    taken only when a person pressed 1, so a phone's own voicemail can't
--    swallow it. Written by the Twilio routes (service role) only.
-- Additive: one nullable column, one new table. Nothing existing changes.
-- ============================================================================

alter table public.organizations
  add column if not exists emergency_backup_phone text
    check (emergency_backup_phone is null or char_length(emergency_backup_phone) <= 40);

comment on column public.organizations.emergency_backup_phone is
  'Rung when the emergency phone does not press 1 (S853c). Used only with calls_ring_emergency_phone.';

create table if not exists public.emergency_call_accepts (
  dial_call_sid    text primary key check (char_length(dial_call_sid) between 10 and 64),
  organization_id  uuid references public.organizations(id) on delete cascade,
  accepted_at      timestamptz not null default now()
);

alter table public.emergency_call_accepts enable row level security;
grant select, insert, update, delete on public.emergency_call_accepts to service_role;
