begin;
-- No existing record is reclassified. The missing CPF is reserved for the new flow.
alter table public.employees add column is_test boolean not null default false;
alter table public.employees alter column cpf drop not null;
alter table public.employees add constraint employees_test_identity_check check (
 (not is_test and cpf is not null) or (is_test and cpf is null and phone is null));
alter table public.entities drop constraint entities_registration_source_check;
alter table public.entities add constraint entities_registration_source_check
 check (registration_source in ('crm','site','import','test'));
alter table public.entities add constraint entities_test_identity_check check (
 registration_source<>'test' or (person_type='PF' and document is null and phone is null and whatsapp is null
 and legacy_customer_id is null and legacy_employee_id is not null));

-- Authenticated clients (including existing security-definer registration RPCs)
-- must not manufacture test records or turn them into real registrations.
create function private.protect_test_employee_identity() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.is_test and auth.uid() is not null then raise exception 'Use o cadastro de teste do gestor.' using errcode='42501';end if;
 elsif new.is_test is distinct from old.is_test or (old.is_test and (new.profile_id is distinct from old.profile_id or new.organization_id is distinct from old.organization_id)) then
  raise exception 'Identidade de teste protegida.' using errcode='42501';
 end if;
 return new;
end $$;
create trigger protect_test_employee_identity before insert or update on public.employees
 for each row execute function private.protect_test_employee_identity();
create function private.protect_test_registration_identity() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.registration_source='test' and auth.uid() is not null then raise exception 'Use o cadastro de teste do gestor.' using errcode='42501';end if;
 elsif (old.registration_source='test' or new.registration_source='test') and (
   new.registration_source is distinct from old.registration_source or new.legacy_employee_id is distinct from old.legacy_employee_id
   or new.organization_id is distinct from old.organization_id) then
  raise exception 'Cadastro de teste protegido.' using errcode='42501';
 end if;
 return new;
end $$;
create trigger protect_test_registration_identity before insert or update on public.entities
 for each row execute function private.protect_test_registration_identity();
create function private.protect_test_registration_roles() returns trigger
language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.entities where id=new.entity_id and registration_source='test') and new.role<>'employee' then
  raise exception 'Cadastro de teste aceita apenas o vinculo funcionario.' using errcode='23514';
 end if;
 return new;
end $$;
create trigger protect_test_registration_roles before insert or update on public.entity_roles
 for each row execute function private.protect_test_registration_roles();

-- Direct active manager only. Role labels are checked against the trusted
-- membership, AND normal permissions (including explicit denials and schedule).
create function private.test_employee_manager(p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select auth.uid() is not null
 and exists(select 1 from public.organization_members m join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id
  join public.profiles p on p.id=m.user_id join public.organizations o on o.id=m.organization_id
  where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active' and p.is_active and o.status='active'
  and o.organization_type='partner' and r.is_active and (m.is_owner or lower(r.name) in ('gestor','gestor do sistema')))
 and exists(select 1 from public.organization_modules where organization_id=p_org and module_key='employees' and is_enabled)
 and private.has_organization_permission(p_org,'employees.create')
 and private.has_organization_permission(p_org,'employees.edit')
 and private.has_organization_permission(p_org,'employees.toggle_active')
 and private.has_organization_permission(p_org,'roles.edit');
$$;
create function private.test_employee_role_allowed(p_org uuid,p_role uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.roles r where r.id=p_role and r.organization_id=p_org and r.is_active
  and lower(r.name) in ('recepcionista','técnico','tecnico','estoquista','funcionario','funcionário')
  and not exists(select 1 from public.organization_members m where m.organization_id=p_org and m.role_id=r.id and m.is_owner)
  and not exists(select 1 from public.role_permissions rp join public.permissions p on p.id=rp.permission_id
   where rp.role_id=r.id and (p.key in ('roles.edit','roles.manage','employees.create','employees.edit','employees.toggle_active','pbx.manage','organizations.view')
    or p.key like 'roles.%manage%' or p.key like 'organizations.%')));
$$;
create function private.test_employee_options(p_org uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select case when private.test_employee_manager(p_org) then jsonb_build_object('allowed',true,'roles',
 coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name) order by r.name)
 from public.roles r where r.organization_id=p_org and private.test_employee_role_allowed(p_org,r.id)),'[]'::jsonb))
 else '{"allowed":false,"roles":[]}'::jsonb end;
$$;
create function public.test_employee_options(p_org uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select private.test_employee_options(p_org); $$;
revoke all on function private.test_employee_manager(uuid),private.test_employee_role_allowed(uuid,uuid),private.test_employee_options(uuid),public.test_employee_options(uuid) from public,anon,authenticated;
grant execute on function private.test_employee_options(uuid),public.test_employee_options(uuid) to authenticated;

-- Called by the authenticated Edge handler only AFTER GoTrue Admin createUser.
-- All business records are created in one transaction. No direct auth.users
-- inserts, password handling, or service credentials in the browser.
create function public.finish_test_employee_v1(p_org uuid,p_actor uuid,p_user uuid,p_employee uuid,p_role uuid,p_name text,p_username text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare v_entity uuid:=gen_random_uuid(); v_email text;
begin
 if not exists(select 1 from public.organization_members m join public.roles r on r.id=m.role_id and r.organization_id=m.organization_id
  join public.profiles p on p.id=m.user_id join public.organizations o on o.id=m.organization_id
  where m.organization_id=p_org and m.user_id=p_actor and m.status='active' and p.is_active and o.status='active'
  and o.organization_type='partner' and r.is_active and (m.is_owner or lower(r.name) in ('gestor','gestor do sistema')))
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
revoke all on function public.finish_test_employee_v1(uuid,uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_test_employee_v1(uuid,uuid,uuid,uuid,uuid,text,text) to service_role;
grant execute on function private.test_employee_role_allowed(uuid,uuid) to service_role;
commit;
