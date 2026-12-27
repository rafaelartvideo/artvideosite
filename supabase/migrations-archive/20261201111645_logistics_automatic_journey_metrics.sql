set local lock_timeout='5s';
-- Separate GPS measurements from physical odometer readings; preserve legacy values.
alter table public.logistics_shifts alter column initial_odometer_km drop not null;
alter table public.logistics_shifts
 add column gps_distance_km numeric(14,3) check(gps_distance_km>=0),
 add column gps_quality text check(gps_quality in ('complete','partial','unavailable')),
 add column planned_geographic_km numeric(14,3) check(planned_geographic_km>=0),
 add column fuel_estimated_quantity numeric(14,3) check(fuel_estimated_quantity>=0),
 add column fuel_estimated_cost numeric(14,2) check(fuel_estimated_cost>=0),
 add column fuel_estimate_unit_price numeric,
 add column fuel_estimate_price_date timestamptz,
 add column fuel_estimate_efficiency numeric,
 add column fuel_estimate_unit text;
alter table public.logistics_shifts drop constraint logistics_shifts_check;
alter table public.logistics_shifts add constraint logistics_shifts_check check (
 (ended_at is null and final_odometer_km is null and return_checklist is null and ended_by is null)
 or (ended_at is not null and ended_at>=started_at and return_checklist is not null and ended_by is not null
 and (final_odometer_km is null or (final_odometer_km>=0 and (initial_odometer_km is null or final_odometer_km>=initial_odometer_km)))));
create or replace function private.validate_logistics_shift() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    -- Lock driver and vehicle rows to serialize status changes with shift creation.
    perform 1 from public.logistics_drivers d where d.organization_id=new.organization_id and d.id=new.driver_id for share;
    perform 1 from public.logistics_vehicles v where v.organization_id=new.organization_id and v.id=new.vehicle_id for share;
    if not exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=new.organization_id and d.id=new.driver_id and d.is_active and e.is_active)
    or not exists(select 1 from public.logistics_vehicles v where v.organization_id=new.organization_id and v.id=new.vehicle_id and v.is_active)
    or not exists(select 1 from public.field_tracking_units t where t.organization_id=new.organization_id and t.id=new.tracker_id and t.is_active) then
      raise exception 'Motorista, veículo ou rastreador indisponível.';
    end if;
    if new.initial_odometer_km < coalesce((select max(s.final_odometer_km) from public.logistics_shifts s where s.organization_id=new.organization_id and s.vehicle_id=new.vehicle_id),0) then
      raise exception 'Hodômetro inicial inferior ao último valor registrado.';
    end if;
  else
    if old.ended_at is not null then raise exception 'Jornada já encerrada.'; end if;
    if (new.final_odometer_km is not null and old.initial_odometer_km is not null and new.final_odometer_km < old.initial_odometer_km) or new.return_checklist is null then
      raise exception 'Confira o checklist de retorno e a leitura do veículo, se informada.';
    end if;
    new.ended_at := now(); new.ended_by := auth.uid();
  end if;
  return new;
end $$;
create or replace function private.driver_finish_own_shift(p_org uuid,p_shift uuid,p_final numeric,p_cargo boolean,p_notes text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 if (p_final is not null and (p_final<0 or p_final>999999999)) or p_cargo is distinct from true or length(coalesce(p_notes,''))>1000 then raise exception 'Confira a carga e as observações.';end if;
 update public.logistics_shifts set final_odometer_km=p_final,return_checklist=jsonb_build_object('cargo',p_cargo,'damage_notes',coalesce(p_notes,'')) where organization_id=p_org and id=p_shift and ended_at is null;
 if not found then raise exception 'Jornada já encerrada.';end if;
end $$;
create function private.logistics_gps_leg(a_lat double precision,a_lon double precision,b_lat double precision,b_lon double precision)
returns double precision language sql immutable strict set search_path='' as $$
 select 2*6371.0088*asin(sqrt(least(1::double precision,greatest(0::double precision,
 power(sin(radians(b_lat-a_lat)/2),2)+cos(radians(a_lat))*cos(radians(b_lat))*power(sin(radians(b_lon-a_lon)/2),2)))))
$$;
revoke all on function private.logistics_gps_leg(double precision,double precision,double precision,double precision) from public,anon,authenticated;
-- Trigger-only privilege; reads tracker bound to the same tenant and journey.
create function private.snapshot_logistics_journey_metrics() returns trigger
language plpgsql security definer set search_path='' as $$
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
   if plan.return_to_origin then planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,plan.origin_lat,plan.origin_lon);end if;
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
end $$;
revoke all on function private.snapshot_logistics_journey_metrics() from public,anon,authenticated;
create trigger zz_logistics_journey_metrics before update on public.logistics_shifts for each row execute function private.snapshot_logistics_journey_metrics();
create or replace function private.logistics_closed_history(p_org uuid,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=(select auth.uid()); did uuid; result jsonb; total bigint;
begin
 if uid is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then raise exception 'Acesso negado.' using errcode='42501';end if;
 select d.id into did from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where d.organization_id=p_org and d.is_active and e.is_active and e.profile_id=uid;
 if did is null then raise exception 'Motorista não habilitado.' using errcode='42501';end if;
 select count(*) into total from public.logistics_shifts s where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.ended_at desc,x.id desc),'[]'::jsonb) into result from (
 select s.id,s.started_at,s.ended_at,s.initial_odometer_km,s.final_odometer_km,s.gps_distance_km,s.gps_quality,s.planned_geographic_km,v.name as vehicle_name,v.plate
 from public.logistics_shifts s join public.logistics_vehicles v on v.organization_id=s.organization_id and v.id=s.vehicle_id
 where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null
 order by s.ended_at desc,s.id desc limit 10 offset greatest(0,least(coalesce(p_page,0),100000))*10
 ) x;
 return jsonb_build_object('rows',result,'total',total);
