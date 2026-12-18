set local lock_timeout='5s';
create table public.logistics_locations(
 id uuid primary key default gen_random_uuid(), organization_id uuid not null references public.organizations(id) on delete restrict,
 name text not null check(length(btrim(name)) between 1 and 100), address text not null check(length(btrim(address)) between 5 and 250),
 latitude double precision not null check(latitude between -90 and 90), longitude double precision not null check(longitude between -180 and 180),
 is_default boolean not null default false, is_active boolean not null default true, created_at timestamptz not null default now()
);
create unique index logistics_locations_one_default on public.logistics_locations(organization_id) where is_default and is_active;
create index logistics_locations_org_idx on public.logistics_locations(organization_id,name);
alter table public.logistics_locations enable row level security;
revoke all on public.logistics_locations from public,anon,authenticated;
grant select,insert(organization_id,name,address,latitude,longitude,is_default,is_active),update(name,address,latitude,longitude,is_default,is_active) on public.logistics_locations to authenticated;
create policy logistics_locations_read on public.logistics_locations for select to authenticated using(private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'));
create policy logistics_locations_create on public.logistics_locations for insert to authenticated with check(private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'));
create policy logistics_locations_update on public.logistics_locations for update to authenticated using(private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')) with check(private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'));
create function public.set_logistics_default_location(p_org uuid,p_location uuid) returns void language plpgsql set search_path='' as $$
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('logistics-location:'||p_org::text,0));
 if not exists(select 1 from public.logistics_locations where organization_id=p_org and id=p_location and is_active) then raise exception 'Local indisponível.';end if;
 update public.logistics_locations set is_default=false where organization_id=p_org and is_default;
 update public.logistics_locations set is_default=true where organization_id=p_org and id=p_location and is_active;
