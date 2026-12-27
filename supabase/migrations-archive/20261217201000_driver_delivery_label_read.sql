-- Drivers can read only the label of a delivery assigned to their own open shift.
set local lock_timeout='3s';
create or replace function private.driver_delivery_label_path(p_org uuid,p_job uuid)
returns text language sql stable security definer set search_path='' as $$
 select m.storage_path
 from public.logistics_jobs j
 join public.service_orders o on o.id=j.order_id and o.organization_id=j.organization_id
 join public.service_order_media l on l.service_order_id=o.id
 join public.media m on m.id=l.media_id and m.organization_id=j.organization_id
 where j.organization_id=p_org and j.id=p_job and j.kind='delivery'
 and j.status in ('assigned','loaded','arrived')
 and private.owns_logistics_shift(j.organization_id,j.shift_id)
 and l.sort_order>=500 and l.sort_order<1000 and m.bucket_id='service-images'
 and m.storage_path is not null and m.storage_path<>''
 order by l.sort_order,l.id limit 1
$$;
revoke all on function private.driver_delivery_label_path(uuid,uuid) from public,anon,authenticated;
grant execute on function private.driver_delivery_label_path(uuid,uuid) to authenticated;
create or replace function public.driver_delivery_label_path(p_org uuid,p_job uuid)
returns text language sql stable security invoker set search_path='' as $$
 select private.driver_delivery_label_path(p_org,p_job)
$$;
revoke all on function public.driver_delivery_label_path(uuid,uuid) from public,anon,authenticated;
grant execute on function public.driver_delivery_label_path(uuid,uuid) to authenticated;
create or replace function private.can_read_driver_delivery_label(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select (select auth.uid()) is not null and exists(
 select 1 from public.media m
 join public.service_order_media l on l.media_id=m.id
 join public.service_orders o on o.id=l.service_order_id and o.organization_id=m.organization_id
 join public.logistics_jobs j on j.order_id=o.id and j.organization_id=o.organization_id
 where m.bucket_id='service-images' and m.storage_path=p_path
 and l.sort_order>=500 and l.sort_order<1000
 and j.kind='delivery' and j.status in ('assigned','loaded','arrived')
 and private.owns_logistics_shift(j.organization_id,j.shift_id))
$$;
revoke all on function private.can_read_driver_delivery_label(text) from public,anon,authenticated;
grant execute on function private.can_read_driver_delivery_label(text) to authenticated;
create policy driver_delivery_label_storage_select on storage.objects for select to authenticated
using (bucket_id='service-images' and private.can_read_driver_delivery_label(name));
