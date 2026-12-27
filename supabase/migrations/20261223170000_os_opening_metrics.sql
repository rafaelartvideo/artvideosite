-- Métricas operacionais: arquitetura reutilizável + medição da abertura de OS (process_key = 'os_opening').
-- Aditiva e não destrutiva: cria tabelas, funções e permissões novas. Nenhum dado de negócio é alterado.
-- Reversão: drop das funções public.os_opening_metrics_* / private.opmetrics_*, das duas tabelas
-- operational_metric_* e das quatro permissões orders.opening_metrics.* (ver bloco final comentado).
--
-- Princípios:
--   * O navegador consolida os tempos localmente (relógio monotônico) e envia somente totais acumulados
--     (registro inicial, checkpoints espaçados e consolidação final). Nenhum evento individual, nenhum conteúdo digitado.
--   * Toda escrita passa por RPC SECURITY DEFINER que valida usuário, empresa e permissão no servidor.
--     As tabelas não têm política para anon/authenticated: acesso direto negado.
--   * Totais são cumulativos e monotônicos: reenvio e replay são idempotentes. O servidor rejeita
--     aumento de tempo maior que o tempo real decorrido (medição vem do navegador: é estimativa operacional).
--   * A OS só é vinculada à sessão se foi criada pelo mesmo usuário, na mesma empresa, durante a sessão
--     (conferido na auditoria de INSERT de service_orders) e se ainda não possui outra sessão.
begin;

-- 1) Permissões --------------------------------------------------------------------------------
insert into public.permissions (key, label, description, module_name, sort_order) values
 ('orders.opening_metrics.dashboard','Ver desempenho de abertura (painel)','Consulta os indicadores agregados de abertura de OS no painel, sem identificar usuários.','Ordens de Serviço — Métricas de abertura',1360),
 ('orders.opening_metrics.users','Ver desempenho de abertura por usuário','Consulta o desempenho individual e as sessões de cada usuário no painel de abertura de OS.','Ordens de Serviço — Métricas de abertura',1361),
 ('orders.opening_metrics.order_view','Ver tempo de abertura na OS','Abre o modal Tempo de abertura nos detalhes da OS, com o responsável e as etapas.','Ordens de Serviço — Métricas de abertura',1362),
 ('orders.opening_metrics.manage','Configurar métricas de abertura','Ativa a medição e altera limites, metas e a retenção das sessões não concluídas das métricas de abertura de OS.','Ordens de Serviço — Métricas de abertura',1363)
on conflict (key) do update set
 label = excluded.label, description = excluded.description,
 module_name = excluded.module_name, sort_order = excluded.sort_order;

-- Privilégio mínimo: somente papéis que já configuram a empresa (settings.update) recebem o painel agregado e a
-- configuração. Desempenho por usuário e tempo na OS (dados pessoais do colaborador) ficam explícitos: o proprietário
-- da empresa concede em Funcionários. Só empresas com o módulo de OS habilitado (trigger de escopo de permissões).
insert into public.role_permissions (role_id, permission_id)
select distinct rp.role_id, target.id
from public.role_permissions rp
join public.permissions existing on existing.id = rp.permission_id and existing.key = 'settings.update'
join public.roles r on r.id = rp.role_id
join public.permissions target on target.key in ('orders.opening_metrics.dashboard', 'orders.opening_metrics.manage')
where private.permission_belongs_to_organization(r.organization_id, target.key)
on conflict do nothing;

-- 2) Política por empresa e processo ------------------------------------------------------------
create table if not exists public.operational_metric_policies (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  process_key text not null check (process_key in ('os_opening')),
  enabled boolean not null default true,
  idle_threshold_seconds integer not null default 60 check (idle_threshold_seconds between 10 and 600),
  abandon_after_seconds integer not null default 1800 check (abandon_after_seconds between 300 and 86400),
  count_background boolean not null default true,
  track_steps boolean not null default true,
  record_abandoned boolean not null default true,
  goal_total_seconds integer check (goal_total_seconds is null or goal_total_seconds between 30 and 7200),
  goal_active_seconds integer check (goal_active_seconds is null or goal_active_seconds between 30 and 7200),
  retention_days integer not null default 90 check (retention_days between 7 and 365),
  version integer not null default 1,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, process_key),
  check (goal_total_seconds is null or goal_active_seconds is null or goal_active_seconds <= goal_total_seconds)
);
alter table public.operational_metric_policies enable row level security;
revoke all on public.operational_metric_policies from public, anon, authenticated;

