set search_path = '';
with ours as (select oid from pg_namespace where nspname in ('public','private','internal_api','finance_reporting_private','maintenance_private')),
f as (select p.oid, row_number() over (order by p.oid) rn from pg_proc p where p.pronamespace in (select oid from ours))
select json_agg(json_build_object('sig', p.pronamespace::regnamespace::text||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
  'rel', exists (select 1 from unnest(array_append(coalesce(p.proallargtypes, p.proargtypes::oid[]), p.prorettype)) t(oid) join pg_type ty on ty.oid=t.oid left join pg_type el on el.oid=ty.typelem where ty.typrelid<>0 or coalesce(el.typrelid,0)<>0),
  'ddl', pg_get_functiondef(p.oid)) order by p.oid) as r
from f join pg_proc p on p.oid=f.oid where f.rn > __LO__ and f.rn <= __HI__
