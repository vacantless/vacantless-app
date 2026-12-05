-- S860: one line per part of the public schema, with a count and a hash.
-- Run the same file against production (read only) and against a database
-- rebuilt from supabase/migrations: equal lines mean equal schemas for that part.
-- Function bodies are compared with comments and whitespace removed, because
-- production copies pasted through the SQL editor lost their comments.
-- Constraint and policy text prints schema names relative to the search path;
-- pin it to production's (supabase_admin's local one adds auth: CI run #4).
set search_path = "$user", public, extensions;
with parts(k, v) as (
  select 'tables (+rls flag)', c.relname || ' rls=' || c.relrowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r','p','v','m')
  union all
  select 'columns', table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '')
    from information_schema.columns where table_schema = 'public'
  union all
  select 'functions (bodies)', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' ||
         md5(regexp_replace(regexp_replace(pg_get_functiondef(p.oid), '--[^\n]*', '', 'g'), '\s+', '', 'g'))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
  union all
  select 'policies (+rules)', schemaname || '.' || tablename || '.' || policyname || ':' || permissive || ':' || cmd || ':' ||
         array_to_string(roles, ',') || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '')
    from pg_policies where schemaname in ('public', 'storage')
  union all
  select 'constraints', c.conrelid::regclass::text || ':' || c.conname || ':' || pg_get_constraintdef(c.oid)
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'
  union all
  select 'indexes', indexdef from pg_indexes where schemaname = 'public'
  union all
  select 'triggers', pg_get_triggerdef(t.oid)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and not t.tgisinternal
  union all
  select 'table grants', c.relname || ':' || r.rolname || ':' || a.privilege_type
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    join pg_roles r on r.oid = a.grantee
   where n.nspname = 'public' and c.relkind in ('r','p','v','m') and r.rolname in ('anon', 'authenticated', 'service_role')
  union all
  select 'function grants', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || coalesce(r.rolname, 'PUBLIC')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    left join pg_roles r on r.oid = a.grantee
   where n.nspname = 'public' and (r.rolname in ('anon', 'authenticated', 'service_role') or a.grantee = 0)
  union all
  select 'buckets', id || ' public=' || public from storage.buckets
)
select k as part, count(*) as n, left(md5(string_agg(v, E'\n' order by v)), 12) as hash
  from parts group by k order by k;
