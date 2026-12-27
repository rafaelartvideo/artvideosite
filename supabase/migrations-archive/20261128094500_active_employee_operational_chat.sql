begin;

-- A CRM user may legitimately have no employee record (e.g. an owner).
-- A linked employee marked inactive must never be offered as an operational candidate.
create function private.operational_employee_active(p_org uuid,p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists (
  select 1 from public.employees e
  where e.organization_id=p_org and e.profile_id=p_user and e.is_active is not true
 );
$$;
revoke all on function private.operational_employee_active(uuid,uuid) from public,anon,authenticated;

create or replace function private.internal_chat_member_permission(p_org uuid,p_user uuid,p_key text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((
 select case when a.role_key is not null then p_key=any(private.internal_chat_template_keys(p_org,a.role_key))
 when p_user=(select auth.uid()) then private.has_effective_organization_permission(p_org,p_key)
 else not exists(select 1 from public.user_permission_overrides d where d.organization_id=p_org and d.user_id=p_user and d.permission_id=perm.id and not d.is_allowed)
 and (exists(select 1 from public.role_permissions rp where rp.role_id=m.role_id and rp.permission_id=perm.id)
 or exists(select 1 from public.user_permission_overrides g where g.organization_id=p_org and g.user_id=p_user and g.permission_id=perm.id and g.is_allowed)) end
 from public.organization_members m
 join public.profiles profile on profile.id=m.user_id and profile.is_active
 join public.organizations o on o.id=m.organization_id and o.status='active'
 join public.permissions perm on perm.key=p_key and perm.key like 'internal_chat.%'
 left join private.internal_chat_role_assignments a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=p_org and m.user_id=p_user and m.status='active'
 and private.operational_employee_active(p_org,p_user)
 ),false);
$$;

create or replace function private.internal_chat_role_admin_data(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not private.internal_chat_role_admin(p_org,false) then raise exception 'Sem permissão' using errcode='42501';end if;
 return jsonb_build_object('operator',private.internal_chat_template_keys(p_org,'operator'),'manager',private.internal_chat_template_keys(p_org,'manager'),
 'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',m.user_id,'full_name',coalesce(nullif(p.full_name,''),'Funcionário'),'crm_role',r.name,'chat_role',a.role_key) order by p.full_name,m.user_id)
 from public.organization_members m join public.profiles p on p.id=m.user_id and p.is_active
 left join public.roles r on r.id=m.role_id and r.organization_id=p_org
 left join private.internal_chat_role_assignments a on a.organization_id=m.organization_id and a.user_id=m.user_id
 where m.organization_id=p_org and m.status='active' and private.operational_employee_active(p_org,m.user_id)),'[]'::jsonb));
end;
$$;

create or replace function private.internal_chat_assign_role(p_org uuid,p_user uuid,p_role text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not private.internal_chat_role_admin(p_org,true) then raise exception 'Sem permissão' using errcode='42501';end if;
 if not exists(select 1 from public.organization_members m join public.profiles p on p.id=m.user_id and p.is_active where m.organization_id=p_org and m.user_id=p_user and m.status='active' and private.operational_employee_active(p_org,p_user)) then raise exception 'Funcionário indisponível' using errcode='42501';end if;
 if p_role is null then
  delete from private.internal_chat_role_assignments where organization_id=p_org and user_id=p_user;
 elsif p_role in ('operator','manager') then
  insert into private.internal_chat_role_assignments(organization_id,user_id,role_key) values(p_org,p_user,p_role)
  on conflict(organization_id,user_id) do update set role_key=excluded.role_key;
 else raise exception 'Perfil inválido' using errcode='22023';end if;
 perform realtime.send(jsonb_build_object('chat_permissions',true),'changed','internal-chat:'||p_org::text||':'||p_user::text,true);
end;
$$;

-- Keep existing participants and message history; validate every new recipient.
create or replace function private.internal_chat_group_save(p_org uuid,p_group uuid,p_name text,p_members uuid[])
returns uuid language plpgsql security definer set search_path='' as $$
declare v_group uuid:=p_group; v_uid uuid:=(select auth.uid()); v_owner uuid; v_members uuid[]; v_peer uuid; v_previous uuid[]:='{}';
begin
 if not private.internal_chat_allowed(p_org,'internal_chat.use') then raise exception 'Sem acesso' using errcode='42501'; end if;
 if char_length(btrim(coalesce(p_name,''))) not between 1 and 100 or cardinality(coalesce(p_members,'{}'))>50 then
   raise exception 'Nome ou quantidade de participantes inválidos' using errcode='22023';
 end if;
 if v_group is null then
   if not private.internal_chat_allowed(p_org,'internal_chat.groups.create') then raise exception 'Sem permissão para criar grupos' using errcode='42501'; end if;
   v_owner:=v_uid;
 else
   if not private.internal_chat_group_member(p_org,v_group) then raise exception 'Sem acesso ao grupo' using errcode='42501'; end if;
   select g.created_by into v_owner from public.internal_chat_groups g where g.organization_id=p_org and g.id=v_group for update;
   if v_owner is distinct from v_uid and not private.internal_chat_allowed(p_org,'internal_chat.groups.manage') then raise exception 'Sem permissão para gerenciar grupos' using errcode='42501'; end if;
   select coalesce(array_agg(m.user_id),'{}') into v_previous from public.internal_chat_group_members m where m.group_id=v_group;
 end if;
 select array_agg(distinct item) into v_members from unnest(array_append(array_append(coalesce(p_members,'{}'),v_owner),v_uid)) item;
 if cardinality(v_members) not between 2 and 50 or exists (
   select 1 from unnest(v_members) item where item is null or (
    not (item=any(v_previous)) and item<>v_uid and
    not private.internal_chat_recipient_active(p_org,item)
   )
 ) then raise exception 'Selecione entre 2 e 50 funcionários ativos' using errcode='22023'; end if;
 if v_group is null then
   insert into public.internal_chat_groups(organization_id,name,created_by) values(p_org,btrim(p_name),v_uid) returning id into v_group;
 else
   update public.internal_chat_groups set name=btrim(p_name) where id=v_group and organization_id=p_org;
   delete from public.internal_chat_group_members where group_id=v_group and not(user_id=any(v_members));
 end if;
 insert into public.internal_chat_group_members(organization_id,group_id,user_id)
 select p_org,v_group,item from unnest(v_members) item on conflict(group_id,user_id) do nothing;
 for v_peer in select distinct item from unnest(v_previous||v_members) item loop
   perform realtime.send(jsonb_build_object('group_id',v_group),'changed','internal-chat:'||p_org::text||':'||v_peer::text,true);
 end loop;
 return v_group;
end;
$$;

commit;
