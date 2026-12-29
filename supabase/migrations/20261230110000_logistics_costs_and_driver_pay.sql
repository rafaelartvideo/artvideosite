-- Reversão: docs/logistics/rollback-20261230.sql
-- Custos operacionais, combustíveis, simulações e remuneração do motorista.
-- Aditiva: só cria permissões, tabelas, funções e um gatilho de fechamento de jornada que nunca bloqueia o
-- fechamento. Pagamento usa o Financeiro existente (conta a pagar + baixas); não há segundo financeiro.
-- As fórmulas repetem src/features/field-tracking/domain/cost-formulas.mjs.
begin;
set local lock_timeout = '10s';

-- 1) Permissões ------------------------------------------------------------------------------------
insert into public.permissions (key, label, description, module_name, sort_order) values
  ('field_tracking.pay.view', 'Ver remuneração dos motoristas', 'Consulta regras, valores apurados, aprovados e pagos dos motoristas.', 'Logística — Remuneração', 3210),
  ('field_tracking.pay.edit', 'Editar regras de remuneração', 'Cria novas vigências da remuneração de cada motorista.', 'Logística — Remuneração', 3211),
  ('field_tracking.pay.approve', 'Aprovar remuneração e ajustes', 'Apura, ajusta, aprova, cancela valores e gera a conta a pagar no Financeiro.', 'Logística — Remuneração', 3212),
  ('field_tracking.costs.view', 'Ver custos operacionais', 'Acessa a calculadora, os custos de veículos, os combustíveis e os relatórios de custo.', 'Logística — Custos', 3220),
  ('field_tracking.costs.edit', 'Configurar custos e combustíveis', 'Altera custos dos veículos e preços de combustíveis.', 'Logística — Custos', 3221)
on conflict (key) do update set label = excluded.label, description = excluded.description,
  module_name = excluded.module_name, sort_order = excluded.sort_order;

create or replace function private.logistics_can(p_org uuid, p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_access_field_tracking(p_org, p_key)
$$;
revoke all on function private.logistics_can(uuid, text) from public, anon, service_role;
grant execute on function private.logistics_can(uuid, text) to authenticated;

-- 2) Custos do veículo e combustíveis -----------------------------------------------------------------
-- Cada alteração é uma nova versão: jornadas encerradas continuam com o valor da época.
create table public.logistics_vehicle_costs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  vehicle_id uuid not null,
  price_fuel text check (price_fuel in ('gasoline','ethanol','diesel','gnv','electric')),
  cost_mode text not null default 'detailed' check (cost_mode in ('detailed','consolidated')),
  maintenance_per_km numeric(10,4) check (maintenance_per_km between 0 and 1000),
  tyres_per_km numeric(10,4) check (tyres_per_km between 0 and 1000),
  depreciation_per_km numeric(10,4) check (depreciation_per_km between 0 and 1000),
  other_per_km numeric(10,4) check (other_per_km between 0 and 1000),
  monthly_fixed numeric(12,2) check (monthly_fixed between 0 and 10000000),
  monthly_km numeric(10,1) check (monthly_km > 0 and monthly_km <= 1000000),
  consolidated_per_km numeric(10,4) check (consolidated_per_km between 0 and 1000),
  electric_kmkwh numeric(8,3) check (electric_kmkwh > 0 and electric_kmkwh <= 100),
  battery_kwh numeric(8,2) check (battery_kwh > 0 and battery_kwh <= 2000),
  effective_from timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (organization_id, vehicle_id) references public.logistics_vehicles(organization_id, id) on delete cascade
);
create index logistics_vehicle_costs_current on public.logistics_vehicle_costs (organization_id, vehicle_id, effective_from desc, created_at desc);

create table public.logistics_fuel_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  fuel text not null check (fuel in ('gasoline','ethanol','diesel','gnv','electric')),
  vehicle_id uuid,
  -- Nulo só em preço por veículo: encerra a exceção e o veículo volta ao preço da empresa.
  unit_price numeric(12,4) check (unit_price > 0 and unit_price < 1000),
  effective_from timestamptz not null default now(),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (unit_price is not null or vehicle_id is not null),
  foreign key (organization_id, vehicle_id) references public.logistics_vehicles(organization_id, id) on delete cascade
);
create index logistics_fuel_prices_current on public.logistics_fuel_prices (organization_id, fuel, vehicle_id, effective_from desc, created_at desc);

create table public.logistics_cost_simulations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  mode text not null check (mode in ('journey','route','manual')),
  shift_id uuid references public.logistics_shifts(id) on delete set null,
  driver_id uuid,
  vehicle_id uuid,
  includes_pay boolean not null default false,
  inputs jsonb not null check (jsonb_typeof(inputs) = 'object' and pg_column_size(inputs) <= 32768),
  result jsonb not null check (jsonb_typeof(result) = 'object' and pg_column_size(result) <= 32768),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index logistics_cost_simulations_org on public.logistics_cost_simulations (organization_id, created_at desc);

-- O início da vigência e a autoria vêm sempre do servidor: não há como registrar preço ou custo no passado.
create or replace function private.stamp_logistics_cost_version()
returns trigger language plpgsql set search_path = '' as $$
begin new.effective_from := clock_timestamp(); new.created_at := new.effective_from; new.created_by := auth.uid(); return new; end $$;
revoke all on function private.stamp_logistics_cost_version() from public, anon, authenticated, service_role;
create trigger logistics_vehicle_costs_stamp before insert on public.logistics_vehicle_costs
  for each row execute function private.stamp_logistics_cost_version();
create trigger logistics_fuel_prices_stamp before insert on public.logistics_fuel_prices
  for each row execute function private.stamp_logistics_cost_version();

-- Confirma a empresa da jornada sem depender das permissões de leitura de jornadas.
create or replace function private.logistics_shift_in_org(p_shift uuid, p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.logistics_shifts s where s.id = p_shift and s.organization_id = p_org)
$$;
revoke all on function private.logistics_shift_in_org(uuid, uuid) from public, anon, service_role;
grant execute on function private.logistics_shift_in_org(uuid, uuid) to authenticated;

alter table public.logistics_vehicle_costs enable row level security;
alter table public.logistics_fuel_prices enable row level security;
alter table public.logistics_cost_simulations enable row level security;
revoke all on public.logistics_vehicle_costs, public.logistics_fuel_prices, public.logistics_cost_simulations from anon, authenticated;
grant select, insert on public.logistics_vehicle_costs to authenticated;
grant select, insert on public.logistics_fuel_prices to authenticated;
grant select, insert, delete on public.logistics_cost_simulations to authenticated;

create policy costs_read on public.logistics_vehicle_costs for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.costs.view'));
create policy costs_insert on public.logistics_vehicle_costs for insert to authenticated
  with check (private.logistics_can(organization_id, 'field_tracking.costs.edit') and created_by = (select auth.uid()));
create policy fuel_read on public.logistics_fuel_prices for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.costs.view'));
create policy fuel_insert on public.logistics_fuel_prices for insert to authenticated
  with check (private.logistics_can(organization_id, 'field_tracking.costs.edit') and created_by = (select auth.uid()));
create policy simulations_read on public.logistics_cost_simulations for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.costs.view')
    and (not includes_pay or private.logistics_can(organization_id, 'field_tracking.pay.view')));
create policy simulations_insert on public.logistics_cost_simulations for insert to authenticated
  with check (private.logistics_can(organization_id, 'field_tracking.costs.view') and created_by = (select auth.uid())
    and (not includes_pay or private.logistics_can(organization_id, 'field_tracking.pay.view'))
    and (shift_id is null or private.logistics_shift_in_org(shift_id, organization_id)));
create policy simulations_delete on public.logistics_cost_simulations for delete to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.costs.edit'));

-- 3) Regras de remuneração (cada alteração é uma nova linha: o histórico é imutável) --------------------
create table public.logistics_driver_pay_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  driver_id uuid not null,
  valid_from timestamptz not null,
  is_active boolean not null default true,
  pickup_amount numeric(12,2) check (pickup_amount between 0 and 100000),
  delivery_amount numeric(12,2) check (delivery_amount between 0 and 100000),
  service_amount numeric(12,2) check (service_amount between 0 and 100000),
  journey_amount numeric(12,2) check (journey_amount between 0 and 100000),
  km_amount numeric(12,4) check (km_amount between 0 and 1000),
  hour_amount numeric(12,2) check (hour_amount between 0 and 10000),
  hour_rounding text not null default 'minute' check (hour_rounding in ('minute','quarter','half','hour')),
  hour_max_minutes integer check (hour_max_minutes between 1 and 2880),
  notes text check (length(notes) <= 500),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id, driver_id) references public.logistics_drivers(organization_id, id) on delete cascade
);
create index logistics_driver_pay_rules_at on public.logistics_driver_pay_rules (organization_id, driver_id, valid_from desc, created_at desc);

