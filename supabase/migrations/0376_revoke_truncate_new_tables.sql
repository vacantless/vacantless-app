-- 0376_revoke_truncate_new_tables (S881r)
-- 0346 took TRUNCATE, TRIGGER and REFERENCES away from anon and authenticated
-- on every table that existed then. Tables made since got them back from the
-- default grants (8 tables on 2026-12-21, S881 report B). Row security does
-- not cover TRUNCATE. This takes them away again and changes the defaults so
-- a new table never gets them. service_role is left alone on purpose (0218).
-- Safe to run twice.
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from anon, authenticated;
