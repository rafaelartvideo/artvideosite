-- Estações de trabalho (Union World Windows): cadastro de computadores, pareamento por código de uso único,
-- agentes por estação, política de monitoramento por empresa, presença agregada, inventário e auditoria.
-- Aditiva e não destrutiva. Reversão documentada no fim do arquivo.
--
-- Princípios:
--   * Tabelas sem política para anon/authenticated e sem grants: todo acesso por RPC SECURITY DEFINER.
--   * Cada computador tem identidade própria (usuário de dispositivo no Auth, criado pela função de pareamento).
--     O aplicativo nunca recebe a service role. A revogação é imediata: toda RPC de dispositivo confere o status.
--   * Monitoramento é opt-in por empresa (padrão desligado), sem keylogger, sem título de janela, sem captura de tela.
--   * Visualização ao vivo e capturas de tela NÃO existem nesta versão: as colunas ficam travadas em falso por CHECK
--     até que permissões, indicador visível, retenção e testes em ambiente controlado sejam validados.
begin;

-- 1) Permissões ----------------------------------------------------------------------------------------------
do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('private.permission_required_module_keys(text)'::regprocedure) into definition;
  if position('p_key like ''workstations.%''' in definition) = 0 then
    amended := replace(definition, 'when p_key=''organizations.audit.view'' then array[]::text[]',
      'when p_key like ''workstations.%'' then array[]::text[]' || chr(10) || ' when p_key=''organizations.audit.view'' then array[]::text[]');
    if amended = definition then raise exception 'Permission scope definition changed; review workstations migration'; end if;
    execute amended;
  end if;
end $migration$;

insert into public.permissions (key, label, description, module_name, sort_order) values
 ('workstations.view','Ver estações de trabalho','Consulta computadores vinculados, versões, agentes e situação online.','Estações de trabalho',5510),
 ('workstations.manage','Gerenciar estações de trabalho','Gera códigos de vínculo, renomeia, revoga computadores e ativa agentes.','Estações de trabalho',5511),
 ('workstations.monitoring.view','Ver presença e inventário das estações','Consulta presença agregada, inventário e histórico de atividade dos computadores.','Estações de trabalho',5512),
 ('workstations.settings.manage','Configurar monitoramento das estações','Altera a política de monitoramento e retenção das estações da empresa.','Estações de trabalho',5513),
 ('workstations.audit.view','Auditar estações de trabalho','Consulta a trilha de auditoria de vínculos, revogações e configurações.','Estações de trabalho',5514)
on conflict (key) do update set label = excluded.label, description = excluded.description,
  module_name = excluded.module_name, sort_order = excluded.sort_order;

-- Papéis que já configuram a empresa recebem apenas consulta e gestão básica; monitoramento e auditoria ficam explícitos.
insert into public.role_permissions (role_id, permission_id)
select distinct rp.role_id, target.id
from public.role_permissions rp
join public.permissions existing on existing.id = rp.permission_id and existing.key = 'settings.update'
join public.roles r on r.id = rp.role_id
join public.permissions target on target.key in ('workstations.view', 'workstations.manage')
where private.permission_belongs_to_organization(r.organization_id, target.key)
on conflict do nothing;

-- Usuários de dispositivo não podem ganhar perfil de funcionário no cadastro automático.
do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.handle_new_user()'::regprocedure) into definition;
  if position('''workstation''' in definition) = 0 then
    amended := replace(definition, 'if new.raw_app_meta_data->>''union_device_type''=''print_server''',
      'if new.raw_app_meta_data->>''union_device_type'' in (''print_server'',''workstation'')');
    if amended = definition then raise exception 'handle_new_user changed; review workstations migration'; end if;
    execute amended;
  end if;
end $migration$;

-- 2) Política por empresa ------------------------------------------------------------------------------------
create table if not exists public.workstation_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  monitoring_enabled boolean not null default false,
  presence_enabled boolean not null default true,
  foreground_app_enabled boolean not null default false,
  inventory_enabled boolean not null default true,
  heartbeat_seconds integer not null default 60 check (heartbeat_seconds between 30 and 600),
  idle_threshold_seconds integer not null default 300 check (idle_threshold_seconds between 60 and 3600),
  retention_days integer not null default 90 check (retention_days between 7 and 365),
  screen_view_enabled boolean not null default false check (screen_view_enabled = false),
  screen_capture_enabled boolean not null default false check (screen_capture_enabled = false),
  version integer not null default 1,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.workstation_policies enable row level security;
revoke all on public.workstation_policies from public, anon, authenticated;

