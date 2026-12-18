set local lock_timeout='5s';
-- Existing open and historical journeys retain their state. New planned journeys are reserved, not yet started.
alter table public.logistics_shifts add column start_pending boolean not null default false,
 add column planned_start_at timestamptz,
 add constraint logistics_pending_not_closed check(not start_pending or ended_at is null);
grant insert (start_pending,planned_start_at) on public.logistics_shifts to authenticated;
CREATE OR REPLACE FUNCTION private.validate_logistics_shift()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='INSERT' then
    -- Lock driver and vehicle rows to serialize status changes with shift creation.
    perform 1 from public.logistics_drivers d where d.organization_id=new.organization_id and d.id=new.driver_id for share;
    perform 1 from public.logistics_vehicles v where v.organization_id=new.organization_id and v.id=new.vehicle_id for share;
    if not exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=new.organization_id and d.id=new.driver_id and d.is_active and e.is_active)
    or not exists(select 1 from public.logistics_vehicles v where v.organization_id=new.organization_id and v.id=new.vehicle_id and v.is_active)
    or not exists(select 1 from public.field_tracking_units t where t.organization_id=new.organization_id and t.id=new.tracker_id and t.is_active) then
      raise exception 'Motorista, veículo ou rastreador indisponível.';
    end if;
    if new.initial_odometer_km < coalesce((select max(s.final_odometer_km) from public.logistics_shifts s where s.organization_id=new.organization_id and s.vehicle_id=new.vehicle_id),0) then
      raise exception 'Hodômetro inicial inferior ao último valor registrado.';
    end if;
  else
    if old.ended_at is not null then raise exception 'Jornada já encerrada.'; end if;
    if old.start_pending and not new.start_pending then
      if auth.uid() is null or not private.owns_logistics_shift(old.organization_id,old.id) then raise exception 'Somente o motorista vinculado pode iniciar a jornada.' using errcode='42501';end if;
      if new.return_checklist is not null or new.final_odometer_km is not null or new.ended_at is not null then raise exception 'Início de jornada inválido.';end if;
      new.started_at:=now();
      return new;
    end if;
    if old.start_pending then raise exception 'A jornada deve ser iniciada pelo motorista.';end if;
    if new.start_pending is distinct from old.start_pending then raise exception 'A jornada não pode retornar à espera.';end if;
    if (new.final_odometer_km is not null and old.initial_odometer_km is not null and new.final_odometer_km < old.initial_odometer_km) or new.return_checklist is null then
      raise exception 'Confira o checklist de retorno e a leitura do veículo, se informada.';
    end if;
    new.ended_at := now(); new.ended_by := auth.uid();
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION private.guard_logistics_shift_close()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if old.start_pending and not new.start_pending then return new;end if;
  if old.start_pending then raise exception 'A jornada ainda não foi iniciada.';end if;
  if exists(select 1 from public.logistics_jobs j where j.organization_id=old.organization_id and j.shift_id=old.id and j.status not in ('received','delivered','cancelled')) then
    raise exception 'Existem coletas ou entregas pendentes nesta jornada.';
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION private.driver_portal_context(p_org uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; result jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then return null;end if;
 select sh.* into s from public.logistics_shifts sh join public.logistics_drivers d on d.organization_id=sh.organization_id and d.id=sh.driver_id
 join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where sh.organization_id=p_org and sh.ended_at is null and d.is_active and e.is_active and e.profile_id=auth.uid() limit 1;
 if not found or not private.owns_logistics_shift(p_org,s.id) then return null;end if;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('shift',jsonb_build_object('id',s.id,'driver_id',s.driver_id,'vehicle_id',s.vehicle_id,'tracker_id',s.tracker_id,'started_at',s.started_at,'start_pending',s.start_pending,'planned_start_at',s.planned_start_at,'initial_odometer_km',s.initial_odometer_km,'departure_checklist',s.departure_checklist),
 'vehicle',jsonb_build_object('name',v.name,'plate',v.plate,'brand',v.brand,'model',v.model,'vehicle_type',v.vehicle_type,'color_hex',v.color_hex,'urban_kml',v.urban_kml,'tank_liters',v.tank_liters,'fuel_type',v.fuel_type,'gnv_urban_kmm3',v.gnv_urban_kmm3,'gnv_capacity_m3',v.gnv_capacity_m3,'maintenance_due',v.maintenance_due),
 'tracker',(select jsonb_build_object('is_active',t.is_active,'is_sharing',t.is_sharing,'last_seen_at',t.last_seen_at,'last_recorded_at',t.last_recorded_at,'speed_mps',t.speed_mps) from public.field_tracking_units t where t.organization_id=p_org and t.id=s.tracker_id),
 'contacts',coalesce((select jsonb_agg(row_to_json(x)) from (select j.id,coalesce(j.pickup_contact,nullif(c.full_name,''),c.trade_name,c.legal_name) as name,coalesce(j.pickup_phone,nullif(c.whatsapp,''),c.phone) as phone,coalesce(j.pickup_equipment,o.model) as equipment from public.logistics_jobs j left join public.service_orders o on o.organization_id=j.organization_id and o.id=j.order_id left join public.customers c on c.organization_id=j.organization_id and c.id=o.customer_id where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived') order by j.window_start limit 200) x),'[]'::jsonb),
 'displacements',coalesce((select jsonb_agg(jsonb_build_object('job_id',d.job_id,'started_at',d.started_at)) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=s.id),'[]'::jsonb)) into result;
 return result;
end $function$;
CREATE OR REPLACE FUNCTION private.driver_portal_trip(p_org uuid, p_shift uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 select coalesce(jsonb_agg(row_to_json(p) order by p.recorded_at,p.id),'[]'::jsonb) into result from (
 select t.id,t.latitude,t.longitude,t.accuracy_m,t.recorded_at from public.field_tracking_points t join public.logistics_shifts s on s.organization_id=t.organization_id and s.tracker_id=t.unit_id
 where s.organization_id=p_org and s.id=p_shift and s.ended_at is null and not s.start_pending and t.recorded_at>=s.started_at and t.recorded_at<=now() order by t.recorded_at desc,t.id desc limit 1001
 ) p;
 return result;
end $function$;
CREATE OR REPLACE FUNCTION private.driver_start_displacement(p_org uuid, p_job uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j public.logistics_jobs%rowtype; at timestamptz;
begin
 if auth.uid() is null then raise exception 'Sessão indisponível.' using errcode='42501';end if;
 select * into j from public.logistics_jobs where organization_id=p_org and id=p_job for update;
 if not found or not private.owns_logistics_shift(p_org,j.shift_id) or not ((j.kind='pickup' and j.status='assigned') or (j.kind='delivery' and j.status='loaded')) then raise exception 'Deslocamento indisponível nesta operação.' using errcode='42501';end if;
 if not exists(select 1 from public.logistics_shifts s where s.organization_id=p_org and s.id=j.shift_id and not s.start_pending and s.ended_at is null) then raise exception 'Inicie a jornada antes do deslocamento.';end if;
 insert into public.logistics_displacements(organization_id,shift_id,job_id) values(p_org,j.shift_id,j.id) on conflict(organization_id,job_id) do nothing;
 select started_at into at from public.logistics_displacements where organization_id=p_org and job_id=j.id;
 return at;
end $function$;
CREATE OR REPLACE FUNCTION public.create_logistics_journey(p_org uuid, p_driver uuid, p_vehicle uuid, p_tracker uuid, p_initial numeric, p_checklist jsonb, p_departure timestamp with time zone, p_origin text, p_return boolean, p_jobs uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s uuid; j uuid; stops jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if coalesce(cardinality(p_jobs),0)>30 or p_departure is null or (coalesce(cardinality(p_jobs),0)>0 and (p_origin is null or length(btrim(p_origin)) not between 5 and 250)) then raise exception 'Confira a origem, horário e paradas.';end if;
 insert into public.logistics_shifts(organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist,start_pending,planned_start_at) values(p_org,p_driver,p_vehicle,p_tracker,p_initial,p_checklist,true,p_departure) returning id into s;
 foreach j in array coalesce(p_jobs,array[]::uuid[]) loop
  update public.logistics_jobs set status='assigned',shift_id=s where organization_id=p_org and id=j and status='requested' and shift_id is null;
  if not found then raise exception 'Uma operação já foi atribuída ou não está disponível. Atualize a lista.';end if;
  stops:=stops||jsonb_build_array(jsonb_build_object('id',j,'latitude',null,'longitude',null,'serviceMinutes',10));
 end loop;
 if jsonb_array_length(stops)>0 then
  insert into public.logistics_route_plans(organization_id,shift_id,planned_departure,origin_address,return_to_origin,assumed_speed_kmh,stops) values(p_org,s,p_departure,btrim(p_origin),p_return,30,stops);
 end if;
 return s;
end $function$;
create function private.driver_begin_journey(p_org uuid,p_shift uuid) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare at timestamptz;
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then raise exception 'Jornada indisponível.' using errcode='42501';end if;
 update public.logistics_shifts set start_pending=false where organization_id=p_org and id=p_shift and ended_at is null and start_pending returning started_at into at;
 if not found then
  select started_at into at from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null and not start_pending;
  if not found then raise exception 'Jornada indisponível.';end if;
 end if;
 return at;
end $$;
revoke all on function private.driver_begin_journey(uuid,uuid) from public,anon,authenticated;
grant execute on function private.driver_begin_journey(uuid,uuid) to authenticated;
create function public.driver_begin_journey(p_org uuid,p_shift uuid) returns timestamptz
language sql security invoker set search_path='' as $$select private.driver_begin_journey(p_org,p_shift)$$;
revoke all on function public.driver_begin_journey(uuid,uuid) from public,anon,authenticated;
grant execute on function public.driver_begin_journey(uuid,uuid) to authenticated;
-- Planning and assignment remain available; actual service execution requires departure.
create function private.guard_logistics_pending_job() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.status is distinct from old.status and new.status in ('loaded','arrived','collected','received','delivered')
 and exists(select 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.id=new.shift_id and s.start_pending)
 then raise exception 'Aguarde o motorista iniciar a jornada.';end if;
 return new;
end $$;
revoke all on function private.guard_logistics_pending_job() from public,anon,authenticated;
create trigger aa_logistics_pending_job before update on public.logistics_jobs for each row execute function private.guard_logistics_pending_job();
