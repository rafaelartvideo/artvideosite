-- Aplicativo Union World 1.9.2: perfil do motorista, fotos próprias e número de série.
-- Não apaga nem altera dados. Rollback em docs/android-1.9.2-perfil-rollback.sql.

-- Alterar política de storage.objects pede lock exclusivo: desistir em vez de enfileirar os arquivos.
set lock_timeout = '5s';

create index if not exists logistics_shifts_driver_recent
  on public.logistics_shifts (organization_id, driver_id, started_at desc);

-- Vínculo de motorista ativo de quem chamou, na empresa informada.
create or replace function private.current_logistics_driver(p_org uuid)
returns table(driver_id uuid, employee_id uuid, function_name text, created_at timestamptz)
language sql stable security definer set search_path to '' as $$
  select d.id, e.id, e.function_name, d.created_at
  from public.logistics_drivers d
  join public.employees e on e.id = d.employee_id and e.organization_id = d.organization_id
  where d.organization_id = p_org and d.is_active and e.is_active
    and e.profile_id = (select auth.uid())
    and private.can_access_field_tracking(p_org, 'field_tracking.share')
  order by exists (select 1 from public.logistics_shifts s
             where s.organization_id = p_org and s.driver_id = d.id and s.ended_at is null) desc,
           d.created_at, d.id
  limit 1
$$;

-- Veículo autorizado: o da jornada aberta; sem jornada, o veículo próprio ativo.
-- Veículo da empresa usado em jornada encerrada não conta: pode estar com outra pessoa.
create or replace function private.current_driver_vehicle(p_org uuid)
returns uuid language sql stable security definer set search_path to '' as $$
  select coalesce(
    (select s.vehicle_id from public.logistics_shifts s
      where s.organization_id = p_org and s.driver_id = d.driver_id and s.ended_at is null
      order by s.started_at desc limit 1),
    (select v.id from public.logistics_vehicles v
      where v.organization_id = p_org and v.owner_driver_id = d.driver_id and v.is_active
      order by v.created_at desc limit 1))
  from private.current_logistics_driver(p_org) d
$$;

create or replace function private.driver_profile_summary(p_org uuid)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'deliveries', t.deliveries,
    'pickups', t.pickups,
    'active_since', d.created_at,
    'function_name', d.function_name,
    'photo_path', (
      select p.storage_path from public.entities n
      join public.registration_photos p on p.entity_id = n.id and p.organization_id = n.organization_id
      where n.organization_id = p_org and n.legacy_employee_id = d.employee_id
      order by p.updated_at desc limit 1),
    'vehicle', (
      select jsonb_build_object('name', v.name, 'plate', v.plate, 'brand', v.brand, 'model', v.model,
        'fuel_type', v.fuel_type, 'urban_kml', v.urban_kml, 'gnv_urban_kmm3', v.gnv_urban_kmm3,
        'tank_liters', v.tank_liters, 'photo_path', (
          select f from unnest(v.registration_photos) f where split_part(f, '/', 4) like 'vehicle-%' limit 1))
      from public.logistics_vehicles v
      where v.organization_id = p_org and v.id = private.current_driver_vehicle(p_org)))
  from private.current_logistics_driver(p_org) d
  cross join lateral (
    select count(*) filter (where j.kind = 'delivery' and j.status = 'delivered') as deliveries,
           count(*) filter (where j.kind = 'pickup' and j.status in ('collected', 'received')) as pickups
    from public.logistics_shifts s
    join public.logistics_jobs j on j.organization_id = s.organization_id and j.shift_id = s.id
    where s.organization_id = p_org and s.driver_id = d.driver_id
  ) t
$$;

create or replace function public.driver_profile_summary_v1(p_org uuid)
returns jsonb language sql stable set search_path to '' as
$$ select private.driver_profile_summary(p_org) $$;

create or replace function private.driver_vehicle_photo_access(p_name text)
returns boolean language sql stable security definer set search_path to '' as $$
  select (select auth.uid()) is not null
    and split_part(p_name, '/', 4) ~ '^vehicle-[0-9a-f-]{36}[.](jpg|png|webp)$'
    and exists (
      select 1 from public.logistics_vehicles v
      where v.organization_id::text = split_part(p_name, '/', 1)
        and v.id::text = split_part(p_name, '/', 2)
        and p_name = any(v.registration_photos)
        and v.id = private.current_driver_vehicle(v.organization_id))
$$;

revoke all on function private.current_logistics_driver(uuid) from public, anon, authenticated, service_role;
revoke all on function private.current_driver_vehicle(uuid) from public, anon, authenticated, service_role;
revoke all on function private.driver_profile_summary(uuid) from public, anon, authenticated, service_role;
revoke all on function public.driver_profile_summary_v1(uuid) from public, anon, authenticated, service_role;
revoke all on function private.driver_vehicle_photo_access(text) from public, anon, authenticated, service_role;
grant execute on function private.driver_profile_summary(uuid) to authenticated;
grant execute on function public.driver_profile_summary_v1(uuid) to authenticated;
grant execute on function private.driver_vehicle_photo_access(text) to authenticated;

