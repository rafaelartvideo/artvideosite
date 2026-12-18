set search_path = '';
with ours as (select oid from pg_namespace where nspname in ('public','private','internal_api','finance_reporting_private','maintenance_private'))
select json_agg(json_build_object('k', format('%I.%I', n.nspname, c.relname),
  'ddl', format('create view %I.%I%s as %s', n.nspname, c.relname, case when c.reloptions is null then '' else ' with ('||array_to_string(c.reloptions, ', ')||')' end, rtrim(pg_get_viewdef(c.oid), ';'))||';',
  'deps', (select json_agg(distinct format('%I.%I', rn.nspname, rc.relname)) from pg_rewrite r join pg_depend d on d.classid='pg_rewrite'::regclass and d.objid=r.oid join pg_class rc on rc.oid=d.refobjid join pg_namespace rn on rn.oid=rc.relnamespace where r.ev_class=c.oid and rc.relkind='v' and rc.oid<>c.oid)) order by 1) as r
from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='v' and n.oid in (select oid from ours)
