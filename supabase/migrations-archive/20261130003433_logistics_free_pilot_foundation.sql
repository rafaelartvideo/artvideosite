set local lock_timeout = '3s';
set local statement_timeout = '60s';
-- Existing helper returns only the authenticated caller's scoped permission.
grant execute on function private.can_access_field_tracking(uuid,text) to authenticated;
-- Rascunho de schema para validação em staging. NÃO aplicar em produção.
-- Reutiliza o módulo e a autorização do Mapa de Campo.

create unique index if not exists employees_logistics_org_id_uidx on public.employees(organization_id,id);

create table public.logistics_drivers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  employee_id uuid not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(organization_id,id), unique(organization_id,employee_id),
  foreign key(organization_id,employee_id) references public.employees(organization_id,id) on delete restrict
);
create table public.logistics_vehicles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check(length(btrim(name)) between 1 and 120),
  plate text not null check(plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  capacity_kg numeric(10,2) check(capacity_kg > 0),
  capacity_m3 numeric(10,3) check(capacity_m3 > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(organization_id,id), unique(organization_id,plate)
);
create table public.logistics_shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  driver_id uuid not null,
  vehicle_id uuid not null,
  tracker_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  initial_odometer_km numeric(12,1) not null check(initial_odometer_km >= 0),
  final_odometer_km numeric(12,1),
  departure_checklist jsonb not null,
  return_checklist jsonb,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  ended_by uuid references public.profiles(id) on delete restrict,
  foreign key(organization_id,driver_id) references public.logistics_drivers(organization_id,id) on delete restrict,
  foreign key(organization_id,vehicle_id) references public.logistics_vehicles(organization_id,id) on delete restrict,
  foreign key(organization_id,tracker_id) references public.field_tracking_units(organization_id,id) on delete restrict,
  check((ended_at is null and final_odometer_km is null and return_checklist is null and ended_by is null)
     or (ended_at >= started_at and final_odometer_km >= initial_odometer_km and return_checklist is not null and ended_by is not null)),
  check(jsonb_typeof(departure_checklist) = 'object' and departure_checklist @> '{"tires":true,"lights":true,"cargo":true}'),
  check(return_checklist is null or (jsonb_typeof(return_checklist) = 'object' and return_checklist ?& array['cargo','damage_notes'] and jsonb_typeof(return_checklist->'cargo') = 'boolean' and jsonb_typeof(return_checklist->'damage_notes') = 'string' and length(return_checklist->>'damage_notes') <= 1000 and (return_checklist->>'cargo' = 'true' or length(btrim(return_checklist->>'damage_notes')) > 0)))
);
create unique index logistics_active_driver on public.logistics_shifts(organization_id,driver_id) where ended_at is null;
create unique index logistics_active_vehicle on public.logistics_shifts(organization_id,vehicle_id) where ended_at is null;
create unique index logistics_active_tracker on public.logistics_shifts(organization_id,tracker_id) where ended_at is null;
create index logistics_shifts_recent on public.logistics_shifts(organization_id,started_at desc);

alter table public.logistics_drivers enable row level security;
alter table public.logistics_vehicles enable row level security;
alter table public.logistics_shifts enable row level security;
-- Gestão inicial restrita a quem já pode visualizar e gerenciar rastreadores.
do $$
declare t text;
begin
  foreach t in array array['logistics_drivers','logistics_vehicles','logistics_shifts'] loop
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy logistics_read on public.%I for select to authenticated using (private.can_access_field_tracking(organization_id,''field_tracking.view'') and private.can_access_field_tracking(organization_id,''field_tracking.manage''))',t);
    execute format('create policy logistics_insert on public.%I for insert to authenticated with check (private.can_access_field_tracking(organization_id,''field_tracking.view'') and private.can_access_field_tracking(organization_id,''field_tracking.manage''))',t);
    execute format('create policy logistics_update on public.%I for update to authenticated using (private.can_access_field_tracking(organization_id,''field_tracking.view'') and private.can_access_field_tracking(organization_id,''field_tracking.manage'')) with check (private.can_access_field_tracking(organization_id,''field_tracking.view'') and private.can_access_field_tracking(organization_id,''field_tracking.manage''))',t);
  end loop;
end $$;
grant insert (organization_id,employee_id) on public.logistics_drivers to authenticated;
grant update (is_active) on public.logistics_drivers to authenticated;
grant insert (organization_id,name,plate,capacity_kg,capacity_m3) on public.logistics_vehicles to authenticated;
grant update (name,capacity_kg,capacity_m3,is_active) on public.logistics_vehicles to authenticated;
grant insert (organization_id,driver_id,vehicle_id,tracker_id,initial_odometer_km,departure_checklist) on public.logistics_shifts to authenticated;
grant update (final_odometer_km,return_checklist) on public.logistics_shifts to authenticated;

