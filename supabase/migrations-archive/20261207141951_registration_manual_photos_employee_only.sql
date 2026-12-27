begin;
create or replace function private.can_write_registration_photo(p_org uuid,p_entity uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(
 select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org
 and exists(select 1 from public.entity_roles r where r.entity_id=e.id and r.role='employee' and r.is_active)
 and (private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update') or (e.created_by=auth.uid() and private.has_effective_organization_permission(p_org,'customers.create'))))
$$;
alter policy registration_photo_storage_insert on storage.objects with check (
 bucket_id='registration-photos' and exists(select 1 from public.entities e
 where e.organization_id::text=(storage.foldername(objects.name))[1]
 and e.id::text=(storage.foldername(objects.name))[2]
 and private.can_write_registration_photo(e.organization_id,e.id))
);
commit;