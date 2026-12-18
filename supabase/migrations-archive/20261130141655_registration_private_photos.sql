begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('registration-photos','registration-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
create table public.registration_photos(
 entity_id uuid primary key references public.entities(id) on delete cascade,
 organization_id uuid not null references public.organizations(id),
 storage_path text not null,
 updated_at timestamptz not null default now(),
 constraint registration_photo_path check(storage_path like organization_id::text||'/'||entity_id::text||'/%')
);
alter table public.registration_photos enable row level security;
grant select,insert,update on public.registration_photos to authenticated;
create function private.can_write_registration_photo(p_org uuid,p_entity uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org and (
 private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update') or
 (e.created_by=auth.uid() and private.has_effective_organization_permission(p_org,'customers.create'))))
$$;
create function private.can_read_registration_photo(p_org uuid,p_entity uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.entities e where e.id=p_entity and e.organization_id=p_org and (
 private.has_effective_organization_permission(p_org,'customers.view') or private.can_write_registration_photo(p_org,p_entity) or
 (private.can_access_field_tracking(p_org,'field_tracking.view') and exists(select 1 from public.logistics_drivers d where d.organization_id=p_org and d.employee_id=e.legacy_employee_id))))
$$;
revoke all on function private.can_write_registration_photo(uuid,uuid),private.can_read_registration_photo(uuid,uuid) from public,anon;
grant execute on function private.can_write_registration_photo(uuid,uuid),private.can_read_registration_photo(uuid,uuid) to authenticated;
create policy registration_photo_read on public.registration_photos for select to authenticated using(private.can_read_registration_photo(organization_id,entity_id));
create policy registration_photo_insert on public.registration_photos for insert to authenticated with check(private.can_write_registration_photo(organization_id,entity_id));
create policy registration_photo_update on public.registration_photos for update to authenticated using(private.can_write_registration_photo(organization_id,entity_id)) with check(private.can_write_registration_photo(organization_id,entity_id));
create policy registration_photo_storage_select on storage.objects for select to authenticated using(bucket_id='registration-photos' and exists(select 1 from public.registration_photos p where p.storage_path=name and private.can_read_registration_photo(p.organization_id,p.entity_id)));
create policy registration_photo_storage_insert on storage.objects for insert to authenticated with check(bucket_id='registration-photos' and exists(select 1 from public.entities e where e.organization_id::text=(storage.foldername(name))[1] and e.id::text=(storage.foldername(name))[2] and private.can_write_registration_photo(e.organization_id,e.id)));
create policy registration_photo_storage_delete on storage.objects for delete to authenticated using(bucket_id='registration-photos' and owner_id=auth.uid()::text and not exists(select 1 from public.registration_photos p where p.storage_path=name));
create function private.validate_registration_photo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.entity_id<>old.entity_id or new.organization_id<>old.organization_id) then raise exception 'Vínculo da foto não pode ser alterado'; end if;
 if not exists(select 1 from public.entities e where e.id=new.entity_id and e.organization_id=new.organization_id) or not exists(select 1 from storage.objects o where o.bucket_id='registration-photos' and o.name=new.storage_path and (o.owner_id=auth.uid()::text or (tg_op='UPDATE' and new.storage_path=old.storage_path))) then raise exception 'Foto inválida ou fora da empresa'; end if;
 new.updated_at=now(); return new;
end $$;
revoke all on function private.validate_registration_photo() from public,anon,authenticated;
create trigger validate_registration_photo before insert or update on public.registration_photos for each row execute function private.validate_registration_photo();
commit;;
