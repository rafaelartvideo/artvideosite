-- GPS integrado ao aplicativo Union World.
-- Não destrutiva: só cria objetos e substitui funções. Reversão documentada no fim do arquivo.
--
-- Causa corrigida: o início da jornada exigia coordenadas já gravadas no rastreador
-- (private.capture_logistics_origin), mas posições anteriores à jornada nunca são gravadas.
-- O novo driver_start_journey_v1 recebe a posição atual do aparelho, garante o rastreador do
-- aplicativo (sem cadastro manual) e inicia a jornada na mesma transação.

------------------------------------------------------------------------------
-- 1. Configurações de GPS por empresa
------------------------------------------------------------------------------
create table if not exists public.logistics_tracking_settings (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 moving_interval_s integer not null default 10 check (moving_interval_s between 5 and 60),
 stationary_interval_s integer not null default 90 check (stationary_interval_s between 60 and 120),
 distance_m integer not null default 0 check (distance_m between 0 and 500),
 accuracy text not null default 'high' check (accuracy in ('highest','high','medium')),
 max_fix_accuracy_m integer not null default 100 check (max_fix_accuracy_m between 20 and 200),
 stale_after_s integer not null default 180 check (stale_after_s between 120 and 900),
 retention_days integer not null default 60 check (retention_days between 7 and 365),
 signal_alerts boolean not null default true,
 updated_at timestamptz not null default now(),
 updated_by uuid
);
alter table public.logistics_tracking_settings enable row level security;
revoke all on table public.logistics_tracking_settings from public,anon,authenticated;

create or replace function private.tracking_settings(p_org uuid)
returns jsonb
language sql stable security definer set search_path to ''
as $$
 select jsonb_build_object(
  'moving_interval_s',coalesce(s.moving_interval_s,10),
  'stationary_interval_s',coalesce(s.stationary_interval_s,90),
  'distance_m',coalesce(s.distance_m,0),
  'accuracy',coalesce(s.accuracy,'high'),
  'max_fix_accuracy_m',coalesce(s.max_fix_accuracy_m,100),
  'stale_after_s',coalesce(s.stale_after_s,180),
  'retention_days',coalesce(s.retention_days,60),
  'signal_alerts',coalesce(s.signal_alerts,true))
 from (select 1) one left join public.logistics_tracking_settings s on s.organization_id=p_org
$$;
revoke all on function private.tracking_settings(uuid) from public,anon,authenticated;

create or replace function public.logistics_tracking_settings_v1(p_org uuid)
returns jsonb
language plpgsql stable security definer set search_path to ''
as $$
begin
 if auth.uid() is null or not (private.can_access_field_tracking(p_org,'field_tracking.share')
   or private.can_access_field_tracking(p_org,'field_tracking.view')) then
  raise exception 'Sem permissão.' using errcode='42501';
 end if;
 return private.tracking_settings(p_org);
end $$;
revoke all on function public.logistics_tracking_settings_v1(uuid) from public,anon;
grant execute on function public.logistics_tracking_settings_v1(uuid) to authenticated;

create or replace function public.save_logistics_tracking_settings_v1(p_org uuid, p_settings jsonb)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare v jsonb;
begin
 if auth.uid() is null or not (private.can_access_field_tracking(p_org,'field_tracking.view')
   and private.can_access_field_tracking(p_org,'field_tracking.manage')) then
  raise exception 'Sem permissão.' using errcode='42501';
 end if;
 if jsonb_typeof(p_settings) is distinct from 'object' then raise exception 'Configuração inválida.' using errcode='22023'; end if;
 v:=private.tracking_settings(p_org)||p_settings;
 insert into public.logistics_tracking_settings as t(organization_id,moving_interval_s,stationary_interval_s,distance_m,accuracy,max_fix_accuracy_m,stale_after_s,retention_days,signal_alerts,updated_at,updated_by)
 values(p_org,(v->>'moving_interval_s')::integer,(v->>'stationary_interval_s')::integer,(v->>'distance_m')::integer,v->>'accuracy',
  (v->>'max_fix_accuracy_m')::integer,(v->>'stale_after_s')::integer,(v->>'retention_days')::integer,(v->>'signal_alerts')::boolean,now(),auth.uid())
 on conflict (organization_id) do update set moving_interval_s=excluded.moving_interval_s,stationary_interval_s=excluded.stationary_interval_s,
  distance_m=excluded.distance_m,accuracy=excluded.accuracy,max_fix_accuracy_m=excluded.max_fix_accuracy_m,stale_after_s=excluded.stale_after_s,
  retention_days=excluded.retention_days,signal_alerts=excluded.signal_alerts,updated_at=now(),updated_by=auth.uid();
 return private.tracking_settings(p_org);
