begin;
-- Public installers: a catalog permission, not a paid feature or operational permission.
do $migration$
declare definition text; amended text;
begin
 select pg_get_functiondef('private.permission_required_module_keys(text)'::regprocedure) into definition;
 if position('when p_key=''applications.view''' in definition)=0 then
  amended := replace(definition, 'when p_key=''organizations.audit.view'' then array[]::text[]', 'when p_key=''applications.view'' then array[]::text[]' || chr(10) || ' when p_key=''organizations.audit.view'' then array[]::text[]');
  if amended=definition then raise exception 'Permission scope definition changed; review catalog migration'; end if;
  execute amended;
 end if;
end $migration$;
insert into public.permissions(key,label,description,module_name,sort_order) values
 ('applications.view','Acessar aplicativos','Consultar aplicativos oficiais, baixar instaladores e acessar tutoriais.','Aplicativos — Acesso',5500)
on conflict(key) do nothing;
-- Existing users who already configure/use logistics or manage printing have a reason to install apps.
-- Grant only at role level; user overrides and organization membership remain authoritative.
insert into public.role_permissions(role_id,permission_id)
select distinct rp.role_id,newp.id
from public.role_permissions rp join public.permissions oldp on oldp.id=rp.permission_id
cross join public.permissions newp
where oldp.key in ('field_tracking.view','field_tracking.share','documents.print_center.manage')
and newp.key='applications.view'
on conflict do nothing;
commit;
