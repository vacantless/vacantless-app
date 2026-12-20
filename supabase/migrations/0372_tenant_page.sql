-- 0372_tenant_page (S878i, PLAN-S878-FABLE-INDISPENSABLE item 4)
-- One page per lease for the tenant, no login: their rent, receipts, the
-- move-in checklist, how to report a repair, emergency info. The token in
-- the link is the only handle. The checklist is ticked by the tenant through
-- the server (service key, scoped to the token's lease); landlord members
-- read it through RLS. Safe to run twice.
alter table public.tenancies
  add column if not exists tenant_page_token text;
create unique index if not exists uq_tenancies_tenant_page_token
  on public.tenancies(tenant_page_token)
  where tenant_page_token is not null;

create table if not exists public.tenant_checklist (
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  item_key text not null check (item_key ~ '^[a-z_]{2,40}$'),
  done_at timestamptz not null default now(),
  primary key (tenancy_id, item_key)
);
create index if not exists tenant_checklist_org_idx on public.tenant_checklist (organization_id);

alter table public.tenant_checklist enable row level security;
drop policy if exists tenant_checklist_read on public.tenant_checklist;
create policy tenant_checklist_read on public.tenant_checklist
  for select using (organization_id in (select public.user_org_ids()));
revoke all on public.tenant_checklist from anon;
revoke all on public.tenant_checklist from authenticated;
grant select on public.tenant_checklist to authenticated;
grant select, insert, update, delete on public.tenant_checklist to service_role;
