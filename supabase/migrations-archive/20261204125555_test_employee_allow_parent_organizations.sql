-- Support the Artvideo parent organization without admitting the platform operator.
create or replace function private.test_employee_manager(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null
 and exists(select 1 from public.organization_members m join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id
  join public.profiles p on p.id=m.user_id join public.organizations o on o.id=m.organization_id
  where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active' and p.is_active and o.status='active'
  and o.organization_type in ('parent','partner') and o.id is distinct from public.platform_operator_organization_id() and coalesce(o.settings->>'is_platform_operator','false') <> 'true' and r.is_active and (m.is_owner or lower(r.name) in ('gestor','gestor do sistema')))
 and exists(select 1 from public.organization_modules where organization_id=p_org and module_key='employees' and is_enabled)
 and private.has_organization_permission(p_org,'employees.create')
 and private.has_organization_permission(p_org,'employees.edit')
 and private.has_organization_permission(p_org,'employees.toggle_active')
 and private.has_organization_permission(p_org,'roles.edit');
$$;

create or replace function public.finish_test_employee_v1(p_org uuid,p_actor uuid,p_user uuid,p_employee uuid,p_role uuid,p_name text,p_username text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_entity uuid:=gen_random_uuid(); v_email text;
begin
 if not exists(select 1 from public.organization_members m join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id
  join public.profiles p on p.id=m.user_id join public.organizations o on o.id=m.organization_id
  where m.organization_id=p_org and m.user_id=p_actor and m.status='active' and p.is_active and o.status='active'
  and o.organization_type in ('parent','partner') and o.id is distinct from public.platform_operator_organization_id() and coalesce(o.settings->>'is_platform_operator','false') <> 'true' and r.is_active and (m.is_owner or lower(r.name) in ('gestor','gestor do sistema')))
  or not private.test_employee_role_allowed(p_org,p_role) then raise exception 'Gestor ou perfil invalido.' using errcode='42501';end if;
 if p_name is null or char_length(btrim(p_name)) not between 3 and 80 or p_username is null or p_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$'
 then raise exception 'Dados de teste invalidos.' using errcode='23514';end if;
 v_email:='employee-'||p_employee::text||'@auth.unionworld.app';
 if not exists(select 1 from public.profiles where id=p_user and email=v_email) or
 exists(select 1 from public.organization_members where user_id=p_user) or exists(select 1 from public.employees where profile_id=p_user)
 then raise exception 'Conta nova de teste nao confirmada.' using errcode='23514';end if;
 update public.profiles set username=p_username,full_name=btrim(p_name),email=v_email,phone=null,role_id=p_role,is_active=true where id=p_user;
 insert into public.organization_members(organization_id,user_id,role_id,status,is_owner,joined_at,created_by)
 values(p_org,p_user,p_role,'active',false,now(),p_actor);
 insert into public.employees(id,organization_id,profile_id,full_name,cpf,phone,function_name,role_id,is_active,is_test)
 select p_employee,p_org,p_user,btrim(p_name),null,null,r.name,p_role,true,true from public.roles r where id=p_role;
 insert into public.entities(id,organization_id,person_type,name,document,phone,whatsapp,is_active,legacy_employee_id,registration_source,created_by)
 values(v_entity,p_org,'PF',btrim(p_name),null,null,null,true,p_employee,'test',p_actor);
 insert into public.entity_roles(entity_id,role,is_active) values(v_entity,'employee',true);
 insert into public.entity_employee_details(entity_id,job_title,profile_id,role_id)
 select v_entity,r.name,p_user,p_role from public.roles r where id=p_role;
 return v_entity;
end $$;