-- 3) Estações -------------------------------------------------------------------------------------------------
create table if not exists public.workstations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  install_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  hostname text check (hostname is null or char_length(hostname) <= 60),
  os_description text check (os_description is null or char_length(os_description) <= 120),
  agent_version text check (agent_version is null or agent_version ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$'),
  windows_user text check (windows_user is null or char_length(windows_user) <= 60),
  status text not null default 'active' check (status in ('active','revoked')),
  device_user_id uuid not null unique references auth.users(id) on delete restrict,
  enrolled_by uuid references auth.users(id) on delete set null,
  enrolled_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  revoked_reason text check (revoked_reason is null or char_length(revoked_reason) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists workstations_org_idx on public.workstations (organization_id, status, name);
create unique index if not exists workstations_install_active_uidx on public.workstations (install_id) where status = 'active';
alter table public.workstations enable row level security;
revoke all on public.workstations from public, anon, authenticated;

create table if not exists public.workstation_enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  code_hash bytea not null unique,
  label text check (label is null or char_length(label) <= 80),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  reserved_at timestamptz,
  reservation uuid,
  used_at timestamptz,
  workstation_id uuid references public.workstations(id) on delete set null
);
create index if not exists workstation_enrollment_codes_org_idx on public.workstation_enrollment_codes (organization_id, expires_at);
alter table public.workstation_enrollment_codes enable row level security;
revoke all on public.workstation_enrollment_codes from public, anon, authenticated;

create table if not exists public.workstation_agents (
  workstation_id uuid not null references public.workstations(id) on delete cascade,
  agent_key text not null check (agent_key in ('print','monitoring')),
  enabled boolean not null default true,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workstation_id, agent_key)
);
alter table public.workstation_agents enable row level security;
revoke all on public.workstation_agents from public, anon, authenticated;

create table if not exists public.workstation_presence_days (
  workstation_id uuid not null references public.workstations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  day date not null,
  online_seconds integer not null default 0 check (online_seconds between 0 and 90000),
  active_seconds integer not null default 0 check (active_seconds between 0 and 90000),
  idle_seconds integer not null default 0 check (idle_seconds between 0 and 90000),
  locked_seconds integer not null default 0 check (locked_seconds between 0 and 90000),
  apps jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workstation_id, day)
);
create index if not exists workstation_presence_days_org_idx on public.workstation_presence_days (organization_id, day);
alter table public.workstation_presence_days enable row level security;
revoke all on public.workstation_presence_days from public, anon, authenticated;

create table if not exists public.workstation_inventory (
  workstation_id uuid primary key references public.workstations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  data jsonb not null,
  data_hash text not null,
  updated_at timestamptz not null default now()
);
alter table public.workstation_inventory enable row level security;
revoke all on public.workstation_inventory from public, anon, authenticated;

create table if not exists public.workstation_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workstation_id uuid references public.workstations(id) on delete cascade,
  event_type text not null check (char_length(event_type) between 1 and 60),
  actor_user_id uuid references auth.users(id) on delete set null,
  detail jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists workstation_events_device_uidx on public.workstation_events (workstation_id, event_type, occurred_at) where actor_user_id is null;
create index if not exists workstation_events_org_idx on public.workstation_events (organization_id, occurred_at desc);
create index if not exists workstation_events_ws_idx on public.workstation_events (workstation_id, occurred_at desc);
alter table public.workstation_events enable row level security;
revoke all on public.workstation_events from public, anon, authenticated;

-- 4) Funções privadas ----------------------------------------------------------------------------------------
create or replace function private.ws_can_v1(p_org uuid, p_key text)
returns boolean language sql stable security definer set search_path = ''
as $$ select p_org is not null and private.has_organization_permission(p_org, p_key) $$;

-- Usuário de dispositivo (computador ou servidor de impressão): sem perfil, sem vínculo com empresa.
create or replace function private.is_device_user()
returns boolean language sql stable set search_path = ''
as $$ select coalesce((select auth.jwt() -> 'app_metadata' ->> 'union_device_type'), '') in ('workstation', 'print_server') $$;

