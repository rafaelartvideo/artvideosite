set local lock_timeout='5s';
create function public.register_logistics_driver_with_tracker(p_org uuid,p_employee uuid,p_mode text,p_existing uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare v_driver uuid; setup jsonb; v_tracker uuid;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if p_mode is null or p_mode not in ('none','new_traccar','existing_traccar','browser') or (p_mode='existing_traccar' and p_existing is null) then raise exception 'Escolha uma opção de rastreamento.';end if;
 if not exists(select 1 from public.employees e where e.organization_id=p_org and e.id=p_employee and e.is_active and e.profile_id is not null) then raise exception 'Funcionário ativo com acesso ao sistema é obrigatório.';end if;
 insert into public.logistics_drivers(organization_id,employee_id) values(p_org,p_employee) returning id into v_driver;
 if p_mode in ('new_traccar','existing_traccar') then
  setup:=private.setup_driver_traccar(p_org,v_driver,case when p_mode='existing_traccar' then p_existing else null end,false);
 elsif p_mode='browser' then
  v_tracker:=private.ensure_driver_phone_tracker(p_org,v_driver);
  setup:=jsonb_build_object('unit_id',v_tracker);
 end if;
 return jsonb_build_object('driver_id',v_driver,'tracker',setup);
end $$;
revoke all on function public.register_logistics_driver_with_tracker(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.register_logistics_driver_with_tracker(uuid,uuid,text,uuid) to authenticated;