end $$;
revoke all on function public.set_logistics_default_location(uuid,uuid) from public,anon;
grant execute on function public.set_logistics_default_location(uuid,uuid) to authenticated;
alter table public.logistics_route_plans add column origin_mode text not null default 'manual' check(origin_mode in ('manual','gps')),add column destination jsonb;
alter table public.logistics_route_plans drop constraint logistics_route_plans_check1;
alter table public.logistics_route_plans add constraint logistics_route_plans_origin_required check(origin_mode='gps' or origin_lat is not null or origin_address is not null);
alter table public.logistics_route_plans add constraint logistics_route_plans_destination_valid check(destination is null or (jsonb_typeof(destination)='object' and coalesce(destination->>'mode','') in ('none','origin','address') and (destination->>'mode'<>'address' or (coalesce(length(btrim(destination->>'address')),0) between 5 and 250 and jsonb_typeof(destination->'latitude')='number' and jsonb_typeof(destination->'longitude')='number' and (destination->>'latitude')::double precision between -90 and 90 and (destination->>'longitude')::double precision between -180 and 180)) and return_to_origin=(destination->>'mode'='origin')));
grant insert(origin_mode,destination) on public.logistics_route_plans to authenticated;
CREATE OR REPLACE FUNCTION public.create_logistics_journey_v3(p_org uuid, p_driver uuid, p_vehicle uuid, p_tracker uuid, p_initial numeric, p_checklist jsonb, p_departure timestamp with time zone, p_origin text, p_return boolean, p_jobs uuid[], p_origin_lat double precision, p_origin_lon double precision, p_stop_points jsonb, p_origin_mode text, p_destination jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s uuid; j uuid; stops jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not private.can_access_field_tracking(p_org,'field_tracking.view') or not private.can_access_field_tracking(p_org,'field_tracking.manage') then raise exception 'Sem permissão.' using errcode='42501';end if;
 if coalesce(cardinality(p_jobs),0)>30 or p_departure is null or (p_origin_mode not in ('manual','gps') or p_origin_mode is null or (p_origin_mode='manual' and (p_origin is null or length(btrim(p_origin)) not between 5 and 250)) or (p_origin_mode='gps' and (p_origin is not null or p_origin_lat is not null or p_origin_lon is not null))) or (p_origin_lat is null)<>(p_origin_lon is null) or (p_origin_lat is not null and not(p_origin_lat between -90 and 90 and p_origin_lon between -180 and 180)) or jsonb_typeof(coalesce(p_stop_points,'{}'::jsonb))<>'object' then raise exception 'Confira a origem, horário e paradas.';end if;
 if p_tracker is null then p_tracker:=private.ensure_driver_phone_tracker(p_org,p_driver);end if;
 if exists(select 1 from public.field_tracking_units t where t.organization_id=p_org and t.id=p_tracker and t.linked_user_id is not null and not exists(select 1 from public.logistics_drivers d join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id where d.organization_id=p_org and d.id=p_driver and e.profile_id=t.linked_user_id)) then raise exception 'Rastreador vinculado a outro funcionário.';end if;
 insert into public.logistics_shifts(organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist,start_pending,planned_start_at) values(p_org,p_driver,p_vehicle,p_tracker,p_initial,p_checklist,true,p_departure) returning id into s;
 foreach j in array coalesce(p_jobs,array[]::uuid[]) loop
  update public.logistics_jobs set status='assigned',shift_id=s where organization_id=p_org and id=j and status='requested' and shift_id is null;
  if not found then raise exception 'Uma operação já foi atribuída ou não está disponível. Atualize a lista.';end if;
  stops:=stops||jsonb_build_array(jsonb_build_object('id',j,'latitude',p_stop_points->(j::text)->'latitude','longitude',p_stop_points->(j::text)->'longitude','serviceMinutes',10));
 end loop;
 insert into public.logistics_route_plans(organization_id,shift_id,planned_departure,origin_address,origin_lat,origin_lon,return_to_origin,assumed_speed_kmh,stops,origin_mode,destination) values(p_org,s,p_departure,btrim(p_origin),p_origin_lat,p_origin_lon,p_return,30,stops,p_origin_mode,p_destination);
 return s;
end $function$;

revoke all on function public.create_logistics_journey_v3(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[],double precision,double precision,jsonb,text,jsonb) from public,anon;
grant execute on function public.create_logistics_journey_v3(uuid,uuid,uuid,uuid,numeric,jsonb,timestamptz,text,boolean,uuid[],double precision,double precision,jsonb,text,jsonb) to authenticated;
-- Freeze the starting GPS point across later plan revisions. Waiting GPS plans never carry stale coordinates.
create function private.guard_logistics_origin_mode() returns trigger language plpgsql set search_path='' as $$
declare pending boolean; prior public.logistics_route_plans%rowtype;
begin
 select s.start_pending into pending from public.logistics_shifts s where s.organization_id=new.organization_id and s.id=new.shift_id and s.ended_at is null for share;
 if not found then raise exception 'Jornada indisponível.';end if;
 if pending and new.origin_mode='gps' then new.origin_lat:=null;new.origin_lon:=null;new.origin_address:=null;
 elsif not pending then
  select * into prior from public.logistics_route_plans where organization_id=new.organization_id and shift_id=new.shift_id order by created_at desc,id desc limit 1;
  if prior.origin_mode='gps' then
   if prior.origin_lat is null then raise exception 'Origem GPS não registrada.';end if;
   new.origin_mode:='gps';new.origin_lat:=prior.origin_lat;new.origin_lon:=prior.origin_lon;new.origin_address:=null;
  elsif new.origin_mode='gps' then raise exception 'A origem automática deve ser escolhida antes do início.';end if;
 end if;
 return new;
end $$;
revoke all on function private.guard_logistics_origin_mode() from public,anon,authenticated;
create trigger aa_logistics_origin_mode before insert on public.logistics_route_plans for each row execute function private.guard_logistics_origin_mode();
-- Native browser position is passed only at the driver's explicit start action.
create function private.driver_begin_journey_v2(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_recorded timestamptz) returns timestamptz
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
  if t.tracking_provider='native' and t.linked_user_id=auth.uid() then
   if p_lat is null or p_lon is null or not(p_lat between -90 and 90 and p_lon between -180 and 180) or p_accuracy is null or not(p_accuracy between 0 and 100) or p_recorded is null or p_recorded<now()-interval '90 seconds' or p_recorded>now()+interval '30 seconds' then raise exception 'GPS impreciso ou desatualizado. Ative a localização e tente novamente.';end if;
   update public.logistics_route_plans set origin_lat=p_lat,origin_lon=p_lon where id=p.id and organization_id=p_org;
  end if;
 end if;
 return private.driver_begin_journey(p_org,p_shift);
end $$;
revoke all on function private.driver_begin_journey_v2(uuid,uuid,double precision,double precision,numeric,timestamptz) from public,anon,authenticated;
grant execute on function private.driver_begin_journey_v2(uuid,uuid,double precision,double precision,numeric,timestamptz) to authenticated;
create function public.driver_begin_journey_v2(p_org uuid,p_shift uuid,p_lat double precision,p_lon double precision,p_accuracy numeric,p_recorded timestamptz) returns timestamptz language sql security invoker set search_path='' as $$select private.driver_begin_journey_v2(p_org,p_shift,p_lat,p_lon,p_accuracy,p_recorded)$$;
revoke all on function public.driver_begin_journey_v2(uuid,uuid,double precision,double precision,numeric,timestamptz) from public,anon;
grant execute on function public.driver_begin_journey_v2(uuid,uuid,double precision,double precision,numeric,timestamptz) to authenticated;
-- Enforce GPS capture even for an older client calling the original start endpoint.
create function private.capture_logistics_origin() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.logistics_route_plans%rowtype; t public.field_tracking_units%rowtype;
begin
 if not old.start_pending or new.start_pending then return new;end if;
 if auth.uid() is null or not private.owns_logistics_shift(old.organization_id,old.id) then raise exception 'Somente o motorista vinculado pode iniciar.' using errcode='42501';end if;
 select * into p from public.logistics_route_plans where organization_id=old.organization_id and shift_id=old.id order by created_at desc,id desc limit 1 for update;
 if p.origin_mode='gps' and p.origin_lat is null then
  select * into t from public.field_tracking_units where organization_id=old.organization_id and id=old.tracker_id and is_active;
  if not found or t.tracking_provider='native' or not t.is_sharing or t.last_recorded_at is null or t.last_recorded_at<now()-interval '120 seconds' or t.last_recorded_at>now()+interval '30 seconds' or t.latitude is null or t.longitude is null or not(t.latitude between -90 and 90 and t.longitude between -180 and 180) or (t.accuracy_m is not null and not(t.accuracy_m between 0 and 100)) then raise exception 'Aguardando posição GPS recente do rastreador. Ative o rastreamento ou solicite origem manual.';end if;
  update public.logistics_route_plans set origin_lat=t.latitude,origin_lon=t.longitude where id=p.id and organization_id=old.organization_id;
 end if;
 return new;
end $$;
revoke all on function private.capture_logistics_origin() from public,anon,authenticated;
create trigger zz_logistics_capture_origin before update of start_pending on public.logistics_shifts for each row execute function private.capture_logistics_origin();
