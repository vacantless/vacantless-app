-- ============================================================================
-- Vacantless - S859c: a rental's own steps and photos for seasonal tenant notes.
-- ============================================================================
-- One row per rental per seasonal note (e.g. outdoor water off, switch to heat):
-- the landlord's own steps for that unit and up to 4 photos chosen from the
-- rental's Documents (documents.id). The compliance-calendar cron adds them to
-- the drafted tenant note. Written by the signed-in landlord (RLS, own org);
-- read by the cron with the service role. Additive: one new table.
-- ============================================================================

create table if not exists public.property_seasonal_steps (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  property_id      uuid not null references public.properties(id) on delete cascade,
  event_key        text not null check (event_key like 'leasing.seasonal_%' and char_length(event_key) <= 80),
  steps            text check (steps is null or char_length(steps) <= 2000),
  photo_document_ids uuid[] not null default '{}' check (cardinality(photo_document_ids) <= 4),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (property_id, event_key)
);

create index if not exists property_seasonal_steps_org_idx
  on public.property_seasonal_steps (organization_id);

alter table public.property_seasonal_steps enable row level security;

drop policy if exists property_seasonal_steps_all on public.property_seasonal_steps;
create policy property_seasonal_steps_all on public.property_seasonal_steps
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));

revoke all on public.property_seasonal_steps from anon;
grant select, insert, update, delete on public.property_seasonal_steps to authenticated;
grant select, insert, update, delete on public.property_seasonal_steps to service_role;
