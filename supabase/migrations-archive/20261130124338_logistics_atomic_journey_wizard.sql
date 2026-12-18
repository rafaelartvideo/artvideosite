create function public.create_logistics_journey(p_org uuid,p_driver uuid,p_vehicle uuid,p_tracker uuid,p_initial numeric,p_checklist jsonb,p_departure timestamptz,p_origin text,p_return boolean,p_jobs uuid[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare s uuid; j uuid; stops jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if coalesce(cardinality(p_jobs),0)>30 or p_departure is null or (coalesce(cardinality(p_jobs),0)>0 and (p_origin is null or length(btrim(p_origin)) not between 5 and 250)) then raise exception 'Confira a origem, horário e paradas.';end if;
 insert into public.logistics_shifts(organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist) values(p_org,p_driver,p_vehicle,p_tracker,p_initial,p_checklist) returning id into s;
 foreach j in array coalesce(p_jobs,array[]::uuid[]) loop
  update public.logistics_jobs set status='assigned',shift_id=s where organization_id=p_org and id=j and status='requested' and shift_id is null;
  if not found then raise exception 'Uma operação já foi atribuída ou não está disponível. Atualize a lista.';end if;
  stops:=stops||jsonb_build_array(jsonb_build_object('id',j,'latitude',null,'longitude',null,'serviceMinutes',10));
 end loop;
 if jsonb_array_length(stops)>0 then
  insert into public.logistics_route_plans(organization_id,shift_id,planned_departure,origin_address,return_to_origin,assumed_speed_kmh,stops) values(p_org,s,p_departure,btrim(p_origin),p_return,30,stops);
 end if;
 return s;
end $$;
revoke all on function public.create_logistics_journey(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[]) from public,anon,authenticated;
grant execute on function public.create_logistics_journey(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[]) to authenticated;
