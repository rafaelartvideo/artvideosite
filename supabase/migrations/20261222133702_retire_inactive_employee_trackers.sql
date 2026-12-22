-- Retire trackers of confirmed inactive employees without deleting location
-- history, changing an active employee, or interrupting an open logistics shift.
update public.field_tracking_units unit
set is_active = false, is_sharing = false, updated_at = now()
where unit.is_active
  and unit.linked_user_id is not null
    and exists (
      select 1 from public.employees employee
      where employee.organization_id = unit.organization_id
        and employee.profile_id = unit.linked_user_id
        and employee.is_active = false
    )
    and not exists (
      select 1 from public.employees employee
      where employee.organization_id = unit.organization_id
        and employee.profile_id = unit.linked_user_id
        and employee.is_active = true
    )
  and not exists (
    select 1 from public.logistics_shifts shift
    where shift.organization_id = unit.organization_id
      and shift.tracker_id = unit.id
      and shift.ended_at is null
  );

-- Do not show trackers of subsequently inactivated employees on the live map.
-- Retain the existing organization/permission guard and return contract.
CREATE OR REPLACE FUNCTION public.list_field_tracking_units_v3(p_organization_id uuid)
 RETURNS TABLE(id uuid, organization_id uuid, unit_type text, name text, linked_user_id uuid, device_label text, identifier_type text, identifier_value text, tracking_provider text, traccar_unique_id_hint text, battery_level numeric, charging boolean, altitude_m numeric, provider_protocol text, provider_status text, paired_at timestamp with time zone, paired_device_label text, is_active boolean, is_sharing boolean, latitude double precision, longitude double precision, accuracy_m numeric, speed_mps numeric, heading numeric, last_seen_at timestamp with time zone, last_recorded_at timestamp with time zone, updated_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select
    unit.id,
    unit.organization_id,
    unit.unit_type,
    unit.name,
    unit.linked_user_id,
    unit.device_label,
    unit.identifier_type,
    unit.identifier_value,
    unit.tracking_provider,
    unit.traccar_unique_id_hint,
    unit.battery_level,
    unit.charging,
    unit.altitude_m,
    unit.provider_protocol,
    unit.provider_status,
    unit.paired_at,
    unit.paired_device_label,
    unit.is_active,
    unit.is_sharing,
    unit.latitude,
    unit.longitude,
    unit.accuracy_m,
    unit.speed_mps,
    unit.heading,
    unit.last_seen_at,
    unit.last_recorded_at,
    unit.updated_at
  from public.field_tracking_units unit
  where unit.organization_id = p_organization_id
    and unit.is_active
    and not (unit.linked_user_id is not null
    and exists (
      select 1 from public.employees employee
      where employee.organization_id = unit.organization_id
        and employee.profile_id = unit.linked_user_id
        and employee.is_active = false
    )
    and not exists (
      select 1 from public.employees employee
      where employee.organization_id = unit.organization_id
        and employee.profile_id = unit.linked_user_id
        and employee.is_active = true
    ))
    and private.can_access_field_tracking(p_organization_id, 'field_tracking.view')
  order by
    case when unit.is_sharing then 0 else 1 end,
    unit.last_seen_at desc nulls last,
    unit.name;
$function$;
