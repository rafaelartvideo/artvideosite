set local lock_timeout='5s';
create function private.ensure_driver_phone_tracker(p_org uuid,p_driver uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare uid uuid; label text; tracker uuid;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 select e.profile_id,e.full_name into uid,label from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and d.is_active and e.is_active;
 if uid is null then raise exception 'O motorista precisa ter acesso ao sistema.';end if;
 insert into public.field_tracking_units(organization_id,unit_type,name,linked_user_id,tracking_provider,created_by)
 values(p_org,'technician',coalesce(nullif(label,''),'Motorista'),uid,'native',auth.uid())
 on conflict(organization_id,linked_user_id) where unit_type='technician' and linked_user_id is not null do nothing;
 select t.id into tracker from public.field_tracking_units t where t.organization_id=p_org and t.linked_user_id=uid and t.unit_type='technician' and t.tracking_provider='native' and t.is_active;
 if tracker is null then raise exception 'Rastreador do motorista indisponível.';end if;
 return tracker;
end $$;
revoke all on function private.ensure_driver_phone_tracker(uuid,uuid) from public,anon,authenticated;
grant execute on function private.ensure_driver_phone_tracker(uuid,uuid) to authenticated;
CREATE OR REPLACE FUNCTION public.create_logistics_journey(p_org uuid, p_driver uuid, p_vehicle uuid, p_tracker uuid, p_initial numeric, p_checklist jsonb, p_departure timestamp with time zone, p_origin text, p_return boolean, p_jobs uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s uuid; j uuid; stops jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if coalesce(cardinality(p_jobs),0)>30 or p_departure is null or (coalesce(cardinality(p_jobs),0)>0 and (p_origin is null or length(btrim(p_origin)) not between 5 and 250)) then raise exception 'Confira a origem, horário e paradas.';end if;
 if p_tracker is null then p_tracker:=private.ensure_driver_phone_tracker(p_org,p_driver);end if;
 if exists(select 1 from public.field_tracking_units t where t.organization_id=p_org and t.id=p_tracker and t.linked_user_id is not null and not exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and e.profile_id=t.linked_user_id)) then raise exception 'Rastreador vinculado a outro funcionário.';end if;
 insert into public.logistics_shifts(organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist,start_pending,planned_start_at) values(p_org,p_driver,p_vehicle,p_tracker,p_initial,p_checklist,true,p_departure) returning id into s;
 foreach j in array coalesce(p_jobs,array[]::uuid[]) loop
  update public.logistics_jobs set status='assigned',shift_id=s where organization_id=p_org and id=j and status='requested' and shift_id is null;
  if not found then raise exception 'Uma operação já foi atribuída ou não está disponível. Atualize a lista.';end if;
  stops:=stops||jsonb_build_array(jsonb_build_object('id',j,'latitude',null,'longitude',null,'serviceMinutes',10));
 end loop;
 if jsonb_array_length(stops)>0 then
  insert into public.logistics_route_plans(organization_id,shift_id,planned_departure,origin_address,return_to_origin,assumed_speed_kmh,stops) values(p_org,s,p_departure,btrim(p_origin),p_return,30,stops);
 end if;
 return s;
end $function$;
CREATE OR REPLACE FUNCTION private.driver_portal_context(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; result jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then return null;end if;
 select sh.* into s from public.logistics_shifts sh join public.logistics_drivers d on d.organization_id=sh.organization_id and d.id=sh.driver_id
 join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where sh.organization_id=p_org and sh.ended_at is null and d.is_active and e.is_active and e.profile_id=auth.uid() limit 1;
 if not found or not private.owns_logistics_shift(p_org,s.id) then return null;end if;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('shift',jsonb_build_object('id',s.id,'driver_id',s.driver_id,'vehicle_id',s.vehicle_id,'tracker_id',s.tracker_id,'started_at',s.started_at,'start_pending',s.start_pending,'planned_start_at',s.planned_start_at,'initial_odometer_km',s.initial_odometer_km,'departure_checklist',s.departure_checklist),
 'vehicle',jsonb_build_object('name',v.name,'plate',v.plate,'brand',v.brand,'model',v.model,'vehicle_type',v.vehicle_type,'color_hex',v.color_hex,'urban_kml',v.urban_kml,'tank_liters',v.tank_liters,'fuel_type',v.fuel_type,'gnv_urban_kmm3',v.gnv_urban_kmm3,'gnv_capacity_m3',v.gnv_capacity_m3,'maintenance_due',v.maintenance_due),
 'tracker',(select jsonb_build_object('id',t.id,'phone_tracking',t.tracking_provider='native' and t.unit_type='technician' and t.linked_user_id=auth.uid(),'latitude',t.latitude,'longitude',t.longitude,'accuracy_m',t.accuracy_m,'heading',t.heading,'is_active',t.is_active,'is_sharing',t.is_sharing,'last_seen_at',t.last_seen_at,'last_recorded_at',t.last_recorded_at,'speed_mps',t.speed_mps) from public.field_tracking_units t where t.organization_id=p_org and t.id=s.tracker_id),
 'contacts',coalesce((select jsonb_agg(row_to_json(x)) from (select j.id,coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) as name,coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) as phone,coalesce(j.pickup_equipment,o.model) as equipment from public.logistics_jobs j left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived') order by j.window_start limit 200) x),'[]'::jsonb),
 'displacements',coalesce((select jsonb_agg(jsonb_build_object('job_id',d.job_id,'started_at',d.started_at)) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=s.id),'[]'::jsonb)) into result;
 return result;
end $function$;
create function private.report_driver_journey_gps(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_speed numeric,p_heading numeric,p_recorded timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; t public.field_tracking_units%rowtype;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null and not start_pending for share;
 if not found then raise exception 'Jornada não iniciada ou encerrada.';end if;
 select * into t from public.field_tracking_units where organization_id=p_org and id=s.tracker_id and is_active and unit_type='technician' and tracking_provider='native' and linked_user_id=auth.uid() for update;
 if not found then raise exception 'O rastreador vinculado não utiliza o GPS deste celular.' using errcode='42501';end if;
 if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) or p_accuracy is null or not(p_accuracy between 0 and 100) or p_recorded is null or p_recorded< s.started_at or p_recorded<now()-interval '90 seconds' or p_recorded>now()+interval '30 seconds' then raise exception 'Posição GPS imprecisa ou desatualizada.';end if;
 if t.last_seen_at>now()-interval '5 seconds' or t.last_recorded_at>=p_recorded then return false;end if;
 update public.field_tracking_units set is_sharing=true,latitude=p_lat,longitude=p_lon,accuracy_m=p_accuracy,speed_mps=case when p_speed between 0 and 45 then p_speed end,heading=case when p_heading between 0 and 360 then p_heading end,last_seen_at=now(),last_recorded_at=p_recorded where id=t.id and organization_id=p_org;
 insert into public.field_tracking_points(organization_id,unit_id,latitude,longitude,accuracy_m,speed_mps,heading,recorded_at)
 values(p_org,t.id,p_lat,p_lon,p_accuracy,case when p_speed between 0 and 45 then p_speed end,case when p_heading between 0 and 360 then p_heading end,p_recorded);
 return true;
end $$;
revoke all on function private.report_driver_journey_gps(uuid,uuid,double precision,double precision,numeric,numeric,numeric,timestamptz) from public,anon,authenticated;
grant execute on function private.report_driver_journey_gps(uuid,uuid,double precision,double precision,numeric,numeric,numeric,timestamptz) to authenticated;
create function public.report_driver_journey_gps(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_speed numeric,p_heading numeric,p_recorded timestamptz) returns boolean
language sql security invoker set search_path='' as $$select private.report_driver_journey_gps(p_org,p_shift,p_lat,p_lon,p_accuracy,p_speed,p_heading,p_recorded)$$;
revoke all on function public.report_driver_journey_gps(uuid,uuid,double precision,double precision,numeric,numeric,numeric,timestamptz) from public,anon,authenticated;
grant execute on function public.report_driver_journey_gps(uuid,uuid,double precision,double precision,numeric,numeric,numeric,timestamptz) to authenticated;
