-- S864: make, model and serial on unit_equipment (furnaces, water heaters),
-- typed or read from a photo of the label; the owner checks them before saving.
-- Split from 0355 so scheduling and equipment can go live separately. Additive.

alter table public.unit_equipment
  add column if not exists make   text check (make   is null or char_length(make)   between 1 and 80),
  add column if not exists model  text check (model  is null or char_length(model)  between 1 and 80),
  add column if not exists serial text check (serial is null or char_length(serial) between 1 and 80);

comment on column public.unit_equipment.make is 'S864: brand on the label (e.g. GSW, Lennox). Typed or read from a label photo and confirmed by the owner.';
comment on column public.unit_equipment.model is 'S864: model number on the label.';
comment on column public.unit_equipment.serial is 'S864: serial number on the label (often encodes the build year).';