-- 3) Sessões consolidadas ------------------------------------------------------------------------
create table if not exists public.operational_metric_sessions (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  process_key text not null check (process_key in ('os_opening')),
  status text not null default 'in_progress' check (status in ('in_progress','completed','cancelled','abandoned')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  last_checkpoint_at timestamptz not null default now(),
  last_seq integer not null default 0 check (last_seq >= 0),
  active_ms bigint not null default 0 check (active_ms between 0 and 604800000),
  idle_ms bigint not null default 0 check (idle_ms between 0 and 604800000),
  background_ms bigint not null default 0 check (background_ms between 0 and 604800000),
  processing_ms bigint not null default 0 check (processing_ms between 0 and 604800000),
  excluded_ms bigint not null default 0 check (excluded_ms between 0 and 604800000),
  interrupted_gap_ms bigint not null default 0 check (interrupted_gap_ms >= 0),
  total_ms bigint generated always as (active_ms + idle_ms + background_ms + processing_ms) stored,
  steps jsonb not null default '{}'::jsonb,
  validation_errors integer not null default 0 check (validation_errors between 0 and 10000),
  save_errors integer not null default 0 check (save_errors between 0 and 10000),
  resume_count integer not null default 0 check (resume_count between 0 and 1000),
  source text not null default 'manual' check (source in ('manual','intake')),
  order_type text,
  intake_mode text,
  customer_kind text check (customer_kind is null or customer_kind in ('new','existing')),
  equipment_state text check (equipment_state is null or equipment_state in ('pending','complete')),
  outcome_reason text check (outcome_reason is null or outcome_reason in ('saved','user_cancel','navigation','company_switch')),
  service_order_id uuid references public.service_orders(id) on delete set null,
  policy_version integer not null default 1,
  policy jsonb not null default '{}'::jsonb
);
create unique index if not exists operational_metric_sessions_order_uidx
  on public.operational_metric_sessions (service_order_id) where service_order_id is not null;
create index if not exists operational_metric_sessions_org_started_idx
  on public.operational_metric_sessions (organization_id, process_key, started_at desc, id desc);
create index if not exists operational_metric_sessions_user_started_idx
  on public.operational_metric_sessions (organization_id, user_id, started_at desc);
create index if not exists operational_metric_sessions_open_idx
  on public.operational_metric_sessions (last_checkpoint_at) where status = 'in_progress';
create index if not exists operational_metric_sessions_cleanup_idx
  on public.operational_metric_sessions (started_at) where status <> 'completed';
alter table public.operational_metric_sessions enable row level security;
revoke all on public.operational_metric_sessions from public, anon, authenticated;

-- 4) Funções internas --------------------------------------------------------------------------
create or replace function private.opmetrics_policy_v1(p_organization_id uuid, p_process_key text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', coalesce(p.enabled, true),
    'idle_threshold_seconds', coalesce(p.idle_threshold_seconds, 60),
    'abandon_after_seconds', coalesce(p.abandon_after_seconds, 1800),
    'count_background', coalesce(p.count_background, true),
    'track_steps', coalesce(p.track_steps, true),
    'record_abandoned', coalesce(p.record_abandoned, true),
    'goal_total_seconds', p.goal_total_seconds,
    'goal_active_seconds', p.goal_active_seconds,
    'retention_days', coalesce(p.retention_days, 90),
    'version', coalesce(p.version, 0)
  )
  from (select 1) dummy
  left join public.operational_metric_policies p
    on p.organization_id = p_organization_id and p.process_key = p_process_key;
$$;
revoke all on function private.opmetrics_policy_v1(uuid, text) from public, anon, authenticated, service_role;

