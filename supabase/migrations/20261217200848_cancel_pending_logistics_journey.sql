alter table public.logistics_shifts add column cancel_reason text;
alter table public.logistics_shifts drop constraint logistics_pending_not_closed, drop constraint logistics_shifts_check,
 add constraint logistics_pending_not_closed check (not start_pending or ended_at is null or cancel_reason is not null),
 add constraint logistics_shifts_check check (
 (cancel_reason is null and ((ended_at is null and final_odometer_km is null and return_checklist is null and ended_by is null) or
 (ended_at is not null and ended_at>=started_at and return_checklist is not null and ended_by is not null and (final_odometer_km is null or (final_odometer_km>=0 and (initial_odometer_km is null or final_odometer_km>=initial_odometer_km))))))
 or (cancel_reason is not null and length(btrim(cancel_reason)) between 1 and 1000 and start_pending and ended_at is not null and ended_by is not null and final_odometer_km is null and return_checklist is null));
CREATE OR REPLACE FUNCTION private.validate_logistics_shift()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='UPDATE' and new.cancel_reason is not null and old.cancel_reason is null then
    if auth.uid() is null or not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage'))
       or not old.start_pending or old.ended_at is not null or new.ended_at is null or new.ended_by is distinct from auth.uid()
       or (to_jsonb(new)-array['cancel_reason','ended_at','ended_by']) is distinct from (to_jsonb(old)-array['cancel_reason','ended_at','ended_by'])
       or exists(select 1 from public.logistics_jobs j where j.organization_id=old.organization_id and j.shift_id=old.id and j.status not in ('assigned','cancelled'))
    then raise exception 'Cancelamento de jornada indisponível.' using errcode='42501';end if;
    return new;
  end if;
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
if current_user = 'postgres' and auth.uid() is null
     and old.ended_at is null and new.tracker_id is distinct from old.tracker_id
     and (to_jsonb(new)-'tracker_id') = (to_jsonb(old)-'tracker_id')
     and exists(select 1 from public.field_tracking_units t
       join public.logistics_drivers d on d.organization_id=old.organization_id and d.id=old.driver_id
       join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
       where t.organization_id=old.organization_id and t.id=new.tracker_id
       and t.is_active and t.unit_type='device' and t.tracking_provider='traccar_client'
       and t.linked_user_id=e.profile_id and d.is_active and e.is_active)
     and exists(select 1 from public.field_tracking_units t where t.organization_id=old.organization_id and t.id=old.tracker_id and t.tracking_provider='native' and t.unit_type='technician')
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.tracker_id=new.tracker_id and s.ended_at is null)
   then return new; end if;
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
  if tg_op='UPDATE' and new.cancel_reason is not null and old.cancel_reason is null then
    if auth.uid() is null or not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage'))
       or not old.start_pending or old.ended_at is not null or new.ended_at is null or new.ended_by is distinct from auth.uid()
       or (to_jsonb(new)-array['cancel_reason','ended_at','ended_by']) is distinct from (to_jsonb(old)-array['cancel_reason','ended_at','ended_by'])
       or exists(select 1 from public.logistics_jobs j where j.organization_id=old.organization_id and j.shift_id=old.id and j.status not in ('assigned','cancelled'))
    then raise exception 'Cancelamento de jornada indisponível.' using errcode='42501';end if;
    return new;
  end if;
