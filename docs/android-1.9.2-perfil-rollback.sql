-- Desfaz supabase/migrations/*_driver_app_profile.sql. Só rodar se for preciso reverter.
-- O aplicativo 1.9.2 continua funcionando sem estas funções. Depois de rodar, marcar a versão da migration
-- como revertida no histórico (supabase migration repair --status reverted <versão>).
begin;
set local lock_timeout = '5s';

alter policy fleet_files_read on storage.objects using (
  bucket_id = 'logistics-vehicle-files' and private.vehicle_file_access(name, false));
alter policy fleet_files_read_guard on storage.objects using (
  bucket_id <> 'logistics-vehicle-files' or private.vehicle_file_access(name, false));

CREATE OR REPLACE FUNCTION private.can_read_registration_photo(p_org uuid, p_entity uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select auth.uid() is not null and exists(select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org and (
 private.has_effective_organization_permission(p_org,'customers.view') or private.can_write_registration_photo(p_org,p_entity) or
 (private.can_access_field_tracking(p_org,'field_tracking.view') and exists(select 1 from public.logistics_drivers d where d.organization_id=p_org and d.employee_id=e.legacy_employee_id))))
$function$;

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
    'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model)) as equipment,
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

drop function public.driver_profile_summary_v1(uuid);
drop function private.driver_profile_summary(uuid);
drop function private.driver_vehicle_photo_access(text);
drop function private.current_driver_vehicle(uuid);
drop function private.current_logistics_driver(uuid);

drop index if exists public.logistics_shifts_driver_recent;

notify pgrst, 'reload schema';
commit;
