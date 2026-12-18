begin;
create function private.can_use_registration_capture_v1(p_org uuid,p_user uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare previous_sub text:=current_setting('request.jwt.claim.sub',true); allowed boolean;
begin
 if not exists(select 1 from public.organization_members m join public.profiles p on p.id=m.user_id and p.is_active join public.organizations o on o.id=m.organization_id and o.status='active' where m.organization_id=p_org and m.user_id=p_user and m.status='active') then return false; end if;
 if not exists(select 1 from public.organization_modules m where m.organization_id=p_org and m.module_key='customers' and m.is_enabled) then return false;end if;
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 allowed:=private.has_effective_organization_permission(p_org,'customers.create') or private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update');
 perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
 return coalesce(allowed,false);
end $$;
revoke all on function private.can_use_registration_capture_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function private.can_use_registration_capture_v1(uuid,uuid) to service_role;
create or replace function public.can_use_registration_capture_v1(p_org uuid,p_user uuid)
returns boolean language sql security invoker set search_path='' as $$ select private.can_use_registration_capture_v1(p_org,p_user); $$;
revoke all on function public.can_use_registration_capture_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.can_use_registration_capture_v1(uuid,uuid) to service_role;
create function private.list_driver_registration_photos(p_org uuid)
returns table(employee_id uuid,storage_path text) language sql stable security definer set search_path='' as $$
 select d.employee_id,p.storage_path from public.logistics_drivers d join public.entities e on e.legacy_employee_id=d.employee_id and e.organization_id=d.organization_id
 join public.registration_photos p on p.entity_id=e.id and p.organization_id=e.organization_id
 where d.organization_id=p_org and auth.uid() is not null and private.can_access_field_tracking(p_org,'field_tracking.view');
$$;
revoke all on function private.list_driver_registration_photos(uuid) from public,anon;
grant execute on function private.list_driver_registration_photos(uuid) to authenticated;
create function public.list_driver_registration_photos_v1(p_org uuid)
returns table(employee_id uuid,storage_path text) language sql stable security invoker set search_path='' as $$ select * from private.list_driver_registration_photos(p_org); $$;
revoke all on function public.list_driver_registration_photos_v1(uuid) from public,anon;
grant execute on function public.list_driver_registration_photos_v1(uuid) to authenticated;
commit;