end $$;
create or replace function private.logistics_closed_detail(p_org uuid,p_shift uuid,p_driver_only boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=(select auth.uid()); s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; driver_name text; plan jsonb; jobs jsonb; expenses jsonb; cost numeric; unit_price numeric; efficiency numeric; km numeric; price_date timestamptz;
begin
 if uid is null then raise exception 'Acesso negado.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is not null;
 if not found then raise exception 'Jornada encerrada indisponível.' using errcode='42501';end if;
 if not (not coalesce(p_driver_only,true) and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')) and not (
 private.can_access_field_tracking(p_org,'field_tracking.share') and exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id and d.is_active and e.is_active and e.profile_id=uid)) then raise exception 'Acesso negado.' using errcode='42501';end if;
 select e.full_name into driver_name from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('origin_address',r.origin_address,'origin_lat',r.origin_lat,'origin_lon',r.origin_lon,'return_to_origin',r.return_to_origin,'planned_departure',r.planned_departure,'stops',r.stops) into plan from public.logistics_route_plans r where r.organization_id=p_org and r.shift_id=p_shift order by r.created_at desc,r.id desc limit 1;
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
end $$;
create or replace function public.logistics_performance(p_org uuid,p_from timestamptz,p_to timestamptz)
returns table(group_type text,group_id uuid,group_name text,shifts bigint,km numeric,expenses numeric,fuel_liters numeric,pickups bigint,deliveries bigint,on_time bigint,measured bigint,avg_pickup_minutes numeric,avg_delivery_minutes numeric)
language sql stable security invoker set search_path='' as $$
 with eligible as (
  select s.* from public.logistics_shifts s
  where s.organization_id=p_org and s.ended_at>=p_from and s.ended_at<p_to and p_to>p_from and p_to<=p_from+interval '366 days'
  and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')
 ), costs as (
  select e.shift_id,sum(e.amount) as amount,sum(e.liters) filter(where e.category='fuel') as liters
  from public.logistics_expenses e join eligible s on s.id=e.shift_id and s.organization_id=e.organization_id group by e.shift_id
 ), ops as (
  select j.shift_id,count(*) filter(where j.kind='pickup' and j.status='received') as pickups,count(*) filter(where j.kind='delivery' and j.status='delivered') as deliveries,
  count(*) filter(where j.arrived_at is not null and j.arrived_at<=j.window_end) as on_time,count(*) filter(where j.arrived_at is not null) as measured,
  sum(extract(epoch from (j.collected_at-j.arrived_at))/60) filter(where j.kind='pickup' and j.collected_at>=j.arrived_at) as pickup_minutes,
  count(*) filter(where j.kind='pickup' and j.collected_at>=j.arrived_at) as pickup_count,
  sum(extract(epoch from (j.finished_at-j.arrived_at))/60) filter(where j.kind='delivery' and j.finished_at>=j.arrived_at) as delivery_minutes,
  count(*) filter(where j.kind='delivery' and j.finished_at>=j.arrived_at) as delivery_count
  from public.logistics_jobs j join eligible s on s.id=j.shift_id and s.organization_id=j.organization_id where j.status in ('received','delivered') group by j.shift_id
 ), per_shift as (
 select s.id,s.driver_id,s.vehicle_id,case when s.gps_quality='complete' then s.gps_distance_km when s.initial_odometer_km is not null and s.final_odometer_km is not null then greatest(0,s.final_odometer_km-s.initial_odometer_km) else null end as km,coalesce(c.amount,0) as amount,coalesce(c.liters,0) as liters,
 coalesce(o.pickups,0) as pickups,coalesce(o.deliveries,0) as deliveries,coalesce(o.on_time,0) as on_time,coalesce(o.measured,0) as measured,
 o.pickup_minutes,o.pickup_count,o.delivery_minutes,o.delivery_count
 from eligible s left join costs c on c.shift_id=s.id left join ops o on o.shift_id=s.id
 ), grouped as (
 select 'driver'::text as gt,d.id as gid,coalesce(e.full_name,'Motorista') as gn,p.*
 from per_shift p join public.logistics_drivers d on d.id=p.driver_id and d.organization_id=p_org left join public.employees e on e.id=d.employee_id and e.organization_id=p_org
 union all
 select 'vehicle',v.id,v.name||' · '||v.plate,p.* from per_shift p join public.logistics_vehicles v on v.id=p.vehicle_id and v.organization_id=p_org
 )
 select gt,gid,gn,count(*),sum(g.km),sum(g.amount),sum(g.liters),sum(g.pickups)::bigint,sum(g.deliveries)::bigint,sum(g.on_time)::bigint,sum(g.measured)::bigint,
 round(sum(g.pickup_minutes)/nullif(sum(g.pickup_count),0),1),round(sum(g.delivery_minutes)/nullif(sum(g.delivery_count),0),1)
 from grouped g group by gt,gid,gn order by gt,gn
$$;