-- Número JSON seguro: ignora texto, NaN, Infinity e valores fora da faixa (sem erro de cast).
create or replace function private.ws_num_v1(p_value jsonb, p_max numeric)
returns integer language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric between 0 and p_max
                  then floor((p_value #>> '{}')::numeric)::integer end $$;

create or replace function private.ws_policy_v1(p_org uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'monitoring_enabled', coalesce(p.monitoring_enabled, false), 'presence_enabled', coalesce(p.presence_enabled, true),
    'foreground_app_enabled', coalesce(p.foreground_app_enabled, false), 'inventory_enabled', coalesce(p.inventory_enabled, true),
    'heartbeat_seconds', coalesce(p.heartbeat_seconds, 60), 'idle_threshold_seconds', coalesce(p.idle_threshold_seconds, 300),
    'retention_days', coalesce(p.retention_days, 90), 'screen_view_enabled', false, 'screen_capture_enabled', false,
    'version', coalesce(p.version, 0))
  from (select 1) d left join public.workstation_policies p on p.organization_id = p_org;
$$;

create or replace function private.ws_event_v1(p_org uuid, p_ws uuid, p_type text, p_actor uuid, p_detail jsonb)
returns void language sql security definer set search_path = ''
as $$ insert into public.workstation_events (organization_id, workstation_id, event_type, actor_user_id, detail)
      values (p_org, p_ws, p_type, p_actor, coalesce(p_detail, '{}'::jsonb)) $$;

-- 5) Pareamento (somente service_role, chamado pela Edge Function workstation-enroll) ----------------------------
create or replace function public.workstation_enroll_reserve_v1(p_code_hash bytea)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare c public.workstation_enrollment_codes%rowtype;
begin
  select * into c from public.workstation_enrollment_codes where code_hash = p_code_hash for update;
  if not found or c.used_at is not null or c.expires_at <= now()
     or (c.reserved_at is not null and c.reserved_at > now() - interval '2 minutes')
     or not exists (select 1 from public.organizations o where o.id = c.organization_id and o.status = 'active') then
    return null;
  end if;
  update public.workstation_enrollment_codes set reserved_at = now(), reservation = gen_random_uuid() where id = c.id returning * into c;
  return jsonb_build_object('code_id', c.id, 'reservation', c.reservation, 'organization_id', c.organization_id, 'label', c.label);
end;
$$;

create or replace function public.workstation_enroll_release_v1(p_code_id uuid, p_reservation uuid)
returns void language sql security definer set search_path = ''
as $$ update public.workstation_enrollment_codes set reserved_at = null, reservation = null
      where id = p_code_id and used_at is null and reservation = p_reservation $$;

create or replace function public.workstation_enroll_finish_v1(
  p_code_id uuid, p_reservation uuid, p_device_user_id uuid, p_install_id uuid, p_name text, p_hostname text, p_os text, p_agent_version text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare c public.workstation_enrollment_codes%rowtype; w public.workstations%rowtype; v_name text;
begin
  select * into c from public.workstation_enrollment_codes where id = p_code_id for update;
  if not found or c.used_at is not null or c.expires_at <= now() or c.reservation is distinct from p_reservation then
    raise exception 'Código indisponível' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_device_user_id and u.raw_app_meta_data ->> 'union_device_type' = 'workstation')
     or exists (select 1 from public.profiles pr where pr.id = p_device_user_id) then
    raise exception 'Identidade de dispositivo inválida' using errcode = '42501';
  end if;
  if (select count(*) from public.workstations where organization_id = c.organization_id and status = 'active') >= 500 then
    raise exception 'Limite de estações da empresa atingido' using errcode = '54000';
  end if;
  v_name := left(coalesce(nullif(btrim(coalesce(c.label, '')), ''), nullif(btrim(coalesce(p_name, '')), ''), 'Nova estação'), 80);
  insert into public.workstations (organization_id, install_id, name, hostname, os_description, agent_version, device_user_id, enrolled_by)
  values (c.organization_id, p_install_id, v_name, left(nullif(btrim(coalesce(p_hostname, '')), ''), 60),
          left(nullif(btrim(coalesce(p_os, '')), ''), 120),
          case when p_agent_version ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then p_agent_version end, p_device_user_id, c.created_by)
  returning * into w;
  insert into public.workstation_agents (workstation_id, agent_key) values (w.id, 'print'), (w.id, 'monitoring');
  update public.workstation_enrollment_codes set used_at = now(), workstation_id = w.id where id = c.id;
  perform private.ws_event_v1(c.organization_id, w.id, 'workstation.enrolled', c.created_by, jsonb_build_object('name', w.name));
  return jsonb_build_object('workstation_id', w.id, 'organization_id', c.organization_id);
end;
$$;

-- 6) RPCs do CRM ---------------------------------------------------------------------------------------------
create or replace function public.workstations_list_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_pol jsonb; v_hb integer; r jsonb;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_pol := private.ws_policy_v1(p_organization_id); v_hb := (v_pol->>'heartbeat_seconds')::integer;
  select jsonb_build_object(
    'policy', v_pol,
    'pending_codes', (select count(*) from public.workstation_enrollment_codes
                       where organization_id = p_organization_id and used_at is null and expires_at > now()),
    'workstations', coalesce(jsonb_agg(jsonb_build_object(
      'id', w.id, 'name', w.name, 'hostname', w.hostname, 'os', w.os_description, 'agent_version', w.agent_version,
      'status', w.status, 'enrolled_at', w.enrolled_at, 'last_seen_at', w.last_seen_at,
      'online', w.status = 'active' and w.last_seen_at is not null and w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30),
      'windows_user', case when private.ws_can_v1(p_organization_id, 'workstations.monitoring.view') then w.windows_user end,
      'revoked_at', w.revoked_at, 'revoked_reason', w.revoked_reason,
      'agents', (select coalesce(jsonb_object_agg(a.agent_key, a.enabled), '{}'::jsonb) from public.workstation_agents a where a.workstation_id = w.id)
    ) order by w.status, w.name), '[]'::jsonb))
  into r from public.workstations w where w.organization_id = p_organization_id;
  return r;
end;
$$;