end $$;
revoke all on function public.save_logistics_tracking_settings_v1(uuid,jsonb) from public,anon;
grant execute on function public.save_logistics_tracking_settings_v1(uuid,jsonb) to authenticated;

------------------------------------------------------------------------------
-- 2. Diagnóstico do aparelho durante a jornada (último estado, sem histórico)
------------------------------------------------------------------------------
create table if not exists public.logistics_driver_device_status (
 organization_id uuid not null,
 shift_id uuid not null,
 user_id uuid not null,
 gps_enabled boolean not null,
 location_permission boolean not null,
 background_permission boolean not null default false,
 battery_unrestricted boolean not null default false,
 notifications boolean not null default false,
 tracking_running boolean not null,
 pending_count integer not null default 0 check (pending_count between 0 and 100000),
 app_version text,
 reported_at timestamptz not null default now(),
 primary key (organization_id,shift_id),
 foreign key (organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete cascade
);
alter table public.logistics_driver_device_status enable row level security;
revoke all on table public.logistics_driver_device_status from public,anon,authenticated;

create or replace function public.driver_report_device_status_v1(p_org uuid, p_shift uuid, p_status jsonb)
returns void
language plpgsql security definer set search_path to ''
as $$
begin
 if auth.uid() is null or not private.owns_logistics_shift(p_org,p_shift) then
  raise exception 'Jornada indisponível.' using errcode='42501';
 end if;
 -- Diagnóstico só existe com a jornada iniciada: fora dela nada é registrado.
 if not exists(select 1 from public.logistics_shifts s where s.organization_id=p_org and s.id=p_shift and not s.start_pending and s.ended_at is null) then return; end if;
 insert into public.logistics_driver_device_status as d(organization_id,shift_id,user_id,gps_enabled,location_permission,background_permission,battery_unrestricted,notifications,tracking_running,pending_count,app_version,reported_at)
 values(p_org,p_shift,auth.uid(),coalesce((p_status->>'gps_enabled')::boolean,false),coalesce((p_status->>'location_permission')::boolean,false),
  coalesce((p_status->>'background_permission')::boolean,false),coalesce((p_status->>'battery_unrestricted')::boolean,false),
  coalesce((p_status->>'notifications')::boolean,false),coalesce((p_status->>'tracking_running')::boolean,false),
  least(greatest(coalesce((p_status->>'pending_count')::integer,0),0),100000),left(p_status->>'app_version',40),now())
 on conflict (organization_id,shift_id) do update set user_id=excluded.user_id,gps_enabled=excluded.gps_enabled,location_permission=excluded.location_permission,
  background_permission=excluded.background_permission,battery_unrestricted=excluded.battery_unrestricted,notifications=excluded.notifications,
  tracking_running=excluded.tracking_running,pending_count=excluded.pending_count,app_version=excluded.app_version,reported_at=now()
 -- Controle de frequência: repetição idêntica em menos de 30 s não gera escrita.
 where d.reported_at<now()-interval '30 seconds'
  or (d.gps_enabled,d.location_permission,d.tracking_running) is distinct from (excluded.gps_enabled,excluded.location_permission,excluded.tracking_running);
end $$;
revoke all on function public.driver_report_device_status_v1(uuid,uuid,jsonb) from public,anon;
grant execute on function public.driver_report_device_status_v1(uuid,uuid,jsonb) to authenticated;

------------------------------------------------------------------------------
-- 3. Início da jornada pelo GPS integrado
------------------------------------------------------------------------------
create or replace function public.driver_start_journey_v1(
 p_org uuid, p_shift uuid, p_lat double precision, p_lon double precision, p_accuracy numeric,
 p_recorded timestamptz, p_speed numeric default null, p_heading numeric default null)
returns jsonb
language plpgsql security definer set search_path to ''
as $$
declare
 uid uuid:=(select auth.uid());
 s public.logistics_shifts%rowtype;
 v_unit uuid; label text; started timestamptz; fix_at timestamptz; max_accuracy integer;
 v_speed numeric:=case when p_speed between 0 and 100 then p_speed end;
 v_heading numeric:=case when p_heading between 0 and 360 then p_heading end;
begin
 if uid is null or not private.can_access_field_tracking(p_org,'field_tracking.share') then
  raise exception 'Sem permissão para iniciar jornadas.' using errcode='42501';
 end if;
 select * into s from public.logistics_shifts where organization_id=p_org and id=p_shift for update;
 if not found then raise exception 'Jornada indisponível.' using errcode='42501'; end if;
 select e.full_name into label from public.logistics_drivers d
  join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
  where d.organization_id=p_org and d.id=s.driver_id and d.is_active and e.is_active and e.profile_id=uid;
 if not found then raise exception 'Jornada indisponível para este motorista.' using errcode='42501'; end if;
 if s.ended_at is not null then
  if s.cancel_reason is not null then raise exception 'Jornada cancelada pela gestão.' using errcode='23514'; end if;
  raise exception 'Jornada já encerrada.' using errcode='23514';
 end if;
 if not s.start_pending then
  return jsonb_build_object('started_at',s.started_at,'already_started',true);
 end if;

 max_accuracy:=(private.tracking_settings(p_org)->>'max_fix_accuracy_m')::integer;
 if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) then
  raise exception 'Localização indisponível. Ative o GPS e tente novamente.' using errcode='22023';
 end if;
 if p_recorded is null or p_recorded<now()-interval '2 minutes' or p_recorded>now()+interval '2 minutes' then
  raise exception 'Localização desatualizada. Aguarde o GPS e tente novamente.' using errcode='22023';
 end if;
 if p_accuracy is null or p_accuracy<0 or p_accuracy>max_accuracy then
  raise exception 'Precisão do GPS insuficiente. Vá para um local aberto e tente novamente.' using errcode='22023';
 end if;
 fix_at:=least(p_recorded,now());

 -- Rastreador do aplicativo: criado e vinculado automaticamente ao motorista autenticado.
 select t.id into v_unit from public.field_tracking_units t
  where t.organization_id=p_org and t.linked_user_id=uid and t.unit_type='device'
   and t.tracking_provider='traccar_client' and t.is_active
   and not exists(select 1 from public.logistics_shifts o where o.organization_id=p_org and o.tracker_id=t.id and o.ended_at is null and o.id<>p_shift)
  order by (t.id=s.tracker_id) desc, t.created_at, t.id limit 1 for update;
 if v_unit is null then
  insert into public.field_tracking_units(organization_id,unit_type,name,linked_user_id,tracking_provider,device_label,is_active,is_sharing,created_by)
  values(p_org,'device',left(coalesce(nullif(btrim(label),''),'Motorista'),100)||' · Union World',uid,'traccar_client','Aplicativo Union World',true,false,uid)
  returning id into v_unit;
 end if;

 update public.field_tracking_units set is_sharing=true,latitude=p_lat,longitude=p_lon,accuracy_m=p_accuracy,
  speed_mps=v_speed,heading=v_heading,last_seen_at=now(),last_recorded_at=fix_at,device_label='Aplicativo Union World'
 where organization_id=p_org and id=v_unit;

 update public.logistics_route_plans set origin_lat=p_lat,origin_lon=p_lon
  where organization_id=p_org and origin_mode='gps' and origin_lat is null and id=(
   select r.id from public.logistics_route_plans r where r.organization_id=p_org and r.shift_id=p_shift order by r.created_at desc,r.id desc limit 1);

 update public.logistics_shifts set start_pending=false,tracker_id=v_unit
  where organization_id=p_org and id=p_shift and ended_at is null and start_pending
  returning started_at into started;
 if started is null then raise exception 'Não foi possível iniciar a jornada. Atualize e tente novamente.' using errcode='23514'; end if;

 insert into public.field_tracking_points(organization_id,unit_id,latitude,longitude,accuracy_m,speed_mps,heading,recorded_at)
 values(p_org,v_unit,p_lat,p_lon,p_accuracy,v_speed,v_heading,greatest(fix_at,started));

 return jsonb_build_object('started_at',started,'already_started',false);
