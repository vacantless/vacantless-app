-- S869g: approval-gated Pay for the helper.
-- When the helper reaches a site's Pay step (Kijiji's ad fee today) it may
-- press Pay only after a person the account chose approved that exact amount
-- in Vacantless. Off for every account until an owner turns it on.
--
-- Reused, not rebuilt:
--   distribution_channel_accounts.spend_max_cents / spend_period_max_cents
--     (0217, 0243): the per-ad and monthly limits. An approval never lifts them.
--   distribution_channel_spend (0217): the charge ledger. A paid approval
--     writes one row there, so the monthly limit counts it (lib/spend-cap.ts).
-- New, because nothing held them:
--   1. helper_pay_settings: the account switch, who may approve, and which of
--      email / phone alert / text carry the request, plus the account's
--      choice to hold the text between 9 pm and 8 am (off by default).
--   2. helper_pay_requests: one row per payment asked for, with the approver,
--      the one-time token (hash only) and what happened.
-- Members read both. Nobody writes them from the browser: every write goes
-- through the server (service role) after its own checks.
-- Additive; no backfill.

create table if not exists public.helper_pay_settings (
  organization_id    uuid primary key references public.organizations(id) on delete cascade,
  enabled            boolean not null default false,
  -- Teammates (not owners) the owner chose as approvers. Owners always may.
  approver_user_ids  uuid[] not null default '{}',
  notify_email       boolean not null default true,
  notify_push        boolean not null default true,
  notify_sms         boolean not null default true,
  -- "Don't text me between 9 pm and 8 am". Off by default: the text goes at
  -- any hour. Email and the phone alert are never held back by this.
  sms_quiet_hours    boolean not null default false,
  updated_by         uuid references auth.users(id) on delete set null,
  updated_at         timestamptz not null default now()
);

comment on table public.helper_pay_settings is
  'S869g: per-account switch "Helper may pay approved site fees" (off unless a row says enabled), the approvers, the alert channels, and the 9 pm to 8 am text hold (off by default).';

alter table public.helper_pay_settings enable row level security;
drop policy if exists helper_pay_settings_read on public.helper_pay_settings;
create policy helper_pay_settings_read on public.helper_pay_settings
  for select using (organization_id in (select public.user_org_ids()));
revoke all on public.helper_pay_settings from anon;
revoke all on public.helper_pay_settings from authenticated;
grant select on public.helper_pay_settings to authenticated;
grant select, insert, update, delete on public.helper_pay_settings to service_role;

create table if not exists public.helper_pay_requests (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations(id) on delete cascade,
  property_id       uuid not null references public.properties(id) on delete cascade,
  channel           text not null,
  amount_cents      integer not null check (amount_cents > 0),
  currency          text not null default 'CAD',
  -- The lines the helper read on the site's Pay page: [{label, cents}].
  items             jsonb not null default '[]'::jsonb,
  page_url          text,
  status            text not null default 'pending'
                    check (status in ('pending', 'approved', 'declined', 'cancelled', 'redeemed', 'paid', 'failed')),
  requested_by      uuid references auth.users(id) on delete set null,
  requested_at      timestamptz not null default now(),
  decided_by        uuid references auth.users(id) on delete set null,
  decided_at        timestamptz,
  -- Set on approval: decided_at + 24 hours. A pending request has none.
  expires_at        timestamptz,
  -- sha256 of the one-time token. The token itself is never stored.
  token_hash        text,
  token_issued_at   timestamptz,
  redeemed_at       timestamptz,
  redeemed_by       uuid references auth.users(id) on delete set null,
  paid_at           timestamptz,
  outcome_note      text,
  -- The ad's link, saved once the new ad is seen (the audit trail's last line).
  external_url      text,
  spend_id          uuid references public.distribution_channel_spend(id) on delete set null,
  notified_email_at timestamptz,
  notified_push_at  timestamptz,
  notified_sms_at   timestamptz,
  constraint helper_pay_requests_approved_has_approver
    check (status not in ('approved', 'redeemed', 'paid') or (decided_by is not null and decided_at is not null and expires_at is not null))
);

-- One open request per rental and site, so a second tab cannot ask twice.
create unique index if not exists helper_pay_requests_one_open
  on public.helper_pay_requests (organization_id, property_id, channel)
  where status in ('pending', 'approved');

create index if not exists helper_pay_requests_org_requested
  on public.helper_pay_requests (organization_id, requested_at desc);

comment on table public.helper_pay_requests is
  'S869g: one row per site payment the helper asked to make. Approved by a chosen person; the token (hash here) is bound to this row''s org, rental, site and exact amount, lasts 24 hours and works once.';
comment on column public.helper_pay_requests.status is
  'pending (asked) -> approved | declined | cancelled; approved -> redeemed (token used, Pay about to be pressed) -> paid | failed.';

alter table public.helper_pay_requests enable row level security;
drop policy if exists helper_pay_requests_read on public.helper_pay_requests;
create policy helper_pay_requests_read on public.helper_pay_requests
  for select using (organization_id in (select public.user_org_ids()));
revoke all on public.helper_pay_requests from anon;
revoke all on public.helper_pay_requests from authenticated;
-- Column grant: members see the request and its history, never the token hash.
grant select (
  id, organization_id, property_id, channel, amount_cents, currency, items, page_url, status,
  requested_by, requested_at, decided_by, decided_at, expires_at, token_issued_at,
  redeemed_at, redeemed_by, paid_at, outcome_note, external_url, spend_id,
  notified_email_at, notified_push_at, notified_sms_at
) on public.helper_pay_requests to authenticated;
grant select, insert, update on public.helper_pay_requests to service_role;

-- The token works once. One statement, so two tabs cannot both win.
-- Service role only: the server checks the person, the setting and the
-- spend limits first, then calls this.
create or replace function public.redeem_helper_pay_token(
  p_request_id       uuid,
  p_organization_id  uuid,
  p_property_id      uuid,
  p_channel          text,
  p_amount_cents     integer,
  p_token_hash       text,
  p_user_id          uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  hit uuid;
begin
  update public.helper_pay_requests r
  set status = 'redeemed',
      redeemed_at = now(),
      redeemed_by = p_user_id
  where r.id = p_request_id
    and r.organization_id = p_organization_id
    and r.property_id = p_property_id
    and r.channel = p_channel
    and r.amount_cents = p_amount_cents
    and r.status = 'approved'
    and r.token_hash is not null
    and r.token_hash = p_token_hash
    and r.redeemed_at is null
    and r.expires_at > now()
    and exists (
      select 1 from public.helper_pay_settings s
      where s.organization_id = r.organization_id and s.enabled
    )
  returning r.id into hit;
  return hit is not null;
end;
$$;

revoke all on function public.redeem_helper_pay_token(uuid, uuid, uuid, text, integer, text, uuid) from public;
revoke all on function public.redeem_helper_pay_token(uuid, uuid, uuid, text, integer, text, uuid) from anon;
revoke all on function public.redeem_helper_pay_token(uuid, uuid, uuid, text, integer, text, uuid) from authenticated;
grant execute on function public.redeem_helper_pay_token(uuid, uuid, uuid, text, integer, text, uuid) to service_role;
