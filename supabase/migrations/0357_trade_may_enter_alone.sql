-- S864g: the landlord's written authorization for a trade to enter a unit on
-- its own (without the landlord or superintendent) when the tenant is out.
-- LTB Interpretation Guideline 19 says the landlord or superintendent should
-- attend with a hired person; many landlords instead authorize trusted trades.
-- Ticking this is that authorization; it is named in each tenant's notice of
-- entry and in the trade's visit email. Additive, default off.

alter table public.trade_contacts
  add column if not exists may_enter_alone boolean not null default false,
  add column if not exists may_enter_alone_at timestamptz;

comment on column public.trade_contacts.may_enter_alone is
  'S864g: landlord authorizes this trade, in writing, to enter a unit on its own when the tenant is out (after a valid notice of entry). Named in the tenant notice.';
