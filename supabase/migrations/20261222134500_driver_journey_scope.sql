-- Driver location is journey-scoped; retiring a tracker preserves journey history.
CREATE OR REPLACE FUNCTION private.is_logistics_driver_user(p_org uuid,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 select exists(select 1 from public.logistics_drivers d
 join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where d.organization_id=p_org and e.profile_id=p_user and d.is_active and e.is_active)
$$;
revoke all on function private.is_logistics_driver_user(uuid,uuid) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.is_my_logistics_driver_v1(p_organization_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 select private.is_organization_member(p_organization_id)
 and private.is_logistics_driver_user(p_organization_id,auth.uid())
$$;
revoke all on function public.is_my_logistics_driver_v1(uuid) from public,anon;
grant execute on function public.is_my_logistics_driver_v1(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.archive_field_tracking_unit_v1(p_organization_id uuid,p_unit_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_organization_id,'field_tracking.manage')
 or not private.can_access_field_tracking(p_organization_id,'field_tracking.view') then
  raise exception 'Sem permissão para excluir rastreadores.' using errcode='42501';
 end if;
 perform 1 from public.field_tracking_units where organization_id=p_organization_id and id=p_unit_id and is_active for update;
 if not found then raise exception 'Rastreador não encontrado.' using errcode='P0002'; end if;
 if exists(select 1 from public.logistics_shifts where organization_id=p_organization_id and tracker_id=p_unit_id and ended_at is null) then
  raise exception 'Encerre ou cancele a jornada vinculada antes de excluir o rastreador.';
 end if;
 update public.field_tracking_units set is_active=false,is_sharing=false,latitude=null,longitude=null,
 accuracy_m=null,speed_mps=null,heading=null,last_seen_at=null,last_recorded_at=null,
 battery_level=null,charging=null,altitude_m=null
 where organization_id=p_organization_id and id=p_unit_id;
end
$$;
revoke all on function public.archive_field_tracking_unit_v1(uuid,uuid) from public,anon;
grant execute on function public.archive_field_tracking_unit_v1(uuid,uuid) to authenticated;

-- Serialize new shift assignment with tracker retirement.
CREATE OR REPLACE FUNCTION private.lock_active_shift_tracker()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
begin
 perform 1 from public.field_tracking_units where organization_id=new.organization_id and id=new.tracker_id and is_active for share;
 if not found then raise exception 'Rastreador indisponível.'; end if;
 return new;
end
$$;
revoke all on function private.lock_active_shift_tracker() from public,anon,authenticated;
create trigger a_lock_active_shift_tracker before insert on public.logistics_shifts for each row execute function private.lock_active_shift_tracker();

CREATE OR REPLACE FUNCTION public.update_my_field_location_v1(p_organization_id uuid, p_latitude double precision, p_longitude double precision, p_accuracy_m numeric DEFAULT NULL::numeric, p_speed_mps numeric DEFAULT NULL::numeric, p_heading numeric DEFAULT NULL::numeric, p_recorded_at timestamp with time zone DEFAULT now(), p_device_label text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := (select auth.uid());
  v_unit_id uuid;
  v_name text;
  v_recorded_at timestamptz := coalesce(p_recorded_at, now());
begin
  if v_user_id is null then
    raise exception 'Sessão inválida.' using errcode = '42501';
  end if;

  if not (
    private.can_access_field_tracking(p_organization_id, 'field_tracking.share')
    or private.is_field_tracking_required(p_organization_id, v_user_id)
  ) then
    raise exception 'Sem permissão para compartilhar localização.' using errcode = '42501';
  end if;

  if private.is_logistics_driver_user(p_organization_id,v_user_id) then
    raise exception 'O GPS do motorista funciona somente durante a jornada.' using errcode='42501';
  end if;

  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Coordenadas inválidas.' using errcode = '22023';
  end if;

  select coalesce(nullif(btrim(profile.full_name), ''), nullif(btrim(profile.username), ''), 'Técnico')
    into v_name
  from public.profiles profile
  where profile.id = v_user_id;

  v_name := coalesce(v_name, 'Técnico');

  select unit.id
    into v_unit_id
  from public.field_tracking_units unit
  where unit.organization_id = p_organization_id
    and unit.linked_user_id = v_user_id
    and unit.unit_type = 'technician'
  limit 1
  for update;

  if v_unit_id is null then
    insert into public.field_tracking_units (
      organization_id,
      unit_type,
      name,
      linked_user_id,
      device_label,
      is_active,
      is_sharing,
      latitude,
      longitude,
      accuracy_m,
      speed_mps,
      heading,
      last_seen_at,
      last_recorded_at,
      created_by
    )
    values (
      p_organization_id,
      'technician',
      v_name,
      v_user_id,
      nullif(btrim(p_device_label), ''),
      true,
      true,
      p_latitude,
      p_longitude,
      p_accuracy_m,
      p_speed_mps,
      p_heading,
      now(),
      v_recorded_at,
      v_user_id
    )
    returning id into v_unit_id;
  else
    if not exists(select 1 from public.field_tracking_units where id=v_unit_id and organization_id=p_organization_id and is_active) then
      raise exception 'Rastreador excluído pela gestão.' using errcode='42501';
    end if;
    update public.field_tracking_units
    set
      name = v_name,
      device_label = coalesce(nullif(btrim(p_device_label), ''), device_label),
      is_active = true,
      is_sharing = true,
      latitude = p_latitude,
      longitude = p_longitude,
      accuracy_m = p_accuracy_m,
      speed_mps = p_speed_mps,
      heading = p_heading,
      last_seen_at = now(),
      last_recorded_at = v_recorded_at
    where id = v_unit_id
      and organization_id = p_organization_id;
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
    p_organization_id,
    v_unit_id,
    p_latitude,
    p_longitude,
    p_accuracy_m,
    p_speed_mps,
    p_heading,
    v_recorded_at
  );

  return v_unit_id;
end;
$function$;

CREATE OR REPLACE FUNCTION private.ensure_driver_phone_tracker(p_org uuid, p_driver uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid; label text; tracker uuid;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 select e.profile_id,e.full_name into uid,label from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and d.is_active and e.is_active;
 if uid is null then raise exception 'O motorista precisa ter acesso ao sistema.';end if;
 insert into public.field_tracking_units(organization_id,unit_type,name,linked_user_id,tracking_provider,created_by)
 values(p_org,'technician',coalesce(nullif(label,''),'Motorista'),uid,'native',auth.uid())
 on conflict(organization_id,linked_user_id) where unit_type='technician' and linked_user_id is not null do update set is_active=true,is_sharing=false
 where field_tracking_units.tracking_provider='native' and not field_tracking_units.is_active;
 select t.id into tracker from public.field_tracking_units t where t.organization_id=p_org and t.linked_user_id=uid and t.unit_type='technician' and t.tracking_provider='native' and t.is_active;
 if tracker is null then raise exception 'Rastreador do motorista indisponível.';end if;
 return tracker;
end $function$;

CREATE OR REPLACE FUNCTION public.ingest_traccar_position_internal_v1(p_unique_id_hash text, p_latitude double precision, p_longitude double precision, p_accuracy_m numeric DEFAULT NULL::numeric, p_speed_mps numeric DEFAULT NULL::numeric, p_heading numeric DEFAULT NULL::numeric, p_altitude_m numeric DEFAULT NULL::numeric, p_battery_level numeric DEFAULT NULL::numeric, p_charging boolean DEFAULT NULL::boolean, p_recorded_at timestamp with time zone DEFAULT now(), p_protocol text DEFAULT NULL::text, p_provider_status text DEFAULT NULL::text, p_organization_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(unit_id uuid, organization_id uuid, unit_name text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_unit public.field_tracking_units%rowtype;
  v_driver boolean; v_live boolean;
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
  -- For driver devices, only accept fixes captured inside a journey.
  v_driver := (v_unit.linked_user_id is not null and (
    (v_unit.unit_type='device' and v_unit.tracking_provider='traccar_client')
    or private.is_logistics_driver_user(v_unit.organization_id,v_unit.linked_user_id)));
  v_live := exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and s.ended_at is null and v_recorded_at>=s.started_at);
  if v_driver and not v_live
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and s.ended_at is not null and v_recorded_at between s.started_at and s.ended_at) then
    -- Pending journeys may verify connectivity, never store their coordinates.
    if v_recorded_at>=now()-interval '90 seconds' and exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and s.start_pending and s.ended_at is null) then
      update public.field_tracking_units unit set last_seen_at=now() where unit.id=v_unit.id and unit.organization_id=v_unit.organization_id;
    end if;
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  -- The tracker row lock serializes retries and prevents duplicate historical fixes.
  if exists(select 1 from public.field_tracking_points p where p.organization_id=v_unit.organization_id and p.unit_id=v_unit.id and p.recorded_at=v_recorded_at and p.latitude=p_latitude and p.longitude=p_longitude) then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  if (not v_driver or v_live) and (v_unit.last_recorded_at is null or v_recorded_at>v_unit.last_recorded_at) then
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

CREATE OR REPLACE FUNCTION public.update_paired_field_location_internal_v1(p_tracker_token_hash text, p_latitude double precision, p_longitude double precision, p_accuracy_m numeric DEFAULT NULL::numeric, p_speed_mps numeric DEFAULT NULL::numeric, p_heading numeric DEFAULT NULL::numeric, p_recorded_at timestamp with time zone DEFAULT now(), p_device_label text DEFAULT NULL::text)
 RETURNS TABLE(unit_id uuid, organization_id uuid, unit_name text)
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_unit public.field_tracking_units%rowtype;
  v_recorded_at timestamptz := coalesce(p_recorded_at, now());
begin
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Coordenadas inválidas.' using errcode = '22023';
  end if;

  select tracking_unit.*
    into v_unit
  from public.field_tracking_units as tracking_unit
  where tracking_unit.tracker_token_hash = p_tracker_token_hash
    and tracking_unit.is_active
  limit 1
  for update;

  if v_unit.id is null then
    raise exception 'Rastreador não autorizado.' using errcode = '42501';
  end if;

  if private.is_logistics_driver_user(v_unit.organization_id,v_unit.linked_user_id)
    and not exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and s.ended_at is null and v_recorded_at>=s.started_at and v_recorded_at<=now()+interval '2 minutes') then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;

  update public.field_tracking_units as tracking_unit
  set
    is_sharing = true,
    latitude = p_latitude,
    longitude = p_longitude,
    accuracy_m = p_accuracy_m,
    speed_mps = p_speed_mps,
    heading = p_heading,
    last_seen_at = now(),
    last_recorded_at = v_recorded_at,
    device_label = coalesce(nullif(btrim(coalesce(p_device_label, '')), ''), tracking_unit.device_label)
  where tracking_unit.id = v_unit.id
    and tracking_unit.organization_id = v_unit.organization_id;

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

-- Preserve historical fixes but immediately remove the driver's live marker.
CREATE OR REPLACE FUNCTION private.clear_driver_tracking_on_shift_end()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
begin
 if old.ended_at is null and new.ended_at is not null then
  update public.field_tracking_units t set is_sharing=false,latitude=null,longitude=null,
   accuracy_m=null,speed_mps=null,heading=null,last_seen_at=null,last_recorded_at=null,
   battery_level=null,charging=null,altitude_m=null
  where t.organization_id=new.organization_id and t.id=new.tracker_id and t.linked_user_id is not null
   and ((t.unit_type='device' and t.tracking_provider='traccar_client') or private.is_logistics_driver_user(t.organization_id,t.linked_user_id));
 end if;
 return new;
end
$$;
revoke all on function private.clear_driver_tracking_on_shift_end() from public,anon,authenticated;
create trigger clear_driver_tracking_on_shift_end after update on public.logistics_shifts for each row execute function private.clear_driver_tracking_on_shift_end();

update public.field_tracking_units t set is_sharing=false,latitude=null,longitude=null,
 accuracy_m=null,speed_mps=null,heading=null,last_seen_at=null,last_recorded_at=null,
 battery_level=null,charging=null,altitude_m=null
where t.linked_user_id is not null
 and ((t.unit_type='device' and t.tracking_provider='traccar_client') or private.is_logistics_driver_user(t.organization_id,t.linked_user_id))
 and not exists(select 1 from public.logistics_shifts s where s.organization_id=t.organization_id and s.tracker_id=t.id and s.ended_at is null);
