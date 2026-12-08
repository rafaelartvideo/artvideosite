begin;
alter table public.crm_storage_image_rotations
 drop constraint crm_storage_image_rotations_bucket_id_check,
 drop constraint crm_storage_image_rotations_check,
 add constraint crm_storage_image_rotations_bucket_id_check check(bucket_id in ('logistics-evidence','logistics-vehicle-files','quote-images')),
 add constraint crm_storage_image_rotations_path_org_check check(
  (bucket_id in ('logistics-evidence','logistics-vehicle-files') and split_part(storage_path,'/',1)=organization_id::text)
  or (bucket_id='quote-images' and split_part(storage_path,'/',1)='quotes' and split_part(storage_path,'/',2)=organization_id::text)
 );
alter policy crm_storage_rotation_read on public.crm_storage_image_rotations using (
 bucket_id in ('logistics-evidence','logistics-vehicle-files')
 and private.can_access_field_tracking(organization_id,'field_tracking.view')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
alter policy crm_storage_rotation_insert on public.crm_storage_image_rotations with check (
 bucket_id in ('logistics-evidence','logistics-vehicle-files')
 and private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
alter policy crm_storage_rotation_update on public.crm_storage_image_rotations using (
 bucket_id in ('logistics-evidence','logistics-vehicle-files')
 and private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path))
 with check (
 bucket_id in ('logistics-evidence','logistics-vehicle-files')
 and private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
create policy crm_quote_rotation_read on public.crm_storage_image_rotations for select to authenticated using(
 bucket_id='quote-images' and exists(select 1 from public.quote_media m where m.organization_id=crm_storage_image_rotations.organization_id and m.storage_path=crm_storage_image_rotations.storage_path)
 and exists(select 1 from storage.objects o where o.bucket_id='quote-images' and o.name=crm_storage_image_rotations.storage_path));
create policy crm_quote_rotation_insert on public.crm_storage_image_rotations for insert to authenticated with check(
 bucket_id='quote-images' and private.can_access_shared_organization_resource(organization_id,'quotes','manage')
 and (private.has_effective_organization_permission(organization_id,'quotes.edit') or private.has_effective_organization_permission(organization_id,'quotes.update'))
 and exists(select 1 from public.quote_media m where m.organization_id=crm_storage_image_rotations.organization_id and m.storage_path=crm_storage_image_rotations.storage_path)
 and exists(select 1 from storage.objects o where o.bucket_id='quote-images' and o.name=crm_storage_image_rotations.storage_path));
create policy crm_quote_rotation_update on public.crm_storage_image_rotations for update to authenticated using(
 bucket_id='quote-images' and private.can_access_shared_organization_resource(organization_id,'quotes','manage')
 and (private.has_effective_organization_permission(organization_id,'quotes.edit') or private.has_effective_organization_permission(organization_id,'quotes.update'))
 and exists(select 1 from public.quote_media m where m.organization_id=crm_storage_image_rotations.organization_id and m.storage_path=crm_storage_image_rotations.storage_path)
 and exists(select 1 from storage.objects o where o.bucket_id='quote-images' and o.name=crm_storage_image_rotations.storage_path))
 with check(
 bucket_id='quote-images' and private.can_access_shared_organization_resource(organization_id,'quotes','manage')
 and (private.has_effective_organization_permission(organization_id,'quotes.edit') or private.has_effective_organization_permission(organization_id,'quotes.update'))
 and exists(select 1 from public.quote_media m where m.organization_id=crm_storage_image_rotations.organization_id and m.storage_path=crm_storage_image_rotations.storage_path)
 and exists(select 1 from storage.objects o where o.bucket_id='quote-images' and o.name=crm_storage_image_rotations.storage_path));
notify pgrst,'reload schema';
commit;