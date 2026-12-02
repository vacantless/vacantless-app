-- S856b: Toronto Vacant Home Tax on each rental (lib/vacant-home-tax.ts).
-- The two numbers the City's declaration asks for, and the last occupancy year
-- the owner declared, so the VHT reminders skip rentals already done.
-- Additive only.
alter table public.properties
  add column if not exists vht_roll_number text,
  add column if not exists vht_customer_number text,
  add column if not exists vht_declared_year integer,
  add column if not exists vht_declared_on date;

comment on column public.properties.vht_roll_number is
  'S856b: Toronto assessment roll number (digits) for the Vacant Home Tax declaration.';
comment on column public.properties.vht_customer_number is
  'S856b: Toronto property tax customer number (digits) for the Vacant Home Tax declaration.';
comment on column public.properties.vht_declared_year is
  'S856b: last occupancy year the owner says they declared for Vacant Home Tax.';
comment on column public.properties.vht_declared_on is
  'S856b: the date the owner pressed "I declared" in Vacantless.';
