begin;
alter table public.device_capture_sessions drop constraint device_capture_sessions_capture_context_check;
alter table public.device_capture_sessions add constraint device_capture_sessions_capture_context_check check(capture_context in ('order','product','registration'));
create function public.can_use_registration_capture_v1(p_org uuid,p_user uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare previous_sub text:=current_setting('request.jwt.claim.sub',true); allowed boolean;
begin
 if not exists(select 1 from public.organization_members m join public.profiles p on p.id=m.user_id and p.is_active join public.organizations o on o.id=m.organization_id and o.status='active' where m.organization_id=p_org and m.user_id=p_user and m.status='active') then return false; end if;
 if not exists(select 1 from public.organization_modules m where m.organization_id=p_org and m.module_key='customers' and m.is_enabled) then return false;end if;
 perform set_config('request.jwt.claim.sub',p_user::text,true);
 allowed:=private.has_effective_organization_permission(p_org,'customers.create') or private.has_effective_organization_permission(p_org,'customers.edit') or private.has_effective_organization_permission(p_org,'customers.update');
 perform set_config('request.jwt.claim.sub',coalesce(previous_sub,''),true);
 return coalesce(allowed,false);
end $$;
revoke all on function public.can_use_registration_capture_v1(uuid,uuid) from public,anon,authenticated;
grant execute on function public.can_use_registration_capture_v1(uuid,uuid) to service_role;
commit;
