-- 0348_funnel_tool_pages (S858b)
-- The free Board form pages (N4, N8, N12, N1, Standard Lease) and their
-- downloads are counted in funnel_visits like the homepage: one row per
-- browser, per page, per day. Only the allowed page names widen.
-- Safe to run twice.
alter table public.funnel_visits drop constraint if exists funnel_visits_page_check;
alter table public.funnel_visits add constraint funnel_visits_page_check check (page in (
  'home', 'signup',
  'tool_n4', 'tool_n8', 'tool_n12', 'tool_n1', 'tool_lease',
  'dl_n4', 'dl_n8', 'dl_n12', 'dl_n1', 'dl_lease'
));
