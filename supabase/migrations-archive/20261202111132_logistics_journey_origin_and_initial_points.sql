set local lock_timeout='3s';
alter table public.logistics_route_plans drop constraint logistics_route_plans_stops_check;
alter table public.logistics_route_plans add constraint logistics_route_plans_stops_check check(jsonb_typeof(stops)='array' and jsonb_array_length(stops) between 0 and 30);
CREATE OR REPLACE FUNCTION public.create_logistics_journey_v2(p_org uuid, p_driver uuid, p_vehicle uuid, p_tracker uuid, p_initial numeric, p_checklist jsonb, p_departure timestamp with time zone, p_origin text, p_return boolean, p_jobs uuid[], p_origin_lat double precision, p_origin_lon double precision, p_stop_points jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s uuid; j uuid; stops jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if coalesce(cardinality(p_jobs),0)>30 or p_departure is null or (p_origin is null or length(btrim(p_origin)) not between 5 and 250) or (p_origin_lat is null)<>(p_origin_lon is null) or (p_origin_lat is not null and not(p_origin_lat between -90 and 90 and p_origin_lon between -180 and 180)) or jsonb_typeof(coalesce(p_stop_points,'{}'::jsonb))<>'object' then raise exception 'Confira a origem, horário e paradas.';end if;
 if p_tracker is null then p_tracker:=private.ensure_driver_phone_tracker(p_org,p_driver);end if;
 if exists(select 1 from public.field_tracking_units t where t.organization_id=p_org and t.id=p_tracker and t.linked_user_id is not null and not exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and e.profile_id=t.linked_user_id)) then raise exception 'Rastreador vinculado a outro funcionário.';end if;
 insert into public.logistics_shifts(organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist,start_pending,planned_start_at) values(p_org,p_driver,p_vehicle,p_tracker,p_initial,p_checklist,true,p_departure) returning id into s;
 foreach j in array coalesce(p_jobs,array[]::uuid[]) loop
  update public.logistics_jobs set status='assigned',shift_id=s where organization_id=p_org and id=j and status='requested' and shift_id is null;
  if not found then raise exception 'Uma operação já foi atribuída ou não está disponível. Atualize a lista.';end if;
  stops:=stops||jsonb_build_array(jsonb_build_object('id',j,'latitude',p_stop_points->(j::text)->'latitude','longitude',p_stop_points->(j::text)->'longitude','serviceMinutes',10));
 end loop;
 insert into public.logistics_route_plans(organization_id,shift_id,planned_departure,origin_address,origin_lat,origin_lon,return_to_origin,assumed_speed_kmh,stops) values(p_org,s,p_departure,btrim(p_origin),p_origin_lat,p_origin_lon,p_return,30,stops);
 return s;
end $function$;
revoke all on function public.create_logistics_journey_v2(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[],double precision,double precision,jsonb) from public,anon;
grant execute on function public.create_logistics_journey_v2(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[],double precision,double precision,jsonb) to authenticated;