-- Aplica totais cumulativos validados. O chamador já bloqueou a linha (for update) e conferiu dono/empresa.
create or replace function private.opmetrics_apply_payload_v1(p_session_id uuid, p_seq integer, p_payload jsonb, p_now timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.operational_metric_sessions%rowtype;
  n_active bigint; n_idle bigint; n_bg bigint; n_proc bigint; n_excl bigint;
  inc bigint; allowed numeric; v_steps jsonb := '{}'::jsonb; v_key text; v_val jsonb;
  sum_a bigint := 0; sum_i bigint := 0; sum_b bigint := 0; sum_p bigint := 0;
  step_keys text[] := array['customer','equipment','media','problem','logistics','custom_fields','submit','other'];
  v_val_err integer; v_save_err integer; v_source text;
begin
  select * into s from public.operational_metric_sessions where id = p_session_id;
  if not found or p_payload is null or jsonb_typeof(p_payload) <> 'object' then return; end if;
  if p_seq is null or p_seq <= s.last_seq then return; end if; -- replay / reenvio fora de ordem
  if p_seq > s.last_seq + 1000 or pg_column_size(p_payload) > 8192 then
    raise exception 'Carga inválida.' using errcode = '22023';
  end if;

  n_active := greatest(s.active_ms,  least(coalesce(floor((p_payload->>'active_ms')::numeric),0)::bigint, 604800000));
  n_idle   := greatest(s.idle_ms,    least(coalesce(floor((p_payload->>'idle_ms')::numeric),0)::bigint, 604800000));
  n_bg     := greatest(s.background_ms, least(coalesce(floor((p_payload->>'background_ms')::numeric),0)::bigint, 604800000));
  n_proc   := greatest(s.processing_ms, least(coalesce(floor((p_payload->>'processing_ms')::numeric),0)::bigint, 604800000));
  n_excl   := greatest(s.excluded_ms, least(coalesce(floor((p_payload->>'excluded_ms')::numeric),0)::bigint, 604800000));

  inc := (n_active + n_idle + n_bg + n_proc + n_excl) - (s.active_ms + s.idle_ms + s.background_ms + s.processing_ms + s.excluded_ms);
  -- Medição vem do navegador: nunca pode exceder o tempo real decorrido desde o último checkpoint (+ tolerância).
  allowed := greatest(extract(epoch from (p_now - s.last_checkpoint_at)), 0) * 1000 * 1.03 + 6000;
  if inc > allowed then
    raise exception 'Medição inconsistente com o tempo decorrido.' using errcode = '22023';
  end if;

  if coalesce((s.policy->>'track_steps')::boolean, true) and jsonb_typeof(p_payload->'steps') = 'object' then
    if (select count(*) from jsonb_object_keys(p_payload->'steps')) > 12 then
      raise exception 'Etapas inválidas.' using errcode = '22023';
    end if;
    for v_key, v_val in select * from jsonb_each(p_payload->'steps') loop
      if not (v_key = any(step_keys)) or jsonb_typeof(v_val) <> 'object' then
        raise exception 'Etapa inválida.' using errcode = '22023';
      end if;
      v_steps := v_steps || jsonb_build_object(v_key, jsonb_build_object(
        'a', least(greatest(coalesce(floor((v_val->>'a')::numeric),0),0), 604800000)::bigint,
        'i', least(greatest(coalesce(floor((v_val->>'i')::numeric),0),0), 604800000)::bigint,
        'b', least(greatest(coalesce(floor((v_val->>'b')::numeric),0),0), 604800000)::bigint,
        'p', least(greatest(coalesce(floor((v_val->>'p')::numeric),0),0), 604800000)::bigint));
      sum_a := sum_a + (v_steps->v_key->>'a')::bigint; sum_i := sum_i + (v_steps->v_key->>'i')::bigint;
      sum_b := sum_b + (v_steps->v_key->>'b')::bigint; sum_p := sum_p + (v_steps->v_key->>'p')::bigint;
    end loop;
    -- A soma das etapas não pode exceder o total de cada categoria (mesmo intervalo, uma única categoria).
    if sum_a > n_active + 1000 or sum_i > n_idle + 1000 or sum_b > n_bg + 1000 or sum_p > n_proc + 1000 then
      raise exception 'Etapas inconsistentes com os totais.' using errcode = '22023';
    end if;
  else
    v_steps := s.steps;
  end if;

  v_val_err := least(greatest(s.validation_errors, coalesce(floor((p_payload->>'validation_errors')::numeric),0)::integer), 10000);
  v_save_err := least(greatest(s.save_errors, coalesce(floor((p_payload->>'save_errors')::numeric),0)::integer), 10000);
  v_source := case when p_payload->>'source' in ('manual','intake') then p_payload->>'source' else s.source end;

  update public.operational_metric_sessions set
    active_ms = n_active, idle_ms = n_idle, background_ms = n_bg, processing_ms = n_proc, excluded_ms = n_excl,
    steps = v_steps, validation_errors = v_val_err, save_errors = v_save_err, source = v_source,
    last_seq = p_seq, last_checkpoint_at = p_now
  where id = p_session_id;
end;
$$;
revoke all on function private.opmetrics_apply_payload_v1(uuid, integer, jsonb, timestamptz) from public, anon, authenticated, service_role;

-- Estado efetivo: abandono nunca é imediato; sessão sem checkpoint recente fica "interrompida" até o prazo da política.
create or replace function private.opmetrics_effective_status_v1(p_status text, p_last_checkpoint timestamptz, p_policy jsonb)
returns text
language sql stable set search_path = ''
as $$
  select case
    when p_status <> 'in_progress' then p_status
    when p_last_checkpoint >= now() - interval '5 minutes' then 'in_progress'
    when p_last_checkpoint >= now() - make_interval(secs => coalesce((p_policy->>'abandon_after_seconds')::integer, 1800)) then 'interrupted'
    else 'abandoned'
  end;
$$;
revoke all on function private.opmetrics_effective_status_v1(text, timestamptz, jsonb) from public, anon, authenticated, service_role;

-- 5) RPCs do navegador ------------------------------------------------------------------------
create or replace function public.os_opening_metrics_policy_get_v1(p_organization_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_organization_id is null then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if not (
    private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.create')
    or private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.opening_metrics.manage')
    or private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.opening_metrics.dashboard')
  ) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return private.opmetrics_policy_v1(p_organization_id, 'os_opening');
end;
$$;

create or replace function public.os_opening_metrics_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_before jsonb; v_after jsonb; v_changed jsonb := '{}'::jsonb; v_key text; v_name text;
  v_idle integer; v_abandon integer; v_ret integer; v_goal_t integer; v_goal_a integer;
  keys text[] := array['enabled','idle_threshold_seconds','abandon_after_seconds','count_background','track_steps','record_abandoned','goal_total_seconds','goal_active_seconds','retention_days'];
begin
  if v_uid is null or p_organization_id is null
     or not private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.opening_metrics.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then
    raise exception 'Configuração inválida.' using errcode = '22023';
  end if;
  v_idle := floor((p_policy->>'idle_threshold_seconds')::numeric)::integer;
  v_abandon := floor((p_policy->>'abandon_after_seconds')::numeric)::integer;
  v_ret := floor((p_policy->>'retention_days')::numeric)::integer;
  v_goal_t := case when p_policy->>'goal_total_seconds' is null then null else floor((p_policy->>'goal_total_seconds')::numeric)::integer end;
  v_goal_a := case when p_policy->>'goal_active_seconds' is null then null else floor((p_policy->>'goal_active_seconds')::numeric)::integer end;
  if v_idle is null or v_idle < 10 or v_idle > 600 then raise exception 'O tempo de inatividade deve ficar entre 10 e 600 segundos.' using errcode = '22023'; end if;
  if v_abandon is null or v_abandon < 300 or v_abandon > 86400 then raise exception 'O prazo de abandono deve ficar entre 5 minutos e 24 horas.' using errcode = '22023'; end if;
  if v_ret is null or v_ret < 7 or v_ret > 365 then raise exception 'A retenção deve ficar entre 7 e 365 dias.' using errcode = '22023'; end if;
  if v_goal_t is not null and (v_goal_t < 30 or v_goal_t > 7200) then raise exception 'A meta de tempo total deve ficar entre 30 segundos e 2 horas.' using errcode = '22023'; end if;
  if v_goal_a is not null and (v_goal_a < 30 or v_goal_a > 7200) then raise exception 'A meta de tempo ativo deve ficar entre 30 segundos e 2 horas.' using errcode = '22023'; end if;
  if v_goal_t is not null and v_goal_a is not null and v_goal_a > v_goal_t then raise exception 'A meta de tempo ativo não pode superar a meta de tempo total.' using errcode = '22023'; end if;
  if coalesce(jsonb_typeof(p_policy->'enabled'), '') <> 'boolean' or coalesce(jsonb_typeof(p_policy->'count_background'), '') <> 'boolean'
     or coalesce(jsonb_typeof(p_policy->'track_steps'), '') <> 'boolean' or coalesce(jsonb_typeof(p_policy->'record_abandoned'), '') <> 'boolean' then
    raise exception 'Configuração inválida.' using errcode = '22023';
  end if;

  v_before := private.opmetrics_policy_v1(p_organization_id, 'os_opening');
  insert into public.operational_metric_policies as p (
    organization_id, process_key, enabled, idle_threshold_seconds, abandon_after_seconds, count_background,
    track_steps, record_abandoned, goal_total_seconds, goal_active_seconds, retention_days, version, updated_by, updated_at)
  values (
    p_organization_id, 'os_opening', (p_policy->>'enabled')::boolean, v_idle, v_abandon, (p_policy->>'count_background')::boolean,
    (p_policy->>'track_steps')::boolean, (p_policy->>'record_abandoned')::boolean, v_goal_t, v_goal_a, v_ret, 1, v_uid, now())
  on conflict (organization_id, process_key) do update set
    enabled = excluded.enabled, idle_threshold_seconds = excluded.idle_threshold_seconds,
    abandon_after_seconds = excluded.abandon_after_seconds, count_background = excluded.count_background,
    track_steps = excluded.track_steps, record_abandoned = excluded.record_abandoned,
    goal_total_seconds = excluded.goal_total_seconds, goal_active_seconds = excluded.goal_active_seconds,
    retention_days = excluded.retention_days, version = p.version + 1, updated_by = v_uid, updated_at = now()
  where (p.enabled, p.idle_threshold_seconds, p.abandon_after_seconds, p.count_background, p.track_steps, p.record_abandoned,
         p.goal_total_seconds, p.goal_active_seconds, p.retention_days)
        is distinct from
        (excluded.enabled, excluded.idle_threshold_seconds, excluded.abandon_after_seconds, excluded.count_background,
         excluded.track_steps, excluded.record_abandoned, excluded.goal_total_seconds, excluded.goal_active_seconds, excluded.retention_days);

  v_after := private.opmetrics_policy_v1(p_organization_id, 'os_opening');
  foreach v_key in array keys loop
    if (v_before->v_key) is distinct from (v_after->v_key) then
      v_changed := v_changed || jsonb_build_object(v_key, jsonb_build_object('before', v_before->v_key, 'after', v_after->v_key));
    end if;
  end loop;

  if v_changed <> '{}'::jsonb then
    select full_name into v_name from public.profiles where id = v_uid;
    insert into public.organization_audit_logs (
      organization_id, actor_user_id, actor_name_snapshot, action, operation, entity_type, entity_id,
      table_name, module_key, source, changed_fields, metadata)
    values (
      p_organization_id, v_uid, v_name, 'operational_metrics.policy.updated', 'update', 'operational_metric_policy',
      p_organization_id::text, 'operational_metric_policies', 'orders', 'authenticated_user', v_changed,
      jsonb_build_object('process_key', 'os_opening', 'version', v_after->'version'));
  end if;
  return v_after;
end;
$$;

create or replace function public.os_opening_metrics_start_v1(
  p_organization_id uuid, p_session_id uuid, p_elapsed_ms integer default 0, p_source text default 'manual')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_policy jsonb; s public.operational_metric_sessions%rowtype; v_now timestamptz := now();
  v_started timestamptz; v_gap bigint;
begin
  if v_uid is null or p_organization_id is null or p_session_id is null
     or not private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.create') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_policy := private.opmetrics_policy_v1(p_organization_id, 'os_opening');
  if not coalesce((v_policy->>'enabled')::boolean, true) then
    return jsonb_build_object('enabled', false);
  end if;

  select * into s from public.operational_metric_sessions where id = p_session_id for update;
  if found then
    if s.organization_id <> p_organization_id or s.user_id <> v_uid then
      raise exception 'Acesso negado' using errcode = '42501';
    end if;
    if s.status <> 'in_progress' then
      return jsonb_build_object('enabled', true, 'closed', true, 'status', s.status);
    end if;
    if s.last_checkpoint_at < v_now - make_interval(secs => coalesce((s.policy->>'abandon_after_seconds')::integer, 1800)) then
      update public.operational_metric_sessions set status = 'abandoned', ended_at = s.last_checkpoint_at where id = s.id;
      return jsonb_build_object('enabled', true, 'closed', true, 'status', 'abandoned');
    end if;
    v_gap := greatest(floor(extract(epoch from (v_now - s.last_checkpoint_at)) * 1000), 0)::bigint;
    update public.operational_metric_sessions set
      interrupted_gap_ms = interrupted_gap_ms + case when v_gap > 300000 then v_gap else 0 end,
      resume_count = resume_count + case when v_gap > 300000 then 1 else 0 end,
      last_checkpoint_at = case when v_gap > 300000 then v_now else last_checkpoint_at end
    where id = s.id returning * into s;
    return jsonb_build_object('enabled', true, 'closed', false, 'resumed', true, 'session_id', s.id, 'policy', s.policy,
      'accumulated', jsonb_build_object('active_ms', s.active_ms, 'idle_ms', s.idle_ms, 'background_ms', s.background_ms,
        'processing_ms', s.processing_ms, 'excluded_ms', s.excluded_ms, 'steps', s.steps,
        'validation_errors', s.validation_errors, 'save_errors', s.save_errors, 'seq', s.last_seq));
  end if;

  perform pg_advisory_xact_lock(hashtextextended('opmetrics:' || v_uid::text, 0));
  if (select count(*) from public.operational_metric_sessions
      where organization_id = p_organization_id and user_id = v_uid and started_at > v_now - interval '1 hour') >= 300
     or (select count(*) from public.operational_metric_sessions
      where organization_id = p_organization_id and user_id = v_uid and status = 'in_progress') >= 50 then
    raise exception 'Limite de medições por hora excedido.' using errcode = '54000';
  end if;

  v_started := v_now - (least(greatest(coalesce(p_elapsed_ms, 0), 0), 10000) * interval '1 millisecond');
  insert into public.operational_metric_sessions (
    id, organization_id, user_id, process_key, started_at, last_checkpoint_at, source, policy_version, policy)
  values (
    p_session_id, p_organization_id, v_uid, 'os_opening', v_started, v_started,
    case when p_source in ('manual','intake') then p_source else 'manual' end,
    coalesce((v_policy->>'version')::integer, 0), v_policy)
  on conflict (id) do nothing;
  return jsonb_build_object('enabled', true, 'closed', false, 'resumed', false, 'session_id', p_session_id, 'policy', v_policy,
    'accumulated', jsonb_build_object('active_ms',0,'idle_ms',0,'background_ms',0,'processing_ms',0,'excluded_ms',0,
      'steps','{}'::jsonb,'validation_errors',0,'save_errors',0,'seq',0));
end;
$$;

create or replace function public.os_opening_metrics_checkpoint_v1(p_session_id uuid, p_seq integer, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); s public.operational_metric_sessions%rowtype;
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if pg_column_size(p_payload) > 8192 then raise exception 'Carga inválida.' using errcode = '22023'; end if;
  select * into s from public.operational_metric_sessions where id = p_session_id for update;
  if not found or s.user_id <> v_uid
     or not private.has_tenant_module_permission(s.organization_id, 'orders', 'orders.create') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if s.status <> 'in_progress' then
    return jsonb_build_object('ok', true, 'status', s.status);
  end if;
  -- Limite de taxa: checkpoints mais frequentes que 3 s são ignorados sem erro (o próximo carrega o acumulado).
  if now() - s.last_checkpoint_at >= interval '3 seconds' or s.last_seq = 0 then
    perform private.opmetrics_apply_payload_v1(p_session_id, p_seq, p_payload, now());
  end if;
  return jsonb_build_object('ok', true, 'status', 'in_progress');
end;
$$;

create or replace function public.os_opening_metrics_finish_v1(
  p_session_id uuid, p_outcome text, p_seq integer, p_payload jsonb,
  p_service_order_id uuid default null, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); s public.operational_metric_sessions%rowtype; o public.service_orders%rowtype;
  v_customer_created timestamptz; v_now timestamptz := now(); v_reason text;
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if p_outcome is null or p_outcome not in ('completed','cancelled') then raise exception 'Resultado inválido.' using errcode = '22023'; end if;
  select * into s from public.operational_metric_sessions where id = p_session_id for update;
  if not found or s.user_id <> v_uid
     or not private.has_tenant_module_permission(s.organization_id, 'orders', 'orders.create') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;

  -- Sessão marcada como abandonada pela manutenção, mas cuja OS foi de fato criada (fila offline do navegador): aceita a conclusão.
  if s.status <> 'in_progress'
     and not (s.status = 'abandoned' and p_outcome = 'completed' and coalesce(s.ended_at, s.last_checkpoint_at) > v_now - interval '24 hours') then -- idempotência
    if s.status = p_outcome and (p_outcome <> 'completed' or s.service_order_id is not distinct from p_service_order_id) then
      return jsonb_build_object('ok', true, 'status', s.status, 'repeated', true);
    end if;
    raise exception 'A sessão já foi encerrada com outro resultado.' using errcode = '55000';
  end if;

  if pg_column_size(p_payload) > 8192 then raise exception 'Carga inválida.' using errcode = '22023'; end if;
  begin
    perform private.opmetrics_apply_payload_v1(p_session_id, greatest(coalesce(p_seq, 0), s.last_seq + 1), p_payload, v_now);
  exception when sqlstate '22023' then
    null; -- totais finais incoerentes: mantém o último checkpoint válido; a OS não pode ficar sem fechar a medição
  end;
  v_reason := case when p_reason in ('saved','user_cancel','navigation','company_switch') then p_reason else null end;

  if p_outcome = 'completed' then
    select * into o from public.service_orders where id = p_service_order_id;
    if not found or o.organization_id <> s.organization_id or o.return_root_id is not null
       or o.created_at < s.started_at - interval '2 minutes' or o.created_at > v_now + interval '1 minute' then
      raise exception 'A OS informada não corresponde a esta abertura.' using errcode = '22023';
    end if;
    -- Vínculo só com a OS criada por este usuário (INSERT auditado no banco).
    if not exists (
      select 1 from public.organization_audit_logs a
      where a.organization_id = s.organization_id and a.table_name = 'service_orders'
        and a.operation = 'insert' and a.entity_id = o.id::text and a.actor_user_id = v_uid
        and a.created_at >= s.started_at - interval '5 minutes' and a.created_at <= v_now + interval '1 minute'
    ) then
      raise exception 'A OS informada não foi criada por este usuário.' using errcode = '42501';
    end if;
    select created_at into v_customer_created from public.customers where id = o.customer_id;
    update public.operational_metric_sessions set
      status = 'completed', ended_at = v_now, service_order_id = o.id, outcome_reason = 'saved',
      order_type = o.order_type, intake_mode = o.order_intake_mode,
      customer_kind = case when v_customer_created >= s.started_at - interval '1 minute' then 'new' else 'existing' end,
      equipment_state = case when cardinality(o.equipment_provisional_fields) > 0 then 'pending' else 'complete' end
    where id = s.id;
    return jsonb_build_object('ok', true, 'status', 'completed');
  end if;

  update public.operational_metric_sessions set status = 'cancelled', ended_at = v_now,
    outcome_reason = coalesce(v_reason, 'user_cancel') where id = s.id;
  return jsonb_build_object('ok', true, 'status', 'cancelled');
exception when unique_violation then
  raise exception 'A OS informada já possui uma medição de abertura.' using errcode = '23505';
end;
$$;

create or replace function public.os_opening_metrics_get_for_order_v1(p_order_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_org uuid; r jsonb;
begin
  if (select auth.uid()) is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select organization_id into v_org from public.service_orders where id = p_order_id;
  if v_org is null
     or not private.has_tenant_module_permission(v_org, 'orders', 'orders.opening_metrics.order_view')
     or not private.has_tenant_module_permission(v_org, 'orders', 'orders.details.view')
     or not private.can_view_service_order(p_order_id) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'available', true, 'session_id', s.id, 'user_id', s.user_id, 'user_name', pr.full_name,
    'started_at', s.started_at, 'ended_at', s.ended_at, 'total_ms', s.total_ms, 'active_ms', s.active_ms,
    'idle_ms', s.idle_ms, 'background_ms', s.background_ms, 'processing_ms', s.processing_ms,
    'excluded_ms', s.excluded_ms, 'interrupted_gap_ms', s.interrupted_gap_ms, 'steps', s.steps,
    'validation_errors', s.validation_errors, 'save_errors', s.save_errors, 'resume_count', s.resume_count,
    'source', s.source, 'order_type', s.order_type, 'intake_mode', s.intake_mode,
    'customer_kind', s.customer_kind, 'equipment_state', s.equipment_state,
    'goal_total_seconds', s.policy->'goal_total_seconds', 'goal_active_seconds', s.policy->'goal_active_seconds',
    'track_steps', coalesce((s.policy->>'track_steps')::boolean, true),
    'count_background', coalesce((s.policy->>'count_background')::boolean, true))
  into r
  from public.operational_metric_sessions s
  left join public.profiles pr on pr.id = s.user_id
  where s.service_order_id = p_order_id and s.status = 'completed';
  return coalesce(r, jsonb_build_object('available', false));
end;
$$;

-- Base comum dos relatórios: filtra empresa, período e características e calcula o estado efetivo.
create or replace function private.opmetrics_base_v1(
  p_organization_id uuid, p_from timestamptz, p_to timestamptz,
  p_user_id uuid, p_intake_mode text, p_customer_kind text, p_equipment_state text, p_outcome text)
returns table (
  id uuid, user_id uuid, started_at timestamptz, ended_at timestamptz, eff_status text,
  total_ms bigint, active_ms bigint, idle_ms bigint, background_ms bigint, processing_ms bigint,
  steps jsonb, order_type text, intake_mode text, customer_kind text, equipment_state text,
  service_order_id uuid, goal_total_ms bigint, goal_active_ms bigint, source text, resume_count integer)
language sql stable security definer set search_path = ''
as $$
  select b.id, b.user_id, b.started_at, b.ended_at, b.eff_status, b.total_ms, b.active_ms, b.idle_ms,
         b.background_ms, b.processing_ms, b.steps, b.order_type, b.intake_mode, b.customer_kind,
         b.equipment_state, b.service_order_id, b.goal_total_ms, b.goal_active_ms, b.source, b.resume_count
  from (
    select s.id, s.user_id, s.started_at, s.ended_at,
      private.opmetrics_effective_status_v1(s.status, s.last_checkpoint_at, s.policy) as eff_status,
      s.total_ms, s.active_ms, s.idle_ms, s.background_ms, s.processing_ms, s.steps,
      s.order_type,
      -- Forma de atendimento só existe para aberturas concluídas (derivada da OS criada).
      (case when s.order_type is null then null else coalesce(nullif(s.intake_mode, ''), 'balcao') end) as intake_mode,
      s.customer_kind, s.equipment_state, s.service_order_id,
      (s.policy->>'goal_total_seconds')::bigint * 1000 as goal_total_ms,
      (s.policy->>'goal_active_seconds')::bigint * 1000 as goal_active_ms,
      s.source, s.resume_count,
      coalesce((s.policy->>'record_abandoned')::boolean, true) as record_abandoned
    from public.operational_metric_sessions s
    where s.organization_id = p_organization_id and s.process_key = 'os_opening'
      and s.started_at >= p_from and s.started_at < p_to
      and (p_user_id is null or s.user_id = p_user_id)
      and (p_customer_kind is null or s.customer_kind = p_customer_kind)
      and (p_equipment_state is null or s.equipment_state = p_equipment_state)
  ) b
  where (p_intake_mode is null or b.intake_mode = p_intake_mode)
    and (p_outcome is null or b.eff_status = p_outcome)
    and not (b.eff_status = 'abandoned' and not b.record_abandoned)
$$;
revoke all on function private.opmetrics_base_v1(uuid, timestamptz, timestamptz, uuid, text, text, text, text) from public, anon, authenticated, service_role;

create or replace function private.opmetrics_assert_view_v1(p_organization_id uuid, p_user_id uuid, p_need_users boolean)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare v_users boolean;
begin
  if (select auth.uid()) is null or p_organization_id is null
     or not private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.opening_metrics.dashboard') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_users := private.has_tenant_module_permission(p_organization_id, 'orders', 'orders.opening_metrics.users');
  if (p_user_id is not null or p_need_users) and not v_users then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return v_users;
end;
$$;
revoke all on function private.opmetrics_assert_view_v1(uuid, uuid, boolean) from public, anon, authenticated, service_role;

create or replace function public.os_opening_metrics_overview_v1(
  p_organization_id uuid, p_from timestamptz, p_to timestamptz, p_granularity text default 'day',
  p_user_id uuid default null, p_intake_mode text default null, p_customer_kind text default null,
  p_equipment_state text default null, p_outcome text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_users boolean; v_gran text := case when p_granularity in ('day','week','month') then p_granularity else 'day' end;
  v_policy jsonb; r jsonb;
begin
  v_users := private.opmetrics_assert_view_v1(p_organization_id, p_user_id, false);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '800 days' then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  -- Sem permissão por usuário, janelas curtas e coortes pequenas não podem identificar quem estava no balcão.
  if not v_users and p_to - p_from < interval '24 hours' then
    raise exception 'Período mínimo de 24 horas para o painel agregado.' using errcode = '22023';
  end if;
  v_policy := private.opmetrics_policy_v1(p_organization_id, 'os_opening');

  with b as materialized (
    select * from private.opmetrics_base_v1(p_organization_id, p_from, p_to, p_user_id, p_intake_mode, p_customer_kind, p_equipment_state, p_outcome)
  ),
  c as (select * from b where eff_status = 'completed'),
  counts as (
    select count(*) as started,
      count(*) filter (where eff_status = 'completed') as completed,
      count(*) filter (where eff_status = 'cancelled') as cancelled,
      count(*) filter (where eff_status = 'abandoned') as abandoned,
      count(*) filter (where eff_status = 'interrupted') as interrupted,
      count(*) filter (where eff_status = 'in_progress') as in_progress
    from b
  ),
  dur as (
    select count(*) as n,
      round(avg(total_ms)) as avg_total, round(avg(active_ms)) as avg_active, round(avg(idle_ms)) as avg_idle,
      round(avg(background_ms)) as avg_bg, round(avg(processing_ms)) as avg_proc,
      min(total_ms) as min_total, max(total_ms) as max_total,
      percentile_cont(array[0.5, 0.75, 0.9, 0.95]) within group (order by total_ms) as pt,
      percentile_cont(array[0.5, 0.9]) within group (order by active_ms) as pa,
      count(*) filter (where goal_total_ms is not null) as goal_total_n,
      count(*) filter (where goal_total_ms is not null and total_ms <= goal_total_ms) as goal_total_ok,
      count(*) filter (where goal_active_ms is not null) as goal_active_n,
      count(*) filter (where goal_active_ms is not null and active_ms <= goal_active_ms) as goal_active_ok
    from c
  ),
  step_rows as (
    select e.key as step_key, sum((e.value->>'a')::bigint) as a, sum((e.value->>'i')::bigint) as i,
      sum((e.value->>'b')::bigint) as bg, sum((e.value->>'p')::bigint) as p
    from c cross join lateral jsonb_each(c.steps) e where c.steps <> '{}'::jsonb group by e.key
  ),
  step_n as (select count(*) as n from c where steps <> '{}'::jsonb),
  by_kind as (
    select coalesce(order_type, 'internal') as order_type, coalesce(intake_mode, 'balcao') as intake_mode,
      count(*) as n,
      case when v_users or count(*) >= 3 then round(avg(total_ms)) end as avg_total,
      case when v_users or count(*) >= 3 then round(avg(active_ms)) end as avg_active,
      case when v_users or count(*) >= 3 then percentile_cont(0.5) within group (order by total_ms) end as median_total
    from c group by 1, 2
  ),
  by_user as (
    select b.user_id, pr.full_name as name, count(*) as started,
      count(*) filter (where eff_status = 'completed') as completed,
      count(*) filter (where eff_status = 'cancelled') as cancelled,
      count(*) filter (where eff_status = 'abandoned') as abandoned,
      round(avg(total_ms) filter (where eff_status = 'completed')) as avg_total,
      round(avg(active_ms) filter (where eff_status = 'completed')) as avg_active,
      percentile_cont(0.5) within group (order by total_ms) filter (where eff_status = 'completed') as median_total
    from b left join public.profiles pr on pr.id = b.user_id group by b.user_id, pr.full_name
  ),
  series as (
    select (date_trunc(v_gran, b.started_at at time zone 'America/Sao_Paulo'))::date as bucket,
      count(*) as started, count(*) filter (where eff_status = 'completed') as completed,
      count(*) filter (where eff_status = 'abandoned') as abandoned,
      case when v_users or count(*) filter (where eff_status = 'completed') >= 3
           then round(avg(total_ms) filter (where eff_status = 'completed')) end as avg_total,
      case when v_users or count(*) filter (where eff_status = 'completed') >= 3
           then round(avg(active_ms) filter (where eff_status = 'completed')) end as avg_active
    from b group by 1
  )
  select jsonb_build_object(
    'policy', v_policy,
    'counts', (select to_jsonb(counts) from counts),
    'durations', (select jsonb_build_object(
        'n', n, 'avg_total_ms', avg_total, 'avg_active_ms', avg_active, 'avg_idle_ms', avg_idle,
        'avg_background_ms', avg_bg, 'avg_processing_ms', avg_proc, 'min_total_ms', min_total, 'max_total_ms', max_total,
        'median_total_ms', round(pt[1]), 'p75_total_ms', round(pt[2]), 'p90_total_ms', round(pt[3]), 'p95_total_ms', round(pt[4]),
        'median_active_ms', round(pa[1]), 'p90_active_ms', round(pa[2])) from dur),
    'goals', (select jsonb_build_object(
        'total_n', goal_total_n, 'total_ok', goal_total_ok, 'active_n', goal_active_n, 'active_ok', goal_active_ok) from dur),
    'steps', coalesce((select jsonb_agg(jsonb_build_object(
        'key', step_key, 'avg_ms', round((a + i + bg + p)::numeric / nullif((select n from step_n), 0)),
        'avg_active_ms', round(a::numeric / nullif((select n from step_n), 0))) order by (a + i + bg + p) desc)
        from step_rows), '[]'::jsonb),
    'by_kind', coalesce((select jsonb_agg(jsonb_build_object(
        'order_type', order_type, 'intake_mode', intake_mode, 'completed', n, 'avg_total_ms', avg_total,
        'avg_active_ms', avg_active, 'median_total_ms', round(median_total)) order by n desc) from by_kind), '[]'::jsonb),
    'by_user', case when v_users then coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', user_id, 'name', name, 'started', started, 'completed', completed, 'cancelled', cancelled,
        'abandoned', abandoned, 'avg_total_ms', avg_total, 'avg_active_ms', avg_active,
        'median_total_ms', round(median_total)) order by started desc) from by_user), '[]'::jsonb) else null end,
    'series', coalesce((select jsonb_agg(jsonb_build_object(
        'bucket', bucket, 'started', started, 'completed', completed, 'abandoned', abandoned,
        'avg_total_ms', avg_total, 'avg_active_ms', avg_active) order by bucket) from series), '[]'::jsonb),
    'users_visible', v_users
  ) into r;
  if not v_users and coalesce((r->'durations'->>'n')::integer, 0) < 3 then
    r := jsonb_set(r, '{durations}', jsonb_build_object('n', coalesce((r->'durations'->>'n')::integer, 0), 'suppressed', true));
  end if;
  return r;
