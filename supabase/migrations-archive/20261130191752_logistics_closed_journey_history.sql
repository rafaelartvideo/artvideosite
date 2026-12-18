set local lock_timeout='3s';
-- Read-only history. Keep the existing active-shift ownership predicate unchanged:
-- it is also used by write policies and must never authorize historical edits.
create function private.logistics_closed_history(p_org uuid,p_page integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=(select auth.uid()); did uuid; result jsonb; total bigint;
begin
 if uid is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then raise exception 'Acesso negado.' using errcode='42501';end if;
 select d.id into did from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where d.organization_id=p_org and d.is_active and e.is_active and e.profile_id=uid;
 if did is null then raise exception 'Motorista não habilitado.' using errcode='42501';end if;
 select count(*) into total from public.logistics_shifts s where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.ended_at desc,x.id desc),'[]'::jsonb) into result from (
 select s.id,s.started_at,s.ended_at,s.initial_odometer_km,s.final_odometer_km,v.name as vehicle_name,v.plate
 from public.logistics_shifts s join public.logistics_vehicles v on v.organization_id=s.organization_id and v.id=s.vehicle_id
 where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null
 order by s.ended_at desc,s.id desc limit 10 offset greatest(0,least(coalesce(p_page,0),100000))*10
 ) x;
 return jsonb_build_object('rows',result,'total',total);
end $$;
create function private.logistics_closed_detail(p_org uuid,p_shift uuid,p_driver_only boolean)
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
 km:=s.final_odometer_km-s.initial_odometer_km;
 efficiency:=case when v.fuel_type='gnv' then v.gnv_urban_kmm3 when v.fuel_type in ('gasoline','ethanol','diesel','flex','hybrid') then v.urban_kml else null end;
 -- Most recent recorded unit price up to journey closure. Never assume a fuel price.
 select r.amount/nullif(case when v.fuel_type='gnv' then r.gas_m3 else r.liters end,0),r.occurred_at into unit_price,price_date
 from public.logistics_vehicle_records r where r.organization_id=p_org and r.vehicle_id=v.id and r.kind='fuel' and r.occurred_at<=s.ended_at and r.amount>0 and (case when v.fuel_type='gnv' then r.gas_m3 else r.liters end)>0 order by r.occurred_at desc,r.id desc limit 1;
 if efficiency>0 and unit_price>0 and km>=0 then cost:=round(km/efficiency*unit_price,2);end if;
 return jsonb_build_object('shift',jsonb_build_object('id',s.id,'started_at',s.started_at,'ended_at',s.ended_at,'initial_odometer_km',s.initial_odometer_km,'final_odometer_km',s.final_odometer_km,'departure_checklist',s.departure_checklist,'return_checklist',s.return_checklist),'driver_name',driver_name,'vehicle_name',v.name,'plate',v.plate,'plan',plan,'jobs',jobs,'expenses',expenses,'expenses_total',(select coalesce(sum(e.amount),0) from public.logistics_expenses e where e.organization_id=p_org and e.shift_id=p_shift),'fuel_estimate',cost,'unit_price',unit_price,'price_date',price_date,'efficiency',efficiency,'fuel_unit',case when v.fuel_type='gnv' then 'm³' else 'L' end);
end $$;
revoke all on function private.logistics_closed_history(uuid,integer),private.logistics_closed_detail(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.logistics_closed_history(uuid,integer),private.logistics_closed_detail(uuid,uuid,boolean) to authenticated;
create function public.logistics_closed_history(p_org uuid,p_page integer default 0) returns jsonb language sql stable security invoker set search_path='' as $$ select private.logistics_closed_history(p_org,p_page) $$;
create function public.logistics_closed_detail(p_org uuid,p_shift uuid,p_driver_only boolean default true) returns jsonb language sql stable security invoker set search_path='' as $$ select private.logistics_closed_detail(p_org,p_shift,p_driver_only) $$;
revoke all on function public.logistics_closed_history(uuid,integer),public.logistics_closed_detail(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.logistics_closed_history(uuid,integer),public.logistics_closed_detail(uuid,uuid,boolean) to authenticated;
