-- 0368_funnel_signup_submit (S878b)
-- PLAN-S878-FABLE-STRANGER-SYSTEM build 1: count the press of "Create login"
-- (email or Google) between "Opened the sign-up page" and "Made an account",
-- so an ad test can be judged. Same table, same rules: one row per browser,
-- per page, per day, no names or emails. Only the allowed page names widen.
-- Safe to run twice.
alter table public.funnel_visits drop constraint if exists funnel_visits_page_check;
alter table public.funnel_visits add constraint funnel_visits_page_check check (page in (
  'home', 'signup', 'signup_submit',
  'tool_n4', 'tool_n8', 'tool_n12', 'tool_n1', 'tool_lease',
  'dl_n4', 'dl_n8', 'dl_n12', 'dl_n1', 'dl_lease'
));