end;
$$;

create or replace function public.os_opening_metrics_sessions_v1(
  p_organization_id uuid, p_from timestamptz, p_to timestamptz,
  p_user_id uuid default null, p_intake_mode text default null, p_customer_kind text default null,
  p_equipment_state text default null, p_outcome text default null,
  p_limit integer default 25, p_cursor_started_at timestamptz default null, p_cursor_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_users boolean; v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100); r jsonb;
begin
  -- Sessões detalhadas identificam o usuário: exigem a permissão individual.
  v_users := private.opmetrics_assert_view_v1(p_organization_id, null, true);
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '800 days' then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  with page as (
    select b.*, pr.full_name as user_name, o.os_number
    from private.opmetrics_base_v1(p_organization_id, p_from, p_to, p_user_id, p_intake_mode, p_customer_kind, p_equipment_state, p_outcome) b
    left join public.profiles pr on pr.id = b.user_id
    left join public.service_orders o on o.id = b.service_order_id
    where p_cursor_started_at is null or (b.started_at, b.id) < (p_cursor_started_at, p_cursor_id)
    order by b.started_at desc, b.id desc
    limit v_limit + 1
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'user_id', user_id, 'user_name', user_name, 'started_at', started_at, 'ended_at', ended_at,
        'status', eff_status, 'total_ms', total_ms, 'active_ms', active_ms, 'order_type', order_type,
        'intake_mode', intake_mode, 'customer_kind', customer_kind, 'equipment_state', equipment_state,
        'service_order_id', service_order_id, 'os_number', os_number, 'source', source) order by started_at desc, id desc)
        from (select * from page order by started_at desc, id desc limit v_limit) x), '[]'::jsonb),
    'has_more', (select count(*) > v_limit from page)
  ) into r;
  return r;
