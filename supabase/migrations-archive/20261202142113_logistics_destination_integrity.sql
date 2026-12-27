set local lock_timeout='5s';
alter table public.logistics_route_plans add constraint logistics_route_plans_destination_shape check(destination is null or coalesce(
 jsonb_typeof(destination)='object' and destination->>'mode' in ('none','origin','address') and
 (destination->>'mode'<>'address' or (length(btrim(destination->>'name')) between 1 and 100 and length(btrim(destination->>'address')) between 5 and 250 and jsonb_typeof(destination->'latitude')='number' and jsonb_typeof(destination->'longitude')='number')),false));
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
 if found and plan.origin_lat is not null and plan.origin_lon is not null and jsonb_typeof(plan.stops)='array' and (jsonb_array_length(plan.stops)>0 or plan.destination->>'mode'='address') then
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