-- 4) Apuração por jornada e itens a pagar -------------------------------------------------------------
create table public.logistics_journey_pay (
  id uuid not null default gen_random_uuid() unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  shift_id uuid primary key references public.logistics_shifts(id) on delete restrict,
  driver_id uuid not null,
  rule_id uuid not null references public.logistics_driver_pay_rules(id) on delete restrict,
  rule_snapshot jsonb not null,
  km numeric(10,3),
  km_source text not null check (km_source in ('gps','odometer','none')),
  minutes integer not null default 0,
  computed_at timestamptz not null default now()
);

create table public.logistics_pay_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  driver_id uuid not null,
  shift_id uuid not null references public.logistics_shifts(id) on delete restrict,
  job_id uuid references public.logistics_jobs(id) on delete restrict,
  rule_id uuid references public.logistics_driver_pay_rules(id) on delete restrict,
  kind text not null check (kind in ('pickup','delivery','service','journey','km','hour','adjustment')),
  quantity numeric(12,4) not null default 1,
  unit_amount numeric(12,4) not null default 0,
  amount numeric(12,2) not null,
  description text not null check (length(description) between 1 and 300),
  reason text check (length(reason) <= 500),
  status text not null default 'computed' check (status in ('computed','approved','cancelled')),
  earned_at timestamptz not null,
  approved_at timestamptz,
  approved_by uuid,
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text check (length(cancel_reason) <= 500),
  financial_entry_id uuid,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  check (kind <> 'adjustment' or (amount <> 0 and length(btrim(coalesce(reason, ''))) > 0)),
  check (kind = 'adjustment' or amount >= 0)
);
-- A mesma operação, jornada ou parcela nunca é paga duas vezes.
create unique index logistics_pay_items_job on public.logistics_pay_items (organization_id, job_id) where job_id is not null and status <> 'cancelled';
create unique index logistics_pay_items_shift_kind on public.logistics_pay_items (shift_id, kind) where kind in ('journey','km','hour') and status <> 'cancelled';
create index logistics_pay_items_driver on public.logistics_pay_items (organization_id, driver_id, earned_at desc);
create index logistics_pay_items_shift on public.logistics_pay_items (organization_id, shift_id);
create index logistics_pay_items_period on public.logistics_pay_items (organization_id, earned_at desc);
create index logistics_pay_items_entry on public.logistics_pay_items (financial_entry_id) where financial_entry_id is not null;

-- 5) Custos da jornada: previsto salvo pela gestão e taxas congeladas no fechamento ---------------------
create table public.logistics_journey_costs (
  id uuid not null default gen_random_uuid() unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  shift_id uuid primary key references public.logistics_shifts(id) on delete cascade,
  planned jsonb check (jsonb_typeof(planned) = 'object' and pg_column_size(planned) <= 32768),
  planned_at timestamptz,
  planned_by uuid,
  rates jsonb,
  updated_at timestamptz not null default now()
);

-- Falha no cálculo automático do encerramento: fica registrada e pode ser reprocessada.
create table public.logistics_cost_failures (
  id uuid not null default gen_random_uuid() unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  shift_id uuid primary key references public.logistics_shifts(id) on delete cascade,
  error text not null,
  attempts integer not null default 1,
  failed_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index logistics_cost_failures_open on public.logistics_cost_failures (organization_id, failed_at desc) where resolved_at is null;

-- Otimização usada numa jornada: ordem e distâncias de antes e depois, para comparar com o realizado.
create table public.logistics_route_optimizations (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  shift_id uuid references public.logistics_shifts(id) on delete cascade,
  driver_id uuid,
  vehicle_id uuid,
  source text not null check (source in ('route_plan','cost_planner')),
  provider text not null check (length(provider) between 1 and 60),
  stops_original jsonb not null check (jsonb_typeof(stops_original) = 'array' and pg_column_size(stops_original) <= 16384),
  stops_optimized jsonb not null check (jsonb_typeof(stops_optimized) = 'array' and pg_column_size(stops_optimized) <= 16384),
  original_km numeric(10,3) not null check (original_km between 0 and 100000),
  optimized_km numeric(10,3) not null check (optimized_km between 0 and 100000),
  original_minutes numeric(10,1) check (original_minutes between 0 and 100000),
  optimized_minutes numeric(10,1) check (optimized_minutes between 0 and 100000),
  original_cost numeric(12,2),
  optimized_cost numeric(12,2),
  saved_km numeric(10,3) generated always as (original_km - optimized_km) stored,
  saved_minutes numeric(10,1) generated always as (original_minutes - optimized_minutes) stored,
  saved_cost numeric(12,2) generated always as (original_cost - optimized_cost) stored,
  includes_pay boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default clock_timestamp()
);
create index logistics_route_optimizations_shift on public.logistics_route_optimizations (organization_id, shift_id, created_at desc);

alter table public.logistics_cost_failures enable row level security;
alter table public.logistics_route_optimizations enable row level security;
-- Falhas: só pelas funções. Otimizações: leitura por quem vê custos; gravação só pela função.
revoke all on public.logistics_cost_failures, public.logistics_route_optimizations from anon, authenticated;
grant select on public.logistics_route_optimizations to authenticated;
create policy optimizations_read on public.logistics_route_optimizations for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.costs.view')
    and (not includes_pay or private.logistics_can(organization_id, 'field_tracking.pay.view')));

alter table public.logistics_driver_pay_rules enable row level security;
alter table public.logistics_journey_pay enable row level security;
alter table public.logistics_pay_items enable row level security;
alter table public.logistics_journey_costs enable row level security;
-- Escrita só pelas funções abaixo, que validam permissão, empresa e concorrência.
revoke all on public.logistics_driver_pay_rules, public.logistics_journey_pay, public.logistics_pay_items, public.logistics_journey_costs from anon, authenticated;
grant select on public.logistics_driver_pay_rules, public.logistics_journey_pay, public.logistics_pay_items to authenticated;
create policy pay_rules_read on public.logistics_driver_pay_rules for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.pay.view'));
create policy journey_pay_read on public.logistics_journey_pay for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.pay.view'));
create policy pay_items_read on public.logistics_pay_items for select to authenticated
  using (private.logistics_can(organization_id, 'field_tracking.pay.view'));

create trigger universal_audit_row_changes after insert or update or delete on public.logistics_vehicle_costs for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_fuel_prices for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_driver_pay_rules for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_pay_items for each row execute function private.audit_log_row_change();
create trigger universal_audit_row_changes after insert or update or delete on public.logistics_route_optimizations for each row execute function private.audit_log_row_change();

-- 6) Cálculo ------------------------------------------------------------------------------------------
-- p_known: só regras cadastradas até esse momento (encerramento da jornada), para nunca retroagir.
create or replace function private.logistics_pay_rule_at(p_org uuid, p_driver uuid, p_at timestamptz, p_known timestamptz default 'infinity')
returns public.logistics_driver_pay_rules language sql stable security definer set search_path = '' as $$
  select r from public.logistics_driver_pay_rules r
   where r.organization_id = p_org and r.driver_id = p_driver and r.valid_from <= p_at and r.created_at <= p_known
   order by r.valid_from desc, r.created_at desc, r.id desc limit 1
$$;

create or replace function private.logistics_billable_minutes(p_minutes numeric, p_rounding text, p_max integer)
returns integer language sql immutable set search_path = '' as $$
  select case when p_minutes is null or p_minutes <= 0 then 0 else
    least(
      (ceil(floor(p_minutes) / (case p_rounding when 'hour' then 60 when 'half' then 30 when 'quarter' then 15 else 1 end))
        * (case p_rounding when 'hour' then 60 when 'half' then 30 when 'quarter' then 15 else 1 end))::integer,
      coalesce(p_max, 2147483647))
  end
$$;

-- Quilometragem verificável: GPS completo; senão o hodômetro dos dois lados; senão nada.
-- Acima de 5.000 km numa jornada é erro de digitação: não conta, e a gestão lança um ajuste se for o caso.
create or replace function private.logistics_shift_km(p_shift public.logistics_shifts)
returns table(km numeric, source text) language sql immutable set search_path = '' as $$
  select case
      when p_shift.gps_quality = 'complete' and p_shift.gps_distance_km <= 5000 then p_shift.gps_distance_km::numeric
      when p_shift.initial_odometer_km is not null and p_shift.final_odometer_km - p_shift.initial_odometer_km between 0 and 5000
        then (p_shift.final_odometer_km - p_shift.initial_odometer_km)::numeric
    end,
    case
      when p_shift.gps_quality = 'complete' and p_shift.gps_distance_km <= 5000 then 'gps'
      when p_shift.initial_odometer_km is not null and p_shift.final_odometer_km - p_shift.initial_odometer_km between 0 and 5000 then 'odometer'
      else 'none'
    end
$$;

create or replace function private.logistics_pay_breakdown(p_rule public.logistics_driver_pay_rules,
  p_pickups integer, p_deliveries integer, p_services integer, p_journeys integer, p_km numeric, p_minutes numeric)