-- Foto do próprio motorista (bucket privado, só URL assinada).
CREATE OR REPLACE FUNCTION private.can_read_registration_photo(p_org uuid, p_entity uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select auth.uid() is not null and exists(select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org and (
 private.has_effective_organization_permission(p_org,'customers.view') or private.can_write_registration_photo(p_org,p_entity) or
 (private.can_access_field_tracking(p_org,'field_tracking.view') and exists(select 1 from public.logistics_drivers d where d.organization_id=p_org and d.employee_id=e.legacy_employee_id)) or
 exists(select 1 from private.current_logistics_driver(p_org) me where me.employee_id=e.legacy_employee_id)))
$function$;

-- Foto do veículo autorizado. Placa, documentos e comprovantes continuam só com a gestão.
alter policy fleet_files_read on storage.objects using (
  bucket_id = 'logistics-vehicle-files'
  and (private.vehicle_file_access(name, false) or private.driver_vehicle_photo_access(name)));
alter policy fleet_files_read_guard on storage.objects using (
  bucket_id <> 'logistics-vehicle-files'
  or private.vehicle_file_access(name, false) or private.driver_vehicle_photo_access(name));

-- Número de série do equipamento nas paradas da jornada aberta (chave nova; versões antigas ignoram).
CREATE OR REPLACE FUNCTION public.driver_app_snapshot_v1(p_org uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
declare uid uuid:=(select auth.uid()); ctx jsonb; sid uuid; jobs jsonb; plan jsonb;
begin
 if uid is null then return null; end if;
 ctx:=private.driver_portal_context(p_org);
 if ctx is null then return null; end if;
 sid:=(ctx->'shift'->>'id')::uuid;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.window_start nulls last,x.id),'[]'::jsonb) into jobs from (
  select j.id,j.order_id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.notes,j.recipient,j.collect_payment,
   j.loaded_at,j.arrived_at,j.collected_at,j.finished_at,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) end as customer_name,
   case when j.status in ('assigned','loaded','arrived') then coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) end as customer_phone,
   jsonb_build_object(
    'type',coalesce(nullif(ce.equipment_type_name,''),et.name,split_part(j.pickup_equipment,' · ',1)),
    'brand',coalesce(nullif(ce.equipment_brand_name,''),eb.name,nullif(split_part(j.pickup_equipment,' · ',2),'')),
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model),
    'serial_number',ce.serial_number) as equipment,
   case when j.kind='delivery' and j.status in ('assigned','loaded','arrived') then (
     select m.storage_path from public.service_order_media l
     join public.media m on m.id=l.media_id and m.organization_id=j.organization_id
     where l.service_order_id=o.id and l.sort_order>=500 and l.sort_order<1000
       and m.bucket_id='service-images' and nullif(m.storage_path,'') is not null
     order by l.sort_order,l.id limit 1) end as label_path,
   case when j.kind='delivery' and j.order_id is not null then private.order_released_for_delivery(j.organization_id,j.order_id) else true end as released,
   (select d.started_at from public.logistics_displacements d where d.organization_id=j.organization_id and d.job_id=j.id) as displacement_at,
   exists(select 1 from storage.objects x where x.bucket_id='logistics-evidence'
     and x.name like j.organization_id::text||'/'||j.id::text||'/'||uid::text||'/photo-%'
     and x.created_at>=coalesce(j.arrived_at,j.created_at)) as has_photo
  from public.logistics_jobs j
  left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id
  left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id
  left join public.customer_equipments ce on ce.id=o.customer_equipment_id and ce.organization_id=j.organization_id
  left join public.equipment_types et on et.id=coalesce(o.equipment_type_id,j.pickup_equipment_type_id) and et.organization_id=j.organization_id
  left join public.equipment_brands eb on eb.id=o.equipment_brand_id and eb.organization_id=j.organization_id
  left join public.equipment_models em on em.id=o.equipment_model_id and em.organization_id=j.organization_id
  where j.organization_id=p_org and j.shift_id=sid
  order by j.window_start nulls last,j.id limit 201
 ) x;
 select to_jsonb(p) into plan from (
  select rp.stops,rp.origin_address,rp.origin_lat,rp.origin_lon,rp.destination,rp.return_to_origin
  from public.logistics_route_plans rp where rp.organization_id=p_org and rp.shift_id=sid
  order by rp.created_at desc,rp.id desc limit 1) p;
 return ctx || jsonb_build_object('jobs',jobs,'plan',coalesce(plan,'{}'::jsonb),'server_time',now());
end $$;

notify pgrst, 'reload schema';
reset lock_timeout;
