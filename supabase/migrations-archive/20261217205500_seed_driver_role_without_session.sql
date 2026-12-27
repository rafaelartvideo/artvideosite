-- Seed the default driver role during migrations, where auth.uid() is null.
-- The request-time module helper checks membership and cannot be used here.
with created as (
 insert into public.roles(organization_id,name,description,is_active,is_system,driver_portal_only)
 select o.id,'Motorista','Acesso ao próprio painel, jornadas e localização.',true,false,true
 from public.organizations o
 join public.organization_modules om on om.organization_id=o.id and om.module_key='field_tracking' and om.is_enabled
 join public.system_modules sm on sm.key=om.module_key and sm.is_active
 where o.status='active'
 and not exists(select 1 from public.roles r where r.organization_id=o.id and lower(btrim(r.name))='motorista')
 on conflict(organization_id,name) do nothing returning id
)
insert into public.role_permissions(role_id,permission_id)
select created.id,p.id from created cross join public.permissions p
where p.key in ('tools.view','field_tracking.share')
on conflict do nothing;