returns table(kind text, quantity numeric, unit_amount numeric, amount numeric)
language sql immutable set search_path = '' as $$
  select v.kind, v.quantity, v.unit_amount, v.amount from (values
    (1, 'pickup', p_pickups::numeric, p_rule.pickup_amount::numeric, round(p_pickups * coalesce(p_rule.pickup_amount, 0), 2)),
    (2, 'delivery', p_deliveries::numeric, p_rule.delivery_amount::numeric, round(p_deliveries * coalesce(p_rule.delivery_amount, 0), 2)),
    (3, 'service', p_services::numeric, p_rule.service_amount::numeric, round(p_services * coalesce(p_rule.service_amount, 0), 2)),
    (4, 'journey', p_journeys::numeric, p_rule.journey_amount::numeric, round(p_journeys * coalesce(p_rule.journey_amount, 0), 2)),
    (5, 'km', round(p_km, 3), p_rule.km_amount::numeric, round(round(p_km, 3) * coalesce(p_rule.km_amount, 0), 2)),
    (6, 'hour', round(private.logistics_billable_minutes(p_minutes, p_rule.hour_rounding, p_rule.hour_max_minutes) / 60.0, 4), p_rule.hour_amount::numeric,
      round(private.logistics_billable_minutes(p_minutes, p_rule.hour_rounding, p_rule.hour_max_minutes) * coalesce(p_rule.hour_amount, 0) / 60.0, 2))
  ) v(position, kind, quantity, unit_amount, amount)
  where p_rule.is_active and v.amount > 0
  order by v.position
$$;

create or replace function private.logistics_job_label(p_job public.logistics_jobs)
returns text language sql immutable set search_path = '' as $$
  select (case when p_job.is_service then 'Serviço' when p_job.kind = 'pickup' then 'Coleta' else 'Entrega' end)
    || ' · ' || case when p_job.order_number is not null then 'OS ' || p_job.order_number
                     when p_job.is_manual then 'Manual ' || upper(left(p_job.id::text, 8))
                     else 'Pré-OS ' || upper(left(p_job.id::text, 8)) end
$$;

