-- 0370_tool_contacts (S878d, PLAN-S878-FABLE-STRANGER-SYSTEM item 3)
-- A visitor who finishes a free form (N4, N8, N12, N1, lease) can ask for its
-- dates by email. We keep only the email, the consent proof and the dates:
-- no names, addresses, rents or arrears. Written and read only by the server
-- (service key). An unsubscribe blanks the email and keeps only its hash, so
-- the address is never written to again. Safe to run twice.
create table if not exists public.tool_contacts (
  id uuid primary key default gen_random_uuid(),
  email text,
  email_hash text not null unique check (email_hash ~ '^[0-9a-f]{64}$'),
  first_tool text not null check (first_tool in ('n4', 'n8', 'n12', 'n1', 'lease')),
  tips_consent_at timestamptz,
  consent_wording text,
  consent_page text,
  seq_step int not null default 0,
  seq_last_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.tool_reminders (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.tool_contacts(id) on delete cascade,
  tool text not null check (tool in ('n4', 'n8', 'n12', 'n1', 'lease')),
  date_a date not null,
  date_b date,
  flag boolean,
  remind_on date not null,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists tool_reminders_due_idx on public.tool_reminders (remind_on) where sent_at is null;
create index if not exists tool_reminders_contact_idx on public.tool_reminders (contact_id);

alter table public.tool_contacts enable row level security;
alter table public.tool_reminders enable row level security;
revoke all on public.tool_contacts from anon, authenticated;
revoke all on public.tool_reminders from anon, authenticated;
grant select, insert, update, delete on public.tool_contacts to service_role;
grant select, insert, update, delete on public.tool_reminders to service_role;
