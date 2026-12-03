-- S857a (REVIEW-S857-TECHNICAL item 3, Noam approved 2026-12-03): the three
-- public renter functions run only through the app server, which limits submits
-- first (lib/public-submit-limit.ts). Before this, a script could call
-- /rest/v1/rpc/submit_public_lead with only a rental id and flood a landlord's
-- renter list. Additive only: no function body or argument changes.
-- Deploy the app (service-role callers) BEFORE applying this file.

-- The live ACLs (read 2026-12-03) grant PUBLIC execute on submit_public_lead and
-- submit_public_feedback, and service_role has no grant of its own, so PUBLIC is
-- revoked and service_role is granted explicitly (same pattern as 0298).
revoke execute on function public.submit_public_lead(uuid, text, text, text, date, text, uuid, integer, integer, boolean, text, jsonb, boolean, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_public_lead(uuid, text, text, text, date, text, uuid, integer, integer, boolean, text, jsonb, boolean, text, text, text) to service_role;

revoke execute on function public.join_waitlist(uuid, text, text, text, integer, integer, date, text) from public, anon, authenticated;
grant execute on function public.join_waitlist(uuid, text, text, text, integer, integer, date, text) to service_role;

revoke execute on function public.submit_public_feedback(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.submit_public_feedback(uuid, integer, text) to service_role;

-- Default grants left TRUNCATE, TRIGGER and REFERENCES with anon and
-- authenticated on most public tables (0218 and 0220 fixed two by hand).
-- Nothing in the app uses them.
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

-- Fixed search_path, same value as the other organizations guards (0298).
alter function public.organizations_guard_sales_partner() set search_path = pg_catalog, public;