-- Apura uma jornada encerrada. Pode rodar quantas vezes for preciso: só acrescenta o que falta.
create or replace function private.consolidate_journey_pay(p_org uuid, p_shift uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s public.logistics_shifts%rowtype;
  r public.logistics_driver_pay_rules%rowtype;
  v_km numeric; v_source text; v_minutes integer; v_added integer := 0; v_count integer;
begin
  select * into s from public.logistics_shifts where organization_id = p_org and id = p_shift for no key update;
  if not found or s.ended_at is null or s.cancel_reason is not null or s.start_pending then return 0; end if;

  -- Jornada já apurada mantém a mesma regra: alterações posteriores não são retroativas.
  select pr.* into r from public.logistics_journey_pay jp
    join public.logistics_driver_pay_rules pr on pr.id = jp.rule_id where jp.shift_id = p_shift;
  if not found then
    r := private.logistics_pay_rule_at(p_org, s.driver_id, s.started_at, s.ended_at);
    if r.id is null or not r.is_active then return 0; end if;
  end if;
  select k.km, k.source into v_km, v_source from private.logistics_shift_km(s) k;
  v_minutes := greatest(floor(extract(epoch from s.ended_at - s.started_at) / 60), 0)::integer;
  insert into public.logistics_journey_pay(organization_id, shift_id, driver_id, rule_id, rule_snapshot, km, km_source, minutes)
  values (p_org, p_shift, s.driver_id, r.id, to_jsonb(r), v_km, v_source, v_minutes)
  on conflict (shift_id) do nothing;

  insert into public.logistics_pay_items(organization_id, driver_id, shift_id, job_id, rule_id, kind, quantity, unit_amount, amount, description, earned_at, created_by)
  select p_org, s.driver_id, p_shift, x.job_id, r.id, x.kind, 1, x.unit_amount, x.unit_amount, x.label, s.ended_at, auth.uid()
  from (
    select j.id as job_id,
      case when j.is_service then 'service' else j.kind end as kind,
      case when j.is_service then r.service_amount when j.kind = 'pickup' then r.pickup_amount else r.delivery_amount end as unit_amount,
      private.logistics_job_label(j) as label
    from public.logistics_jobs j
    where j.organization_id = p_org and j.shift_id = p_shift and j.generates_pay
      and ((j.kind = 'pickup' and j.status in ('collected','received')) or (j.kind = 'delivery' and j.status = 'delivered'))
      -- Item cancelado pela gestão continua cancelado numa nova apuração.
      and not exists (select 1 from public.logistics_pay_items i where i.organization_id = p_org and i.job_id = j.id
                       and (i.status <> 'cancelled' or i.shift_id = p_shift))
  ) x
  where x.unit_amount > 0
  on conflict do nothing;
  get diagnostics v_count = row_count; v_added := v_added + v_count;

  insert into public.logistics_pay_items(organization_id, driver_id, shift_id, rule_id, kind, quantity, unit_amount, amount, description, earned_at, created_by)
  select p_org, s.driver_id, p_shift, r.id, b.kind, b.quantity, b.unit_amount, b.amount,
    case b.kind when 'journey' then 'Fixo da jornada' when 'km' then 'Quilometragem (' || case v_source when 'gps' then 'GPS' else 'hodômetro' end || ')' else 'Horas da jornada' end,
    s.ended_at, auth.uid()
  from private.logistics_pay_breakdown(r, 0, 0, 0, 1, v_km, v_minutes) b
  where not exists (select 1 from public.logistics_pay_items i where i.shift_id = p_shift and i.kind = b.kind)
  on conflict do nothing;
  get diagnostics v_count = row_count; v_added := v_added + v_count;
  return v_added;
end $$;

-- Preço vigente: exceção do veículo, senão o da empresa; sem cadastro, o último abastecimento registrado.
create or replace function private.logistics_fuel_price_at(p_org uuid, p_vehicle uuid, p_fuel text, p_at timestamptz)
returns table(price numeric, source text) language sql stable security definer set search_path = '' as $$
  with vehicle as (
    select unit_price from public.logistics_fuel_prices
     where organization_id = p_org and fuel = p_fuel and vehicle_id = p_vehicle and effective_from <= p_at
     order by effective_from desc, created_at desc limit 1
  ), company as (
    select unit_price from public.logistics_fuel_prices
     where organization_id = p_org and fuel = p_fuel and vehicle_id is null and effective_from <= p_at
     order by effective_from desc, created_at desc limit 1
  ), receipt as (
    select round(r.amount / nullif(case when p_fuel = 'gnv' then r.gas_m3 else r.liters end, 0), 4) as unit_price
      from public.logistics_vehicle_records r
     where p_fuel <> 'electric' and r.organization_id = p_org and r.vehicle_id = p_vehicle and r.kind = 'fuel' and r.occurred_at <= p_at
       and r.amount > 0 and (case when p_fuel = 'gnv' then r.gas_m3 else r.liters end) > 0
     order by r.occurred_at desc, r.id desc limit 1
  )
  select coalesce((select unit_price from vehicle), (select unit_price from company), (select unit_price from receipt)),
    case when (select unit_price from vehicle) is not null then 'vehicle'
         when (select unit_price from company) is not null then 'company'
         when (select unit_price from receipt) is not null then 'receipt'
         else 'none' end
$$;

-- Custos e consumo do veículo na data.
create or replace function private.logistics_vehicle_rates(p_org uuid, p_vehicle uuid, p_at timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v public.logistics_vehicles%rowtype;
  c public.logistics_vehicle_costs%rowtype;
  v_fuel text; v_urban numeric; v_price numeric; v_price_source text;
  v_maintenance numeric := 0; v_tyres numeric := 0; v_depreciation numeric := 0; v_other numeric := 0; v_fixed numeric := 0; v_consolidated numeric := 0;
  v_mode text := 'none';
begin
  select * into v from public.logistics_vehicles where organization_id = p_org and id = p_vehicle;
  select * into c from public.logistics_vehicle_costs
   where organization_id = p_org and vehicle_id = p_vehicle and effective_from <= p_at
   order by effective_from desc, created_at desc, id desc limit 1;
  v_fuel := coalesce(c.price_fuel, case when v.fuel_type in ('gasoline','ethanol','diesel','gnv','electric') then v.fuel_type
                                        when v.fuel_type in ('flex','hybrid') then 'gasoline' end);
  v_urban := case when v_fuel = 'gnv' then coalesce(v.gnv_urban_kmm3, v.gnv_highway_kmm3)
                  when v_fuel = 'electric' then c.electric_kmkwh
                  else coalesce(v.urban_kml, v.highway_kml) end;
  if v_fuel is not null then
    select f.price, f.source into v_price, v_price_source from private.logistics_fuel_price_at(p_org, p_vehicle, v_fuel, p_at) f;
  end if;
  if c.vehicle_id is not null then
    v_mode := c.cost_mode;
    if c.cost_mode = 'consolidated' then
      v_consolidated := coalesce(c.consolidated_per_km, 0);
    else
      v_maintenance := coalesce(c.maintenance_per_km, 0); v_tyres := coalesce(c.tyres_per_km, 0);
      v_depreciation := coalesce(c.depreciation_per_km, 0); v_other := coalesce(c.other_per_km, 0);
      if c.monthly_fixed > 0 and c.monthly_km > 0 then v_fixed := c.monthly_fixed / c.monthly_km; end if;
    end if;
  end if;
  return jsonb_build_object('mode', v_mode, 'priceFuel', v_fuel, 'consumption', v_urban, 'fuelPrice', v_price,
    'priceSource', coalesce(v_price_source, 'none'), 'maintenance', v_maintenance, 'tyres', v_tyres,
    'depreciation', v_depreciation, 'other', v_other, 'fixed', v_fixed, 'consolidated', v_consolidated);
end $$;

-- Taxas de uma jornada: o consumo gravado no encerramento vale sobre o cadastro atual do veículo, e o preço
-- daquele momento vale quando não havia preço cadastrado.
create or replace function private.logistics_shift_rates(p_shift public.logistics_shifts)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  v := private.logistics_vehicle_rates(p_shift.organization_id, p_shift.vehicle_id,
    case when p_shift.start_pending then now() else p_shift.started_at end);
  if p_shift.ended_at is not null and v->>'priceFuel' <> 'electric'
     and (v->>'priceFuel' = 'gnv') = coalesce(p_shift.fuel_estimate_unit = 'm³', false) then
    if p_shift.fuel_estimate_efficiency > 0 then v := v || jsonb_build_object('consumption', p_shift.fuel_estimate_efficiency); end if;
    if p_shift.fuel_estimate_unit_price > 0 and v->>'priceSource' in ('receipt','none') then
      v := v || jsonb_build_object('fuelPrice', round(p_shift.fuel_estimate_unit_price::numeric, 4), 'priceSource', 'receipt');
    end if;
  end if;
  return v;
end $$;

-- Custo realizado (ou parcial, com a jornada aberta). Um comprovante de abastecimento nunca é somado junto
-- com o consumo estimado: ele substitui o estimado apenas quando não há como estimar.
create or replace function private.logistics_journey_cost(p_org uuid, p_shift uuid, p_include_pay boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.logistics_shifts%rowtype;
  r public.logistics_driver_pay_rules%rowtype;
  v_rates jsonb; v_rates_source text := 'snapshot';
  v_km numeric; v_km_source text; v_minutes integer;
  v_fuel_qty numeric; v_fuel numeric; v_fuel_source text := 'none';
  v_receipts numeric; v_maint_receipts numeric; v_tolls numeric; v_parking numeric; v_other numeric;
  v_maintenance numeric; v_tyres numeric; v_depreciation numeric; v_vehicle_other numeric; v_fixed numeric; v_consolidated numeric;
  v_pay numeric; v_pay_items jsonb := '[]'::jsonb; v_pay_status text;
  v_vehicle_total numeric; v_total numeric; v_ops integer; v_addresses integer; v_pickups integer; v_deliveries integer;
begin
  select * into s from public.logistics_shifts where organization_id = p_org and id = p_shift;
  if not found then raise exception 'Jornada não encontrada.' using errcode = '42501'; end if;

  select rates into v_rates from public.logistics_journey_costs where shift_id = p_shift;
  if v_rates is null then
    v_rates := private.logistics_shift_rates(s);
    v_rates_source := 'current';
  end if;
  select k.km, k.source into v_km, v_km_source from private.logistics_shift_km(s) k;
  v_minutes := case when s.start_pending or s.cancel_reason is not null then 0
    else greatest(floor(extract(epoch from coalesce(s.ended_at, now()) - s.started_at) / 60), 0) end;

  select coalesce(sum(amount) filter (where category = 'fuel'), 0), coalesce(sum(amount) filter (where category = 'maintenance'), 0),
         coalesce(sum(amount) filter (where category = 'toll'), 0), coalesce(sum(amount) filter (where category = 'parking'), 0),
         coalesce(sum(amount) filter (where category = 'other'), 0)
    into v_receipts, v_maint_receipts, v_tolls, v_parking, v_other
    from public.logistics_expenses where organization_id = p_org and shift_id = p_shift;

  if v_km is not null and (v_rates->>'consumption')::numeric > 0 then
    v_fuel_qty := round(v_km / (v_rates->>'consumption')::numeric, 3);
    if (v_rates->>'fuelPrice')::numeric > 0 then
      v_fuel := round(v_km / (v_rates->>'consumption')::numeric * (v_rates->>'fuelPrice')::numeric, 2);
      v_fuel_source := 'estimated';
    end if;
  end if;
  if v_fuel is null and v_receipts > 0 then v_fuel := v_receipts; v_fuel_source := 'receipts'; end if;

  v_maintenance := round(coalesce(v_km, 0) * coalesce((v_rates->>'maintenance')::numeric, 0), 2);
  v_tyres := round(coalesce(v_km, 0) * coalesce((v_rates->>'tyres')::numeric, 0), 2);
  v_depreciation := round(coalesce(v_km, 0) * coalesce((v_rates->>'depreciation')::numeric, 0), 2);
  v_vehicle_other := round(coalesce(v_km, 0) * coalesce((v_rates->>'other')::numeric, 0), 2);
  v_fixed := round(coalesce(v_km, 0) * coalesce((v_rates->>'fixed')::numeric, 0), 2);
  -- O consolidado por km já inclui o combustível: ele aparece à parte e só o restante entra como demais custos.
  v_consolidated := round(coalesce(v_km, 0) * coalesce((v_rates->>'consolidated')::numeric, 0), 2);
  v_consolidated := greatest(v_consolidated - coalesce(v_fuel, 0), 0);
  -- Recibo de manutenção já coberto pelo custo por km não soma de novo.
  if coalesce((v_rates->>'maintenance')::numeric, 0) = 0 and coalesce((v_rates->>'consolidated')::numeric, 0) = 0 then
    v_maintenance := v_maint_receipts;
  end if;

  select count(*) filter (where status <> 'cancelled'),
         count(distinct lower(regexp_replace(btrim(address), '[^[:alnum:]]+', ' ', 'g'))) filter (where status <> 'cancelled'),
         count(*) filter (where status <> 'cancelled' and kind = 'pickup' and not is_service),
         count(*) filter (where status <> 'cancelled' and kind = 'delivery' and not is_service)
    into v_ops, v_addresses, v_pickups, v_deliveries from public.logistics_jobs where organization_id = p_org and shift_id = p_shift;

  if p_include_pay then
    if exists (select 1 from public.logistics_pay_items where shift_id = p_shift) then
      select coalesce(sum(amount) filter (where status <> 'cancelled'), 0),
        coalesce(jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'quantity', quantity, 'unitAmount', unit_amount, 'amount', amount,
          'description', description, 'status', status, 'reason', reason) order by created_at, description), '[]'::jsonb),
        case when bool_and(status <> 'computed') then 'approved' else 'computed' end
        into v_pay, v_pay_items, v_pay_status
        from public.logistics_pay_items where organization_id = p_org and shift_id = p_shift;
    else
      r := private.logistics_pay_rule_at(p_org, s.driver_id, case when s.start_pending then now() else s.started_at end);
      if r.id is not null and r.is_active and s.cancel_reason is null then
        select coalesce(sum(b.amount), 0), coalesce(jsonb_agg(jsonb_build_object('kind', b.kind, 'quantity', b.quantity,
            'unitAmount', b.unit_amount, 'amount', b.amount, 'status', 'predicted')), '[]'::jsonb)
          into v_pay, v_pay_items
          from private.logistics_pay_breakdown(r,
            (select count(*)::int from public.logistics_jobs j where j.shift_id = p_shift and j.generates_pay and not j.is_service and j.kind = 'pickup' and j.status <> 'cancelled'),
            (select count(*)::int from public.logistics_jobs j where j.shift_id = p_shift and j.generates_pay and not j.is_service and j.kind = 'delivery' and j.status <> 'cancelled'),
            (select count(*)::int from public.logistics_jobs j where j.shift_id = p_shift and j.generates_pay and j.is_service and j.status <> 'cancelled'),
            1, v_km, v_minutes) b;
        v_pay_status := 'predicted';
      end if;
      -- Encerrada sem apuração (sem regra na época): nada é devido até alguém apurar.
      if s.ended_at is not null then v_pay := 0; v_pay_items := '[]'::jsonb; v_pay_status := null; end if;
    end if;
  end if;

  v_vehicle_total := coalesce(v_fuel, 0) + v_maintenance + v_tyres + v_depreciation + v_vehicle_other + v_fixed + v_consolidated;
  v_total := v_vehicle_total + coalesce(v_pay, 0) + v_tolls + v_parking + v_other;
  return jsonb_build_object(
    'km', v_km, 'kmSource', v_km_source, 'minutes', v_minutes, 'open', s.ended_at is null,
    'fuelQuantity', v_fuel_qty, 'fuelUnit', case v_rates->>'priceFuel' when 'gnv' then 'm³' when 'electric' then 'kWh' else 'L' end,
    'fuel', v_fuel, 'fuelSource', v_fuel_source, 'fuelReceipts', v_receipts, 'maintenanceReceipts', v_maint_receipts,
    'maintenance', v_maintenance, 'tyres', v_tyres, 'depreciation', v_depreciation, 'vehicleOther', v_vehicle_other,
    'fixed', v_fixed, 'consolidated', v_consolidated, 'pay', case when p_include_pay then coalesce(v_pay, 0) end,
    'payItems', v_pay_items, 'payStatus', v_pay_status, 'tolls', v_tolls, 'parking', v_parking, 'food', 0, 'otherExpenses', v_other,
    'vehicleTotal', v_vehicle_total, 'total', v_total,
    'incomplete', v_fuel is null and coalesce(v_km, 0) > 0 and coalesce((v_rates->>'consolidated')::numeric, 0) = 0,
    'vehicleCostPerKm', case when v_km > 0 then round(v_vehicle_total / v_km, 2) end,
    'operations', v_ops, 'addresses', v_addresses, 'pickups', v_pickups, 'deliveries', v_deliveries,
    'costPerKm', case when v_km > 0 then round(v_total / v_km, 2) end,
    'costPerOperation', case when v_ops > 0 then round(v_total / v_ops, 2) end,
    'costPerAddress', case when v_addresses > 0 then round(v_total / v_addresses, 2) end,
    'rates', v_rates, 'ratesSource', v_rates_source);
end $$;

-- Congela as taxas da jornada encerrada e apura a remuneração. Só acrescenta o que falta: repetir não duplica.
create or replace function private.logistics_process_shift_costs(p_org uuid, p_shift uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare s public.logistics_shifts%rowtype; v_added integer;
begin
  select * into s from public.logistics_shifts where organization_id = p_org and id = p_shift for no key update;
  if not found or s.ended_at is null or s.cancel_reason is not null or s.start_pending then return 0; end if;
  insert into public.logistics_journey_costs(organization_id, shift_id, rates)
  values (p_org, p_shift, private.logistics_shift_rates(s))
  on conflict (shift_id) do update set rates = coalesce(public.logistics_journey_costs.rates, excluded.rates), updated_at = now();
  v_added := private.consolidate_journey_pay(p_org, p_shift);
  update public.logistics_cost_failures set resolved_at = now() where shift_id = p_shift and resolved_at is null;
  return v_added;
end $$;

create or replace function private.logistics_record_cost_failure(p_org uuid, p_shift uuid, p_error text)
returns void language sql security definer set search_path = '' as $$
  insert into public.logistics_cost_failures(organization_id, shift_id, error) values (p_org, p_shift, left(p_error, 500))
  on conflict (shift_id) do update set error = excluded.error, attempts = public.logistics_cost_failures.attempts + 1,
    failed_at = now(), resolved_at = null
$$;

-- Fechamento da jornada. Falha aqui nunca impede o motorista de encerrar: fica registrada para reprocessar.
create or replace function private.logistics_shift_closed_costs()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.ended_at is not null or new.ended_at is null or new.cancel_reason is not null or new.start_pending then return new; end if;
  begin
    perform private.logistics_process_shift_costs(new.organization_id, new.id);
  exception when others then
    raise warning 'logistics_shift_closed_costs %: %', new.id, sqlerrm;
    begin
      perform private.logistics_record_cost_failure(new.organization_id, new.id, sqlstate || ': ' || sqlerrm);
    exception when others then
      raise warning 'logistics_record_cost_failure %: %', new.id, sqlerrm;
    end;
  end;
  return new;
end $$;
drop trigger if exists zzy_logistics_shift_costs on public.logistics_shifts;
-- Sem "of ended_at": no encerramento real o campo é preenchido por um gatilho BEFORE, e não pelo UPDATE.
create trigger zzy_logistics_shift_costs after update on public.logistics_shifts
  for each row when (old.ended_at is null and new.ended_at is not null)
  execute function private.logistics_shift_closed_costs();

create or replace function private.logistics_entry_active(p_entry uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.financial_entries e where e.id = p_entry and e.approval_status not in ('cancelled','rejected','reversed'))
$$;

-- Valor já baixado de uma conta a pagar (estornos saem sozinhos, pois a parcela é recalculada pelo Financeiro).
create or replace function private.logistics_entry_settled(p_entry uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(settled_amount), 0) from public.financial_installments where financial_entry_id = p_entry
$$;

revoke all on function private.logistics_pay_rule_at(uuid, uuid, timestamptz, timestamptz), private.logistics_billable_minutes(numeric, text, integer),
  private.logistics_shift_km(public.logistics_shifts), private.logistics_pay_breakdown(public.logistics_driver_pay_rules, integer, integer, integer, integer, numeric, numeric),
  private.logistics_job_label(public.logistics_jobs), private.consolidate_journey_pay(uuid, uuid), private.logistics_fuel_price_at(uuid, uuid, text, timestamptz),
  private.logistics_vehicle_rates(uuid, uuid, timestamptz), private.logistics_shift_rates(public.logistics_shifts),
  private.logistics_journey_cost(uuid, uuid, boolean), private.logistics_shift_closed_costs(),
  private.logistics_process_shift_costs(uuid, uuid), private.logistics_record_cost_failure(uuid, uuid, text),
  private.logistics_entry_active(uuid), private.logistics_entry_settled(uuid)
  from public, anon, authenticated, service_role;

-- 7) Operações da gestão ------------------------------------------------------------------------------
create or replace function public.save_driver_pay_rule_v1(p_org uuid, p_driver uuid, p_rule jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_from timestamptz := coalesce(nullif(p_rule->>'valid_from', '')::timestamptz, now());
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view')
     or not private.logistics_can(p_org, 'field_tracking.pay.edit') then
    raise exception 'Sem permissão para editar a remuneração.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.logistics_drivers where organization_id = p_org and id = p_driver) then
    raise exception 'Motorista não encontrado nesta empresa.' using errcode = '42501';
  end if;
  if v_from < now() - interval '2 years' or v_from > now() + interval '2 years' then
    raise exception 'Confira a data de início da vigência.' using errcode = '22023';
  end if;
  insert into public.logistics_driver_pay_rules(organization_id, driver_id, valid_from, is_active, pickup_amount, delivery_amount,
    service_amount, journey_amount, km_amount, hour_amount, hour_rounding, hour_max_minutes, notes)
  values (p_org, p_driver, v_from, coalesce((p_rule->>'is_active')::boolean, true),
    round(nullif(p_rule->>'pickup_amount', '')::numeric, 2), round(nullif(p_rule->>'delivery_amount', '')::numeric, 2),
    round(nullif(p_rule->>'service_amount', '')::numeric, 2), round(nullif(p_rule->>'journey_amount', '')::numeric, 2),
    round(nullif(p_rule->>'km_amount', '')::numeric, 4), round(nullif(p_rule->>'hour_amount', '')::numeric, 2),
    coalesce(nullif(p_rule->>'hour_rounding', ''), 'minute'), nullif(p_rule->>'hour_max_minutes', '')::integer,
    nullif(left(btrim(coalesce(p_rule->>'notes', '')), 500), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.logistics_approve_pay_items_v1(p_org uuid, p_items uuid[], p_approve boolean, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view')
     or not private.logistics_can(p_org, 'field_tracking.pay.approve') then
    raise exception 'Sem permissão para aprovar.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_items), 0) not between 1 and 500 then raise exception 'Selecione os valores.' using errcode = '22023'; end if;
  perform 1 from public.logistics_pay_items where organization_id = p_org and id = any(p_items) order by id for update;
  if p_approve then
    update public.logistics_pay_items set status = 'approved', approved_at = now(), approved_by = auth.uid()
     where organization_id = p_org and id = any(p_items) and status = 'computed';
  else
    if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'Informe o motivo.' using errcode = '22023'; end if;
    update public.logistics_pay_items set status = 'computed', approved_at = null, approved_by = null, financial_entry_id = null,
      reason = case when kind = 'adjustment' then reason else left(btrim(p_reason), 500) end
     where organization_id = p_org and id = any(p_items) and status = 'approved'
       and (financial_entry_id is null or not private.logistics_entry_active(financial_entry_id));
  end if;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.logistics_cancel_pay_item_v1(p_org uuid, p_item uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view')
     or not private.logistics_can(p_org, 'field_tracking.pay.approve') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'Informe o motivo.' using errcode = '22023'; end if;
  perform 1 from public.logistics_pay_items where organization_id = p_org and id = p_item for update;
  update public.logistics_pay_items set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
    cancel_reason = left(btrim(p_reason), 500), financial_entry_id = null
   where organization_id = p_org and id = p_item and status <> 'cancelled'
     and (financial_entry_id is null or not private.logistics_entry_active(financial_entry_id));
  if not found then raise exception 'Valor não encontrado ou já está no Financeiro. Cancele a conta antes.' using errcode = '23514'; end if;
end $$;

create or replace function public.logistics_add_pay_adjustment_v1(p_org uuid, p_shift uuid, p_amount numeric, p_reason text, p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.logistics_shifts%rowtype; v_existing uuid;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view')
     or not private.logistics_can(p_org, 'field_tracking.pay.approve') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_id is null or p_amount is null or round(p_amount, 2) = 0 or abs(p_amount) > 100000 or length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Informe valor e motivo do ajuste.' using errcode = '22023';
  end if;
  select organization_id into v_existing from public.logistics_pay_items where id = p_id;
  if found then
    if v_existing <> p_org then raise exception 'Identificador indisponível.' using errcode = '23505'; end if;
    return p_id;
  end if;
  select * into s from public.logistics_shifts where organization_id = p_org and id = p_shift and ended_at is not null and cancel_reason is null;
  if not found then raise exception 'Ajuste só em jornada encerrada.' using errcode = '23514'; end if;
  insert into public.logistics_pay_items(id, organization_id, driver_id, shift_id, kind, quantity, unit_amount, amount, description, reason, earned_at)
  values (p_id, p_org, s.driver_id, s.id, 'adjustment', 1, round(p_amount, 2), round(p_amount, 2), 'Ajuste', left(btrim(p_reason), 500), s.ended_at);
  return p_id;
end $$;

-- Gera uma única conta a pagar com os valores aprovados de um motorista. Linhas travadas impedem duplicidade
-- mesmo com pedidos simultâneos; pagamentos, comprovantes e estornos seguem no Financeiro.
create or replace function public.logistics_create_pay_payable_v1(p_org uuid, p_items uuid[], p_category uuid, p_due date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_driver uuid; v_name text; v_total numeric; v_count integer; v_entry uuid; v_issue date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view')
     or not private.logistics_can(p_org, 'field_tracking.pay.approve')
     or not private.can_access_finance(p_org, 'finance.payables.create') then
    raise exception 'Sem permissão para gerar o pagamento.' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_items), 0) not between 1 and 500 or p_category is null or p_due is null then
    raise exception 'Informe os valores, a categoria e o vencimento.' using errcode = '22023';
  end if;
  perform 1 from public.logistics_pay_items where organization_id = p_org and id = any(p_items) order by id for update;
  select count(*), (array_agg(driver_id))[1], coalesce(sum(amount), 0) into v_count, v_driver, v_total
    from public.logistics_pay_items
   where organization_id = p_org and id = any(p_items) and status = 'approved'
     and (financial_entry_id is null or not private.logistics_entry_active(financial_entry_id));
  if v_count <> (select count(distinct x) from unnest(p_items) x) then
    raise exception 'Há valores não aprovados ou que já estão no Financeiro. Atualize a lista.' using errcode = '23514';
  end if;
  if exists (select 1 from public.logistics_pay_items where organization_id = p_org and id = any(p_items) and driver_id <> v_driver) then
    raise exception 'Gere o pagamento de um motorista por vez.' using errcode = '23514';
  end if;
  if v_total <= 0 then raise exception 'O total a pagar precisa ser maior que zero.' using errcode = '23514'; end if;
  select e.full_name into v_name from public.logistics_drivers d
    join public.employees e on e.organization_id = d.organization_id and e.id = d.employee_id
   where d.organization_id = p_org and d.id = v_driver;
  v_entry := public.save_financial_entry(p_org, jsonb_build_object(
    'entry_type', 'payable', 'description', left('Remuneração de motorista: ' || coalesce(v_name, 'Motorista'), 200),
    'issue_date', v_issue, 'competence_date', v_issue, 'original_amount', v_total,
    'counterpart_name', coalesce(v_name, 'Motorista'), 'notes', 'Remuneração logística · ' || v_count || ' valor(es) apurado(s)',
    'installments', jsonb_build_array(jsonb_build_object('installment_number', 1, 'due_date', p_due, 'amount', v_total)),
    'allocations', jsonb_build_array(jsonb_build_object('category_id', p_category, 'mode', 'amount', 'amount', v_total))), null);
  -- Deixa de ser lançamento manual: o valor aprovado não pode ser editado nem reprevisto no Financeiro.
  update public.financial_entries set origin_type = 'other', origin_reference = 'Remuneração de motorista'
   where organization_id = p_org and id = v_entry;
  update public.logistics_pay_items set financial_entry_id = v_entry where organization_id = p_org and id = any(p_items);
  return v_entry;
end $$;

-- Valores do período com a situação no Financeiro.
create or replace function public.logistics_pay_overview_v1(p_org uuid, p_from timestamptz, p_to timestamptz, p_driver uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_items jsonb; v_entries jsonb; v_drivers jsonb;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.pay.view') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '731 days' then
    raise exception 'Informe um período de até dois anos.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.earned_at desc, x.shift_id, x.description), '[]'::jsonb) into v_items from (
    select i.id, i.driver_id, i.shift_id, i.kind, i.quantity, i.unit_amount, i.amount, i.description, i.reason, i.status, i.earned_at,
      case when i.financial_entry_id is not null and private.logistics_entry_active(i.financial_entry_id) then i.financial_entry_id end as financial_entry_id
    from public.logistics_pay_items i
    where i.organization_id = p_org and i.earned_at >= p_from and i.earned_at < p_to and (p_driver is null or i.driver_id = p_driver)
    order by i.earned_at desc limit 2000) x;
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'amount', e.original_amount, 'settled', private.logistics_entry_settled(e.id),
      'status', e.approval_status, 'description', e.description, 'created_at', e.created_at) order by e.created_at desc), '[]'::jsonb) into v_entries
    from public.financial_entries e
   where e.organization_id = p_org and e.id in (select (x->>'financial_entry_id')::uuid from jsonb_array_elements(v_items) x where x->>'financial_entry_id' is not null);
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', emp.full_name)), '[]'::jsonb) into v_drivers
    from public.logistics_drivers d join public.employees emp on emp.organization_id = d.organization_id and emp.id = d.employee_id
   where d.organization_id = p_org;
  return jsonb_build_object('items', v_items, 'entries', v_entries, 'drivers', v_drivers);
end $$;

-- Jornadas encerradas cujo cálculo falhou ou ficou sem registro.
create or replace function public.logistics_cost_pending_v1(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_rows jsonb;
begin
  if auth.uid() is null or not (private.logistics_can(p_org, 'field_tracking.costs.view') or private.logistics_can(p_org, 'field_tracking.pay.view')) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.ended_at desc), '[]'::jsonb) into v_rows from (
    select s.id as shift_id, s.ended_at, e.full_name as driver, v.plate, f.error, coalesce(f.attempts, 0) as attempts, f.failed_at
      from public.logistics_shifts s
      left join public.logistics_cost_failures f on f.shift_id = s.id
      left join public.logistics_journey_costs jc on jc.shift_id = s.id
      join public.logistics_drivers d on d.organization_id = p_org and d.id = s.driver_id
      left join public.employees e on e.organization_id = p_org and e.id = d.employee_id
      left join public.logistics_vehicles v on v.organization_id = p_org and v.id = s.vehicle_id
     where s.organization_id = p_org and s.ended_at is not null and s.cancel_reason is null and not s.start_pending
       and ((f.shift_id is not null and f.resolved_at is null) or jc.rates is null)
     order by s.ended_at desc limit 100) x;
  return v_rows;
end $$;

-- Reprocessa o cálculo de uma jornada encerrada. Pode ser repetido: nunca duplica valores.
create or replace function public.logistics_reprocess_shift_costs_v1(p_org uuid, p_shift uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_added integer;
begin
  if auth.uid() is null or not (private.logistics_can(p_org, 'field_tracking.costs.edit')
      or (private.logistics_can(p_org, 'field_tracking.pay.view') and private.logistics_can(p_org, 'field_tracking.pay.approve'))) then
    raise exception 'Sem permissão para reprocessar.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.logistics_shifts where organization_id = p_org and id = p_shift and ended_at is not null and cancel_reason is null) then
    raise exception 'Jornada encerrada não encontrada.' using errcode = '23514';
  end if;
  begin
    v_added := private.logistics_process_shift_costs(p_org, p_shift);
  exception when others then
    perform private.logistics_record_cost_failure(p_org, p_shift, sqlstate || ': ' || sqlerrm);
    return jsonb_build_object('ok', false, 'added', 0, 'error', left(sqlerrm, 300));
  end;
  return jsonb_build_object('ok', true, 'added', v_added);
end $$;

-- Custo que varia com o percurso (veículo, quilômetro e hora do motorista). Valores fixos por operação não mudam.
create or replace function private.logistics_route_estimate(p_rates jsonb, p_rule public.logistics_driver_pay_rules, p_km numeric, p_minutes numeric)
returns numeric language sql immutable set search_path = '' as $$
  with base as (
    select case when (p_rates->>'consumption')::numeric > 0 and (p_rates->>'fuelPrice')::numeric > 0
        then round(p_km / (p_rates->>'consumption')::numeric * (p_rates->>'fuelPrice')::numeric, 2) end as fuel,
      round(p_km * coalesce((p_rates->>'consolidated')::numeric, 0), 2) as consolidated
  )
  select case when p_rates->>'mode' is distinct from 'none' or fuel is not null or p_rule.is_active then
    case when consolidated > 0 then greatest(consolidated, coalesce(fuel, 0)) else
      coalesce(fuel, 0)
      + round(p_km * coalesce((p_rates->>'maintenance')::numeric, 0), 2) + round(p_km * coalesce((p_rates->>'tyres')::numeric, 0), 2)
      + round(p_km * coalesce((p_rates->>'depreciation')::numeric, 0), 2) + round(p_km * coalesce((p_rates->>'other')::numeric, 0), 2)
      + round(p_km * coalesce((p_rates->>'fixed')::numeric, 0), 2)
    end
    + case when p_rule.is_active then round(round(p_km, 3) * coalesce(p_rule.km_amount, 0), 2)
        + round(private.logistics_billable_minutes(p_minutes, p_rule.hour_rounding, p_rule.hour_max_minutes) * coalesce(p_rule.hour_amount, 0) / 60.0, 2) else 0 end
  end from base
$$;
revoke all on function private.logistics_route_estimate(jsonb, public.logistics_driver_pay_rules, numeric, numeric) from public, anon, authenticated, service_role;

create or replace function public.save_route_optimization_v1(p_org uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := (p_data->>'id')::uuid; v_shift uuid := nullif(p_data->>'shift_id', '')::uuid;
  v_driver uuid := nullif(p_data->>'driver_id', '')::uuid; v_vehicle uuid := nullif(p_data->>'vehicle_id', '')::uuid;
  v_km_a numeric := (p_data->>'original_km')::numeric; v_km_b numeric := (p_data->>'optimized_km')::numeric;
  v_min_a numeric := nullif(p_data->>'original_minutes', '')::numeric; v_min_b numeric := nullif(p_data->>'optimized_minutes', '')::numeric;
  v_rates jsonb; v_rule public.logistics_driver_pay_rules%rowtype; v_owner uuid;
begin
  if auth.uid() is null or not (private.logistics_can(p_org, 'field_tracking.manage') or private.logistics_can(p_org, 'field_tracking.costs.view')) then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if v_id is null or v_km_a is null or v_km_b is null then raise exception 'Otimização inválida.' using errcode = '22023'; end if;
  if v_shift is not null then
    select driver_id, vehicle_id into v_driver, v_vehicle from public.logistics_shifts where organization_id = p_org and id = v_shift;
    if not found then raise exception 'Jornada não encontrada.' using errcode = '42501'; end if;
  end if;
  if v_driver is not null and not exists (select 1 from public.logistics_drivers where organization_id = p_org and id = v_driver) then
    raise exception 'Motorista não encontrado nesta empresa.' using errcode = '42501';
  end if;
  if v_vehicle is not null and not exists (select 1 from public.logistics_vehicles where organization_id = p_org and id = v_vehicle) then
    raise exception 'Veículo não encontrado nesta empresa.' using errcode = '42501';
  end if;
  -- Valores em reais calculados aqui, com as taxas vigentes; o cliente não informa dinheiro.
  if v_vehicle is not null then v_rates := private.logistics_vehicle_rates(p_org, v_vehicle, now()); end if;
  if v_driver is not null then v_rule := private.logistics_pay_rule_at(p_org, v_driver, now()); end if;
  insert into public.logistics_route_optimizations(id, organization_id, shift_id, driver_id, vehicle_id, source, provider,
    stops_original, stops_optimized, original_km, optimized_km, original_minutes, optimized_minutes, original_cost, optimized_cost, includes_pay)
  values (v_id, p_org, v_shift, v_driver, v_vehicle, p_data->>'source', p_data->>'provider',
    p_data->'stops_original', p_data->'stops_optimized', v_km_a, v_km_b, v_min_a, v_min_b,
    case when v_rates is not null then private.logistics_route_estimate(v_rates, v_rule, v_km_a, v_min_a) end,
    case when v_rates is not null then private.logistics_route_estimate(v_rates, v_rule, v_km_b, v_min_b) end,
    coalesce(v_rates is not null and v_rule.is_active and (v_rule.km_amount > 0 or v_rule.hour_amount > 0), false))
  on conflict (id) do nothing;
  -- Repetir o mesmo envio não duplica; identificador de outra empresa é recusado.
  select organization_id into v_owner from public.logistics_route_optimizations where id = v_id;
  if v_owner is distinct from p_org then raise exception 'Identificador indisponível.' using errcode = '23505'; end if;
  return v_id;
end $$;

create or replace function public.logistics_journey_finance_v1(p_org uuid, p_shift uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pay boolean; v_planned jsonb; v_planned_at timestamptz; v_optimization jsonb;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.costs.view') then
    raise exception 'Sem permissão para ver os custos.' using errcode = '42501';
  end if;
  v_pay := private.logistics_can(p_org, 'field_tracking.pay.view');
  select planned, planned_at into v_planned, v_planned_at from public.logistics_journey_costs where organization_id = p_org and shift_id = p_shift;
  if v_planned is not null and not v_pay then
    v_planned := v_planned - array['pay','payItems','total','costPerKm','costPerOperation','costPerAddress'];
  end if;
  select jsonb_build_object('originalKm', original_km, 'optimizedKm', optimized_km, 'savedKm', saved_km,
      'originalMinutes', original_minutes, 'optimizedMinutes', optimized_minutes, 'savedMinutes', saved_minutes,
      'originalCost', case when v_pay or not includes_pay then original_cost end,
      'optimizedCost', case when v_pay or not includes_pay then optimized_cost end,
      'savedCost', case when v_pay or not includes_pay then saved_cost end,
      'provider', provider, 'createdAt', created_at)
    into v_optimization from public.logistics_route_optimizations
   where organization_id = p_org and shift_id = p_shift order by created_at desc limit 1;
  return jsonb_build_object('actual', private.logistics_journey_cost(p_org, p_shift, v_pay), 'planned', v_planned, 'planned_at', v_planned_at,
    'pay_visible', v_pay, 'optimization', v_optimization);
end $$;

-- A previsão só pode ser gravada antes do encerramento, para a comparação continuar honesta.
create or replace function public.save_logistics_journey_plan_v1(p_org uuid, p_shift uuid, p_planned jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.costs.view')
     or not private.logistics_can(p_org, 'field_tracking.manage') then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_planned) is distinct from 'object' then raise exception 'Previsão inválida.' using errcode = '22023'; end if;
  perform 1 from public.logistics_shifts where organization_id = p_org and id = p_shift and ended_at is null for share;
  if not found then raise exception 'A jornada já foi encerrada.' using errcode = '23514'; end if;
  insert into public.logistics_journey_costs(organization_id, shift_id, planned, planned_at, planned_by)
  values (p_org, p_shift, p_planned, now(), auth.uid())
  on conflict (shift_id) do update set planned = excluded.planned, planned_at = excluded.planned_at, planned_by = excluded.planned_by, updated_at = now();
end $$;

-- Relatório: uma linha por jornada encerrada no período.
create or replace function public.logistics_cost_report_v1(p_org uuid, p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_pay boolean; v_rows jsonb; v_total integer;
begin
  if auth.uid() is null or not private.logistics_can(p_org, 'field_tracking.costs.view') then
    raise exception 'Sem permissão para ver os custos.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '366 days' then
    raise exception 'Informe um período de até um ano.' using errcode = '22023';
  end if;
  v_pay := private.logistics_can(p_org, 'field_tracking.pay.view');
  select count(*) into v_total from public.logistics_shifts
   where organization_id = p_org and ended_at >= p_from and ended_at < p_to and cancel_reason is null and not start_pending;
  select coalesce(jsonb_agg(jsonb_build_object('shift_id', s.id, 'ended_at', s.ended_at,
      'driver_id', s.driver_id, 'driver', e.full_name, 'vehicle_id', s.vehicle_id, 'vehicle', v.name, 'plate', v.plate,
      'cost', private.logistics_journey_cost(p_org, s.id, v_pay) - array['payItems','rates'],
      'planned', case when v_pay then jc.planned else jc.planned - array['pay','payItems','total','costPerKm','costPerOperation','costPerAddress'] end,
      'optimization', (select jsonb_build_object('savedKm', o.saved_km, 'savedMinutes', o.saved_minutes,
          'savedCost', case when v_pay or not o.includes_pay then o.saved_cost end)
        from public.logistics_route_optimizations o where o.organization_id = p_org and o.shift_id = s.id order by o.created_at desc limit 1))
      order by s.ended_at desc, s.id), '[]'::jsonb) into v_rows
    from (select * from public.logistics_shifts where organization_id = p_org and ended_at >= p_from and ended_at < p_to
            and cancel_reason is null and not start_pending order by ended_at desc, id limit 300) s
    join public.logistics_drivers d on d.organization_id = p_org and d.id = s.driver_id
    left join public.employees e on e.organization_id = p_org and e.id = d.employee_id
    left join public.logistics_vehicles v on v.organization_id = p_org and v.id = s.vehicle_id
    left join public.logistics_journey_costs jc on jc.shift_id = s.id;
  return jsonb_build_object('rows', v_rows, 'journeys', v_total, 'pay_visible', v_pay);
end $$;

-- 8) Motorista: somente os próprios ganhos; nunca custos internos, depreciação ou valores de terceiros -----
create or replace function private.my_logistics_driver(p_org uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select d.id from public.logistics_drivers d
    join public.employees e on e.organization_id = d.organization_id and e.id = d.employee_id
   where d.organization_id = p_org and d.is_active and e.is_active and e.profile_id = (select auth.uid())
     and private.can_access_field_tracking(p_org, 'field_tracking.share')
   limit 1
$$;
revoke all on function private.my_logistics_driver(uuid) from public, anon, authenticated, service_role;

create or replace function public.driver_earnings_v1(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_driver uuid; v_today timestamptz; v_week timestamptz; v_month timestamptz;
  v_totals jsonb; v_awaiting numeric; v_approved numeric; v_received numeric;
  v_journeys jsonb; v_payments jsonb; v_current jsonb; v_open uuid; v_rule public.logistics_driver_pay_rules%rowtype;
begin
  v_driver := private.my_logistics_driver(p_org);
  if v_driver is null then raise exception 'Motorista não encontrado.' using errcode = '42501'; end if;
  v_today := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_week := date_trunc('week', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  v_month := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';

  select jsonb_build_object(
      'today', coalesce(sum(amount) filter (where earned_at >= v_today), 0),
      'week', coalesce(sum(amount) filter (where earned_at >= v_week), 0),
      'month', coalesce(sum(amount) filter (where earned_at >= v_month), 0),
      'total', coalesce(sum(amount), 0)),
    coalesce(sum(amount) filter (where status = 'computed'), 0),
    coalesce(sum(amount) filter (where status = 'approved'), 0)
    into v_totals, v_awaiting, v_approved
    from public.logistics_pay_items where organization_id = p_org and driver_id = v_driver and status <> 'cancelled';

  -- Recebido = baixas das contas geradas para este motorista.
  select coalesce(sum(private.logistics_entry_settled(x.entry)), 0) into v_received from (
    select distinct financial_entry_id as entry from public.logistics_pay_items
     where organization_id = p_org and driver_id = v_driver and financial_entry_id is not null
       and private.logistics_entry_active(financial_entry_id)) x;

  select coalesce(jsonb_agg(to_jsonb(j) order by j.ended_at desc), '[]'::jsonb) into v_journeys from (
    select i.shift_id, max(i.earned_at) as ended_at, sum(i.amount) filter (where i.status <> 'cancelled') as total,
      case when bool_or(i.status = 'computed') then 'computed' else 'approved' end as status,
      (select jp.km from public.logistics_journey_pay jp where jp.shift_id = i.shift_id) as km,
      (select jp.minutes from public.logistics_journey_pay jp where jp.shift_id = i.shift_id) as minutes,
      jsonb_agg(jsonb_build_object('kind', i.kind, 'quantity', i.quantity, 'unit_amount', i.unit_amount, 'amount', i.amount,
        'description', i.description, 'status', i.status, 'reason', case when i.kind = 'adjustment' then i.reason end)
        order by i.created_at, i.description) as lines
    from public.logistics_pay_items i
    where i.organization_id = p_org and i.driver_id = v_driver and i.status <> 'cancelled'
    group by i.shift_id order by max(i.earned_at) desc limit 60) j;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.occurred_at desc), '[]'::jsonb) into v_payments from (
    select s.id, s.occurred_at, s.principal_amount as amount, s.payment_method_name_snapshot as method, s.reversed_at is not null as reversed
      from public.financial_settlements s
     where s.organization_id = p_org and s.posted_at is not null and s.financial_entry_id in (
       select financial_entry_id from public.logistics_pay_items
        where organization_id = p_org and driver_id = v_driver and financial_entry_id is not null)
     order by s.occurred_at desc limit 60) p;

  select s.id into v_open from public.logistics_shifts s
   where s.organization_id = p_org and s.driver_id = v_driver and s.ended_at is null order by s.started_at desc limit 1;
  if v_open is not null then v_current := public.driver_journey_earnings_v1(p_org, v_open); end if;
  v_rule := private.logistics_pay_rule_at(p_org, v_driver, now());

  return jsonb_build_object('configured', coalesce(v_rule.is_active, false), 'totals', v_totals,
    'awaiting', v_awaiting, 'to_receive', greatest(v_approved - v_received, 0), 'received', v_received,
    'current', v_current, 'journeys', v_journeys, 'payments', v_payments, 'server_time', now());
end $$;

create or replace function public.driver_journey_earnings_v1(p_org uuid, p_shift uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_driver uuid; s public.logistics_shifts%rowtype; v_cost jsonb; v_rule public.logistics_driver_pay_rules%rowtype;
begin
  v_driver := private.my_logistics_driver(p_org);
  select * into s from public.logistics_shifts where organization_id = p_org and id = p_shift and driver_id = v_driver;
  if v_driver is null or not found then raise exception 'Jornada indisponível.' using errcode = '42501'; end if;
  v_cost := private.logistics_journey_cost(p_org, p_shift, true);
  v_rule := private.logistics_pay_rule_at(p_org, v_driver, case when s.start_pending then now() else s.started_at end);
  return jsonb_build_object('shift_id', p_shift, 'open', s.ended_at is null,
    'configured', coalesce(v_rule.is_active, false) or exists (select 1 from public.logistics_pay_items where shift_id = p_shift),
    'total', v_cost->'pay', 'status', v_cost->'payStatus',
    'lines', (select coalesce(jsonb_agg(case when line->>'kind' = 'adjustment' then line - array['id'] else line - array['id','reason'] end), '[]'::jsonb)
      from jsonb_array_elements(v_cost->'payItems') line
               where coalesce(line->>'status', '') <> 'cancelled'));
end $$;

revoke all on function public.save_driver_pay_rule_v1(uuid, uuid, jsonb),
  public.logistics_approve_pay_items_v1(uuid, uuid[], boolean, text), public.logistics_cancel_pay_item_v1(uuid, uuid, text),
  public.logistics_add_pay_adjustment_v1(uuid, uuid, numeric, text, uuid), public.logistics_create_pay_payable_v1(uuid, uuid[], uuid, date),
  public.logistics_pay_overview_v1(uuid, timestamptz, timestamptz, uuid), public.logistics_journey_finance_v1(uuid, uuid),
  public.save_logistics_journey_plan_v1(uuid, uuid, jsonb), public.logistics_cost_report_v1(uuid, timestamptz, timestamptz),
  public.driver_earnings_v1(uuid), public.driver_journey_earnings_v1(uuid, uuid),
  public.logistics_cost_pending_v1(uuid), public.logistics_reprocess_shift_costs_v1(uuid, uuid), public.save_route_optimization_v1(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_driver_pay_rule_v1(uuid, uuid, jsonb),
  public.logistics_approve_pay_items_v1(uuid, uuid[], boolean, text), public.logistics_cancel_pay_item_v1(uuid, uuid, text),
  public.logistics_add_pay_adjustment_v1(uuid, uuid, numeric, text, uuid), public.logistics_create_pay_payable_v1(uuid, uuid[], uuid, date),
  public.logistics_pay_overview_v1(uuid, timestamptz, timestamptz, uuid), public.logistics_journey_finance_v1(uuid, uuid),
  public.save_logistics_journey_plan_v1(uuid, uuid, jsonb), public.logistics_cost_report_v1(uuid, timestamptz, timestamptz),
  public.driver_earnings_v1(uuid), public.driver_journey_earnings_v1(uuid, uuid),
  public.logistics_cost_pending_v1(uuid), public.logistics_reprocess_shift_costs_v1(uuid, uuid), public.save_route_optimization_v1(uuid, jsonb)
  to authenticated;

-- 9) Jornadas encerradas antes desta migration ficam congeladas com o que existia na época (só inserção).
insert into public.logistics_journey_costs(organization_id, shift_id, rates)
select s.organization_id, s.id, private.logistics_shift_rates(s)
  from public.logistics_shifts s
 where s.ended_at is not null and s.cancel_reason is null and not s.start_pending
on conflict (shift_id) do nothing;

notify pgrst, 'reload schema';
commit;