end $$;
revoke all on function public.driver_start_journey_v1(uuid,uuid,double precision,double precision,numeric,timestamptz,numeric,numeric) from public,anon;
grant execute on function public.driver_start_journey_v1(uuid,uuid,double precision,double precision,numeric,timestamptz,numeric,numeric) to authenticated;

------------------------------------------------------------------------------
-- 4. Ingestão: controle de frequência, deduplicação e marcador ao vivo sem ruído
------------------------------------------------------------------------------
create or replace function public.ingest_traccar_position_internal_v1(p_unique_id_hash text, p_latitude double precision, p_longitude double precision, p_accuracy_m numeric default null::numeric, p_speed_mps numeric default null::numeric, p_heading numeric default null::numeric, p_altitude_m numeric default null::numeric, p_battery_level numeric default null::numeric, p_charging boolean default null::boolean, p_recorded_at timestamp with time zone default now(), p_protocol text default null::text, p_provider_status text default null::text, p_organization_id uuid default null::uuid)
 returns table(unit_id uuid, organization_id uuid, unit_name text)
 language plpgsql
 set search_path to ''
as $function$
declare
  v_unit public.field_tracking_units%rowtype;
  v_driver boolean; v_live boolean;
  v_recorded_at timestamptz := coalesce(p_recorded_at, now());