create or replace function public.workstations_create_code_v1(p_organization_id uuid, p_label text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_code text; v_exp timestamptz := now() + interval '15 minutes'; v_label text;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if (select count(*) from public.workstation_enrollment_codes
       where organization_id = p_organization_id and used_at is null and expires_at > now()) >= 10 then
    raise exception 'Há códigos de vínculo pendentes demais. Aguarde expirar ou use os existentes.' using errcode = '54000';
  end if;
  v_label := left(nullif(btrim(coalesce(p_label, '')), ''), 80);
  v_code := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); -- 64 hex, mostrado uma única vez
  insert into public.workstation_enrollment_codes (organization_id, code_hash, label, created_by, expires_at)
  values (p_organization_id, sha256(convert_to(v_code, 'utf8')), v_label, v_uid, v_exp);
  perform private.ws_event_v1(p_organization_id, null, 'workstation.code_created', v_uid, jsonb_build_object('label', v_label));
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end;
$$;

create or replace function public.workstations_rename_v1(p_workstation_id uuid, p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_name text := left(btrim(coalesce(p_name, '')), 80);
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or (select auth.uid()) is null or not private.ws_can_v1(w.organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 then raise exception 'Informe um nome.' using errcode = '22023'; end if;
  update public.workstations set name = v_name where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'workstation.renamed', (select auth.uid()), jsonb_build_object('from', w.name, 'to', v_name));
end;
$$;

create or replace function public.workstations_revoke_v1(p_workstation_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id for update;
  if not found or v_uid is null or not private.ws_can_v1(w.organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.status = 'revoked' then return; end if;
  update public.workstations set status = 'revoked', revoked_at = now(), revoked_by = v_uid, windows_user = null,
    revoked_reason = left(nullif(btrim(coalesce(p_reason, '')), ''), 200) where id = w.id;
  delete from public.workstation_inventory where workstation_id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'workstation.revoked', v_uid, jsonb_build_object('name', w.name));
end;
$$;

create or replace function public.workstation_revoked_device_user_v1(p_workstation_id uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype;
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or w.status <> 'revoked' then return null; end if;
  return w.device_user_id;
end;
$$;

create or replace function public.workstation_identity_disabled_v1(p_workstation_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype;
begin
  select * into w from public.workstations where id = p_workstation_id and status = 'revoked';
  if found then perform private.ws_event_v1(w.organization_id, w.id, 'workstation.identity_disabled', null, '{}'::jsonb); end if;
end;
$$;

create or replace function public.workstations_set_agent_v1(p_workstation_id uuid, p_agent_key text, p_enabled boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or v_uid is null or p_enabled is null or p_agent_key not in ('print','monitoring')
     or not private.ws_can_v1(w.organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.status <> 'active' then raise exception 'Estação revogada.' using errcode = '22023'; end if;
  insert into public.workstation_agents (workstation_id, agent_key, enabled, updated_by)
  values (w.id, p_agent_key, p_enabled, v_uid)
  on conflict (workstation_id, agent_key) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now();
  perform private.ws_event_v1(w.organization_id, w.id, 'workstation.agent_toggled', v_uid, jsonb_build_object('agent', p_agent_key, 'enabled', p_enabled));
end;
$$;

create or replace function public.workstations_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur jsonb; n jsonb;
  v_hb integer; v_idle integer; v_ret integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then raise exception 'Política inválida.' using errcode = '22023'; end if;
  cur := private.ws_policy_v1(p_organization_id);
  v_hb := coalesce((p_policy->>'heartbeat_seconds')::integer, (cur->>'heartbeat_seconds')::integer);
  v_idle := coalesce((p_policy->>'idle_threshold_seconds')::integer, (cur->>'idle_threshold_seconds')::integer);
  v_ret := coalesce((p_policy->>'retention_days')::integer, (cur->>'retention_days')::integer);
  if v_hb not between 30 and 600 then raise exception 'O intervalo de sinal deve ficar entre 30 e 600 segundos.' using errcode = '22023'; end if;
  if v_idle not between 60 and 3600 then raise exception 'O tempo de inatividade deve ficar entre 60 e 3600 segundos.' using errcode = '22023'; end if;
  if v_ret not between 7 and 365 then raise exception 'A retenção deve ficar entre 7 e 365 dias.' using errcode = '22023'; end if;
  insert into public.workstation_policies as p (organization_id, monitoring_enabled, presence_enabled, foreground_app_enabled,
    inventory_enabled, heartbeat_seconds, idle_threshold_seconds, retention_days, updated_by)
  values (p_organization_id,
    coalesce((p_policy->>'monitoring_enabled')::boolean, (cur->>'monitoring_enabled')::boolean),
    coalesce((p_policy->>'presence_enabled')::boolean, (cur->>'presence_enabled')::boolean),
    coalesce((p_policy->>'foreground_app_enabled')::boolean, (cur->>'foreground_app_enabled')::boolean),
    coalesce((p_policy->>'inventory_enabled')::boolean, (cur->>'inventory_enabled')::boolean),
    v_hb, v_idle, v_ret, v_uid)
  on conflict (organization_id) do update set
    monitoring_enabled = excluded.monitoring_enabled, presence_enabled = excluded.presence_enabled,
    foreground_app_enabled = excluded.foreground_app_enabled, inventory_enabled = excluded.inventory_enabled,
    heartbeat_seconds = excluded.heartbeat_seconds, idle_threshold_seconds = excluded.idle_threshold_seconds,
    retention_days = excluded.retention_days, updated_by = excluded.updated_by, updated_at = now(), version = p.version + 1;
  n := private.ws_policy_v1(p_organization_id);
  perform private.ws_event_v1(p_organization_id, null, 'workstation.policy_updated', v_uid, jsonb_build_object('before', cur, 'after', n));
  return n;
end;
$$;

create or replace function public.workstations_policy_get_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return private.ws_policy_v1(p_organization_id);
end;
$$;

create or replace function public.workstations_activity_v1(p_organization_id uuid, p_workstation_id uuid default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare r jsonb; v_audit boolean;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.monitoring.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_audit := private.ws_can_v1(p_organization_id, 'workstations.audit.view');
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'workstation_id', e.workstation_id, 'workstation_name', w.name, 'event_type', e.event_type,
    'occurred_at', e.occurred_at, 'detail', case when e.actor_user_id is null or v_audit then e.detail else '{}'::jsonb end,
    'actor_name', case when v_audit then pr.full_name end) order by e.occurred_at desc), '[]'::jsonb)
  into r from (
    select * from public.workstation_events
     where organization_id = p_organization_id and (p_workstation_id is null or workstation_id = p_workstation_id)
       and (v_audit or actor_user_id is null)
     order by occurred_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) e
  left join public.workstations w on w.id = e.workstation_id
  left join public.profiles pr on pr.id = e.actor_user_id;
  return r;
end;
$$;

create or replace function private.ws_read_audit_v1(p_org uuid, p_ws uuid, p_what text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid());
begin
  if exists (select 1 from public.workstation_events where organization_id = p_org and actor_user_id = v_uid
               and event_type = 'workstation.monitoring_viewed' and workstation_id is not distinct from p_ws
               and detail ->> 'what' = p_what and occurred_at > now() - interval '1 hour') then return; end if;
  perform private.ws_event_v1(p_org, p_ws, 'workstation.monitoring_viewed', v_uid, jsonb_build_object('what', p_what));
end;
$$;

create or replace function public.workstations_presence_v1(p_organization_id uuid, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.monitoring.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Período inválido.' using errcode = '22023';
  end if;
  perform private.ws_read_audit_v1(p_organization_id, null, 'presence');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'workstation_id', x.workstation_id, 'name', x.name, 'online_seconds', x.online, 'active_seconds', x.active,
      'idle_seconds', x.idle, 'locked_seconds', x.locked, 'days', x.days) order by x.name)
    from (select d.workstation_id, w.name, sum(d.online_seconds) online, sum(d.active_seconds) active,
                 sum(d.idle_seconds) idle, sum(d.locked_seconds) locked, count(*) days
            from public.workstation_presence_days d join public.workstations w on w.id = d.workstation_id
           where d.organization_id = p_organization_id and d.day between p_from and p_to
           group by d.workstation_id, w.name) x), '[]'::jsonb);
end;
$$;

create or replace function public.workstations_inventory_v1(p_workstation_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; i public.workstation_inventory%rowtype;
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or (select auth.uid()) is null or not private.ws_can_v1(w.organization_id, 'workstations.monitoring.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  perform private.ws_read_audit_v1(w.organization_id, w.id, 'inventory');
  select * into i from public.workstation_inventory where workstation_id = w.id;
  if not found then return jsonb_build_object('available', false); end if;
  return jsonb_build_object('available', true, 'data', i.data, 'updated_at', i.updated_at);
end;
$$;

-- 7) RPC do dispositivo: sinal, presença agregada, eventos e inventário em uma única requisição --------------------
create or replace function public.workstation_device_sync_v1(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); w public.workstations%rowtype; v_pol jsonb; v_mon boolean; v_agents jsonb;
  v_mon_agent boolean; ev jsonb; v_type text; v_at timestamptz; pr jsonb; v_day date; v_hash text; v_prev text;
  v_apps jsonb := '{}'::jsonb; k text; val jsonb; n integer := 0; v_prev_seen timestamptz; v_inv jsonb := '{}'::jsonb;
  v_online integer; v_active integer; v_idle integer; v_locked integer; cur public.workstation_presence_days%rowtype;
  inv_numbers text[] := array['processors','ram_gb','system_disk_gb','system_disk_free_gb'];
  inv_texts text[] := array['os','architecture','machine'];
  allowed_events text[] := array['agent_started','agent_stopped','update_applied','update_failed'];
  monitored_events text[] := array['boot','shutdown','lock','unlock'];
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into w from public.workstations where device_user_id = v_uid for update;
  if not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if w.status <> 'active' then return jsonb_build_object('status', 'revoked'); end if;
  if not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then
    return jsonb_build_object('status', 'suspended');
  end if;
  v_prev_seen := w.last_seen_at;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 32768 then
    raise exception 'Carga inválida.' using errcode = '22023';
  end if;

  v_pol := private.ws_policy_v1(w.organization_id);
  v_mon := coalesce((v_pol->>'monitoring_enabled')::boolean, false);
  select coalesce(jsonb_object_agg(agent_key, enabled), '{}'::jsonb) into v_agents from public.workstation_agents where workstation_id = w.id;
  v_mon_agent := coalesce((v_agents->>'monitoring')::boolean, true);

  update public.workstations set last_seen_at = now(),
    agent_version = coalesce(case when p_payload->>'agent_version' ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then p_payload->>'agent_version' end, agent_version),
    hostname = coalesce(left(nullif(btrim(coalesce(p_payload->>'hostname', '')), ''), 60), hostname),
    os_description = coalesce(left(nullif(btrim(coalesce(p_payload->>'os', '')), ''), 120), os_description),
    windows_user = case when v_mon and v_mon_agent then left(nullif(btrim(coalesce(p_payload->>'windows_user', '')), ''), 60) else null end
  where id = w.id;

  if jsonb_typeof(p_payload->'events') = 'array'
     and (v_prev_seen is null or v_prev_seen < now() - interval '10 seconds')
     and (select count(*) from public.workstation_events where workstation_id = w.id and actor_user_id is null and created_at > now() - interval '1 day') < 300 then
    for ev in select * from jsonb_array_elements(p_payload->'events') loop
      n := n + 1; exit when n > 20;
      v_type := ev->>'type';
      begin v_at := date_trunc('second', (ev->>'at')::timestamptz); exception when others then continue; end;
      continue when v_at is null or v_at < now() - interval '7 days' or v_at > now() + interval '5 minutes';
      if v_type = any(allowed_events) or (v_type = any(monitored_events) and v_mon and v_mon_agent) then
        insert into public.workstation_events (organization_id, workstation_id, event_type, detail, occurred_at)
        values (w.organization_id, w.id, 'device.' || v_type, '{}'::jsonb, v_at)
        on conflict do nothing;
      end if;
    end loop;
  end if;

  pr := p_payload->'presence';
  if v_mon and v_mon_agent and coalesce((v_pol->>'presence_enabled')::boolean, true) and jsonb_typeof(pr) = 'object' then
    begin v_day := (pr->>'day')::date; exception when others then v_day := null; end;
    if v_day is not null and v_day between current_date - 2 and current_date + 1 then
      if coalesce((v_pol->>'foreground_app_enabled')::boolean, false) and jsonb_typeof(pr->'apps') = 'object' then
        n := 0;
        for k, val in select * from jsonb_each(pr->'apps') loop
          n := n + 1; exit when n > 20;
          if k ~ '^[A-Za-z0-9 ._()-]{1,60}$' and jsonb_typeof(val) = 'number' then
            v_apps := v_apps || jsonb_build_object(k, least(greatest((val)::text::numeric, 0), 90000)::integer);
          end if;
        end loop;
      end if;
      v_online := private.ws_num_v1(pr->'online_seconds', 86400); v_active := private.ws_num_v1(pr->'active_seconds', 86400);
      v_idle := private.ws_num_v1(pr->'idle_seconds', 86400); v_locked := private.ws_num_v1(pr->'locked_seconds', 86400);
      select * into cur from public.workstation_presence_days where workstation_id = w.id and day = v_day;
      -- O agente declara os totais do dia; o servidor só aceita o que é coerente e compatível com o tempo decorrido.
      if v_online is not null and v_active is not null and v_idle is not null and v_locked is not null
         and v_active + v_idle + v_locked <= v_online + 1
         and (not found or v_online <= cur.online_seconds + extract(epoch from (now() - cur.updated_at))::integer + 120) then
        insert into public.workstation_presence_days as d (workstation_id, organization_id, day, online_seconds, active_seconds, idle_seconds, locked_seconds, apps)
        values (w.id, w.organization_id, v_day, v_online, v_active, v_idle, v_locked, v_apps)
        on conflict (workstation_id, day) do update set
          online_seconds = greatest(d.online_seconds, excluded.online_seconds), active_seconds = greatest(d.active_seconds, excluded.active_seconds),
          idle_seconds = greatest(d.idle_seconds, excluded.idle_seconds), locked_seconds = greatest(d.locked_seconds, excluded.locked_seconds),
          apps = case when excluded.apps = '{}'::jsonb then d.apps else excluded.apps end, updated_at = now();
      end if;
    end if;
  end if;

  if v_mon and v_mon_agent and coalesce((v_pol->>'inventory_enabled')::boolean, true)
     and jsonb_typeof(p_payload->'inventory') = 'object' and pg_column_size(p_payload->'inventory') <= 4096 then
    for k in select unnest(inv_texts) loop
      if jsonb_typeof(p_payload->'inventory'->k) = 'string' then v_inv := v_inv || jsonb_build_object(k, left(p_payload->'inventory'->>k, 120)); end if;
    end loop;
    for k in select unnest(inv_numbers) loop
      if private.ws_num_v1(p_payload->'inventory'->k, 100000000) is not null then
        v_inv := v_inv || jsonb_build_object(k, (p_payload->'inventory'->>k)::numeric);
      end if;
    end loop;
    v_hash := md5(v_inv::text);
    select data_hash into v_prev from public.workstation_inventory where workstation_id = w.id;
    if v_prev is distinct from v_hash then
      insert into public.workstation_inventory (workstation_id, organization_id, data, data_hash)
      values (w.id, w.organization_id, v_inv, v_hash)
      on conflict (workstation_id) do update set data = excluded.data, data_hash = excluded.data_hash, updated_at = now();
      if v_prev is not null then perform private.ws_event_v1(w.organization_id, w.id, 'device.inventory_changed', null, '{}'::jsonb); end if;
    end if;
  end if;

  return jsonb_build_object('status', 'active', 'server_time', now(), 'workstation_id', w.id, 'name', w.name,
    'policy', v_pol - 'version' - 'retention_days', 'agents', jsonb_build_object('print', coalesce((v_agents->>'print')::boolean, true), 'monitoring', v_mon_agent),
    'screen', jsonb_build_object('view', false, 'capture', false));
end;
$$;

-- 8) Manutenção: retenção por política da empresa (lotes) ------------------------------------------------------
create or replace function private.ws_maintenance_v1()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.workstation_presence_days where ctid in (
    select d.ctid from public.workstation_presence_days d
    left join public.workstation_policies p on p.organization_id = d.organization_id
    where d.day < current_date - coalesce(p.retention_days, 90) limit 5000);
  delete from public.workstation_events where id in (
    select e.id from public.workstation_events e
    left join public.workstation_policies p on p.organization_id = e.organization_id
    where (e.actor_user_id is null and e.occurred_at < now() - make_interval(days => coalesce(p.retention_days, 90)))
       or (e.actor_user_id is not null and e.occurred_at < now() - interval '365 days') limit 5000);
  delete from public.workstation_inventory where workstation_id in (
    select i.workstation_id from public.workstation_inventory i
    join public.workstations w on w.id = i.workstation_id
    left join public.workstation_policies p on p.organization_id = i.organization_id
    where w.status = 'revoked' or not coalesce(p.monitoring_enabled, false) or not coalesce(p.inventory_enabled, true));
  delete from public.workstation_enrollment_codes where expires_at < now() - interval '7 days';
end;
$$;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('workstations-maintenance', '17 3 * * *', $job$select private.ws_maintenance_v1();$job$);
  else
    raise notice 'pg_cron ausente: a retenção das estações de trabalho não foi agendada.';
  end if;
end
$cron$;

-- 8b) Usuários de dispositivo não participam de fluxos de comprador/cliente do marketplace e da loja
create policy workstation_device_blocked on public.marketplace_buyers as restrictive for all to authenticated
  using (not private.is_device_user()) with check (not private.is_device_user());
