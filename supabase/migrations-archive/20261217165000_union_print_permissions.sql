begin;
-- Two independent permissions. Keep documents.print for existing OS and inventory document shortcuts.
insert into public.permissions(key,label,description,module_name,sort_order) values
 ('documents.print_center.manage','Central de impressão','Acessar e administrar a Central em Ferramentas: modelos, histórico, perfis, servidores e calibração.','Ferramentas — Impressão',5010),
 ('documents.quick_print.use','Impressão rápida','Abrir o atalho de impressão do cabeçalho e imprimir etiquetas sem administrar a Central.','Ferramentas — Impressão',5011)
on conflict(key) do nothing;

-- Preserve operational access for roles which already printed; reserve administration for manager roles.
insert into public.role_permissions(role_id,permission_id)
select distinct rp.role_id,newp.id from public.role_permissions rp
join public.permissions oldp on oldp.id=rp.permission_id and oldp.key='documents.print'
join public.roles r on r.id=rp.role_id
cross join public.permissions newp
where newp.key='documents.quick_print.use' or (newp.key='documents.print_center.manage' and lower(trim(r.name)) in ('gestor','gestor do sistema'))
on conflict do nothing;

create function private.can_use_union_print(p_org uuid) returns boolean
language sql stable security invoker set search_path='' as $$
 select private.can_manage_own_operation_config(p_org,'documents','documents.print') or private.can_manage_own_operation_config(p_org,'documents','documents.quick_print.use') or private.can_manage_own_operation_config(p_org,'documents','documents.print_center.manage')
$$;
revoke all on function private.can_use_union_print(uuid) from public,anon;
grant execute on function private.can_use_union_print(uuid) to authenticated;

alter policy union_label_templates_read on public.union_label_templates using (private.can_use_union_print(organization_id));
alter policy union_label_templates_create on public.union_label_templates with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));
alter policy union_label_templates_update on public.union_label_templates using (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage')) with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));
alter policy union_printer_profiles_read on public.union_printer_profiles using (private.can_use_union_print(organization_id));
alter policy union_printer_profiles_create on public.union_printer_profiles with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));
alter policy union_printer_profiles_update on public.union_printer_profiles using (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage')) with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));
alter policy union_print_jobs_read on public.union_print_jobs using (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage') or (user_id=(select auth.uid()) and private.can_use_union_print(organization_id)));
alter policy union_print_jobs_create on public.union_print_jobs with check (user_id=(select auth.uid()) and private.can_use_union_print(organization_id));
alter policy print_server_read on public.union_print_servers using (private.can_use_union_print(organization_id));
alter policy print_server_create on public.union_print_servers with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));
alter policy print_server_update on public.union_print_servers using (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage')) with check (private.can_manage_own_operation_config(organization_id,'documents','documents.print_center.manage'));

create or replace function public.queue_union_print_dispatch(p_organization_id uuid,p_server_id uuid,p_printer text,p_width_mm numeric,p_height_mm numeric,p_pages jsonb,p_request_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; s public.union_print_servers%rowtype;
begin
 if auth.uid() is null or not private.can_use_union_print(p_organization_id) then raise exception 'Print permission required';end if;
 select * into s from public.union_print_servers x where x.id=p_server_id and x.organization_id=p_organization_id and x.enabled for share;
 if not found or not (s.printers ? p_printer) then raise exception 'Printer unavailable';end if;
 if s.last_seen_at is null or s.last_seen_at<clock_timestamp()-interval '7 minutes' then raise exception 'Print server offline';end if;
 if p_request_id is null or not exists(select 1 from public.union_print_jobs h where h.dispatch_id=p_request_id and h.organization_id=p_organization_id and h.user_id=auth.uid()) or jsonb_typeof(p_pages) is distinct from 'array' or jsonb_array_length(p_pages) not between 1 and 30 or octet_length(p_pages::text)>2097152 or exists(select 1 from jsonb_array_elements(p_pages) x where jsonb_typeof(x)<>'string' or (x#>>'{}') !~ '^[A-Za-z0-9+/=]+$') then raise exception 'Invalid print payload';end if;
 -- serialize submissions for quota and prevent unbounded backlog
 perform pg_advisory_xact_lock(hashtextextended(p_server_id::text,0));
 select d.id into v_id from private.union_print_dispatch d where d.id=p_request_id and d.organization_id=p_organization_id and d.user_id=auth.uid() and d.server_id=p_server_id;
 if v_id is not null then return v_id;end if;
 if (select count(*) from private.union_print_dispatch d where d.server_id=p_server_id and d.status in ('pending','processing'))>=30 then raise exception 'Print queue full';end if;
 insert into private.union_print_dispatch(id,organization_id,server_id,user_id,printer,width_mm,height_mm,pages) values(p_request_id,p_organization_id,p_server_id,auth.uid(),p_printer,p_width_mm,p_height_mm,p_pages) returning id into v_id;
 begin perform realtime.send('{}'::jsonb,'wake','union-print-crm:'||p_server_id::text,true);exception when others then raise warning 'Print wake unavailable; durable job retained';end;
 return v_id;
end;$$;
create or replace function public.get_union_print_dispatch_status(p_organization_id uuid,p_job_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select d.status from private.union_print_dispatch d where d.id=p_job_id and d.organization_id=p_organization_id and auth.uid() is not null and private.can_use_union_print(p_organization_id) and (d.user_id=auth.uid() or private.can_manage_own_operation_config(p_organization_id,'documents','documents.print_center.manage'))
$$;
create or replace function public.issue_union_print_pairing(p_organization_id uuid,p_server_id uuid default null,p_name text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid; code text:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''); invalid_hash text:=encode(sha256(convert_to(gen_random_uuid()::text||gen_random_uuid()::text,'UTF8')),'hex'); expires timestamptz:=clock_timestamp()+interval '15 minutes';
begin
 if auth.uid() is null or not private.can_manage_own_operation_config(p_organization_id,'documents','documents.print_center.manage') then raise exception 'Print permission required';end if;
 if p_server_id is null then
  if coalesce(char_length(btrim(p_name)),0) not between 1 and 100 then raise exception 'Cannot create server';end if;
  insert into public.union_print_servers(organization_id,name,token_hash) values(p_organization_id,btrim(p_name),invalid_hash) returning id into sid;
 else
  update public.union_print_servers set token_hash=invalid_hash where id=p_server_id and organization_id=p_organization_id and enabled returning id into sid;
  if sid is null then raise exception 'Server unavailable';end if;
 end if;
 insert into private.union_print_pairings(server_id,code_hash,expires_at) values(sid,encode(sha256(convert_to(code,'UTF8')),'hex'),expires)
 on conflict(server_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at,reservation=null;
 return jsonb_build_object('server_id',sid,'code',code,'expires_at',expires);
end $$;
notify pgrst,'reload schema';
commit;