if current_user = 'postgres' and auth.uid() is null
     and old.ended_at is null and new.tracker_id is distinct from old.tracker_id
     and (to_jsonb(new)-'tracker_id') = (to_jsonb(old)-'tracker_id')
     and exists(select 1 from public.field_tracking_units t
       join public.logistics_drivers d on d.organization_id=old.organization_id and d.id=old.driver_id
       join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
       where t.organization_id=old.organization_id and t.id=new.tracker_id
       and t.is_active and t.unit_type='device' and t.tracking_provider='traccar_client'
       and t.linked_user_id=e.profile_id and d.is_active and e.is_active)
     and exists(select 1 from public.field_tracking_units t where t.organization_id=old.organization_id and t.id=old.tracker_id and t.tracking_provider='native' and t.unit_type='technician')
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.tracker_id=new.tracker_id and s.ended_at is null)
   then return new; end if;
  if old.start_pending and not new.start_pending then return new;end if;
  if old.start_pending then raise exception 'A jornada ainda não foi iniciada.';end if;
  if exists(select 1 from public.logistics_jobs j where j.organization_id=old.organization_id and j.shift_id=old.id and j.status not in ('received','delivered','cancelled')) then
    raise exception 'Existem coletas ou entregas pendentes nesta jornada.';
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION private.snapshot_logistics_journey_metrics()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare pt record; plan public.logistics_route_plans%rowtype; stop jsonb;
 v public.logistics_vehicles%rowtype; prev_lat double precision; prev_lon double precision;
 obs_lat double precision; obs_lon double precision; prev_at timestamptz; obs_at timestamptz;
 first_at timestamptz; last_at timestamptz; elapsed double precision; obs_elapsed double precision;
 leg double precision; obs_leg double precision; total double precision:=0; pairs integer:=0;
 bad integer:=0; scanned integer:=0; planned double precision:=0; plan_valid boolean:=true;
 lat double precision; lon double precision; fuel_km numeric;