end;
$$;

-- 6) Manutenção: materializa abandono e aplica a retenção das sessões não concluídas ------------------
create or replace function private.opmetrics_maintenance_v1()
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.operational_metric_sessions s
     set status = 'abandoned', ended_at = s.last_checkpoint_at
   where s.status = 'in_progress'
     and s.last_checkpoint_at < now() - make_interval(secs => coalesce((s.policy->>'abandon_after_seconds')::integer, 1800));
  -- Retenção das sessões NÃO concluídas (abandonadas, canceladas, interrompidas), em lotes. Sessões concluídas
  -- permanecem: sustentam o histórico do painel e o modal da OS (ver pendência de LGPD por colaborador).
  delete from public.operational_metric_sessions
   where ctid in (
     select s.ctid from public.operational_metric_sessions s
      where s.status <> 'completed'
        and s.status <> 'in_progress'
        and (
          s.started_at < now() - make_interval(days => coalesce((s.policy->>'retention_days')::integer, 90))
          or (s.status = 'abandoned' and not coalesce((s.policy->>'record_abandoned')::boolean, true))
        )
      limit 5000);
end;
$$;
revoke all on function private.opmetrics_maintenance_v1() from public, anon, authenticated, service_role;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('operational-metrics-maintenance', '*/15 * * * *', $job$select private.opmetrics_maintenance_v1();$job$);
  else
    raise notice 'pg_cron ausente: a manutenção das métricas (abandono e retenção) não foi agendada.';
  end if;
