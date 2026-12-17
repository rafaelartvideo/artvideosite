create or replace function private.driver_begin_journey_v2(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_recorded timestamptz) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; t public.field_tracking_units%rowtype; p public.logistics_route_plans%rowtype;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null for update;
 if not found then raise exception 'Jornada indisponível.';end if;
 if not s.start_pending then return s.started_at;end if;
 select * into p from public.logistics_route_plans where organization_id=p_org and shift_id=p_shift order by created_at desc,id desc limit 1 for update;
 if p.origin_mode='gps' and p.origin_lat is null then
  select * into t from public.field_tracking_units where organization_id=p_org and id=s.tracker_id and is_active;
  if not found then raise exception 'Rastreador indisponível.';end if;
  -- The driver's explicitly requested phone fix supplies only the departure origin.
  -- Traccar coordinates are deliberately not persisted outside an active journey.
  if t.linked_user_id=auth.uid() and (t.tracking_provider='native' or (t.tracking_provider='traccar_client' and t.unit_type='device' and p_lat is not null)) then
   if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) or p_accuracy is null or not(p_accuracy between 0 and 100) or p_recorded is null or p_recorded<now()-interval '90 seconds' or p_recorded>now()+interval '30 seconds' then raise exception 'GPS impreciso ou desatualizado. Ative a localização e tente novamente.';end if;
   update public.logistics_route_plans set origin_lat=p_lat,origin_lon=p_lon where id=p.id and organization_id=p_org;
  end if;
 end if;
 return private.driver_begin_journey(p_org,p_shift);
end $$;
