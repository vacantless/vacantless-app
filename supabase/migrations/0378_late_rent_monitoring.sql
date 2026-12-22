-- 0378_late_rent_monitoring (S882d)
-- Late rent monitoring (lib/late-rent). Additive only.
--   * organizations: the account switch and the two timing settings, with the
--     safe defaults (on, first notice on the 3rd, second 4 days later).
--   * tenancies.rent_collected_outside: this lease's rent is collected outside
--     Vacantless, so it is never judged late anywhere.
--   * late_rent_notices: one row per lease, month and stage. 'first' and
--     'second' are notices to the landlord (claimed, then send_started_at,
--     then the send, then sent_at); 'in_hand' is the landlord saying they have it in hand.
--     The primary key is what makes a notice go out once.
-- Row security as on property_facts (0375) and tenancy_nsf_charges (0325): the
-- account's own rows only, the demo read-only pair, two-step sign-in. No
-- existing policy is changed. Safe to run twice.
alter table public.organizations
  add column if not exists late_rent_enabled boolean not null default true;
alter table public.organizations
  add column if not exists late_rent_first_day smallint not null default 3
    check (late_rent_first_day between 2 and 28);
alter table public.organizations
  add column if not exists late_rent_second_after_days smallint not null default 4
    check (late_rent_second_after_days between 1 and 21);
alter table public.tenancies
  add column if not exists rent_collected_outside boolean not null default false;

comment on column public.organizations.late_rent_enabled is 'S882d: late rent notices to the landlord are on for this account.';
comment on column public.organizations.late_rent_first_day is 'S882d: day of the month for the first late rent notice (2 to 28).';
comment on column public.organizations.late_rent_second_after_days is 'S882d: days after the first late rent notice for the second one.';
comment on column public.tenancies.rent_collected_outside is 'S882d: rent for this lease is collected outside Vacantless and is never judged late.';

create table if not exists public.late_rent_notices (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  stage text not null check (stage in ('first','second','in_hand')),
  claim_token uuid,
  claimed_at timestamptz not null default now(),
  -- set just before the send: a claim that has it is never sent again by itself
  send_started_at timestamptz,
  sent_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (organization_id, tenancy_id, period_month, stage)
);
create index if not exists late_rent_notices_claim_idx
  on public.late_rent_notices (organization_id, claim_token)
  where claim_token is not null;

alter table public.late_rent_notices enable row level security;
drop policy if exists late_rent_notices_all on public.late_rent_notices;
create policy late_rent_notices_all on public.late_rent_notices for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));
drop policy if exists demo_read_only_write on public.late_rent_notices;
create policy demo_read_only_write on public.late_rent_notices as restrictive for all
  to authenticated using (true) with check (not (select public.is_demo_login()));
drop policy if exists demo_read_only_delete on public.late_rent_notices;
create policy demo_read_only_delete on public.late_rent_notices as restrictive for delete
  to authenticated using (not (select public.is_demo_login()));
drop policy if exists two_step_required on public.late_rent_notices;
create policy two_step_required on public.late_rent_notices as restrictive for all
  to authenticated using ((select public.two_step_ok())) with check ((select public.two_step_ok()));
revoke all on public.late_rent_notices from anon;
revoke truncate, trigger, references on public.late_rent_notices from authenticated;
grant select, insert, update, delete on public.late_rent_notices to authenticated, service_role;
