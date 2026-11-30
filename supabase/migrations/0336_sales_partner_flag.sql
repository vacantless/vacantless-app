-- S850a: mark an account as a Vacantless sales partner (Odette first, 2026-11-30).
-- A landlord who signs up through a partner's referral link earns the partner a
-- commission instead of the CA$79 referral credit (Noam, 2026-11-30): with the
-- credit, the landlord's second month would clear at $0 and halve the partner's
-- 2-month bonus. lib/referral-credit.ts skips the credit when the referrer has
-- this flag. Only Vacantless sets it (service role or SQL), never the landlord.
-- Additive only.

alter table public.organizations
  add column if not exists sales_partner boolean not null default false;

comment on column public.organizations.sales_partner is
  'Vacantless sales partner (commission). Referrals from this account earn commission, not the referral credit. Set by Vacantless only.';

create or replace function public.organizations_guard_sales_partner()
returns trigger
language plpgsql
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.sales_partner then
      raise exception 'sales partner can only be set by Vacantless' using errcode = '42501';
    end if;
  elsif new.sales_partner is distinct from old.sales_partner then
    raise exception 'sales partner can only be set by Vacantless' using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace trigger organizations_guard_sales_partner
  before insert or update on public.organizations
  for each row execute function public.organizations_guard_sales_partner();
