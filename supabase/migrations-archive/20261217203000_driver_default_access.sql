begin;
-- Stable portal restriction is returned by the existing auth bootstrap role JSON.
alter table public.roles add column if not exists driver_portal_only boolean not null default false;
-- Provision a least-privilege role only for authorized driver onboarding.
create or replace function private.ensure_motorista_role(p_org uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare rid uuid; created_id uuid;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view')
  or not private.can_access_field_tracking(p_org,'field_tracking.manage')
  or not private.has_effective_organization_permission(p_org,'employees.create') then
  raise exception 'Sem permissão para cadastrar acesso de motorista.' using errcode='42501';
 end if;
 select id into rid from public.roles where organization_id=p_org and lower(btrim(name))='motorista' and is_active order by id limit 1;
 if rid is null then
  if exists(select 1 from public.roles where organization_id=p_org and lower(btrim(name))='motorista') then
   raise exception 'A função Motorista está inativa. Reative-a em Funções e Permissões.';
  end if;
  insert into public.roles(organization_id,name,description,is_active,is_system,driver_portal_only)
  values(p_org,'Motorista','Acesso ao próprio painel, jornadas e localização.',true,false,true)
  on conflict(organization_id,name) do nothing returning id into created_id;
  select id into rid from public.roles where organization_id=p_org and lower(btrim(name))='motorista' and is_active order by id limit 1;
  if created_id is not null then
   insert into public.role_permissions(role_id,permission_id)
   select created_id,p.id from public.permissions p where p.key in ('tools.view','field_tracking.share')
   on conflict do nothing;
  end if;
 end if;
 if rid is null or (select count(distinct p.key) from public.role_permissions rp join public.permissions p on p.id=rp.permission_id where rp.role_id=rid and p.key in ('tools.view','field_tracking.share'))<>2 then
  raise exception 'Configure Acessar Ferramentas e Compartilhar própria localização na função Motorista.';
 end if;
 return rid;
end;$$;
revoke all on function private.ensure_motorista_role(uuid) from public,anon,authenticated,service_role;
grant execute on function private.ensure_motorista_role(uuid) to authenticated;
create or replace function public.ensure_motorista_role(p_org uuid) returns uuid
language sql security invoker set search_path='' as $$select private.ensure_motorista_role(p_org)$$;
revoke all on function public.ensure_motorista_role(uuid) from public,anon,authenticated,service_role;
grant execute on function public.ensure_motorista_role(uuid) to authenticated;

-- Existing employees retain their role; add only missing driver permissions if
-- the manager is authorized to grant individual permissions. Explicit denies
-- are never overridden. Registration and tracker creation remain atomic.
create or replace function private.ensure_registered_driver_access() returns trigger
language plpgsql security definer set search_path='' as $$
declare uid uuid; rid uuid; p record;
begin
 if not new.is_active then return new;end if;
 if tg_op='UPDATE' and old.is_active and new.employee_id=old.employee_id then return new;end if;
 if auth.uid() is null or not private.can_access_field_tracking(new.organization_id,'field_tracking.view')
  or not private.can_access_field_tracking(new.organization_id,'field_tracking.manage') then
  raise exception 'Sem permissão para cadastrar motorista.' using errcode='42501';
 end if;
 select e.profile_id,m.role_id into uid,rid from public.employees e
 join public.organization_members m on m.organization_id=e.organization_id and m.user_id=e.profile_id and m.status='active'
 where e.organization_id=new.organization_id and e.id=new.employee_id and e.is_active;
 if uid is null then raise exception 'O motorista precisa de acesso ativo à empresa.';end if;
 for p in select id,key from public.permissions where key in ('tools.view','field_tracking.share') loop
  if exists(select 1 from public.user_permission_overrides u where u.organization_id=new.organization_id and u.user_id=uid and u.permission_id=p.id and not u.is_allowed) then
   raise exception 'Existe uma permissão de motorista explicitamente negada. Revise os acessos individuais antes de cadastrar.';
  end if;
  if not exists(select 1 from public.role_permissions rp where rp.role_id=rid and rp.permission_id=p.id)
   and not exists(select 1 from public.user_permission_overrides u where u.organization_id=new.organization_id and u.user_id=uid and u.permission_id=p.id and u.is_allowed) then
   if not private.has_effective_organization_permission(new.organization_id,'roles.permissions.manage') or not private.permission_belongs_to_organization(new.organization_id,p.key) then
    raise exception 'Solicite à gestão de permissões os acessos de Motorista antes de cadastrar.' using errcode='42501';
   end if;
   insert into public.user_permission_overrides(organization_id,user_id,permission_id,created_by,is_allowed)
   values(new.organization_id,uid,p.id,auth.uid(),true) on conflict do nothing;
  end if;
 end loop;
 return new;
end;$$;
revoke all on function private.ensure_registered_driver_access() from public,anon,authenticated,service_role;
create trigger logistics_driver_access_bootstrap before insert or update of is_active,employee_id on public.logistics_drivers for each row execute function private.ensure_registered_driver_access();
-- Make the default role visible immediately in organizations with logistics enabled.
-- Never replace a role or existing permission set.
with created as (
 insert into public.roles(organization_id,name,description,is_active,is_system,driver_portal_only)
 select o.id,'Motorista','Acesso ao próprio painel, jornadas e localização.',true,false,true
 from public.organizations o where o.status='active'
  and private.is_organization_module_enabled(o.id,'field_tracking')
  and not exists(select 1 from public.roles r where r.organization_id=o.id and lower(btrim(r.name))='motorista')
 on conflict(organization_id,name) do nothing returning id
)
insert into public.role_permissions(role_id,permission_id)
select created.id,p.id from created cross join public.permissions p
where p.key in ('tools.view','field_tracking.share')
on conflict do nothing;

update public.roles set driver_portal_only=true where lower(btrim(name))='motorista' and not driver_portal_only;
notify pgrst,'reload schema';
commit;