begin
 if old.ended_at is not null or new.ended_at is null or new.cancel_reason is not null then return new; end if;
 if auth.uid() is null or not (
  (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage'))
  or private.owns_logistics_shift(old.organization_id,old.id)
 ) then raise exception 'Acesso negado à jornada.' using errcode='42501'; end if;
 for pt in select t.latitude,t.longitude,t.accuracy_m,t.recorded_at
  from public.field_tracking_points t where t.organization_id=old.organization_id and t.unit_id=old.tracker_id
  and t.recorded_at>=old.started_at and t.recorded_at<=new.ended_at
  order by t.recorded_at,t.id limit 100001
 loop
  scanned:=scanned+1;
  if scanned>100000 then bad:=bad+1;exit;end if;
  if pt.latitude is null or pt.longitude is null or abs(pt.latitude)>90 or abs(pt.longitude)>180
    or (pt.accuracy_m is not null and (pt.accuracy_m<0 or pt.accuracy_m>100)) then
    bad:=bad+1;prev_at:=null;obs_at:=null;continue;
  end if;
  if first_at is null then first_at:=pt.recorded_at;end if;
  last_at:=pt.recorded_at;
  if prev_at is null then
   prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;
   obs_lat:=pt.latitude;obs_lon:=pt.longitude;obs_at:=pt.recorded_at;continue;
  end if;
  elapsed:=extract(epoch from pt.recorded_at-prev_at);
  obs_elapsed:=extract(epoch from pt.recorded_at-obs_at);
  if elapsed<=0 or obs_elapsed<=0 then bad:=bad+1;continue;end if;
  leg:=private.logistics_gps_leg(prev_lat,prev_lon,pt.latitude,pt.longitude);
  obs_leg:=private.logistics_gps_leg(obs_lat,obs_lon,pt.latitude,pt.longitude);
  obs_lat:=pt.latitude;obs_lon:=pt.longitude;obs_at:=pt.recorded_at;
  if obs_elapsed>300 or obs_leg/obs_elapsed*3600>160 or leg/elapsed*3600>160 then
   bad:=bad+1;prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;continue;
  end if;
  pairs:=pairs+1;
  if leg>=0.015 then total:=total+leg;prev_lat:=pt.latitude;prev_lon:=pt.longitude;prev_at:=pt.recorded_at;end if;
 end loop;
 new.gps_distance_km:=case when pairs>0 then round(total::numeric,3) else null end;
 new.gps_quality:=case when pairs=0 then 'unavailable' when bad>0 or first_at>old.started_at+interval '5 minutes' or last_at<new.ended_at-interval '5 minutes' then 'partial' else 'complete' end;
 select * into plan from public.logistics_route_plans r where r.organization_id=old.organization_id and r.shift_id=old.id order by r.created_at desc,r.id desc limit 1;
 if found and plan.origin_lat is not null and plan.origin_lon is not null and jsonb_typeof(plan.stops)='array' and (jsonb_array_length(plan.stops)>0 or plan.destination->>'mode'='address') then
  prev_lat:=plan.origin_lat;prev_lon:=plan.origin_lon;
  for stop in select value from jsonb_array_elements(plan.stops) loop
   if jsonb_typeof(stop->'latitude') is distinct from 'number' or jsonb_typeof(stop->'longitude') is distinct from 'number' then plan_valid:=false;exit;end if;
   lat:=(stop->>'latitude')::double precision;lon:=(stop->>'longitude')::double precision;
   if abs(lat)>90 or abs(lon)>180 then plan_valid:=false;exit;end if;
   planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,lat,lon);prev_lat:=lat;prev_lon:=lon;
  end loop;
  if plan_valid then
   if plan.destination->>'mode'='address' then planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,(plan.destination->>'latitude')::double precision,(plan.destination->>'longitude')::double precision);elsif plan.return_to_origin then planned:=planned+private.logistics_gps_leg(prev_lat,prev_lon,plan.origin_lat,plan.origin_lon);end if;
   new.planned_geographic_km:=round(planned::numeric,3);
  end if;
 end if;
 -- Never fabricate full-journey fuel estimates for incomplete tracking.
 fuel_km:=case when new.gps_quality='complete' then new.gps_distance_km when new.initial_odometer_km is not null and new.final_odometer_km is not null then new.final_odometer_km-new.initial_odometer_km else null end;
 select * into v from public.logistics_vehicles where organization_id=old.organization_id and id=old.vehicle_id;
 new.fuel_estimate_efficiency:=case when v.fuel_type='gnv' then v.gnv_urban_kmm3 when v.fuel_type in ('gasoline','ethanol','diesel','flex','hybrid') then v.urban_kml else null end;
 new.fuel_estimate_unit:=case when v.fuel_type='gnv' then 'm³' else 'L' end;
 select r.amount/nullif(case when v.fuel_type='gnv' then r.gas_m3 else r.liters end,0),r.occurred_at into new.fuel_estimate_unit_price,new.fuel_estimate_price_date
 from public.logistics_vehicle_records r where r.organization_id=old.organization_id and r.vehicle_id=old.vehicle_id and r.kind='fuel' and r.occurred_at<=new.ended_at and r.amount>0
 and (case when v.fuel_type='gnv' then r.gas_m3 else r.liters end)>0 order by r.occurred_at desc,r.id desc limit 1;
 if fuel_km>=0 and new.fuel_estimate_efficiency>0 then
  new.fuel_estimated_quantity:=round(fuel_km/new.fuel_estimate_efficiency,3);
  if new.fuel_estimate_unit_price>0 then new.fuel_estimated_cost:=round(fuel_km/new.fuel_estimate_efficiency*new.fuel_estimate_unit_price,2);end if;
 end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION private.validate_logistics_job()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op='INSERT' then
    if new.order_id is not null then
      select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
      if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    end if;
    new.events := jsonb_build_array(jsonb_build_object('status','requested','at',now(),'actor',auth.uid()));
    return new;
  end if;
  if old.status='assigned' and new.status='requested' and old.shift_id is not null and new.shift_id is null and new.assigned_at is null
     and (to_jsonb(new)-array['status','shift_id','assigned_at'])=(to_jsonb(old)-array['status','shift_id','assigned_at'])
     and auth.uid() is not null and private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')
     and exists(select 1 from public.logistics_shifts s where s.organization_id=old.organization_id and s.id=old.shift_id and s.ended_at is not null and s.cancel_reason is not null) then
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','journey_cancelled','status','requested','at',now(),'actor',auth.uid(),'shift_id',old.shift_id));
    return new;
  end if;
  if new.kind is distinct from old.kind or new.address is distinct from old.address
     or (old.status='requested' and old.order_id is not null and new.status=old.status and new.notes is not distinct from old.notes
         and (new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end)) then
    if auth.uid() is null or not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) then
      raise exception 'Somente a gestão pode editar a solicitação.';
    end if;
    if old.status<>'requested' or old.shift_id is not null or old.order_id is null
       or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id
       or new.order_id is distinct from old.order_id or new.organization_id is distinct from old.organization_id
       or new.recipient is distinct from old.recipient or new.notes is distinct from old.notes
       or not exists(select 1 from public.service_orders o where o.id=old.order_id and o.organization_id=old.organization_id and o.cancelled_at is null) then
      raise exception 'A solicitação já foi atribuída ou não pode ser editada.';
    end if;
    if new.kind not in ('pickup','delivery') or length(btrim(coalesce(new.address,''))) not between 5 and 1000 then
      raise exception 'Informe a operação e o endereço.';
    end if;
    if new.window_start is null or new.window_end is null then
      if new.kind<>'pickup' or new.window_start is not null or new.window_end is not null then raise exception 'Informe o período do agendamento.'; end if;
    elsif new.window_end<=new.window_start or ((new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end) and new.window_end<=now()) then
      raise exception 'Informe uma janela futura válida.';
    end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','edited','status',old.status,'at',now(),'actor',auth.uid(),
      'previous_kind',old.kind,'kind',new.kind,'previous_address',old.address,'address',new.address,
      'previous_start',old.window_start,'previous_end',old.window_end,'window_start',new.window_start,'window_end',new.window_end));
    return new;
  end if;
  if new.order_id is distinct from old.order_id then
    if not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) or old.order_id is not null or new.order_id is null or old.kind<>'pickup' or old.status<>'received' or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id or new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end or new.recipient is distinct from old.recipient or new.notes is distinct from old.notes then raise exception 'Vínculo de OS não permitido.'; end if;
    select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id and o.cancelled_at is null;
    if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('action','order_linked','status',old.status,'at',now(),'actor',auth.uid(),'order_id',new.order_id,'order_number',new.order_number));
    return new;
  end if;
  if old.status in ('received','delivered','cancelled') then raise exception 'Operação já encerrada.'; end if;
  if new.window_start is distinct from old.window_start or new.window_end is distinct from old.window_end then
    if not (private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage')) then raise exception 'Somente a gestão pode reagendar.'; end if;
    if old.status not in ('requested','assigned','arrived','loaded') or new.status is distinct from old.status or new.shift_id is distinct from old.shift_id or new.recipient is distinct from old.recipient then raise exception 'Reagendamento indisponível nesta etapa.'; end if;
    if new.window_end<=new.window_start or new.window_end<=now() or length(btrim(coalesce(new.notes,'')))=0 then raise exception 'Informe uma janela futura válida e o motivo.'; end if;
    new.last_actor:=auth.uid();
    new.events:=old.events||jsonb_build_array(jsonb_build_object('status',old.status,'action','rescheduled','at',now(),'actor',auth.uid(),'previous_start',old.window_start,'previous_end',old.window_end,'window_start',new.window_start,'window_end',new.window_end,'notes',new.notes));
    return new;
  end if;
  if new.status=old.status then raise exception 'Informe a próxima etapa.'; end if;
  if not (
    (old.status='requested' and new.status in ('assigned','cancelled')) or
    (old.status='assigned' and new.status='cancelled') or
    (old.kind='pickup' and old.status='assigned' and new.status='arrived') or
    (old.kind='pickup' and old.status='arrived' and new.status='collected') or
    (old.kind='pickup' and old.status='collected' and new.status='received') or
    (old.kind='delivery' and old.status='assigned' and new.status='loaded') or
    (old.kind='delivery' and old.status='loaded' and new.status='arrived') or
    (old.kind='delivery' and old.status='arrived' and new.status='delivered')
  ) then raise exception 'Transição logística inválida.'; end if;
  if new.status='assigned' then
    perform 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.id=new.shift_id and s.ended_at is null for share;
    if not found then raise exception 'Selecione uma jornada aberta.'; end if;
    new.assigned_at := now();
  elsif new.shift_id is distinct from old.shift_id then raise exception 'Não é permitido trocar a jornada nesta etapa.';
  end if;
  if new.status='cancelled' and length(btrim(coalesce(new.notes,'')))=0 then raise exception 'Informe o motivo do cancelamento.'; end if;
  if new.status in ('collected','received','delivered','loaded') and length(btrim(coalesce(new.recipient,'')))=0 then raise exception 'Informe quem entregou ou recebeu o aparelho.'; end if;
  if new.status='loaded' then new.loaded_at:=now(); end if;
  if new.status='arrived' then new.arrived_at:=now(); end if;
  if new.status='collected' then new.collected_at:=now(); end if;
  if new.status in ('received','delivered','cancelled') then new.finished_at:=now(); end if;
  new.last_actor:=auth.uid();
  new.events := old.events || jsonb_build_array(jsonb_build_object('status',new.status,'at',now(),'actor',auth.uid(),'recipient',case when new.status in ('loaded','collected','received','delivered') then new.recipient else null end,'notes',new.notes));
  return new;
end $function$;
CREATE OR REPLACE FUNCTION private.logistics_closed_detail(p_org uuid, p_shift uuid, p_driver_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=(select auth.uid()); s public.logistics_shifts%rowtype; v public.logistics_vehicles%rowtype; driver_name text; plan jsonb; jobs jsonb; expenses jsonb; cost numeric; unit_price numeric; efficiency numeric; km numeric; price_date timestamptz;
begin
 if uid is null then raise exception 'Acesso negado.' using errcode='42501';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is not null;
 if not found then raise exception 'Jornada encerrada indisponível.' using errcode='42501';end if;
 if not (not coalesce(p_driver_only,true) and private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')) and not (
 private.can_access_field_tracking(p_org,'field_tracking.share') and exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id and d.is_active and e.is_active and e.profile_id=uid)) then raise exception 'Acesso negado.' using errcode='42501';end if;
 select e.full_name into driver_name from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=s.driver_id;
 select * into v from public.logistics_vehicles where organization_id=p_org and id=s.vehicle_id;
 select jsonb_build_object('origin_address',r.origin_address,'origin_lat',r.origin_lat,'origin_lon',r.origin_lon,'return_to_origin',r.return_to_origin,'origin_mode',r.origin_mode,'destination',r.destination,'planned_departure',r.planned_departure,'stops',r.stops) into plan from public.logistics_route_plans r where r.organization_id=p_org and r.shift_id=p_shift order by r.created_at desc,r.id desc limit 1;
 select coalesce(jsonb_agg(to_jsonb(x) order by coalesce(x.started_at,x.arrived_at,x.window_start),x.id),'[]'::jsonb) into jobs from (
 select j.id,j.order_number,j.kind,j.status,j.address,j.window_start,j.window_end,j.pickup_contact,j.pickup_equipment,j.assigned_at,j.loaded_at,j.arrived_at,j.collected_at,j.finished_at,j.recipient,j.notes,j.events,
 (select min(d.started_at) from public.logistics_displacements d where d.organization_id=p_org and d.shift_id=p_shift and d.job_id=j.id) as started_at
 from public.logistics_jobs j where j.organization_id=p_org and j.shift_id=p_shift order by j.window_start,j.id limit 501
 ) x;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at,x.id),'[]'::jsonb) into expenses from (
 select e.id,e.category,e.amount,e.description,e.liters,e.created_at from public.logistics_expenses e where e.organization_id=p_org and e.shift_id=p_shift order by e.created_at,e.id limit 501
 ) x;
 km:=case when s.gps_quality='complete' then s.gps_distance_km when s.initial_odometer_km is not null and s.final_odometer_km is not null then s.final_odometer_km-s.initial_odometer_km else null end;
 efficiency:=case when v.fuel_type='gnv' then v.gnv_urban_kmm3 when v.fuel_type in ('gasoline','ethanol','diesel','flex','hybrid') then v.urban_kml else null end;
 -- Most recent recorded unit price up to journey closure. Never assume a fuel price.
 select r.amount/nullif(case when v.fuel_type='gnv' then r.gas_m3 else r.liters end,0),r.occurred_at into unit_price,price_date
 from public.logistics_vehicle_records r where r.organization_id=p_org and r.vehicle_id=v.id and r.kind='fuel' and r.occurred_at<=s.ended_at and r.amount>0 and (case when v.fuel_type='gnv' then r.gas_m3 else r.liters end)>0 order by r.occurred_at desc,r.id desc limit 1;
 if efficiency>0 and unit_price>0 and km>=0 then cost:=round(km/efficiency*unit_price,2);end if;
 return jsonb_build_object('shift',jsonb_build_object('id',s.id,'cancel_reason',s.cancel_reason,'started_at',s.started_at,'ended_at',s.ended_at,'initial_odometer_km',s.initial_odometer_km,'final_odometer_km',s.final_odometer_km,'gps_distance_km',s.gps_distance_km,'gps_quality',s.gps_quality,'planned_geographic_km',s.planned_geographic_km,'departure_checklist',s.departure_checklist,'return_checklist',s.return_checklist),'driver_name',driver_name,'vehicle_name',v.name,'plate',v.plate,'plan',plan,'jobs',jobs,'expenses',expenses,'expenses_total',(select coalesce(sum(e.amount),0) from public.logistics_expenses e where e.organization_id=p_org and e.shift_id=p_shift),'fuel_estimate',case when s.gps_quality is not null then s.fuel_estimated_cost else cost end,'fuel_quantity',case when s.gps_quality is not null then s.fuel_estimated_quantity when efficiency>0 and km>=0 then round(km/efficiency,3) end,'unit_price',case when s.gps_quality is not null then s.fuel_estimate_unit_price else unit_price end,'price_date',case when s.gps_quality is not null then s.fuel_estimate_price_date else price_date end,'efficiency',case when s.gps_quality is not null then s.fuel_estimate_efficiency else efficiency end,'fuel_unit',case when s.gps_quality is not null then s.fuel_estimate_unit when v.fuel_type='gnv' then 'm³' else 'L' end);