create policy workstation_device_blocked on public.marketplace_service_requests as restrictive for all to authenticated
  using (not private.is_device_user()) with check (not private.is_device_user());
create policy workstation_device_blocked on public.artvideo_customer_addresses as restrictive for all to authenticated
  using (not private.is_device_user()) with check (not private.is_device_user());
create policy workstation_device_blocked on public.artvideo_customer_favorites as restrictive for all to authenticated
  using (not private.is_device_user()) with check (not private.is_device_user());

-- 8c) Papel de banco exclusivo dos computadores ----------------------------------------------------------------
-- O Auth emite o JWT com o papel gravado em auth.users.role. Os usuários de dispositivo recebem este papel, não
-- 'authenticated': ele não tem nenhum privilégio em tabelas, não herda nada e só executa a RPC de sincronização.
-- Assim o computador nunca obtém acesso aos dados operacionais do CRM, nem aos de outras empresas.
do $role$
begin
  if not exists (select 1 from pg_roles where rolname = 'workstation_device') then
    create role workstation_device nologin noinherit nocreatedb nocreaterole nobypassrls;
  end if;
end
$role$;
grant workstation_device to authenticator;
grant usage on schema public to workstation_device;

-- Usuários de dispositivo já criados antes deste papel (nenhum em produção) passam a usá-lo.
update auth.users set role = 'workstation_device'
  where raw_app_meta_data ->> 'union_device_type' = 'workstation' and role is distinct from 'workstation_device';

