set local lock_timeout='5s';
create function private.setup_driver_traccar(p_org uuid,p_driver uuid,p_existing uuid default null,p_rotate boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid; label text; t public.field_tracking_units%rowtype; ident text;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 select e.profile_id,e.full_name into uid,label from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and d.is_active and e.is_active for update of d;
 if uid is null then raise exception 'O motorista precisa ter acesso ativo ao sistema.';end if;
 select * into t from public.field_tracking_units u where u.organization_id=p_org and u.unit_type='device' and u.tracking_provider='traccar_client' and u.linked_user_id=uid and u.is_active limit 1 for update;
 if found and p_existing is not null and p_existing<>t.id then raise exception 'Já existe um Traccar vinculado ao motorista.';end if;
 if t.id is null and p_existing is not null then
  select * into t from public.field_tracking_units u where u.organization_id=p_org and u.id=p_existing and u.is_active and u.tracking_provider='traccar_client' and u.unit_type='device' and u.linked_user_id is null for update;
  if not found then raise exception 'Rastreador indisponível para vínculo.';end if;
  if exists(select 1 from public.logistics_shifts s where s.organization_id=p_org and s.tracker_id=t.id and s.ended_at is null) then raise exception 'Rastreador utilizado em jornada aberta.';end if;
  update public.field_tracking_units set linked_user_id=uid where id=t.id and organization_id=p_org;
  return jsonb_build_object('unit_id',t.id,'unit_name',t.name,'device_identifier',null,'identifier_hint',t.traccar_unique_id_hint);
 end if;
 if t.id is not null and not p_rotate then return jsonb_build_object('unit_id',t.id,'unit_name',t.name,'device_identifier',null,'identifier_hint',t.traccar_unique_id_hint);end if;
 if t.id is not null and exists(select 1 from public.logistics_shifts s where s.organization_id=p_org and s.tracker_id=t.id and s.ended_at is null) then raise exception 'Encerre a jornada antes de trocar a credencial.';end if;
 ident:='UW-'||upper(replace(gen_random_uuid()::text,'-',''))||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
 if t.id is null then
  insert into public.field_tracking_units(organization_id,unit_type,name,linked_user_id,tracking_provider,traccar_unique_id_hash,traccar_unique_id_hint,is_active,is_sharing,created_by)
  values(p_org,'device',left(coalesce(nullif(label,''),'Motorista')||' · Traccar',120),uid,'traccar_client',encode(extensions.digest('traccar:'||ident,'sha256'),'hex'),right(ident,6),true,false,auth.uid()) returning * into t;
 else
  update public.field_tracking_units set traccar_unique_id_hash=encode(extensions.digest('traccar:'||ident,'sha256'),'hex'),traccar_unique_id_hint=right(ident,6),is_sharing=false,last_seen_at=null where id=t.id and organization_id=p_org returning * into t;
 end if;
 return jsonb_build_object('unit_id',t.id,'unit_name',t.name,'device_identifier',ident,'identifier_hint',t.traccar_unique_id_hint);
end $$;
revoke all on function private.setup_driver_traccar(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.setup_driver_traccar(uuid,uuid,uuid,boolean) to authenticated;
create function public.setup_driver_traccar(p_org uuid,p_driver uuid,p_existing uuid default null,p_rotate boolean default false) returns jsonb language sql security invoker set search_path='' as $$select private.setup_driver_traccar(p_org,p_driver,p_existing,p_rotate)$$;
revoke all on function public.setup_driver_traccar(uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.setup_driver_traccar(uuid,uuid,uuid,boolean) to authenticated;
CREATE OR REPLACE FUNCTION public.ingest_traccar_position_internal_v1(p_unique_id_hash text, p_latitude double precision, p_longitude double precision, p_accuracy_m numeric DEFAULT NULL::numeric, p_speed_mps numeric DEFAULT NULL::numeric, p_heading numeric DEFAULT NULL::numeric, p_altitude_m numeric DEFAULT NULL::numeric, p_battery_level numeric DEFAULT NULL::numeric, p_charging boolean DEFAULT NULL::boolean, p_recorded_at timestamp with time zone DEFAULT now(), p_protocol text DEFAULT NULL::text, p_provider_status text DEFAULT NULL::text, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, organization_id uuid, unit_name text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_unit public.field_tracking_units%rowtype;
  v_recorded_at timestamptz := coalesce(p_recorded_at, now());
begin
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Coordenadas inválidas.' using errcode = '22023';
  end if;

  select unit.*
    into v_unit
  from public.field_tracking_units unit
  where unit.traccar_unique_id_hash = p_unique_id_hash
    and unit.is_active
    and (p_organization_id is null or unit.organization_id = p_organization_id)
  limit 1
  for update;

  if v_unit.id is null then
    raise exception 'Rastreador Traccar não cadastrado.' using errcode = 'P0002';
  end if;

  -- Keep the historical fix timestamp and never rewind the live marker.
  if v_recorded_at>now()+interval '2 minutes' or v_recorded_at<now()-interval '60 days' then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  -- Dedicated driver units accept coordinates only inside an actual journey.
  if v_unit.linked_user_id is not null and v_unit.unit_type='device' and v_unit.tracking_provider='traccar_client'
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and v_recorded_at>=s.started_at and v_recorded_at<=coalesce(s.ended_at,now()+interval '2 minutes')) then
    -- A pending journey may show connection health, not a location outside the journey.
    if v_recorded_at>=now()-interval '90 seconds' then
      update public.field_tracking_units unit set last_seen_at=now(),battery_level=coalesce(p_battery_level,unit.battery_level),charging=coalesce(p_charging,unit.charging) where unit.id=v_unit.id and unit.organization_id=v_unit.organization_id;
    end if;
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  -- The tracker row lock serializes retries and prevents duplicate historical fixes.
  if exists(select 1 from public.field_tracking_points p where p.organization_id=v_unit.organization_id and p.unit_id=v_unit.id and p.recorded_at=v_recorded_at and p.latitude=p_latitude and p.longitude=p_longitude) then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  if v_unit.last_recorded_at is null or v_recorded_at>v_unit.last_recorded_at then
  update public.field_tracking_units unit
  set
    is_sharing = true,
    latitude = p_latitude,
    longitude = p_longitude,
    accuracy_m = p_accuracy_m,
    speed_mps = p_speed_mps,
    heading = p_heading,
    altitude_m = p_altitude_m,
    battery_level = case
      when p_battery_level between 0 and 100 then p_battery_level
      else unit.battery_level
    end,
    charging = coalesce(p_charging, unit.charging),
    provider_protocol = coalesce(nullif(btrim(coalesce(p_protocol, '')), ''), unit.provider_protocol),
    provider_status = coalesce(nullif(btrim(coalesce(p_provider_status, '')), ''), unit.provider_status),
    last_seen_at = now(),
    last_recorded_at = v_recorded_at,
    updated_at = now()
  where unit.id = v_unit.id
    and unit.organization_id = v_unit.organization_id;
  end if;

  insert into public.field_tracking_points (
    organization_id,
    unit_id,
    latitude,
    longitude,
    accuracy_m,
    speed_mps,
    heading,
    recorded_at
  )
  values (
    v_unit.organization_id,
    v_unit.id,
    p_latitude,
    p_longitude,
    p_accuracy_m,
    p_speed_mps,
    p_heading,
    v_recorded_at
  );

  return query
  select v_unit.id, v_unit.organization_id, v_unit.name;
end;
$function$;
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
 'tracker',(select jsonb_build_object('id',t.id,'provider',t.tracking_provider,'name',t.name,'battery_level',t.battery_level,'charging',t.charging,'last_seen_at',t.last_seen_at,'phone_tracking',t.tracking_provider='native' and t.unit_type='technician' and t.linked_user_id=auth.uid(),'latitude',t.latitude,'longitude',t.longitude,'accuracy_m',t.accuracy_m,'heading',t.heading,'is_active',t.is_active,'is_sharing',t.is_sharing,'last_seen_at',t.last_seen_at,'last_recorded_at',t.last_recorded_at,'speed_mps',t.speed_mps) from public.field_tracking_units t where t.organization_id=p_org and t.id=s.tracker_id),
 'contacts',coalesce((select jsonb_agg(row_to_json(x)) from (select j.id,coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) as name,coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) as phone,coalesce(j.pickup_equipment,o.model) as equipment from public.logistics_jobs j left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived') order by j.window_start limit 200) x),'[]'::jsonb),
 'displacements',coalesce((select jsonb_agg(jsonb_build_object('job_id',d.job_id,'started_at',d.started_at)) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=s.id),'[]'::jsonb)) into result;
 return result;
end $function$;