end $function$;
CREATE OR REPLACE FUNCTION private.logistics_closed_history(p_org uuid, p_page integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=(select auth.uid()); did uuid; result jsonb; total bigint;
begin
 if uid is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then raise exception 'Acesso negado.' using errcode='42501';end if;
 select d.id into did from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
 where d.organization_id=p_org and d.is_active and e.is_active and e.profile_id=uid;
 if did is null then raise exception 'Motorista não habilitado.' using errcode='42501';end if;
 select count(*) into total from public.logistics_shifts s where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.ended_at desc,x.id desc),'[]'::jsonb) into result from (
 select s.id,s.started_at,s.ended_at,s.cancel_reason,s.initial_odometer_km,s.final_odometer_km,s.gps_distance_km,s.gps_quality,s.planned_geographic_km,v.name as vehicle_name,v.plate
 from public.logistics_shifts s join public.logistics_vehicles v on v.organization_id=s.organization_id and v.id=s.vehicle_id
 where s.organization_id=p_org and s.driver_id=did and s.ended_at is not null
 order by s.ended_at desc,s.id desc limit 10 offset greatest(0,least(coalesce(p_page,0),100000))*10
 ) x;
 return jsonb_build_object('rows',result,'total',total);
end $function$;
create function private.cancel_pending_logistics_journey(p_org uuid,p_shift uuid,p_reason text) returns integer
language plpgsql security definer set search_path='' as $$
declare s public.logistics_shifts%rowtype; released integer;
begin
 if auth.uid() is null or not (private.can_access_field_tracking(p_org,'field_tracking.view') and private.can_access_field_tracking(p_org,'field_tracking.manage')) then raise exception 'Acesso negado.' using errcode='42501';end if;
 if length(btrim(coalesce(p_reason,''))) not between 1 and 1000 then raise exception 'Informe o motivo do cancelamento.';end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift and ended_at is null for update;
 if not found or not s.start_pending then raise exception 'Somente jornadas em espera podem ser canceladas.';end if;
 if exists(select 1 from public.logistics_jobs where organization_id=p_org and shift_id=p_shift and status not in ('assigned','cancelled')) then raise exception 'Existem operações em andamento. Não é possível cancelar.';end if;
 update public.logistics_shifts set cancel_reason=btrim(p_reason),ended_at=now(),ended_by=auth.uid() where organization_id=p_org and id=p_shift;
 update public.logistics_jobs set status='requested',shift_id=null,assigned_at=null where organization_id=p_org and shift_id=p_shift and status='assigned';
 get diagnostics released=row_count;
 return released;
end;$$;
create function public.cancel_pending_logistics_journey(p_org uuid,p_shift uuid,p_reason text) returns integer
language sql security invoker set search_path='' as $$select private.cancel_pending_logistics_journey(p_org,p_shift,p_reason)$$;
revoke all on function private.cancel_pending_logistics_journey(uuid,uuid,text),public.cancel_pending_logistics_journey(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.cancel_pending_logistics_journey(uuid,uuid,text),public.cancel_pending_logistics_journey(uuid,uuid,text) to authenticated;
notify pgrst,'reload schema';
