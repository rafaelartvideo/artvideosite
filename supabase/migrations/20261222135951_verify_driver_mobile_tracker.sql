CREATE OR REPLACE FUNCTION public.verify_driver_mobile_tracker_v1(p_org uuid,p_shift uuid,p_identifier text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$
 select auth.uid() is not null
 and private.can_access_field_tracking(p_org,'field_tracking.share')
 and private.owns_logistics_shift(p_org,p_shift)
 and length(p_identifier) between 8 and 180
 and exists (
  select 1 from public.logistics_shifts s
  join public.field_tracking_units t on t.organization_id=s.organization_id and t.id=s.tracker_id
  where s.organization_id=p_org and s.id=p_shift and s.ended_at is null
    and t.is_active and t.tracking_provider='traccar_client' and t.unit_type='device'
    and t.linked_user_id=auth.uid()
    and t.traccar_unique_id_hash=encode(extensions.digest('traccar:'||p_identifier,'sha256'),'hex')
 );
$$;
revoke all on function public.verify_driver_mobile_tracker_v1(uuid,uuid,text) from public,anon;
grant execute on function public.verify_driver_mobile_tracker_v1(uuid,uuid,text) to authenticated;