create function private.validate_logistics_driver() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.is_active and not exists(select 1 from public.employees e where e.organization_id=new.organization_id and e.id=new.employee_id and e.is_active) then
    raise exception 'Funcionário ativo não encontrado ou sem acesso.';
  end if;
  if tg_op='UPDATE' and not new.is_active and exists(select 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.driver_id=new.id and s.ended_at is null) then
    raise exception 'Motorista possui jornada aberta.';
  end if;
  return new;
end $$;
create trigger logistics_driver_validation before insert or update on public.logistics_drivers for each row execute function private.validate_logistics_driver();

create function private.validate_logistics_vehicle() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if not new.is_active and exists(select 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.vehicle_id=new.id and s.ended_at is null) then
    raise exception 'Veículo possui jornada aberta.';
  end if;
  return new;
end $$;
create trigger logistics_vehicle_validation before update on public.logistics_vehicles for each row execute function private.validate_logistics_vehicle();

create function private.validate_logistics_shift() returns trigger
language plpgsql security invoker set search_path='' as $$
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
    if new.final_odometer_km is null or new.final_odometer_km < old.initial_odometer_km or new.return_checklist is null then
      raise exception 'Informe o hodômetro final e o checklist de retorno.';
    end if;
    new.ended_at := now(); new.ended_by := auth.uid();
  end if;
  return new;
end $$;
create trigger logistics_shift_validation before insert or update on public.logistics_shifts for each row execute function private.validate_logistics_shift();
revoke all on function private.validate_logistics_driver(), private.validate_logistics_vehicle(), private.validate_logistics_shift() from public,anon,authenticated;


-- Schema para staging, executar DEPOIS de fleet-schema-staging.sql.
-- Não modifica a situação técnica, estoque ou financeiro da OS.

create unique index if not exists logistics_shift_org_id_uidx on public.logistics_shifts(organization_id,id);
create unique index if not exists logistics_order_org_id_uidx on public.service_orders(organization_id,id);
create table public.logistics_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  order_id uuid not null,
  kind text not null check(kind in ('pickup','delivery')),
  status text not null default 'requested' check(status in ('requested','assigned','loaded','arrived','collected','received','delivered','cancelled')),
  address text not null check(length(btrim(address)) between 5 and 1000),
  window_start timestamptz not null,
  window_end timestamptz not null check(window_end > window_start),
  shift_id uuid,
  order_number text,
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  assigned_at timestamptz,
  loaded_at timestamptz,
  arrived_at timestamptz,
  collected_at timestamptz,
  finished_at timestamptz,
  last_actor uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  recipient text check(length(recipient) <= 200),
  notes text check(length(notes) <= 1000),
  events jsonb not null default '[]'::jsonb check(jsonb_typeof(events)='array'),
  foreign key(organization_id,order_id) references public.service_orders(organization_id,id) on delete restrict,
  foreign key(organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete restrict
);
create unique index logistics_jobs_unique_open on public.logistics_jobs(organization_id,order_id) where status not in ('received','delivered','cancelled');
create index logistics_jobs_org_window on public.logistics_jobs(organization_id,window_start);
create index logistics_jobs_order on public.logistics_jobs(organization_id,order_id,created_at desc);
create index logistics_jobs_shift on public.logistics_jobs(organization_id,shift_id) where shift_id is not null;
alter table public.logistics_jobs enable row level security;
revoke all on public.logistics_jobs from public,anon,authenticated;
grant select on public.logistics_jobs to authenticated;
grant insert(organization_id,order_id,kind,address,window_start,window_end) on public.logistics_jobs to authenticated;
grant update(status,shift_id,recipient,notes) on public.logistics_jobs to authenticated;
create policy logistics_jobs_read on public.logistics_jobs for select to authenticated using (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
);
create policy logistics_jobs_insert on public.logistics_jobs for insert to authenticated with check (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
  and exists(select 1 from public.service_orders o where o.organization_id=logistics_jobs.organization_id and o.id=logistics_jobs.order_id)
);
create policy logistics_jobs_update on public.logistics_jobs for update to authenticated using (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
) with check (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
);
create function private.validate_logistics_job() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    select o.os_number into new.order_number from public.service_orders o where o.organization_id=new.organization_id and o.id=new.order_id;
    if not found then raise exception 'OS não disponível nesta empresa.'; end if;
    new.events := jsonb_build_array(jsonb_build_object('status','requested','at',now(),'actor',auth.uid()));
    return new;
  end if;
  if old.status in ('received','delivered','cancelled') then raise exception 'Operação já encerrada.'; end if;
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
end $$;
create trigger logistics_job_validation before insert or update on public.logistics_jobs for each row execute function private.validate_logistics_job();
revoke all on function private.validate_logistics_job() from public,anon,authenticated;
-- Guarda a jornada aberta até resolver todas as operações atribuídas.
create function private.guard_logistics_shift_close() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if exists(select 1 from public.logistics_jobs j where j.organization_id=old.organization_id and j.shift_id=old.id and j.status not in ('received','delivered','cancelled')) then
    raise exception 'Existem coletas ou entregas pendentes nesta jornada.';
  end if;
  return new;
