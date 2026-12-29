begin;
-- Permit removal only for users who can view and update this exact tenant's request.
create policy customer_request_images_delete on storage.objects for delete to authenticated
using (bucket_id='customer-request-images' and array_length(storage.foldername(name),1)=2
  and storage.filename(name) ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  and exists (
    select 1 from public.customer_requests r
    where r.organization_id::text=(storage.foldername(name))[1]
      and r.id::text=(storage.foldername(name))[2]
      and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.view')
      and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.update')
  ));
alter policy customer_request_images_no_delete on storage.objects to authenticated
using (bucket_id<>'customer-request-images' or (array_length(storage.foldername(name),1)=2
  and storage.filename(name) ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'
  and exists (
    select 1 from public.customer_requests r
    where r.organization_id::text=(storage.foldername(name))[1]
      and r.id::text=(storage.foldername(name))[2]
      and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.view')
      and private.has_tenant_module_permission(r.organization_id,'customer_requests','customer_requests.update')
  )));
alter policy customer_request_images_no_delete on storage.objects rename to customer_request_images_delete_guard;
commit;
