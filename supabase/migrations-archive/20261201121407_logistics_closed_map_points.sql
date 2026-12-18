set local lock_timeout='5s';
-- Historical positions are read only for the authorized manager or the assigned driver.
create function private.logistics_closed_map_points(p_org uuid,p_shift uuid,p_driver_only boolean default true) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; points jsonb;
begin
 if auth.uid() is null then raise exception 'Acesso negado.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is not null;
 if not found then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 if not (not coalesce(p_driver_only,true) and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')) and not (private.can_access_field_tracking(p_org,'field_tracking.share') and exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id and d.is_active and e.is_active and e.profile_id=auth.uid())) then raise exception 'Acesso negado.' using errcode='42501';end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.recorded_at,x.id),'[]'::jsonb) into points from (
 select t.id,t.latitude,t.longitude,t.accuracy_m,t.recorded_at from public.field_tracking_points t where t.organization_id=p_org and t.unit_id=s.tracker_id and t.recorded_at between s.started_at and s.ended_at order by t.recorded_at desc,t.id desc limit 5001
 ) x;
 return points;
end $$;
revoke all on function private.logistics_closed_map_points(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function private.logistics_closed_map_points(uuid,uuid,boolean) to authenticated;
create function public.logistics_closed_map_points(p_org uuid,p_shift uuid,p_driver_only boolean default true) returns jsonb language sql stable security invoker set search_path='' as $$select private.logistics_closed_map_points(p_org,p_shift,p_driver_only)$$;
revoke all on function public.logistics_closed_map_points(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.logistics_closed_map_points(uuid,uuid,boolean) to authenticated;
