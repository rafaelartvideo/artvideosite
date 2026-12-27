set local lock_timeout='5s';
CREATE OR REPLACE FUNCTION private.logistics_closed_detail(p_org uuid, p_shift uuid, p_driver_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=(select auth.uid()); s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; driver_name text; plan jsonb; jobs jsonb; expenses jsonb; cost numeric; unit_price numeric; efficiency numeric; km numeric; price_date timestamptz;
begin
 if uid is null then raise exception 'Acesso negado.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is not null;
 if not found then raise exception 'Jornada encerrada indisponível.' using errcode='42501';end if;
 if not (not coalesce(p_driver_only,true) and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')) and not (
 private.can_access_field_tracking(p_org,'field_tracking.share') and exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id and d.is_active and e.is_active and e.profile_id=uid)) then raise exception 'Acesso negado.' using errcode='42501';end if;
 select e.full_name into driver_name from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('origin_address',r.origin_address,'origin_lat',r.origin_lat,'origin_lon',r.origin_lon,'return_to_origin',r.return_to_origin,'origin_mode',r.origin_mode,'destination',r.destination,'planned_departure',r.planned_departure,'stops',r.stops) into plan from public.logistics_route_plans r where r.organization_id=p_org and r.shift_id=p_shift order by r.created_at desc,r.id desc limit 1;
 select coalesce(jsonb_agg(to_jsonb(x) order by coalesce(x.started_at,x.arrived_at,x.window_start),x.id),'[]'::jsonb) into jobs from (
 select j.id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.pickup_contact,j.pickup_equipment,j.assigned_at,j.loaded_at,j.arrived_at,j.collected_at,j.finished_at,j.recipient,j.notes,j.events,
 (select min(d.started_at) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=p_shift and d.job_id=j.id) as started_at
 from public.logistics_jobs j where j.organization_id=p_org and j.shift_id=p_shift order by j.window_start,j.id limit 501
 ) x;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at,x.id),'[]'::jsonb) into expenses from (
 select e.id,e.category,e.amount,e.description,e.liters,e.created_at from public.logistics_expenses e where e.organization_id=p_org and e.shift_id=p_shift order by e.created_at,e.id limit 501
 ) x;
 km:=case when s.gps_quality='complete' then s.gps_distance_km when s.initial_odometer_km is not null and s.final_odometer_km is not null then s.final_odometer_km-s.initial_odometer_km else null end;
 efficiency:=case when v.fuel_type='gnv' then v.gnv_urban_kmm3 when v.fuel_type in ('gasoline','ethanol','diesel','flex','hybrid') then v.urban_kml else null end;
 -- Most recent recorded unit price up to journey closure. Never assume a fuel price.
 select r.amount/nullif(case when v.fuel_type='gnv' then r.gas_m3 else r.liters end,0),r.occurred_at into unit_price,price_date
 from public.logistics_vehicle_records r where r.organization_id=p_org and r.vehicle_id=v.id and r.kind='fuel' and r.occurred_at<=s.ended_at and r.amount>0 and (case when v.fuel_type='gnv' then r.gas_m3 else r.liters end)>0 order by r.occurred_at desc,r.id desc limit 1;
 if efficiency>0 and unit_price>0 and km>=0 then cost:=round(km/efficiency*unit_price,2);end if;
 return jsonb_build_object('shift',jsonb_build_object('id',s.id,'started_at',s.started_at,'ended_at',s.ended_at,'initial_odometer_km',s.initial_odometer_km,'final_odometer_km',s.final_odometer_km,'gps_distance_km',s.gps_distance_km,'gps_quality',s.gps_quality,'planned_geographic_km',s.planned_geographic_km,'departure_checklist',s.departure_checklist,'return_checklist',s.return_checklist),'driver_name',driver_name,'vehicle_name',v.name,'plate',v.plate,'plan',plan,'jobs',jobs,'expenses',expenses,'expenses_total',(select coalesce(sum(e.amount),0) from public.logistics_expenses e where e.organization_id=p_org and e.shift_id=p_shift),'fuel_estimate',case when s.gps_quality is not null then s.fuel_estimated_cost else cost end,'fuel_quantity',case when s.gps_quality is not null then s.fuel_estimated_quantity when efficiency>0 and km>=0 then round(km/efficiency,3) end,'unit_price',case when s.gps_quality is not null then s.fuel_estimate_unit_price else unit_price end,'price_date',case when s.gps_quality is not null then s.fuel_estimate_price_date else price_date end,'efficiency',case when s.gps_quality is not null then s.fuel_estimate_efficiency else efficiency end,'fuel_unit',case when s.gps_quality is not null then s.fuel_estimate_unit when v.fuel_type='gnv' then 'm³' else 'L' end);
end $function$;
CREATE OR REPLACE FUNCTION private.snapshot_logistics_journey_metrics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare pt record; plan public.logistics_route_plans%rowtype; stop jsonb;
 v public.logistics_vehicles%rowtype; prev_lat double precision; prev_lon double precision;
 obs_lat double precision; obs_lon double precision; prev_at timestamptz; obs_at timestamptz;
 first_at timestamptz; last_at timestamptz; elapsed double precision; obs_elapsed double precision;
 leg double precision; obs_leg double precision; total double precision:=0; pairs integer:=0;
 bad integer:=0; scanned integer:=0; planned double precision:=0; plan_valid boolean:=true;
 lat double precision; lon double precision; fuel_km numeric;