-- 9) Privilégios ----------------------------------------------------------------------------------------------
revoke all on function private.ws_can_v1(uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.ws_policy_v1(uuid) from public, anon, authenticated, service_role;
revoke all on function private.ws_event_v1(uuid, uuid, text, uuid, jsonb) from public, anon, authenticated, service_role;
revoke all on function private.ws_maintenance_v1() from public, anon, authenticated, service_role;
revoke all on function private.ws_num_v1(jsonb, numeric) from public, anon, authenticated, service_role;
revoke all on function private.ws_read_audit_v1(uuid, uuid, text) from public, anon, authenticated, service_role;
revoke all on function private.is_device_user() from public, anon, service_role;
grant execute on function private.is_device_user() to authenticated;

revoke all on function public.workstation_enroll_reserve_v1(bytea) from public, anon, authenticated;
revoke all on function public.workstation_enroll_release_v1(uuid, uuid) from public, anon, authenticated;
revoke all on function public.workstation_enroll_finish_v1(uuid, uuid, uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.workstation_revoked_device_user_v1(uuid) from public, anon, authenticated;
revoke all on function public.workstation_identity_disabled_v1(uuid) from public, anon, authenticated;
grant execute on function public.workstation_enroll_reserve_v1(bytea) to service_role;
grant execute on function public.workstation_enroll_release_v1(uuid, uuid) to service_role;
grant execute on function public.workstation_enroll_finish_v1(uuid, uuid, uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.workstation_revoked_device_user_v1(uuid) to service_role;
grant execute on function public.workstation_identity_disabled_v1(uuid) to service_role;

revoke all on function public.workstations_list_v1(uuid) from public, anon;
revoke all on function public.workstations_create_code_v1(uuid, text) from public, anon;
revoke all on function public.workstations_rename_v1(uuid, text) from public, anon;
revoke all on function public.workstations_revoke_v1(uuid, text) from public, anon;
revoke all on function public.workstations_set_agent_v1(uuid, text, boolean) from public, anon;
revoke all on function public.workstations_policy_save_v1(uuid, jsonb) from public, anon;
revoke all on function public.workstations_policy_get_v1(uuid) from public, anon;
revoke all on function public.workstations_activity_v1(uuid, uuid, integer) from public, anon;
revoke all on function public.workstations_presence_v1(uuid, date, date) from public, anon;
revoke all on function public.workstations_inventory_v1(uuid) from public, anon;
revoke all on function public.workstation_device_sync_v1(jsonb) from public, anon, authenticated;
grant execute on function public.workstations_list_v1(uuid) to authenticated;
grant execute on function public.workstations_create_code_v1(uuid, text) to authenticated;
grant execute on function public.workstations_rename_v1(uuid, text) to authenticated;
grant execute on function public.workstations_revoke_v1(uuid, text) to authenticated;
grant execute on function public.workstations_set_agent_v1(uuid, text, boolean) to authenticated;
grant execute on function public.workstations_policy_save_v1(uuid, jsonb) to authenticated;
grant execute on function public.workstations_policy_get_v1(uuid) to authenticated;
grant execute on function public.workstations_activity_v1(uuid, uuid, integer) to authenticated;
grant execute on function public.workstations_presence_v1(uuid, date, date) to authenticated;
grant execute on function public.workstations_inventory_v1(uuid) to authenticated;
grant execute on function public.workstation_device_sync_v1(jsonb) to workstation_device;

commit;

-- Reversão (manual, somente se necessário):
--   select cron.unschedule('workstations-maintenance');
--   drop function if exists public.workstation_device_sync_v1(jsonb), public.workstations_inventory_v1(uuid),
--     public.workstations_presence_v1(uuid,date,date), public.workstations_activity_v1(uuid,uuid,integer),
--     public.workstations_policy_get_v1(uuid), public.workstations_policy_save_v1(uuid,jsonb),
--     public.workstations_set_agent_v1(uuid,text,boolean), public.workstations_revoke_v1(uuid,text),
--     public.workstations_rename_v1(uuid,text), public.workstations_create_code_v1(uuid,text), public.workstations_list_v1(uuid),
--     public.workstation_enroll_finish_v1(uuid,uuid,uuid,uuid,text,text,text,text), public.workstation_enroll_release_v1(uuid,uuid),
--     public.workstation_revoked_device_user_v1(uuid), public.workstation_identity_disabled_v1(uuid),
--     private.ws_num_v1(jsonb,numeric), private.ws_read_audit_v1(uuid,uuid,text), private.is_device_user(),
--     public.workstation_enroll_reserve_v1(bytea), private.ws_maintenance_v1(), private.ws_event_v1(uuid,uuid,text,uuid,jsonb),
--     private.ws_policy_v1(uuid), private.ws_can_v1(uuid,text);
--   drop policy if exists workstation_device_blocked on public.marketplace_buyers; (idem marketplace_service_requests, artvideo_customer_addresses, artvideo_customer_favorites)
--   Usuários de Auth ws-*@devices.unionworld.com.br (app_metadata.union_device_type='workstation') ficam órfãos: remover pela API admin.
--   drop table if exists public.workstation_events, public.workstation_inventory, public.workstation_presence_days,
--     public.workstation_agents, public.workstation_enrollment_codes, public.workstations, public.workstation_policies;
--   delete from public.user_permission_overrides where permission_id in (select id from public.permissions where key like 'workstations.%');
--   delete from public.role_permissions where permission_id in (select id from public.permissions where key like 'workstations.%');
--   delete from public.permissions where key like 'workstations.%';
--   revoke workstation_device from authenticator; drop role if exists workstation_device; (antes, remover os usuários de dispositivo)
--   (handle_new_user e permission_required_module_keys mantêm a exceção de 'workstation'/'workstations.%': inofensiva.)