end
$cron$;

-- 7) Privilégios ---------------------------------------------------------------------------------------------
revoke all on function public.os_opening_metrics_policy_get_v1(uuid) from public, anon;
revoke all on function public.os_opening_metrics_policy_save_v1(uuid, jsonb) from public, anon;
revoke all on function public.os_opening_metrics_start_v1(uuid, uuid, integer, text) from public, anon;
revoke all on function public.os_opening_metrics_checkpoint_v1(uuid, integer, jsonb) from public, anon;
revoke all on function public.os_opening_metrics_finish_v1(uuid, text, integer, jsonb, uuid, text) from public, anon;
revoke all on function public.os_opening_metrics_get_for_order_v1(uuid) from public, anon;
revoke all on function public.os_opening_metrics_overview_v1(uuid, timestamptz, timestamptz, text, uuid, text, text, text, text) from public, anon;
revoke all on function public.os_opening_metrics_sessions_v1(uuid, timestamptz, timestamptz, uuid, text, text, text, text, integer, timestamptz, uuid) from public, anon;
grant execute on function public.os_opening_metrics_policy_get_v1(uuid) to authenticated;
grant execute on function public.os_opening_metrics_policy_save_v1(uuid, jsonb) to authenticated;
grant execute on function public.os_opening_metrics_start_v1(uuid, uuid, integer, text) to authenticated;
grant execute on function public.os_opening_metrics_checkpoint_v1(uuid, integer, jsonb) to authenticated;
grant execute on function public.os_opening_metrics_finish_v1(uuid, text, integer, jsonb, uuid, text) to authenticated;
grant execute on function public.os_opening_metrics_get_for_order_v1(uuid) to authenticated;
grant execute on function public.os_opening_metrics_overview_v1(uuid, timestamptz, timestamptz, text, uuid, text, text, text, text) to authenticated;
grant execute on function public.os_opening_metrics_sessions_v1(uuid, timestamptz, timestamptz, uuid, text, text, text, text, integer, timestamptz, uuid) to authenticated;