begin
  if p_latitude is null or p_longitude is null or p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    raise exception 'Coordenadas inválidas.' using errcode = '22023';
  end if;

  select unit.*
    into v_unit
  from public.field_tracking_units unit
  where unit.traccar_unique_id_hash = p_unique_id_hash
    and unit.is_active
    and (p_organization_id is null or unit.organization_id = p_organization_id)
  limit 1
  for update;

  if v_unit.id is null then
    raise exception 'Rastreador Traccar não cadastrado.' using errcode = 'P0002';
  end if;

  -- Keep the historical fix timestamp and never rewind the live marker.
  if v_recorded_at>now()+interval '2 minutes' or v_recorded_at<now()-interval '60 days' then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  -- For driver devices, only accept fixes captured inside a journey.
  v_driver := (v_unit.linked_user_id is not null and (
    (v_unit.unit_type='device' and v_unit.tracking_provider='traccar_client')
    or private.is_logistics_driver_user(v_unit.organization_id,v_unit.linked_user_id)));
  v_live := exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and s.ended_at is null and v_recorded_at>=s.started_at);
  if v_driver and not v_live
     and not exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and not s.start_pending and s.ended_at is not null and v_recorded_at between s.started_at and s.ended_at) then
    -- Pending journeys may verify connectivity, never store their coordinates.
    if v_recorded_at>=now()-interval '90 seconds' and exists(select 1 from public.logistics_shifts s where s.organization_id=v_unit.organization_id and s.tracker_id=v_unit.id and s.start_pending and s.ended_at is null) then
      update public.field_tracking_units unit set last_seen_at=now() where unit.id=v_unit.id and unit.organization_id=v_unit.organization_id;
    end if;
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  -- The tracker row lock serializes retries. Fixes closer than 2 s to a stored one are
  -- repeats (or excessive frequency) and are acknowledged without being stored.
  if exists(select 1 from public.field_tracking_points p where p.organization_id=v_unit.organization_id and p.unit_id=v_unit.id
      and p.recorded_at>v_recorded_at-interval '2 seconds' and p.recorded_at<v_recorded_at+interval '2 seconds') then
    return query select v_unit.id,v_unit.organization_id,v_unit.name;return;
  end if;
  if (not v_driver or v_live) and (v_unit.last_recorded_at is null or v_recorded_at>v_unit.last_recorded_at) then
  update public.field_tracking_units unit
  set
    is_sharing = true,
    -- Fixes with very poor accuracy count as contact but never move the live marker.
    latitude = case when coalesce(p_accuracy_m,0)<=500 or unit.latitude is null then p_latitude else unit.latitude end,
    longitude = case when coalesce(p_accuracy_m,0)<=500 or unit.longitude is null then p_longitude else unit.longitude end,
    accuracy_m = case when coalesce(p_accuracy_m,0)<=500 or unit.latitude is null then p_accuracy_m else unit.accuracy_m end,
    speed_mps = p_speed_mps,
    heading = p_heading,
    altitude_m = p_altitude_m,
    battery_level = case
      when p_battery_level between 0 and 100 then p_battery_level
      else unit.battery_level
    end,
    charging = coalesce(p_charging, unit.charging),
    provider_protocol = coalesce(nullif(btrim(coalesce(p_protocol, '')), ''), unit.provider_protocol),
    provider_status = coalesce(nullif(btrim(coalesce(p_provider_status, '')), ''), unit.provider_status),
    last_seen_at = now(),
    last_recorded_at = v_recorded_at,
    updated_at = now()
  where unit.id = v_unit.id
    and unit.organization_id = v_unit.organization_id;
  end if;

  insert into public.field_tracking_points (
    organization_id,
    unit_id,
    latitude,
    longitude,
    accuracy_m,
    speed_mps,
    heading,
    recorded_at
  )
  values (
    v_unit.organization_id,
    v_unit.id,
    p_latitude,
    p_longitude,
    p_accuracy_m,
    p_speed_mps,
    p_heading,
    v_recorded_at
  );

  return query
  select v_unit.id, v_unit.organization_id, v_unit.name;
