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
 select jsonb_build_object('shift',jsonb_build_object('id',s.id,'driver_id',s.driver_id,'vehicle_id',s.vehicle_id,'tracker_id',s.tracker_id,'started_at',s.started_at,'initial_odometer_km',s.initial_odometer_km,'departure_checklist',s.departure_checklist),
 'vehicle',jsonb_build_object('name',v.name,'plate',v.plate,'brand',v.brand,'model',v.model,'vehicle_type',v.vehicle_type,'color_hex',v.color_hex,'urban_kml',v.urban_kml,'tank_liters',v.tank_liters,'fuel_type',v.fuel_type,'gnv_urban_kmm3',v.gnv_urban_kmm3,'gnv_capacity_m3',v.gnv_capacity_m3,'maintenance_due',v.maintenance_due),
 'tracker',(select jsonb_build_object('is_active',t.is_active,'is_sharing',t.is_sharing,'last_seen_at',t.last_seen_at,'last_recorded_at',t.last_recorded_at,'speed_mps',t.speed_mps) from public.field_tracking_units t where t.organization_id=p_org and t.id=s.tracker_id),
 'contacts',coalesce((select jsonb_agg(row_to_json(x)) from (select j.id,coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) as name,coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) as phone,coalesce(j.pickup_equipment,o.model) as equipment from public.logistics_jobs j left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived') order by j.window_start limit 200) x),'[]'::jsonb),
 'displacements',coalesce((select jsonb_agg(jsonb_build_object('job_id',d.job_id,'started_at',d.started_at)) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=s.id),'[]'::jsonb)) into result;
 return result;
end $function$;