comment on table public.operational_metric_sessions is 'Sessões consolidadas de métricas operacionais (somente totais; sem eventos individuais nem conteúdo digitado). Medição originada no navegador: estimativa operacional.';
comment on table public.operational_metric_policies is 'Política de medição por empresa e processo. A versão usada fica gravada em cada sessão.';

commit;

-- Reversão (manual, somente se necessário):
--   select cron.unschedule('operational-metrics-maintenance');
--   drop function if exists public.os_opening_metrics_sessions_v1(uuid,timestamptz,timestamptz,uuid,text,text,text,text,integer,timestamptz,uuid);
--   drop function if exists public.os_opening_metrics_overview_v1(uuid,timestamptz,timestamptz,text,uuid,text,text,text,text);
--   drop function if exists public.os_opening_metrics_get_for_order_v1(uuid);
--   drop function if exists public.os_opening_metrics_finish_v1(uuid,text,integer,jsonb,uuid,text);
--   drop function if exists public.os_opening_metrics_checkpoint_v1(uuid,integer,jsonb);
--   drop function if exists public.os_opening_metrics_start_v1(uuid,uuid,integer,text);
--   drop function if exists public.os_opening_metrics_policy_save_v1(uuid,jsonb);
--   drop function if exists public.os_opening_metrics_policy_get_v1(uuid);
--   drop function if exists private.opmetrics_maintenance_v1(), private.opmetrics_assert_view_v1(uuid,uuid,boolean),
--     private.opmetrics_base_v1(uuid,timestamptz,timestamptz,uuid,text,text,text,text),
--     private.opmetrics_effective_status_v1(text,timestamptz,jsonb), private.opmetrics_apply_payload_v1(uuid,integer,jsonb,timestamptz),
--     private.opmetrics_policy_v1(uuid,text);
--   drop table if exists public.operational_metric_sessions, public.operational_metric_policies;
--   delete from public.user_permission_overrides where permission_id in (select id from public.permissions where key like 'orders.opening_metrics.%');
--   delete from public.role_permissions where permission_id in (select id from public.permissions where key like 'orders.opening_metrics.%');
--   delete from public.permissions where key like 'orders.opening_metrics.%';