end;
$function$;

------------------------------------------------------------------------------
-- 5. Retenção do histórico por empresa (padrão 60 dias)
------------------------------------------------------------------------------
create or replace function private.cleanup_field_tracking_points()
 returns bigint
 language plpgsql security definer set search_path to ''
as $function$
declare
  v_deleted bigint := 0;
  v_extra bigint := 0;
begin
  -- Empresas sem configuração própria: 60 dias.
  delete from public.field_tracking_points point
  where point.recorded_at < now() - interval '60 days'
    and not exists(select 1 from public.logistics_tracking_settings s where s.organization_id=point.organization_id);
  get diagnostics v_deleted = row_count;
  delete from public.field_tracking_points point
  using public.logistics_tracking_settings s
  where s.organization_id=point.organization_id
    and point.recorded_at < now() - make_interval(days=>s.retention_days);
  get diagnostics v_extra = row_count;
  return v_deleted + v_extra;
end;
$function$;

------------------------------------------------------------------------------
-- 6. Motoristas em jornada no mapa de campo (uma consulta)
------------------------------------------------------------------------------
create or replace function public.logistics_live_journeys_v1(p_org uuid)
returns jsonb
language plpgsql stable security definer set search_path to ''
as $$
declare result jsonb;
begin
 if auth.uid() is null or not (private.can_access_field_tracking(p_org,'field_tracking.view')
   and private.can_access_field_tracking(p_org,'field_tracking.manage')) then
  raise exception 'Sem permissão.' using errcode='42501';
 end if;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.driver_name,x.shift_id),'[]'::jsonb) into result from (
  select s.id as shift_id,s.tracker_id as unit_id,s.started_at,e.full_name as driver_name,v.name as vehicle_name,v.plate,
   t.latitude,t.longitude,t.accuracy_m,t.speed_mps,t.battery_level,t.charging,t.last_seen_at,t.last_recorded_at,
   d.gps_enabled,d.location_permission,d.background_permission,d.battery_unrestricted,d.notifications,
   d.tracking_running,d.pending_count,d.app_version,d.reported_at,
   (select count(*) from public.logistics_jobs j where j.organization_id=p_org and j.shift_id=s.id and j.status<>'cancelled') as total_jobs,
   (select count(*) from public.logistics_jobs j where j.organization_id=p_org and j.shift_id=s.id and j.status in ('collected','received','delivered')) as done_jobs,
   (select j.address from public.logistics_jobs j
     left join lateral (select p.n from public.logistics_route_plans r,
        lateral jsonb_array_elements(r.stops) with ordinality as p(stop,n)
        where r.organization_id=p_org and r.shift_id=s.id and p.stop->>'id'=j.id::text
        order by r.created_at desc,p.n limit 1) ord on true
     where j.organization_id=p_org and j.shift_id=s.id and j.status in ('assigned','loaded','arrived')
     order by ord.n nulls last,j.window_start,j.id limit 1) as next_address
  from public.logistics_shifts s
  join public.logistics_drivers dr on dr.organization_id=s.organization_id and dr.id=s.driver_id
  join public.employees e on e.organization_id=dr.organization_id and e.id=dr.employee_id
  join public.logistics_vehicles v on v.organization_id=s.organization_id and v.id=s.vehicle_id
  left join public.field_tracking_units t on t.organization_id=s.organization_id and t.id=s.tracker_id
  left join public.logistics_driver_device_status d on d.organization_id=s.organization_id and d.shift_id=s.id
  where s.organization_id=p_org and s.ended_at is null and not s.start_pending
  limit 200
 ) x;
 return jsonb_build_object('rows',result,'stale_after_s',(private.tracking_settings(p_org)->>'stale_after_s')::integer,
  'signal_alerts',(private.tracking_settings(p_org)->>'signal_alerts')::boolean,'server_time',now());
end $$;
revoke all on function public.logistics_live_journeys_v1(uuid) from public,anon;
grant execute on function public.logistics_live_journeys_v1(uuid) to authenticated;

-- Reversão (manual, se necessário):
--   drop function public.driver_start_journey_v1, driver_report_device_status_v1, logistics_live_journeys_v1,
--     logistics_tracking_settings_v1, save_logistics_tracking_settings_v1;
--   restaurar ingest_traccar_position_internal_v1 (20261222134500) e cleanup_field_tracking_points (baseline);
--   drop function private.tracking_settings;
--   as tabelas logistics_tracking_settings e logistics_driver_device_status guardam dados:
--   remover apenas com autorização expressa.
