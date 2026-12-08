begin;
create table public.crm_storage_image_rotations (
 organization_id uuid not null references public.organizations(id) on delete cascade,
 bucket_id text not null check(bucket_id in ('logistics-evidence','logistics-vehicle-files')),
 storage_path text not null,
 rotation_degrees smallint not null check(rotation_degrees in (0,90,180,270)),
 updated_at timestamptz not null default now(),
 primary key(organization_id,bucket_id,storage_path),
 check(split_part(storage_path,'/',1)=organization_id::text),
 check(storage_path ~* '\.(jpg|jpeg|png|webp)$' and split_part(storage_path,'/',4) not like 'signature-%')
);
alter table public.crm_storage_image_rotations enable row level security;
revoke all on public.crm_storage_image_rotations from anon,public,authenticated;
grant select,insert,update on public.crm_storage_image_rotations to authenticated;
create policy crm_storage_rotation_read on public.crm_storage_image_rotations for select to authenticated
 using (private.can_access_field_tracking(organization_id,'field_tracking.view')
   and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
create policy crm_storage_rotation_insert on public.crm_storage_image_rotations for insert to authenticated
 with check (private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
create policy crm_storage_rotation_update on public.crm_storage_image_rotations for update to authenticated
 using (private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path))
 with check (private.can_access_field_tracking(organization_id,'field_tracking.view')
 and private.can_access_field_tracking(organization_id,'field_tracking.manage')
 and exists(select 1 from storage.objects o where o.bucket_id=crm_storage_image_rotations.bucket_id and o.name=crm_storage_image_rotations.storage_path));
-- No client can delete evidence or change the identity of an existing rotation.
create function private.guard_crm_storage_rotation_identity() returns trigger language plpgsql set search_path='' as $$
begin
 if (new.organization_id,new.bucket_id,new.storage_path) is distinct from (old.organization_id,old.bucket_id,old.storage_path) then
 raise exception 'Identidade da imagem não pode ser alterada.' using errcode='42501'; end if;
 new.updated_at=now(); return new;
end $$;
revoke all on function private.guard_crm_storage_rotation_identity() from public,anon,authenticated;
create trigger guard_crm_storage_rotation_identity before update on public.crm_storage_image_rotations
 for each row execute function private.guard_crm_storage_rotation_identity();
notify pgrst,'reload schema';
commit;