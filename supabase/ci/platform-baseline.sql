-- S860: what production has that no migration creates.
--
-- A fresh Supabase project differs from production in two ways that the
-- migration folder does not cover. This file brings a fresh local database to
-- production's starting point, BEFORE supabase/migrations are applied. It is
-- used by .github/workflows/db.yml and would be needed in any from-zero rebuild.
-- Run as postgres, as production's own objects are (supabase_admin cannot:
-- Supabase refuses an admin-owned event trigger on a postgres-owned function).
-- Read from production 2026-12-04.
--
-- 1. Default privileges. In production, tables that postgres creates in public
--    give anon, authenticated and service_role only TRUNCATE, REFERENCES,
--    TRIGGER and MAINTAIN; read and write rights come only from explicit GRANTs
--    in the migrations. New functions are executable by postgres only (not by
--    PUBLIC). A stock Supabase project grants ALL instead, which would leave
--    the public key with table rights on about 108 tables after a rebuild.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant truncate, references, trigger, maintain on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from public, anon, authenticated, service_role;

-- 2. The dashboard's "turn on row security for new tables" event trigger.
--    Production has it (owner postgres); migration 0298 revokes it from the
--    public roles, so the rebuild fails without it. Body copied verbatim.
--    Function and event trigger are both owned by postgres, as in production.
drop event trigger if exists ensure_rls;
CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;
revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;

create event trigger ensure_rls on ddl_command_end
  when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
  execute function public.rls_auto_enable();
