-- 0375_property_facts (S881m)
-- Property memory. One row per thing Vacantless knows about a building or a
-- unit, with where it came from and who read it. Rows read by rule from data
-- already in the account (the ad, equipment, repairs, building notes) are a
-- projection the daily sweep rewrites; a correction is made at the source.
-- Rows read by AI from text land unconfirmed until a person keeps them.
-- property_fact_reads remembers which texts were already read, so a second
-- run costs nothing. Row security as on building_notes (0354), plus the demo
-- read-only pair. Safe to run twice.
create table if not exists public.property_facts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  property_id uuid references public.properties(id) on delete cascade,
  building_key text check (building_key is null or char_length(building_key) between 1 and 300),
  subject text not null check (subject ~ '^[a-z_]{2,24}(:[a-z0-9_]{1,40})?$'),
  body text not null check (char_length(body) between 1 and 500),
  source_kind text not null check (source_kind in ('typed','listing','lease','repair_request',
    'work_order','invoice','tenant_text','trade_message','email','system')),
  read_by text not null default 'rule' check (read_by in ('rule','ai','person')),
  source_table text check (source_table is null or char_length(source_table) <= 60),
  source_id uuid,
  source_quote text check (source_quote is null or char_length(source_quote) <= 300),
  fact_key text not null check (char_length(fact_key) between 3 and 240),
  observed_on date,
  confidence smallint not null default 100 check (confidence between 0 and 100),
  audience text not null default 'landlord' check (audience in ('landlord','trade','tenant')),
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id) on delete set null,
  superseded_by uuid references public.property_facts(id) on delete set null,
  dismissed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists property_facts_key_uq
  on public.property_facts (organization_id, fact_key);
create index if not exists property_facts_org_property_idx
  on public.property_facts (organization_id, property_id)
  where dismissed_at is null and superseded_by is null;
create index if not exists property_facts_org_building_idx
  on public.property_facts (organization_id, building_key)
  where dismissed_at is null and superseded_by is null;

-- one row per text already read by AI, so a re-run costs nothing
create table if not exists public.property_fact_reads (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source_ref text not null check (char_length(source_ref) between 3 and 200),
  source_hash text not null check (char_length(source_hash) = 32),
  facts_found smallint not null default 0,
  read_at timestamptz not null default now(),
  primary key (organization_id, source_ref)
);

alter table public.property_facts enable row level security;
alter table public.property_fact_reads enable row level security;
drop policy if exists property_facts_all on public.property_facts;
create policy property_facts_all on public.property_facts for all
  using (organization_id in (select public.user_org_ids()))
  with check (organization_id in (select public.user_org_ids()));
drop policy if exists demo_read_only_write on public.property_facts;
create policy demo_read_only_write on public.property_facts as restrictive for all
  to authenticated using (true) with check (not (select public.is_demo_login()));
drop policy if exists demo_read_only_delete on public.property_facts;
create policy demo_read_only_delete on public.property_facts as restrictive for delete
  to authenticated using (not (select public.is_demo_login()));
revoke all on public.property_facts from anon;
grant select, insert, update, delete on public.property_facts to authenticated, service_role;
revoke all on public.property_fact_reads from anon, authenticated;
grant select, insert, update, delete on public.property_fact_reads to service_role;
