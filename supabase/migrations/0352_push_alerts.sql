-- ============================================================================
-- Vacantless - S861e: phone and computer alerts (web push, REVIEW-S857 B2).
-- ============================================================================
-- A landlord presses "Turn on alerts" on My settings. The browser (or the
-- home-screen app on iPhone and Android) hands back a push subscription, saved
-- here against the signed-in user. lib/push-server.ts sends four kinds of
-- alert to the subscribed members of an account: a renter writes, a viewing
-- is booked or cancelled, an emergency repair, a failed rent payment.
-- off_kinds holds the kinds that user turned off (same on every device).
--
-- app_push_keys holds the one VAPID key pair the server signs pushes with. The
-- server makes it the first time it is needed, so nothing is set up by hand.
-- Service role only: no policy, every grant revoked from anon and authenticated.
-- Additive.
-- ============================================================================

create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  endpoint      text not null unique check (char_length(endpoint) between 10 and 1000),
  p256dh        text not null check (char_length(p256dh) between 10 and 200),
  auth          text not null check (char_length(auth) between 8 and 100),
  user_agent    text check (user_agent is null or char_length(user_agent) <= 400),
  off_kinds     text[] not null default '{}',
  created_at    timestamptz not null default now(),
  last_sent_at  timestamptz,
  last_error    text check (last_error is null or char_length(last_error) <= 300),
  failed_count  integer not null default 0
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon;
grant select, delete on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;

-- A signed-in user sees and removes only their own devices. Saving and the
-- kind switches go through server actions with the service role, after the
-- action has checked who is signed in.
drop policy if exists push_subscriptions_own_select on public.push_subscriptions;
create policy push_subscriptions_own_select on public.push_subscriptions
  for select to authenticated using (user_id = auth.uid());
drop policy if exists push_subscriptions_own_delete on public.push_subscriptions;
create policy push_subscriptions_own_delete on public.push_subscriptions
  for delete to authenticated using (user_id = auth.uid());

create table if not exists public.app_push_keys (
  id          smallint primary key default 1 check (id = 1),
  public_key  text not null,
  private_key text not null,
  created_at  timestamptz not null default now()
);

alter table public.app_push_keys enable row level security;
revoke all on public.app_push_keys from anon, authenticated;
grant select, insert on public.app_push_keys to service_role;

comment on table public.push_subscriptions is
  'S861e: web push subscriptions per signed-in user and device; off_kinds = alert kinds that user turned off.';
comment on table public.app_push_keys is
  'S861e: the single VAPID key pair for web push, made by the server on first use. Service role only.';
