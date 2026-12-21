-- S879e (Fable plan item 7): the "did they come?" text after a viewing.
-- Off for every account until it is switched on in Every message we send.
-- One text per viewing: the sweep claims outcome_text_sent_at before sending.
alter table public.organizations
  add column if not exists outcome_text_enabled boolean not null default false;

alter table public.showings
  add column if not exists outcome_text_sent_at timestamptz;

comment on column public.organizations.outcome_text_enabled is
  'S879e: text whoever showed the unit "did they come?" about an hour after a viewing with no outcome. Off by default.';
comment on column public.showings.outcome_text_sent_at is
  'S879e: when the "did they come?" text was sent (or tried). Set once, before the send.';