begin
 if old.ended_at is not null or new.ended_at is null then return new; end if;
 if auth.uid() is null or not (
  (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage'))
  or private.owns_logistics_shift(old.organization_id,old.id)
 ) then raise exception 'Acesso negado à jornada.' using errcode='42501'; end if;
 for pt in select t.latitude,t.longitude,t.accuracy_m,t.recorded_at
  from public.field_tracking_points t where t.organization_id=old.organization_id and t.unit_id=old.tracker_id
  and t.recorded_at>=old.started_at and t.recorded_at<=new.ended_at
  order by t.recorded_at,t.id limit 100001
 loop
  scanned:=scanned+1;
  if scanned>100000 then bad:=bad+1;exit;end if;
  if pt.latitude is null or pt.longitude is null or abs(pt.latitude)>90 or abs(pt.longitude)>180
    or (pt.accuracy_m is not null and (pt.accuracy_m<0 or pt.accuracy_m>100)) then
    bad:=bad+1;prev_at:=null;obs_at:=null;continue;
  end if;
  if first_at is null then first_at:=pt.recorded_at;end if;
  last_at:=pt.recorded_at;
  if prev_at is null then
   prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;
   obs_lat:=pt.latitude;obs_lon:=pt.longitude;obs_at:=pt.recorded_at;continue;
  end if;
  elapsed:=extract(epoch from pt.recorded_at-prev_at);
  obs_elapsed:=extract(epoch from pt.recorded_at-obs_at);
  if elapsed<=0 or obs_elapsed<=0 then bad:=bad+1;continue;end if;
  leg:=private.logistics_gps_leg(prev_lat,prev_lon,pt.latitude,pt.longitude);
  obs_leg:=private.logistics_gps_leg(obs_lat,obs_lon,pt.latitude,pt.longitude);
  obs_lat:=pt.latitude;obs_lon:=pt.longitude;obs_at:=pt.recorded_at;
  if obs_elapsed>300 or obs_leg/obs_elapsed*3600>160 or leg/elapsed*3600>160 then
   bad:=bad+1;prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;continue;
  end if;
  pairs:=pairs+1;
  if leg>=0.015 then total:=total+leg;prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;end if;
 end loop;
 new.gps_distance_km:=case when pairs>0 then round(total::numeric,3) else null end;
 new.gps_quality:=case when pairs=0 then 'unavailable' when bad>0 or first_at>old.started_at+interval '5 minutes' or last_at<new.ended_at-interval '5 minutes' then 'partial' else 'complete' end;
 select * into plan from public.logistics_route_plans r where r.organization_id=old.organization_id and r.shift_id=old.id order by r.created_at desc,r.id desc limit 1;
 if found and plan.origin_lat is not null and plan.origin_lon is not null and jsonb_typeof(plan.stops)='array' and jsonb_array_length(plan.stops)>0 then
  prev_lat:=plan.origin_lat;prev_lon:=plan.origin_lon;
  for stop in select value from jsonb_array_elements(plan.stops) loop
   if jsonb_typeof(stop->'latitude') is distinct from 'number' or jsonb_typeof(stop->'longitude') is distinct from 'number' then plan_valid:=false;exit;end if;
   lat:=(stop->>'latitude')::double precision;lon:=(stop->>'longitude')::double precision;
   if abs(lat)>90 or abs(lon)>180 then plan_valid:=false;exit;end if;
   planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,lat,lon);prev_lat:=lat;prev_lon:=lon;
  end loop;
  if plan_valid then
   if plan.destination->>'mode'='address' then planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,(plan.destination->>'latitude')::double precision,(plan.destination->>'longitude')::double precision);elsif plan.return_to_origin then planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,plan.origin_lat,plan.origin_lon);end if;
   new.planned_geographic_km:=round(planned::numeric,3);
  end if;
 end if;
 -- Never fabricate full-journey fuel estimates for incomplete tracking.
 fuel_km:=case when new.gps_quality='complete' then new.gps_distance_km when new.initial_odometer_km is not null and new.final_odometer_km is not null then new.final_odometer_km-new.initial_odometer_km else null end;
 select * into v from public.logistics_vehicles where organization_id=old.organization_id and id=old.vehicle_id;
 new.fuel_estimate_efficiency:=case when v.fuel_type='gnv' then v.gnv_urban_kmm3 when v.fuel_type in ('gasoline','ethanol','diesel','flex','hybrid') then v.urban_kml else null end;
 new.fuel_estimate_unit:=case when v.fuel_type='gnv' then 'm³' else 'L' end;
 select r.amount/nullif(case when v.fuel_type='gnv' then r.gas_m3 else r.liters end,0),r.occurred_at into new.fuel_estimate_unit_price,new.fuel_estimate_price_date
 from public.logistics_vehicle_records r where r.organization_id=old.organization_id and r.vehicle_id=old.vehicle_id and r.kind='fuel' and r.occurred_at<=new.ended_at and r.amount>0
 and (case when v.fuel_type='gnv' then r.gas_m3 else r.liters end)>0 order by r.occurred_at desc,r.id desc limit 1;
 if fuel_km>=0 and new.fuel_estimate_efficiency>0 then
  new.fuel_estimated_quantity:=round(fuel_km/new.fuel_estimate_efficiency,3);
  if new.fuel_estimate_unit_price>0 then new.fuel_estimated_cost:=round(fuel_km/new.fuel_estimate_efficiency*new.fuel_estimate_unit_price,2);end if;
 end if;
 return new;
end $function$;
