-- S865: phase 2 item 1 of REVIEW-S864-SCHEDULING-ENGINE (heads-up relay).
-- On the visit day the landlord, or the trade on its job link, presses "on the
-- way"; units that asked for a heads-up get a text (or an email when no phone
-- can be texted). Each send is logged in entry_notices as kind 'heads_up'
-- (valid_notice false: a courtesy, never a notice of entry), method 'text',
-- 'email' or 'none' (nothing on file). reason holds who pressed it.
-- Additive: widens two check constraints only.

alter table public.entry_notices drop constraint if exists entry_notices_kind_check;
alter table public.entry_notices
  add constraint entry_notices_kind_check
  check (kind in ('notice', 'info', 'update', 'cancel', 'move_ask', 'heads_up'));

alter table public.entry_notices drop constraint if exists entry_notices_method_check;
alter table public.entry_notices
  add constraint entry_notices_method_check
  check (method in ('email', 'print', 'text', 'none'));