end $$;
create trigger logistics_shift_close_guard before update on public.logistics_shifts for each row execute function private.guard_logistics_shift_close();
revoke all on function private.guard_logistics_shift_close() from public,anon,authenticated;


-- Staging only, after fleet-schema-staging.sql and jobs-schema-staging.sql.
-- Immutable geographic planning snapshots; no claim of road routing or actual travel.

create table public.logistics_route_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  shift_id uuid not null,
  planned_departure timestamptz not null,
  origin_lat double precision check(origin_lat between -90 and 90),
  origin_lon double precision check(origin_lon between -180 and 180),
  origin_address text check(length(btrim(origin_address)) between 5 and 250),
  check((origin_lat is null)=(origin_lon is null)),
  check(origin_lat is not null or origin_address is not null),
  return_to_origin boolean not null default true,
  assumed_speed_kmh numeric(5,2) not null check(assumed_speed_kmh between 5 and 100),
  stops jsonb not null check(jsonb_typeof(stops)='array' and jsonb_array_length(stops) between 1 and 30),
  method text not null default 'geographic' check(method='geographic'),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  foreign key(organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete restrict
);
create index logistics_route_plans_shift on public.logistics_route_plans(organization_id,shift_id,created_at desc);
alter table public.logistics_route_plans enable row level security;
revoke all on public.logistics_route_plans from public,anon,authenticated;
grant select on public.logistics_route_plans to authenticated;
grant insert(organization_id,shift_id,planned_departure,origin_lat,origin_lon,origin_address,return_to_origin,assumed_speed_kmh,stops) on public.logistics_route_plans to authenticated;
create policy logistics_route_plans_read on public.logistics_route_plans for select to authenticated using (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
);
create policy logistics_route_plans_insert on public.logistics_route_plans for insert to authenticated with check (
  private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')
);
create function private.validate_logistics_route_plan() returns trigger language plpgsql security invoker set search_path='' as $$
declare
  item jsonb;
  seen uuid[] := array[]::uuid[];
  job uuid;
  job_address text;
  window_start_value timestamptz;
  window_end_value timestamptz;
  lat double precision;
  lon double precision;
  service_minutes integer;
  normalized jsonb := '[]'::jsonb;
begin
  perform 1 from public.logistics_shifts s where s.organization_id=new.organization_id and s.id=new.shift_id and s.ended_at is null for share;
  if not found then raise exception 'Selecione uma jornada aberta.'; end if;
  for item in select value from jsonb_array_elements(new.stops) loop
    job:=(item->>'id')::uuid;
    lat:=(item->>'latitude')::double precision;
    lon:=(item->>'longitude')::double precision;
    service_minutes:=(item->>'serviceMinutes')::integer;
    if job is null or job=any(seen) or (lat is null)<>(lon is null) or (lat is not null and not(lat between -90 and 90 and lon between -180 and 180)) or service_minutes is null or not(service_minutes between 1 and 180) then
      raise exception 'Parada inválida ou repetida.';
    end if;
    select j.window_start,j.window_end,j.address into window_start_value,window_end_value,job_address
      from public.logistics_jobs j where j.id=job and j.organization_id=new.organization_id and j.shift_id=new.shift_id and j.status in ('assigned','loaded') for share;
    if not found then raise exception 'Operação não pertence à jornada ou já foi iniciada.'; end if;
    seen:=array_append(seen,job);
    normalized:=normalized||jsonb_build_array(jsonb_build_object('id',job,'address',job_address,'latitude',lat,'longitude',lon,'serviceMinutes',service_minutes,'window_start',window_start_value,'window_end',window_end_value));
  end loop;
  new.stops:=normalized;
  return new;
