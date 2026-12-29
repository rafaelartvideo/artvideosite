begin;

alter table public.device_capture_sessions drop constraint if exists device_capture_sessions_capture_context_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_capture_context_check
  check (capture_context in ('order','product','registration','quote','invoice','customer_request'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('customer-request-images','customer-request-images',false,10485760,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;

-- Paths are <organization>/<request>/<image UUID>.<ext>. No OS access is needed.
create policy customer_request_images_read on storage.objects for select to authenticated
using (bucket_id='customer-request-images' and exists (
  select 1 from public.customer_requests r
  where r.organization_id::text=(storage.foldername(name))[1]
    and r.id::text=(storage.foldername(name))[2]
    and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.view')
));

create policy customer_request_images_insert on storage.objects for insert to authenticated
with check (bucket_id='customer-request-images'
  and array_length(storage.foldername(name),1)=2
  and storage.filename(name) ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  and exists (
    select 1 from public.customer_requests r
    where r.organization_id::text=(storage.foldername(name))[1]
      and r.id::text=(storage.foldername(name))[2]
      and (
        private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.update')
        or (r.created_by=(select auth.uid()) and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.create'))
      )
  )
);

-- Other existing permissive Storage rules must never grant arbitrary access.
create policy customer_request_images_read_guard on storage.objects as restrictive for select to authenticated
using (bucket_id<>'customer-request-images' or exists (
  select 1 from public.customer_requests r
  where r.organization_id::text=(storage.foldername(name))[1]
    and r.id::text=(storage.foldername(name))[2]
    and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.view')
));
create policy customer_request_images_insert_guard on storage.objects as restrictive for insert to authenticated
with check (bucket_id<>'customer-request-images' or (
  array_length(storage.foldername(name),1)=2
  and storage.filename(name) ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  and exists (
    select 1 from public.customer_requests r
    where r.organization_id::text=(storage.foldername(name))[1]
      and r.id::text=(storage.foldername(name))[2]
      and (
        private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.update')
        or (r.created_by=(select auth.uid()) and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.create'))
      )
  )
));
create policy customer_request_images_no_anon on storage.objects as restrictive for all to anon
using (bucket_id<>'customer-request-images') with check (bucket_id<>'customer-request-images');
create policy customer_request_images_no_update on storage.objects as restrictive for update to authenticated
using (bucket_id<>'customer-request-images') with check (bucket_id<>'customer-request-images');
create policy customer_request_images_no_delete on storage.objects as restrictive for delete to authenticated
using (bucket_id<>'customer-request-images');
commit;
