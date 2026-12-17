set local lock_timeout='3s';
create or replace function private.driver_begin_journey_v2(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_recorded timestamptz) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; t public.field_tracking_units%rowtype; p public.logistics_route_plans%rowtype;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null for update;
 if not found then raise exception 'Jornada indisponível.';end if;
 if not s.start_pending then return s.started_at;end if;
 select * into t from public.field_tracking_units where organization_id=p_org and id=s.tracker_id and is_active;
 if not found then raise exception 'GPS indisponível. Solicite a vinculação do rastreador.';end if;
 if t.tracking_provider='native' and t.linked_user_id=auth.uid() then
  if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) or p_accuracy is null or not(p_accuracy between 0 and 100) or p_recorded is null or p_recorded<now()-interval '90 seconds' or p_recorded>now()+interval '30 seconds' then raise exception 'GPS impreciso ou desatualizado. Ative a localização e tente novamente.';end if;
 elsif t.tracking_provider='traccar_client' then
  -- Pending dedicated clients send a fresh contact without persisting pre-journey coordinates.
  if t.last_seen_at is null or t.last_seen_at<now()-interval '120 seconds' or t.last_seen_at>now()+interval '30 seconds' then raise exception 'GPS sem sinal recente. Ative o aplicativo GPS antes de iniciar.';end if;
 else
  if not t.is_sharing or t.last_seen_at is null or t.last_seen_at<now()-interval '120 seconds' or t.last_seen_at>now()+interval '30 seconds' or t.last_recorded_at is null or t.last_recorded_at<now()-interval '120 seconds' or t.last_recorded_at>now()+interval '30 seconds' or t.latitude is null or t.longitude is null or not(t.latitude between -90 and 90 and t.longitude between -180 and 180) then raise exception 'GPS sem posição recente. Ative o rastreador antes de iniciar.';end if;
 end if;
 select * into p from public.logistics_route_plans where organization_id=p_org and shift_id=p_shift order by created_at desc,id desc limit 1 for update;
 if p.origin_mode='gps' and p.origin_lat is null then
  select * into t from public.field_tracking_units where organization_id=p_org and id=s.tracker_id and is_active;
  if not found then raise exception 'Rastreador indisponível.';end if;
  if t.tracking_provider='native' and t.linked_user_id=auth.uid() then
   if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) or p_accuracy is null or not(p_accuracy between 0 and 100) or p_recorded is null or p_recorded<now()-interval '90 seconds' or p_recorded>now()+interval '30 seconds' then raise exception 'GPS impreciso ou desatualizado. Ative a localização e tente novamente.';end if;
   update public.logistics_route_plans set origin_lat=p_lat,origin_lon=p_lon where id=p.id and organization_id=p_org;
  end if;
 end if;
 return private.driver_begin_journey(p_org,p_shift);
end $$;
-- Prevent bypassing the v2 GPS check via the former public start function.
revoke execute on function public.driver_begin_journey(uuid,uuid) from authenticated;
revoke execute on function private.driver_begin_journey(uuid,uuid) from authenticated;

create or replace function private.driver_job_equipment(p_org uuid,p_job uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('type',coalesce(nullif(ce.equipment_type_name,''),et.name,split_part(j.pickup_equipment,' · ',1)), 'brand',coalesce(nullif(ce.equipment_brand_name,''),eb.name,nullif(split_part(j.pickup_equipment,' · ',2),'')), 'model',coalesce(nullif(ce.equipment_model_name,''),em.name,o.model))
 from public.logistics_jobs j
 left join public.service_orders o on o.id=j.order_id and o.organization_id=j.organization_id
 left join public.customer_equipments ce on ce.id=o.customer_equipment_id and ce.organization_id=j.organization_id
 left join public.equipment_types et on et.id=coalesce(o.equipment_type_id,j.pickup_equipment_type_id) and et.organization_id=j.organization_id
 left join public.equipment_brands eb on eb.id=o.equipment_brand_id and eb.organization_id=j.organization_id
 left join public.equipment_models em on em.id=o.equipment_model_id and em.organization_id=j.organization_id
 where j.organization_id=p_org and j.id=p_job and j.status in ('assigned','loaded','arrived') and private.owns_logistics_shift(j.organization_id,j.shift_id)
$$;
revoke all on function private.driver_job_equipment(uuid,uuid) from public,anon,authenticated;
grant execute on function private.driver_job_equipment(uuid,uuid) to authenticated;
create function public.driver_job_equipment(p_org uuid,p_job uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.driver_job_equipment(p_org,p_job) $$;
revoke all on function public.driver_job_equipment(uuid,uuid) from public,anon,authenticated;
grant execute on function public.driver_job_equipment(uuid,uuid) to authenticated;

-- A photo of the operation, not necessarily of a residence, is required from the assigned driver.
create function private.require_driver_operation_photo() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.status='arrived' and new.status in ('collected','delivered') and private.owns_logistics_shift(old.organization_id,old.shift_id) then
  if not exists(select 1 from storage.objects x where x.bucket_id='logistics-evidence'
    and x.name like old.organization_id::text||'/'||old.id::text||'/'||auth.uid()::text||'/photo-%'
    and x.created_at>=coalesce(old.arrived_at,old.created_at)) then
   raise exception 'Registre uma foto de evidência da operação antes de confirmar.';
  end if;
 end if;
 return new;
end $$;
revoke all on function private.require_driver_operation_photo() from public,anon,authenticated;
create trigger aa_driver_operation_photo before update of status on public.logistics_jobs for each row execute function private.require_driver_operation_photo();