end $$;
create trigger logistics_route_plan_validation before insert on public.logistics_route_plans for each row execute function private.validate_logistics_route_plan();
revoke all on function private.validate_logistics_route_plan() from public,anon,authenticated;


-- Complemento do piloto gratuito; executar após fleet, jobs e routes.

create function private.owns_logistics_shift(p_org uuid,p_shift uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select (select auth.uid()) is not null
    and private.can_access_field_tracking(p_org,'field_tracking.share')
    and exists(select 1 from public.logistics_shifts s
      join public.logistics_drivers d on d.organization_id=s.organization_id and d.id=s.driver_id
      join public.employees e on e.organization_id=d.organization_id and e.id=d.employee_id
      where s.organization_id=p_org and s.id=p_shift and s.ended_at is null and d.is_active and e.is_active and e.profile_id=(select auth.uid()));
$$;
revoke all on function private.owns_logistics_shift(uuid,uuid) from public,anon,authenticated;
grant execute on function private.owns_logistics_shift(uuid,uuid) to authenticated;
create policy logistics_driver_self on public.logistics_drivers for select to authenticated using (
  is_active and private.can_access_field_tracking(organization_id,'field_tracking.share') and
  exists(select 1 from public.employees e where e.id=employee_id and e.organization_id=logistics_drivers.organization_id and e.is_active and e.profile_id=(select auth.uid()))
);
create policy logistics_shift_self on public.logistics_shifts for select to authenticated using (private.owns_logistics_shift(organization_id,id));
create policy logistics_jobs_self on public.logistics_jobs for select to authenticated using (private.owns_logistics_shift(organization_id,shift_id));
create policy logistics_jobs_self_update on public.logistics_jobs for update to authenticated using (private.owns_logistics_shift(organization_id,shift_id)) with check (private.owns_logistics_shift(organization_id,shift_id));
create policy logistics_route_self on public.logistics_route_plans for select to authenticated using (private.owns_logistics_shift(organization_id,shift_id));
-- Motorista não pode assumir outra jornada, cancelar ou confirmar recebimento interno.
create function private.guard_logistics_driver_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.can_access_field_tracking(old.organization_id,'field_tracking.view') and private.can_access_field_tracking(old.organization_id,'field_tracking.manage') then return new; end if;
  if not private.owns_logistics_shift(old.organization_id,old.shift_id)
     or new.shift_id is distinct from old.shift_id or new.status not in ('loaded','arrived','collected','delivered') then
    raise exception 'Etapa reservada à gestão logística.';
  end if;
  return new;
end $$;
create trigger a_logistics_driver_transition before update on public.logistics_jobs for each row execute function private.guard_logistics_driver_transition();
revoke all on function private.guard_logistics_driver_transition() from public,anon,authenticated;

create table public.logistics_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  shift_id uuid not null,
  category text not null check(category in ('fuel','toll','parking','maintenance','other')),
  amount numeric(12,2) not null check(amount>0 and amount<=100000),
  description text not null check(length(btrim(description)) between 1 and 500),
  liters numeric(9,3) check(liters>0 and category='fuel'),
  created_at timestamptz not null default now(),
  created_by uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  foreign key(organization_id,shift_id) references public.logistics_shifts(organization_id,id) on delete restrict
);
create index logistics_expenses_org_date on public.logistics_expenses(organization_id,created_at desc);
create index logistics_expenses_shift on public.logistics_expenses(organization_id,shift_id);
alter table public.logistics_expenses enable row level security;
revoke all on public.logistics_expenses from public,anon,authenticated;
grant select on public.logistics_expenses to authenticated;
grant insert(organization_id,shift_id,category,amount,description,liters) on public.logistics_expenses to authenticated;
create policy logistics_expense_read on public.logistics_expenses for select to authenticated using (
  (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage')) or private.owns_logistics_shift(organization_id,shift_id)
);
create policy logistics_expense_insert on public.logistics_expenses for insert to authenticated with check (
  private.owns_logistics_shift(organization_id,shift_id) or
  (private.can_access_field_tracking(organization_id,'field_tracking.view') and private.can_access_field_tracking(organization_id,'field_tracking.manage'))
);

do $$
begin
  if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('logistics_drivers','logistics_vehicles','logistics_shifts','logistics_jobs','logistics_route_plans','logistics_expenses') and not c.relrowsecurity) then raise exception 'RLS obrigatório'; end if;
  if has_table_privilege('anon','public.logistics_jobs','SELECT') or has_table_privilege('anon','public.logistics_expenses','SELECT') then raise exception 'Acesso anon indevido'; end if;
end $$;