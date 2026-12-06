-- S868g: review fixes for "Past renters who may fit" (S868c).
--   1. organizations.mailing_address: CASL sender identification. The invite
--      footer must carry the sender's mailing address; sends are refused
--      without one.
--   2. past_renter_invites: one row per renter per rental, written BEFORE the
--      email goes out, so a double tap cannot send twice. Also the source for
--      "already sent" and the 14-day cap across rentals.
-- Additive; no backfill.

alter table public.organizations
  add column if not exists mailing_address text;

comment on column public.organizations.mailing_address is
  'S868g: the sender mailing address shown in the footer of renter marketing emails (CASL). Set on Settings, Public page and brand.';

create table if not exists public.past_renter_invites (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  property_id      uuid not null references public.properties(id) on delete cascade,
  lead_id          uuid references public.leads(id) on delete set null,
  email_lower      text not null check (email_lower = lower(email_lower) and length(email_lower) > 3),
  sent_at          timestamptz not null default now(),
  constraint past_renter_invites_one_per_rental unique (organization_id, email_lower, property_id)
);

create index if not exists past_renter_invites_org_email_sent
  on public.past_renter_invites (organization_id, email_lower, sent_at desc);

comment on table public.past_renter_invites is
  'S868g: one row per past-renter invite (renter email x rental). Inserted before the send; deleted if the send fails.';

alter table public.past_renter_invites enable row level security;
drop policy if exists past_renter_invites_all on public.past_renter_invites;
create policy past_renter_invites_all on public.past_renter_invites
  for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));
revoke all on public.past_renter_invites from anon;
grant select, insert, update, delete on public.past_renter_invites to authenticated;
grant select, insert, update, delete on public.past_renter_invites to service_role;
