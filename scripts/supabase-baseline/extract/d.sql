set search_path = '';
with ours as (select oid, nspname from pg_namespace where nspname in ('public','private','internal_api','finance_reporting_private','maintenance_private'))
select json_build_object(
'rel',(select json_agg(s order by k) from (select n.nspname||'.'||c.relname k,
   format('revoke all on %s %I.%I from public, anon, authenticated, service_role;', case when c.relkind='S' then 'sequence' else 'table' end, n.nspname, c.relname)
   || coalesce((select string_agg(format(' grant %s on %s %I.%I to %s%s;', y.privs, case when c.relkind='S' then 'sequence' else 'table' end, n.nspname, c.relname, case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, case when y.g then ' with grant option' else '' end), '' order by case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, y.g)
      from (select x.grantee, x.is_grantable g, string_agg(lower(x.privilege_type), ', ' order by x.privilege_type) privs from aclexplode(coalesce(c.relacl, acldefault(case when c.relkind='S' then 's' else 'r' end::"char", c.relowner))) x where x.grantee<>c.relowner group by 1,2) y), '') s
   from pg_class c join ours n on n.oid=c.relnamespace where c.relkind in ('r','v','S')) z),
'col',(select json_agg(s order by s) from (select format('grant %s on table %I.%I to %s%s;', y.privs, n.nspname, c.relname, case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, case when y.g then ' with grant option' else '' end) s
   from pg_attribute a join pg_class c on c.oid=a.attrelid join ours n on n.oid=c.relnamespace
   cross join lateral (select x.grantee, x.is_grantable g, string_agg(lower(x.privilege_type)||' ('||quote_ident(a.attname)||')', ', ' order by x.privilege_type) privs from aclexplode(a.attacl) x group by 1,2) y
   where a.attacl is not null and a.attnum>0 and not a.attisdropped) z),
'fn',(select json_agg(s order by k) from (select p.oid k,
   format('revoke all on %s %I.%I(%s) from public, anon, authenticated, service_role;', case p.prokind when 'p' then 'procedure' else 'function' end, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid))
   || coalesce((select string_agg(format(' grant %s on %s %I.%I(%s) to %s%s;', y.privs, case p.prokind when 'p' then 'procedure' else 'function' end, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, case when y.g then ' with grant option' else '' end), '' order by case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, y.g)
      from (select x.grantee, x.is_grantable g, string_agg(lower(x.privilege_type), ', ' order by x.privilege_type) privs from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee<>p.proowner group by 1,2) y), '') s
   from pg_proc p join ours n on n.oid=p.pronamespace) z),
'schema',(select json_agg(s order by s) from (select format('revoke all on schema %I from public, anon, authenticated, service_role;', n.nspname)
   || coalesce((select string_agg(format(' grant %s on schema %I to %s%s;', y.privs, n.nspname, case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, case when y.g then ' with grant option' else '' end), '' order by case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end)
      from (select x.grantee, x.is_grantable g, string_agg(lower(x.privilege_type), ', ' order by x.privilege_type) privs from aclexplode(coalesce(ns.nspacl, acldefault('n', ns.nspowner))) x where x.grantee<>ns.nspowner group by 1,2) y), '') s
   from ours n join pg_namespace ns on ns.oid=n.oid where n.nspname<>'public') z),
'defacl',(select json_agg(s order by s) from (select format('alter default privileges for role %I in schema %I revoke all on %s from public, anon, authenticated, service_role;', pg_get_userbyid(da.defaclrole), n.nspname, ot)
   || coalesce((select string_agg(format(' alter default privileges for role %I in schema %I grant %s on %s to %s%s;', pg_get_userbyid(da.defaclrole), n.nspname, y.privs, ot, case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end, case when y.g then ' with grant option' else '' end), '' order by case when y.grantee=0 then 'public' else quote_ident(pg_get_userbyid(y.grantee)) end)
      from (select x.grantee, x.is_grantable g, string_agg(lower(x.privilege_type), ', ' order by x.privilege_type) privs from aclexplode(da.defaclacl) x where x.grantee<>da.defaclrole group by 1,2) y), '') s
   from pg_default_acl da join ours n on n.oid=da.defaclnamespace
   cross join lateral (select case da.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' when 'T' then 'types' when 'n' then 'schemas' end ot) o
   where pg_get_userbyid(da.defaclrole)='postgres') z)
) as r
