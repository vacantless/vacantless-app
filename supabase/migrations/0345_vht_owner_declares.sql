-- S856c: a rental whose owner files the Toronto Vacant Home Tax declaration
-- (a client's rental the account only leases) stays out of the VHT reminders.
-- Additive only.
alter table public.properties
  add column if not exists vht_owner_declares boolean not null default false;

comment on column public.properties.vht_owner_declares is
  'S856c: true when the owner, not this account, files the Vacant Home Tax declaration; the VHT reminders skip it.';
