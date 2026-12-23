-- Estações de trabalho: monitoramento de telas (ao vivo e capturas), transmissão WebRTC, atualizações e visão geral.
-- Migration não destrutiva: tabelas e funções novas, colunas novas com padrão seguro e redefinição de funções existentes.
-- Tudo nasce DESLIGADO: nenhuma empresa tem transmissão nem captura até uma configuração expressa e permissões explícitas.
-- Reversão (manual): ver o final do arquivo.
begin;

-- 1) Permissões (sem concessão automática: dados sensíveis; o responsável atribui por perfil) --------------------
insert into public.permissions (key, label, description, module_name, sort_order) values
 ('workstations.screens.live','Ver telas ao vivo','Inicia e acompanha a transmissão da tela de estações autorizadas, com indicador visível no computador.','Estações de trabalho',5515),
 ('workstations.captures.view','Consultar capturas de tela','Consulta o histórico de capturas periódicas autorizadas. Cada acesso é auditado.','Estações de trabalho',5516),
 ('workstations.captures.delete','Excluir capturas de tela','Exclui capturas de tela antes do prazo de retenção.','Estações de trabalho',5517),
 ('workstations.stream.manage','Configurar transmissão (STUN/TURN)','Altera os servidores de conexão da transmissão e testa a conectividade.','Estações de trabalho',5518),
 ('workstations.updates.manage','Gerenciar atualizações do aplicativo','Define a política de atualização do Union World Windows e solicita atualização das estações.','Estações de trabalho',5519)
on conflict (key) do update set label = excluded.label, description = excluded.description, module_name = excluded.module_name, sort_order = excluded.sort_order;

-- 2) Colunas novas nas estações ---------------------------------------------------------------------------------
alter table public.workstations
  add column if not exists live_state text check (live_state is null or live_state in ('active','idle','locked')),
  add column if not exists telemetry jsonb not null default '{}'::jsonb,
  add column if not exists monitor_count smallint check (monitor_count is null or monitor_count between 0 and 8),
  add column if not exists screen_live_allowed boolean not null default false,
  add column if not exists screen_capture_allowed boolean not null default false,
  add column if not exists update_requested_at timestamptz;

-- 3) Tabelas ----------------------------------------------------------------------------------------------------
create table if not exists public.workstation_screen_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  live_enabled boolean not null default false,
  capture_enabled boolean not null default false,
  scope text not null default 'selected' check (scope in ('all','selected')),
  schedule_enabled boolean not null default true,
  schedule jsonb not null default '{"days":[1,2,3,4,5],"from":"08:00","to":"18:00","tz":"America/Sao_Paulo"}'::jsonb,
  capture_interval_seconds integer not null default 300 check (capture_interval_seconds between 60 and 3600),
  capture_max_width integer not null default 1280 check (capture_max_width between 640 and 1920),
  capture_quality integer not null default 60 check (capture_quality between 30 and 90),
  capture_retention_days integer not null default 7 check (capture_retention_days between 1 and 90),
  capture_storage_limit_mb integer not null default 1024 check (capture_storage_limit_mb between 100 and 51200),
  live_max_fps integer not null default 5 check (live_max_fps between 1 and 15),
  live_max_width integer not null default 1280 check (live_max_width between 480 and 1920),
  live_quality integer not null default 55 check (live_quality between 30 and 85),
  live_max_kbps integer not null default 1500 check (live_max_kbps between 200 and 6000),
  live_max_sessions integer not null default 5 check (live_max_sessions between 1 and 20),
  live_max_minutes integer not null default 30 check (live_max_minutes between 5 and 240),
  notice_text text not null default 'A tela deste computador está sendo compartilhada com a administração da empresa.'
    check (char_length(notice_text) between 10 and 200),
  version integer not null default 1,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.workstation_stream_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  stun_urls text[],
  turn_urls text[],
  turn_enabled boolean not null default false,
  ice_policy text not null default 'all' check (ice_policy in ('all','relay')),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.workstation_update_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  auto_update boolean not null default true,
  pinned_version text check (pinned_version is null or pinned_version ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$'),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.workstation_captures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workstation_id uuid not null references public.workstations(id) on delete cascade,
  taken_at timestamptz not null,
  monitor_index smallint not null default 0 check (monitor_index between 0 and 7),
  width integer check (width between 1 and 7680),
  height integer check (height between 1 and 4320),
  bytes integer not null default 0 check (bytes between 0 and 2000000),
  storage_path text not null unique,
  windows_user text check (windows_user is null or char_length(windows_user) <= 60),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  uploaded boolean not null default false,
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists workstation_captures_org_idx on public.workstation_captures (organization_id, taken_at desc) where deleted_at is null;
create index if not exists workstation_captures_ws_idx on public.workstation_captures (workstation_id, taken_at desc) where deleted_at is null;

create table if not exists public.workstation_live_sessions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  workstation_id uuid not null references public.workstations(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete cascade,
  status text not null default 'requested' check (status in ('requested','active','ended','expired','failed')),
  monitor_index smallint not null default 0 check (monitor_index between 0 and 7),
  profile text not null default 'normal' check (profile in ('thumb','normal','full')),
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  ended_at timestamptz,
  end_reason text check (end_reason is null or char_length(end_reason) <= 60),
  expires_at timestamptz not null,
  last_ping_at timestamptz not null default now(),
  last_report_at timestamptz,
  connection jsonb not null default '{}'::jsonb
);
create index if not exists workstation_live_sessions_open_idx on public.workstation_live_sessions (organization_id, workstation_id) where status in ('requested','active');
create unique index if not exists workstation_live_sessions_one_open_idx on public.workstation_live_sessions (workstation_id) where status in ('requested','active');
create index if not exists workstation_live_sessions_org_idx on public.workstation_live_sessions (organization_id, requested_at desc);

do $rls$
declare t text;
begin
  foreach t in array array['workstation_screen_policies','workstation_stream_settings','workstation_update_policies','workstation_captures','workstation_live_sessions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end
$rls$;

-- Armazenamento privado das capturas: nenhuma política; só a Edge Function (service role) grava, lê e remove.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('workstation-captures', 'workstation-captures', false, 700000, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 700000, allowed_mime_types = array['image/jpeg'];

-- 4) Funções privadas ---------------------------------------------------------------------------------------------
create or replace function private.ws_schedule_ok_v1(p_schedule jsonb)
returns boolean language plpgsql stable set search_path = ''
as $$
declare d jsonb;
begin
  if p_schedule is null or jsonb_typeof(p_schedule) <> 'object' then return false; end if;
  if jsonb_typeof(p_schedule->'days') <> 'array' or jsonb_array_length(p_schedule->'days') not between 1 and 7 then return false; end if;
  for d in select * from jsonb_array_elements(p_schedule->'days') loop
    if jsonb_typeof(d) <> 'number' or (d #>> '{}')::numeric not between 1 and 7 or (d #>> '{}')::numeric <> floor((d #>> '{}')::numeric) then return false; end if;
  end loop;
  if coalesce(p_schedule->>'from', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p_schedule->>'to', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
  if (p_schedule->>'from')::time >= (p_schedule->>'to')::time then return false; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_schedule->>'tz') then return false; end if;
  return true;
end;
$$;

create or replace function private.ws_screen_policy_v1(p_org uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'live_enabled', coalesce(s.live_enabled, false), 'capture_enabled', coalesce(s.capture_enabled, false),
    'scope', coalesce(s.scope, 'selected'), 'schedule_enabled', coalesce(s.schedule_enabled, true),
    'schedule', coalesce(s.schedule, '{"days":[1,2,3,4,5],"from":"08:00","to":"18:00","tz":"America/Sao_Paulo"}'::jsonb),
    'capture_interval_seconds', coalesce(s.capture_interval_seconds, 300), 'capture_max_width', coalesce(s.capture_max_width, 1280),
    'capture_quality', coalesce(s.capture_quality, 60), 'capture_retention_days', coalesce(s.capture_retention_days, 7),
    'capture_storage_limit_mb', coalesce(s.capture_storage_limit_mb, 1024), 'live_max_fps', coalesce(s.live_max_fps, 5),
    'live_max_width', coalesce(s.live_max_width, 1280), 'live_quality', coalesce(s.live_quality, 55),
    'live_max_kbps', coalesce(s.live_max_kbps, 1500), 'live_max_sessions', coalesce(s.live_max_sessions, 5),
    'live_max_minutes', coalesce(s.live_max_minutes, 30),
    'notice_text', coalesce(s.notice_text, 'A tela deste computador está sendo compartilhada com a administração da empresa.'),
    'version', coalesce(s.version, 0))
  from (select 1) d left join public.workstation_screen_policies s on s.organization_id = p_org;
$$;

-- Dentro do horário permitido? Sem horário configurado, vale sempre; com horário, vale o fuso e os dias da empresa.
create or replace function private.ws_in_schedule_v1(p_org uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare pol jsonb := private.ws_screen_policy_v1(p_org); local_ts timestamp;
begin
  if not (pol->>'schedule_enabled')::boolean then return true; end if;
  if not private.ws_schedule_ok_v1(pol->'schedule') then return false; end if;
  local_ts := now() at time zone (pol->'schedule'->>'tz');
  return (pol->'schedule'->'days') @> to_jsonb(extract(isodow from local_ts)::integer)
     and local_ts::time >= (pol->'schedule'->>'from')::time and local_ts::time < (pol->'schedule'->>'to')::time;
end;
$$;

create or replace function private.ws_url_list_ok_v1(p_urls text[], p_schemes text[])
returns boolean language sql immutable set search_path = ''
as $$
  select p_urls is null or (
    coalesce(array_length(p_urls, 1), 0) <= 4 and not exists (
      select 1 from unnest(p_urls) u
      where u !~ '^(stun|stuns|turn|turns):[A-Za-z0-9.-]{1,100}(:[0-9]{2,5})?(\?transport=(udp|tcp))?$'
         or split_part(u, ':', 1) <> all(p_schemes)))
$$;

create or replace function private.ws_telemetry_v1(p jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'object' then null else jsonb_strip_nulls(jsonb_build_object(
    'cpu_pct', private.ws_num_v1(p->'cpu_pct', 100), 'ram_mb', private.ws_num_v1(p->'ram_mb', 1000000),
    'net_kbps', private.ws_num_v1(p->'net_kbps', 1000000), 'queue', private.ws_num_v1(p->'queue', 100000))) end
$$;

-- Marca como encerradas as sessões abandonadas ou vencidas (chamada nos pontos de entrada, sempre limitada à estação).
-- A transmissão ainda é permitida? (monitoramento, agente, política de telas, abrangência, horário, estação e empresa ativos)
create or replace function private.ws_live_policy_ok_v1(p_ws uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare w public.workstations%rowtype; pol jsonb; v_mon boolean;
begin
  select * into w from public.workstations where id = p_ws;
  if not found or w.status <> 'active' then return false; end if;
  if not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then return false; end if;
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = w.organization_id;
  pol := private.ws_screen_policy_v1(w.organization_id);
  return v_mon and (pol->>'live_enabled')::boolean and (pol->>'scope' = 'all' or w.screen_live_allowed)
    and private.ws_in_schedule_v1(w.organization_id)
    and coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true);
end;
$$;

-- Encerra sessões vencidas, abandonadas ou que perderam a autorização, audita e manda o computador parar (live_end).
create or replace function private.ws_live_sweep_v1(p_ws uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare r record; v_ok boolean;
begin
  if not exists (select 1 from public.workstation_live_sessions where workstation_id = p_ws and status in ('requested','active')) then return; end if;
  v_ok := private.ws_live_policy_ok_v1(p_ws);
  for r in
    with u as (
      update public.workstation_live_sessions set status = case when status = 'requested' then 'expired' else 'ended' end, ended_at = now(),
        end_reason = case when expires_at <= now() then 'time_limit' when not v_ok then 'policy_changed'
                          when status = 'requested' then 'not_accepted' else 'viewer_gone' end
      where workstation_id = p_ws and status in ('requested','active')
        and (not v_ok or expires_at <= now() or (status = 'requested' and requested_at < now() - interval '90 seconds')
             or (status = 'active' and last_ping_at < now() - interval '90 seconds'))
      returning id, organization_id, end_reason)
    select * from u
  loop
    perform private.ws_event_v1(r.organization_id, p_ws, 'screen.live_ended', null, jsonb_build_object('session', r.id, 'reason', r.end_reason, 'by_system', true));
    perform realtime.send(jsonb_build_object('session', r.id), 'live_end', 'wsdev:' || p_ws::text, true);
  end loop;
end;
$$;

-- Qualquer mudança que retire a autorização encerra de imediato as transmissões abertas.
create or replace function private.ws_live_recheck_v1()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare r record;
begin
  if tg_table_name = 'workstation_agents' then
    perform private.ws_live_sweep_v1(new.workstation_id);
  elsif tg_table_name = 'workstations' then
    perform private.ws_live_sweep_v1(new.id);
  else
    for r in select distinct s.workstation_id from public.workstation_live_sessions s
             where s.organization_id = new.organization_id and s.status in ('requested','active') loop
      perform private.ws_live_sweep_v1(r.workstation_id);
    end loop;
  end if;
  return null;
end;
$$;
drop trigger if exists ws_live_recheck_stations on public.workstations;
create trigger ws_live_recheck_stations after update of status, screen_live_allowed on public.workstations
  for each row when (old.status is distinct from new.status or old.screen_live_allowed is distinct from new.screen_live_allowed)
  execute function private.ws_live_recheck_v1();
drop trigger if exists ws_live_recheck_agents on public.workstation_agents;
create trigger ws_live_recheck_agents after insert or update on public.workstation_agents
  for each row execute function private.ws_live_recheck_v1();
drop trigger if exists ws_live_recheck_policies on public.workstation_policies;
create trigger ws_live_recheck_policies after insert or update on public.workstation_policies
  for each row execute function private.ws_live_recheck_v1();
drop trigger if exists ws_live_recheck_screen on public.workstation_screen_policies;
create trigger ws_live_recheck_screen after insert or update on public.workstation_screen_policies
  for each row execute function private.ws_live_recheck_v1();

-- Tem permissão no tópico? Usada pelas políticas do Realtime (somente transmissão de sinalização e controle).
create or replace function public.workstation_realtime_allowed_v1(p_topic text, p_mode text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); v_id uuid;
begin
  if v_uid is null or p_topic is null or p_mode not in ('read','write') then return false; end if;
  if p_topic like 'wsdev:%' then
    if p_mode <> 'read' then return false; end if;
    begin v_id := substr(p_topic, 7)::uuid; exception when others then return false; end;
    if p_topic <> 'wsdev:' || v_id::text then return false; end if;
    return exists (select 1 from public.workstations w where w.id = v_id and w.device_user_id = v_uid and w.status = 'active');
  elsif p_topic like 'wslive:%' then
    begin v_id := substr(p_topic, 8)::uuid; exception when others then return false; end;
    if p_topic <> 'wslive:' || v_id::text then return false; end if;
    return exists (
      select 1 from public.workstation_live_sessions s join public.workstations w on w.id = s.workstation_id
      where s.id = v_id and s.status in ('requested','active') and s.expires_at > now() and w.status = 'active'
        and ((s.requested_by = v_uid and private.ws_can_v1(s.organization_id, 'workstations.screens.live')) or w.device_user_id = v_uid));
  end if;
  return false;
end;
$$;

-- 5) Sincronização do dispositivo: telemetria, estado, tela e atualização ------------------------------------------
create or replace function private.ws_screen_sync_v1(p_ws uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  w public.workstations%rowtype; pol jsonb; v_mon boolean; v_agent boolean; v_in boolean; v_live boolean; v_cap boolean;
  v_pending jsonb; v_up public.workstation_update_policies%rowtype;
begin
  select * into w from public.workstations where id = p_ws;
  pol := private.ws_screen_policy_v1(w.organization_id);
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = w.organization_id;
  v_agent := coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true);
  v_in := private.ws_in_schedule_v1(w.organization_id);
  v_live := v_mon and v_agent and (pol->>'live_enabled')::boolean and v_in and (pol->>'scope' = 'all' or w.screen_live_allowed);
  v_cap := v_mon and v_agent and (pol->>'capture_enabled')::boolean and v_in and (pol->>'scope' = 'all' or w.screen_capture_allowed);
  perform private.ws_live_sweep_v1(w.id);
  select coalesce(jsonb_agg(s.id order by s.requested_at), '[]'::jsonb) into v_pending
    from public.workstation_live_sessions s where s.workstation_id = w.id and s.status = 'requested' and s.expires_at > now();
  select * into v_up from public.workstation_update_policies where organization_id = w.organization_id;
  return jsonb_build_object(
    'live', jsonb_build_object('enabled', v_live, 'pending', case when v_live then v_pending else '[]'::jsonb end,
       'max_fps', pol->'live_max_fps', 'max_width', pol->'live_max_width', 'quality', pol->'live_quality', 'max_kbps', pol->'live_max_kbps'),
    'capture', jsonb_build_object('enabled', v_cap, 'interval_seconds', pol->'capture_interval_seconds',
       'max_width', pol->'capture_max_width', 'quality', pol->'capture_quality'),
    'notice', pol->'notice_text',
    'update', jsonb_build_object('auto', coalesce(v_up.auto_update, true), 'pinned_version', v_up.pinned_version,
       'requested', w.update_requested_at is not null));
end;
$$;

do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.workstation_device_sync_v1(jsonb)'::regprocedure) into definition;
  if position('ws_screen_sync_v1' in definition) = 0 then
    amended := replace(definition, 'update public.workstations set last_seen_at = now(),',
      'update public.workstations set last_seen_at = now(),
    live_state = case when v_mon and v_mon_agent and coalesce((v_pol->>''presence_enabled'')::boolean, true)
      then coalesce(case when p_payload->>''state'' in (''active'',''idle'',''locked'') then p_payload->>''state'' end, live_state) end,
    telemetry = case when v_mon and v_mon_agent then coalesce(private.ws_telemetry_v1(p_payload->''telemetry''), telemetry) else ''{}''::jsonb end,
    monitor_count = coalesce(private.ws_num_v1(p_payload->''monitors'', 8), monitor_count),
    update_requested_at = case when p_payload->>''update_ack'' = ''true'' then null else update_requested_at end,');
    if amended = definition then raise exception 'workstation_device_sync_v1 mudou (update); revisar a migration'; end if;
    definition := amended;
    amended := replace(definition, '''screen'', jsonb_build_object(''view'', false, ''capture'', false))',
      '''screen'', private.ws_screen_sync_v1(w.id))');
    if amended = definition then raise exception 'workstation_device_sync_v1 mudou (screen); revisar a migration'; end if;
    execute amended;
  end if;
end
$migration$;

-- 6) Política de telas, estações e transmissão (CRM) ---------------------------------------------------------------
create or replace function public.workstation_screen_policy_get_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare st public.workstation_stream_settings%rowtype; up public.workstation_update_policies%rowtype;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  select * into st from public.workstation_stream_settings where organization_id = p_organization_id;
  select * into up from public.workstation_update_policies where organization_id = p_organization_id;
  return jsonb_build_object('screen', private.ws_screen_policy_v1(p_organization_id),
    'stream', jsonb_build_object('stun_urls', st.stun_urls, 'turn_urls', st.turn_urls, 'turn_enabled', coalesce(st.turn_enabled, false),
      'ice_policy', coalesce(st.ice_policy, 'all')),
    'update', jsonb_build_object('auto_update', coalesce(up.auto_update, true), 'pinned_version', up.pinned_version),
    'can', jsonb_build_object('settings', private.ws_can_v1(p_organization_id, 'workstations.settings.manage'),
      'stream', private.ws_can_v1(p_organization_id, 'workstations.stream.manage'),
      'updates', private.ws_can_v1(p_organization_id, 'workstations.updates.manage'),
      'live', private.ws_can_v1(p_organization_id, 'workstations.screens.live'),
      'captures', private.ws_can_v1(p_organization_id, 'workstations.captures.view'),
      'delete_captures', private.ws_can_v1(p_organization_id, 'workstations.captures.delete'),
      'audit', private.ws_can_v1(p_organization_id, 'workstations.audit.view')));
end;
$$;

create or replace function public.workstation_screen_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur jsonb; n jsonb; v_mon boolean;
  v_live boolean; v_cap boolean; v_sched jsonb; v_scope text; v_notice text;
  i_cap integer; w_cap integer; q_cap integer; ret integer; lim integer; fps integer; w_live integer; q_live integer; kbps integer; sess integer; mins integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then raise exception 'Política inválida.' using errcode = '22023'; end if;
  cur := private.ws_screen_policy_v1(p_organization_id);
  v_live := coalesce((p_policy->>'live_enabled')::boolean, (cur->>'live_enabled')::boolean);
  v_cap := coalesce((p_policy->>'capture_enabled')::boolean, (cur->>'capture_enabled')::boolean);
  v_scope := coalesce(p_policy->>'scope', cur->>'scope');
  v_sched := coalesce(p_policy->'schedule', cur->'schedule');
  v_notice := btrim(coalesce(p_policy->>'notice_text', cur->>'notice_text'));
  i_cap := coalesce((p_policy->>'capture_interval_seconds')::integer, (cur->>'capture_interval_seconds')::integer);
  w_cap := coalesce((p_policy->>'capture_max_width')::integer, (cur->>'capture_max_width')::integer);
  q_cap := coalesce((p_policy->>'capture_quality')::integer, (cur->>'capture_quality')::integer);
  ret := coalesce((p_policy->>'capture_retention_days')::integer, (cur->>'capture_retention_days')::integer);
  lim := coalesce((p_policy->>'capture_storage_limit_mb')::integer, (cur->>'capture_storage_limit_mb')::integer);
  fps := coalesce((p_policy->>'live_max_fps')::integer, (cur->>'live_max_fps')::integer);
  w_live := coalesce((p_policy->>'live_max_width')::integer, (cur->>'live_max_width')::integer);
  q_live := coalesce((p_policy->>'live_quality')::integer, (cur->>'live_quality')::integer);
  kbps := coalesce((p_policy->>'live_max_kbps')::integer, (cur->>'live_max_kbps')::integer);
  sess := coalesce((p_policy->>'live_max_sessions')::integer, (cur->>'live_max_sessions')::integer);
  mins := coalesce((p_policy->>'live_max_minutes')::integer, (cur->>'live_max_minutes')::integer);
  if v_scope not in ('all','selected') then raise exception 'Abrangência inválida.' using errcode = '22023'; end if;
  if not private.ws_schedule_ok_v1(v_sched) then raise exception 'Horário permitido inválido.' using errcode = '22023'; end if;
  if char_length(v_notice) not between 10 and 200 then raise exception 'O aviso ao usuário deve ter entre 10 e 200 caracteres.' using errcode = '22023'; end if;
  if i_cap not between 60 and 3600 then raise exception 'O intervalo das capturas deve ficar entre 60 e 3600 segundos.' using errcode = '22023'; end if;
  if w_cap not between 640 and 1920 or w_live not between 480 and 1920 then raise exception 'Resolução fora dos limites.' using errcode = '22023'; end if;
  if q_cap not between 30 and 90 or q_live not between 30 and 85 then raise exception 'Qualidade fora dos limites.' using errcode = '22023'; end if;
  if ret not between 1 and 90 then raise exception 'A retenção das capturas deve ficar entre 1 e 90 dias.' using errcode = '22023'; end if;
  if lim not between 100 and 51200 then raise exception 'O limite de armazenamento deve ficar entre 100 MB e 50 GB.' using errcode = '22023'; end if;
  if fps not between 1 and 15 or kbps not between 200 and 6000 or sess not between 1 and 20 or mins not between 5 and 240 then
    raise exception 'Limites da transmissão fora da faixa permitida.' using errcode = '22023';
  end if;
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = p_organization_id;
  if (v_live or v_cap) and not v_mon then
    raise exception 'Ative o monitoramento das estações antes de habilitar transmissão ou capturas de tela.' using errcode = '22023';
  end if;
  insert into public.workstation_screen_policies as s (organization_id, live_enabled, capture_enabled, scope, schedule_enabled, schedule,
    capture_interval_seconds, capture_max_width, capture_quality, capture_retention_days, capture_storage_limit_mb,
    live_max_fps, live_max_width, live_quality, live_max_kbps, live_max_sessions, live_max_minutes, notice_text, updated_by)
  values (p_organization_id, v_live, v_cap, v_scope, coalesce((p_policy->>'schedule_enabled')::boolean, (cur->>'schedule_enabled')::boolean), v_sched,
    i_cap, w_cap, q_cap, ret, lim, fps, w_live, q_live, kbps, sess, mins, v_notice, v_uid)
  on conflict (organization_id) do update set live_enabled = excluded.live_enabled, capture_enabled = excluded.capture_enabled,
    scope = excluded.scope, schedule_enabled = excluded.schedule_enabled, schedule = excluded.schedule,
    capture_interval_seconds = excluded.capture_interval_seconds, capture_max_width = excluded.capture_max_width,
    capture_quality = excluded.capture_quality, capture_retention_days = excluded.capture_retention_days,
    capture_storage_limit_mb = excluded.capture_storage_limit_mb, live_max_fps = excluded.live_max_fps,
    live_max_width = excluded.live_max_width, live_quality = excluded.live_quality, live_max_kbps = excluded.live_max_kbps,
    live_max_sessions = excluded.live_max_sessions, live_max_minutes = excluded.live_max_minutes, notice_text = excluded.notice_text,
    updated_by = excluded.updated_by, updated_at = now(), version = s.version + 1;
  n := private.ws_screen_policy_v1(p_organization_id);
  perform private.ws_event_v1(p_organization_id, null, 'screen.policy_updated', v_uid, jsonb_build_object('before', cur, 'after', n));
  if not v_live then
    update public.workstation_live_sessions set status = 'ended', ended_at = now(), end_reason = 'policy_disabled'
      where organization_id = p_organization_id and status in ('requested','active');
  end if;
  return n;
end;
$$;

create or replace function public.workstation_screen_station_set_v1(p_workstation_id uuid, p_live boolean, p_capture boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or v_uid is null or not private.ws_can_v1(w.organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  update public.workstations set screen_live_allowed = coalesce(p_live, screen_live_allowed),
    screen_capture_allowed = coalesce(p_capture, screen_capture_allowed) where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'screen.station_scope_updated', v_uid,
    jsonb_build_object('live', p_live, 'capture', p_capture));
  if p_live is false then
    update public.workstation_live_sessions set status = 'ended', ended_at = now(), end_reason = 'station_disabled'
      where workstation_id = w.id and status in ('requested','active');
  end if;
end;
$$;

create or replace function public.workstation_stream_settings_save_v1(p_organization_id uuid, p_settings jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur public.workstation_stream_settings%rowtype;
  v_stun text[]; v_turn text[]; v_enabled boolean; v_policy text;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.stream.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' then raise exception 'Configuração inválida.' using errcode = '22023'; end if;
  select * into cur from public.workstation_stream_settings where organization_id = p_organization_id;
  v_stun := case when p_settings ? 'stun_urls' then array(select jsonb_array_elements_text(case when jsonb_typeof(p_settings->'stun_urls') = 'array' then p_settings->'stun_urls' else '[]'::jsonb end)) else cur.stun_urls end;
  v_turn := case when p_settings ? 'turn_urls' then array(select jsonb_array_elements_text(case when jsonb_typeof(p_settings->'turn_urls') = 'array' then p_settings->'turn_urls' else '[]'::jsonb end)) else cur.turn_urls end;
  v_enabled := coalesce((p_settings->>'turn_enabled')::boolean, cur.turn_enabled, false);
  v_policy := coalesce(p_settings->>'ice_policy', cur.ice_policy, 'all');
  if not private.ws_url_list_ok_v1(v_stun, array['stun','stuns']) then raise exception 'Endereço STUN inválido (use stun:host:porta).' using errcode = '22023'; end if;
  if not private.ws_url_list_ok_v1(v_turn, array['turn','turns']) then raise exception 'Endereço TURN inválido (use turn:host:porta ou turns:host:porta).' using errcode = '22023'; end if;
  if v_policy not in ('all','relay') then raise exception 'Política ICE inválida.' using errcode = '22023'; end if;
  insert into public.workstation_stream_settings as s (organization_id, stun_urls, turn_urls, turn_enabled, ice_policy, updated_by)
  values (p_organization_id, nullif(v_stun, '{}'), nullif(v_turn, '{}'), v_enabled, v_policy, v_uid)
  on conflict (organization_id) do update set stun_urls = excluded.stun_urls, turn_urls = excluded.turn_urls,
    turn_enabled = excluded.turn_enabled, ice_policy = excluded.ice_policy, updated_by = excluded.updated_by, updated_at = now();
  perform private.ws_event_v1(p_organization_id, null, 'screen.stream_settings_updated', v_uid,
    jsonb_build_object('turn_enabled', v_enabled, 'ice_policy', v_policy, 'stun', coalesce(array_length(v_stun, 1), 0), 'turn', coalesce(array_length(v_turn, 1), 0)));
  return jsonb_build_object('stun_urls', nullif(v_stun, '{}'), 'turn_urls', nullif(v_turn, '{}'), 'turn_enabled', v_enabled, 'ice_policy', v_policy);
end;
$$;

create or replace function public.workstation_update_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); cur public.workstation_update_policies%rowtype; v_auto boolean; v_pin text;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.updates.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then raise exception 'Política inválida.' using errcode = '22023'; end if;
  select * into cur from public.workstation_update_policies where organization_id = p_organization_id;
  v_auto := coalesce((p_policy->>'auto_update')::boolean, cur.auto_update, true);
  v_pin := case when p_policy ? 'pinned_version' then nullif(btrim(p_policy->>'pinned_version'), '') else cur.pinned_version end;
  if v_pin is not null and v_pin !~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then raise exception 'Versão inválida.' using errcode = '22023'; end if;
  insert into public.workstation_update_policies as u (organization_id, auto_update, pinned_version, updated_by)
  values (p_organization_id, v_auto, v_pin, v_uid)
  on conflict (organization_id) do update set auto_update = excluded.auto_update, pinned_version = excluded.pinned_version,
    updated_by = excluded.updated_by, updated_at = now();
  perform private.ws_event_v1(p_organization_id, null, 'update.policy_updated', v_uid, jsonb_build_object('auto_update', v_auto, 'pinned_version', v_pin));
  return jsonb_build_object('auto_update', v_auto, 'pinned_version', v_pin);
end;
$$;

create or replace function public.workstation_update_request_v1(p_organization_id uuid, p_workstation_ids uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); n integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.updates.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if coalesce(array_length(p_workstation_ids, 1), 0) not between 1 and 200 then raise exception 'Seleção inválida.' using errcode = '22023'; end if;
  update public.workstations set update_requested_at = now()
    where organization_id = p_organization_id and status = 'active' and id = any(p_workstation_ids);
  get diagnostics n = row_count;
  perform private.ws_event_v1(p_organization_id, null, 'update.requested', v_uid, jsonb_build_object('stations', n));
  return n;
end;
$$;

-- Empresas em que a pessoa pode vincular computadores (login do aplicativo Windows: escolha da empresa).
create or replace function public.workstations_enrollable_orgs_v1()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name), '[]'::jsonb)
  from public.organizations o
  join public.organization_members m on m.organization_id = o.id and m.user_id = (select auth.uid()) and m.status = 'active'
  where o.status = 'active' and (select auth.uid()) is not null and private.ws_can_v1(o.id, 'workstations.manage')
$$;

-- 7) Visão geral e telas (CRM) --------------------------------------------------------------------------------------
create or replace function public.workstations_overview_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_hb integer; v_pol jsonb; r jsonb;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_pol := private.ws_policy_v1(p_organization_id); v_hb := (v_pol->>'heartbeat_seconds')::integer;
  with s as (
    select w.*, (w.status = 'active' and w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30)) as online
    from public.workstations w where w.organization_id = p_organization_id and w.status = 'active')
  select jsonb_build_object(
    'total', count(*), 'online', count(*) filter (where online), 'offline', count(*) filter (where not online or last_seen_at is null),
    'active', count(*) filter (where online and live_state = 'active'), 'idle', count(*) filter (where online and live_state = 'idle'),
    'locked', count(*) filter (where online and live_state = 'locked'),
    'monitoring_enabled', coalesce((v_pol->>'monitoring_enabled')::boolean, false),
    'live_allowed', count(*) filter (where screen_live_allowed), 'capture_allowed', count(*) filter (where screen_capture_allowed),
    'versions', coalesce((select jsonb_object_agg(coalesce(v, 'desconhecida'), n) from (select agent_version v, count(*) n from s group by 1) x), '{}'::jsonb),
    'update_failures_24h', (select count(*) from public.workstation_events e where e.organization_id = p_organization_id
        and e.event_type = 'update_failed' and e.occurred_at > now() - interval '1 day'),
    'offline_over_24h', count(*) filter (where last_seen_at is null or last_seen_at < now() - interval '1 day'),
    'active_sessions', (select count(*) from public.workstation_live_sessions x where x.organization_id = p_organization_id and x.status in ('requested','active') and x.expires_at > now()))
  into r from s;
  return r;
end;
$$;

create or replace function public.workstation_screens_overview_v1(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_hb integer; v_pol jsonb; v_screen jsonb; v_in boolean; v_mon boolean;
begin
  if (select auth.uid()) is null or not (private.ws_can_v1(p_organization_id, 'workstations.screens.live') or private.ws_can_v1(p_organization_id, 'workstations.captures.view')) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_pol := private.ws_policy_v1(p_organization_id); v_hb := (v_pol->>'heartbeat_seconds')::integer; v_mon := (v_pol->>'monitoring_enabled')::boolean;
  v_screen := private.ws_screen_policy_v1(p_organization_id); v_in := private.ws_in_schedule_v1(p_organization_id);
  return jsonb_build_object('monitoring_enabled', v_mon, 'live_enabled', (v_screen->>'live_enabled')::boolean,
    'capture_enabled', (v_screen->>'capture_enabled')::boolean, 'in_schedule', v_in, 'schedule', v_screen->'schedule',
    'stations', coalesce((select jsonb_agg(jsonb_build_object(
      'id', w.id, 'name', w.name, 'hostname', w.hostname, 'windows_user', case when private.ws_can_v1(p_organization_id, 'workstations.monitoring.view') then w.windows_user end, 'monitors', w.monitor_count,
      'online', w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30), 'last_seen_at', w.last_seen_at, 'state', w.live_state,
      'live_allowed', (v_screen->>'scope') = 'all' or w.screen_live_allowed, 'capture_allowed', (v_screen->>'scope') = 'all' or w.screen_capture_allowed,
      'latest_capture', (select jsonb_build_object('id', c.id, 'taken_at', c.taken_at, 'monitor', c.monitor_index, 'width', c.width, 'height', c.height)
          from public.workstation_captures c where c.workstation_id = w.id and c.deleted_at is null and c.uploaded
            and c.taken_at > now() - make_interval(days => (v_screen->>'capture_retention_days')::integer) order by c.taken_at desc limit 1),
      'session', (select jsonb_build_object('id', s.id, 'status', s.status, 'mine', s.requested_by = (select auth.uid()), 'by', p.full_name)
          from public.workstation_live_sessions s left join public.profiles p on p.id = s.requested_by
          where s.workstation_id = w.id and s.status in ('requested','active') and s.expires_at > now() order by s.requested_at desc limit 1)
    ) order by w.name) from public.workstations w where w.organization_id = p_organization_id and w.status = 'active'), '[]'::jsonb));
end;
$$;

-- 8) Sessões ao vivo --------------------------------------------------------------------------------------------------
create or replace function public.workstation_live_request_v1(p_workstation_id uuid, p_monitor integer default 0, p_profile text default 'normal')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); w public.workstations%rowtype; pol jsonb; v_pol jsonb; v_hb integer; v_id uuid := gen_random_uuid();
  v_open integer; v_other record; v_exp timestamptz; v_name text;
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or v_uid is null or not private.ws_can_v1(w.organization_id, 'workstations.screens.live') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.status <> 'active' then raise exception 'Este computador foi desvinculado.' using errcode = '22023'; end if;
  if p_profile not in ('thumb','normal','full') then raise exception 'Perfil inválido.' using errcode = '22023'; end if;
  if p_monitor is null or p_monitor not between 0 and 7 then raise exception 'Monitor inválido.' using errcode = '22023'; end if;
  if not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then
    raise exception 'A empresa está suspensa.' using errcode = '22023';
  end if;
  v_pol := private.ws_policy_v1(w.organization_id); v_hb := (v_pol->>'heartbeat_seconds')::integer;
  pol := private.ws_screen_policy_v1(w.organization_id);
  if not (v_pol->>'monitoring_enabled')::boolean then raise exception 'O monitoramento das estações está desativado para esta empresa.' using errcode = '22023'; end if;
  if not (pol->>'live_enabled')::boolean then raise exception 'A transmissão de telas está desativada para esta empresa.' using errcode = '22023'; end if;
  if pol->>'scope' = 'selected' and not w.screen_live_allowed then raise exception 'Esta estação não está autorizada para transmissão de tela.' using errcode = '22023'; end if;
  if not coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true) then
    raise exception 'O agente de monitoramento está desativado nesta estação.' using errcode = '22023';
  end if;
  if not private.ws_in_schedule_v1(w.organization_id) then raise exception 'Fora do horário permitido para transmissão de telas.' using errcode = '22023'; end if;
  if w.last_seen_at is null or w.last_seen_at < now() - make_interval(secs => v_hb * 3 + 30) then
    raise exception 'O computador está offline.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(w.organization_id::text, 0));
  perform private.ws_live_sweep_v1(w.id);
  select s.*, p.full_name as by_name into v_other from public.workstation_live_sessions s left join public.profiles p on p.id = s.requested_by
    where s.workstation_id = w.id and s.status in ('requested','active') limit 1;
  if found then
    if v_other.requested_by <> v_uid then
      raise exception 'Esta estação já está sendo visualizada por %.', coalesce(v_other.by_name, 'outro usuário') using errcode = '22023';
    end if;
    update public.workstation_live_sessions set status = 'ended', ended_at = now(), end_reason = 'replaced' where id = v_other.id;
  end if;
  select count(*) into v_open from public.workstation_live_sessions where organization_id = w.organization_id and status in ('requested','active') and expires_at > now();
  if v_open >= (pol->>'live_max_sessions')::integer then
    raise exception 'Limite de transmissões simultâneas da empresa atingido (%).', pol->>'live_max_sessions' using errcode = '22023';
  end if;
  v_exp := now() + make_interval(mins => (pol->>'live_max_minutes')::integer);
  insert into public.workstation_live_sessions (id, organization_id, workstation_id, requested_by, monitor_index, profile, expires_at)
  values (v_id, w.organization_id, w.id, v_uid, p_monitor, p_profile, v_exp);
  select full_name into v_name from public.profiles where id = v_uid;
  perform private.ws_event_v1(w.organization_id, w.id, 'screen.live_requested', v_uid,
    jsonb_build_object('session', v_id, 'monitor', p_monitor, 'profile', p_profile, 'by', v_name));
  perform realtime.send(jsonb_build_object('session', v_id), 'live_request', 'wsdev:' || w.id::text, true);
  return jsonb_build_object('session', v_id, 'topic', 'wslive:' || v_id::text, 'expires_at', v_exp, 'workstation', w.name,
    'settings', jsonb_build_object('max_fps', pol->'live_max_fps', 'max_width', pol->'live_max_width', 'quality', pol->'live_quality', 'max_kbps', pol->'live_max_kbps'));
end;
$$;

create or replace function public.workstation_live_end_v1(p_session_id uuid, p_reason text default 'viewer_closed')
returns void language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; v_uid uuid := (select auth.uid()); v_dev boolean; v_secs integer;
begin
  select * into s from public.workstation_live_sessions where id = p_session_id for update;
  if not found then return; end if;
  v_dev := exists (select 1 from public.workstations w where w.id = s.workstation_id and w.device_user_id = v_uid);
  if v_uid is null or not (s.requested_by = v_uid or v_dev or private.ws_can_v1(s.organization_id, 'workstations.settings.manage')) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if s.status not in ('requested','active') then return; end if;
  update public.workstation_live_sessions set status = case when s.status = 'requested' then 'failed' else 'ended' end, ended_at = now(),
    end_reason = left(coalesce(nullif(btrim(p_reason), ''), 'ended'), 60) where id = s.id;
  v_secs := case when s.accepted_at is not null then extract(epoch from now() - s.accepted_at)::integer end;
  perform private.ws_event_v1(s.organization_id, s.workstation_id, 'screen.live_ended', v_uid,
    jsonb_build_object('session', s.id, 'reason', left(coalesce(p_reason, 'ended'), 60), 'seconds', v_secs, 'by_device', v_dev, 'connection', s.connection));
  perform realtime.send(jsonb_build_object('session', s.id), 'live_end', 'wsdev:' || s.workstation_id::text, true);
end;
$$;

-- Métricas da conexão (RTT, banda, caminho direto/TURN) enviadas pelo visualizador e pelo computador; também mantêm a sessão viva.
create or replace function public.workstation_live_report_v1(p_session_id uuid, p_stats jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; v_uid uuid := (select auth.uid()); v_dev boolean; clean jsonb;
begin
  select * into s from public.workstation_live_sessions where id = p_session_id;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  v_dev := exists (select 1 from public.workstations w where w.id = s.workstation_id and w.device_user_id = v_uid);
  if v_uid is null or not (s.requested_by = v_uid or v_dev) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  perform private.ws_live_sweep_v1(s.workstation_id);
  select * into s from public.workstation_live_sessions where id = p_session_id for update;
  if s.status not in ('requested','active') or s.expires_at <= now() then return jsonb_build_object('status', s.status); end if;
  if not v_dev and not private.ws_can_v1(s.organization_id, 'workstations.screens.live') then
    update public.workstation_live_sessions set status = 'ended', ended_at = now(), end_reason = 'permission_lost' where id = s.id;
    perform private.ws_event_v1(s.organization_id, s.workstation_id, 'screen.live_ended', v_uid, jsonb_build_object('session', s.id, 'reason', 'permission_lost'));
    perform realtime.send(jsonb_build_object('session', s.id), 'live_end', 'wsdev:' || s.workstation_id::text, true);
    return jsonb_build_object('status', 'ended');
  end if;
  if p_stats is not null and jsonb_typeof(p_stats) = 'object' and pg_column_size(p_stats) <= 2048
     and (s.last_report_at is null or s.last_report_at < now() - interval '4 seconds') then
    clean := jsonb_strip_nulls(jsonb_build_object(
      'path', case when p_stats->>'path' in ('direct','relay','unknown') then p_stats->>'path' end,
      'rtt_ms', private.ws_num_v1(p_stats->'rtt_ms', 60000), 'kbps', private.ws_num_v1(p_stats->'kbps', 100000),
      'fps', private.ws_num_v1(p_stats->'fps', 120), 'width', private.ws_num_v1(p_stats->'width', 7680),
      'ice_state', case when p_stats->>'ice_state' ~ '^[a-z-]{1,24}$' then p_stats->>'ice_state' end,
      'local_type', case when p_stats->>'local_type' in ('host','srflx','prflx','relay') then p_stats->>'local_type' end,
      'remote_type', case when p_stats->>'remote_type' in ('host','srflx','prflx','relay') then p_stats->>'remote_type' end,
      'failure', case when p_stats->>'failure' ~ '^[a-z0-9_ -]{1,60}$' then p_stats->>'failure' end,
      'cpu_pct', private.ws_num_v1(p_stats->'cpu_pct', 100), 'encoder', case when p_stats->>'encoder' ~ '^[A-Za-z0-9_ .-]{1,30}$' then p_stats->>'encoder' end,
      'by', case when v_dev then 'device' else 'viewer' end));
    update public.workstation_live_sessions set connection = connection || clean || jsonb_build_object('updated_at', now()), last_report_at = now() where id = s.id;
  end if;
  if not v_dev then update public.workstation_live_sessions set last_ping_at = now() where id = s.id and last_ping_at < now() - interval '4 seconds'; end if;
  return jsonb_build_object('status', s.status);
end;
$$;

-- O computador aceita uma sessão pedida: confirma de novo a política, o horário e a titularidade.
create or replace function public.workstation_live_accept_v1(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; w public.workstations%rowtype; pol jsonb; v_uid uuid := (select auth.uid()); v_by text; v_mon boolean;
begin
  select * into w from public.workstations where device_user_id = v_uid;
  if v_uid is null or not found or w.status <> 'active' then raise exception 'Acesso negado' using errcode = '42501'; end if;
  perform private.ws_live_sweep_v1(w.id);
  select * into s from public.workstation_live_sessions where id = p_session_id and workstation_id = w.id for update;
  if not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if s.status <> 'requested' or s.expires_at <= now() or s.requested_at < now() - interval '90 seconds' then return jsonb_build_object('ok', false, 'reason', 'not_pending'); end if;
  pol := private.ws_screen_policy_v1(w.organization_id);
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = w.organization_id;
  if not (v_mon and (pol->>'live_enabled')::boolean and (pol->>'scope' = 'all' or w.screen_live_allowed)
          and private.ws_in_schedule_v1(w.organization_id)
          and coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true)) then
    update public.workstation_live_sessions set status = 'failed', ended_at = now(), end_reason = 'policy_denied' where id = s.id;
    return jsonb_build_object('ok', false, 'reason', 'policy_denied');
  end if;
  update public.workstation_live_sessions set status = 'active', accepted_at = now(), last_ping_at = now() where id = s.id;
  select full_name into v_by from public.profiles where id = s.requested_by;
  perform private.ws_event_v1(w.organization_id, w.id, 'screen.live_started', null,
    jsonb_build_object('session', s.id, 'by', v_by, 'monitor', s.monitor_index, 'profile', s.profile));
  return jsonb_build_object('ok', true, 'topic', 'wslive:' || s.id::text, 'monitor', s.monitor_index, 'profile', s.profile, 'expires_at', s.expires_at,
    'viewer', v_by, 'notice', pol->'notice_text',
    'settings', jsonb_build_object('max_fps', pol->'live_max_fps', 'max_width', pol->'live_max_width', 'quality', pol->'live_quality', 'max_kbps', pol->'live_max_kbps'));
end;
$$;

-- Contexto para emitir credenciais ICE: só os participantes da sessão (visualizador autorizado ou o computador).
create or replace function public.workstation_live_ice_context_v1(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; v_uid uuid := (select auth.uid()); v_dev boolean; st public.workstation_stream_settings%rowtype;
begin
  select * into s from public.workstation_live_sessions where id = p_session_id;
  if not found or v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  v_dev := exists (select 1 from public.workstations w where w.id = s.workstation_id and w.device_user_id = v_uid and w.status = 'active');
  if not ((s.requested_by = v_uid and private.ws_can_v1(s.organization_id, 'workstations.screens.live')) or v_dev) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  perform private.ws_live_sweep_v1(s.workstation_id);
  select * into s from public.workstation_live_sessions where id = p_session_id;
  if s.status not in ('requested','active') or s.expires_at <= now() then raise exception 'Sessão encerrada.' using errcode = '22023'; end if;
  select * into st from public.workstation_stream_settings where organization_id = s.organization_id;
  return jsonb_build_object('organization_id', s.organization_id, 'session', s.id, 'expires_at', s.expires_at,
    'stun_urls', st.stun_urls, 'turn_urls', st.turn_urls, 'turn_enabled', coalesce(st.turn_enabled, false), 'ice_policy', coalesce(st.ice_policy, 'all'));
end;
$$;

-- Para o teste de conectividade da tela de configurações.
create or replace function public.workstation_stream_test_context_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare st public.workstation_stream_settings%rowtype;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.stream.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  select * into st from public.workstation_stream_settings where organization_id = p_organization_id;
  return jsonb_build_object('organization_id', p_organization_id, 'stun_urls', st.stun_urls, 'turn_urls', st.turn_urls,
    'turn_enabled', coalesce(st.turn_enabled, false), 'ice_policy', coalesce(st.ice_policy, 'all'));
end;
$$;

create or replace function public.workstation_live_sessions_v1(p_organization_id uuid, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.audit.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(x order by x.requested_at desc) from (
    select s.id, s.workstation_id, w.name as workstation_name, p.full_name as requested_by_name, s.status, s.monitor_index, s.profile,
           s.requested_at, s.accepted_at, s.ended_at, s.end_reason, s.connection
    from public.workstation_live_sessions s join public.workstations w on w.id = s.workstation_id
    left join public.profiles p on p.id = s.requested_by
    where s.organization_id = p_organization_id order by s.requested_at desc limit greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb);
end;
$$;

-- 9) Capturas periódicas -----------------------------------------------------------------------------------------------
-- Computador: reserva o lugar da captura (valida política, horário, intervalo e cota) antes de a função gravar o arquivo.
create or replace function public.workstation_capture_authorize_v1(p_taken_at timestamptz, p_monitor integer, p_width integer, p_height integer, p_bytes integer, p_sha256 text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  w public.workstations%rowtype; pol jsonb; v_uid uuid := (select auth.uid()); v_mon boolean; v_last timestamptz; v_id uuid := gen_random_uuid();
  v_used bigint; v_path text;
begin
  select * into w from public.workstations where device_user_id = v_uid;
  if v_uid is null or not found or w.status <> 'active' then raise exception 'Acesso negado' using errcode = '42501'; end if;
  pol := private.ws_screen_policy_v1(w.organization_id);
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = w.organization_id;
  if not (v_mon and (pol->>'capture_enabled')::boolean and (pol->>'scope' = 'all' or w.screen_capture_allowed)
          and coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true)) then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if not private.ws_in_schedule_v1(w.organization_id) then return jsonb_build_object('ok', false, 'reason', 'outside_schedule'); end if;
  if p_bytes is null or p_bytes not between 1000 and 700000 or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
     or p_monitor is null or p_monitor not between 0 and 7 or p_width not between 1 and 7680 or p_height not between 1 and 4320 then
    raise exception 'Captura inválida.' using errcode = '22023';
  end if;
  if p_taken_at is null or p_taken_at < now() - interval '10 minutes' or p_taken_at > now() + interval '2 minutes' then
    raise exception 'Horário da captura inválido.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active')
     or (coalesce(w.monitor_count, 0) > 0 and p_monitor >= w.monitor_count) then
    return jsonb_build_object('ok', false, 'reason', 'disabled');
  end if;
  if (select count(*) from public.workstation_captures where workstation_id = w.id and not uploaded and deleted_at is null and created_at > now() - interval '10 minutes') >= 2 then
    return jsonb_build_object('ok', false, 'reason', 'busy');
  end if;
  select max(created_at) into v_last from public.workstation_captures where workstation_id = w.id and monitor_index = p_monitor and deleted_at is null;
  if v_last is not null and v_last > now() - make_interval(secs => ((pol->>'capture_interval_seconds')::integer * 0.8)::integer) then
    return jsonb_build_object('ok', false, 'reason', 'too_soon');
  end if;
  select coalesce(sum(bytes), 0) into v_used from public.workstation_captures where organization_id = w.organization_id and deleted_at is null;
  if v_used + p_bytes > (pol->>'capture_storage_limit_mb')::bigint * 1048576 then
    return jsonb_build_object('ok', false, 'reason', 'storage_limit');
  end if;
  v_path := w.organization_id::text || '/' || w.id::text || '/' || to_char(p_taken_at at time zone 'UTC', 'YYYYMMDD') || '/' || v_id::text || '.jpg';
  insert into public.workstation_captures (id, organization_id, workstation_id, taken_at, monitor_index, width, height, bytes, storage_path, windows_user, sha256)
  values (v_id, w.organization_id, w.id, p_taken_at, p_monitor, p_width, p_height, p_bytes, v_path, w.windows_user, p_sha256);
  return jsonb_build_object('ok', true, 'capture_id', v_id, 'path', v_path, 'organization_id', w.organization_id, 'workstation_id', w.id);
end;
$$;

-- Serviço (Edge Function), depois de gravar o arquivo: confirma a captura reservada com exatamente o tamanho reservado.
create or replace function public.workstation_capture_commit_v1(p_capture_id uuid, p_workstation_id uuid, p_bytes integer)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.workstation_captures c set uploaded = true
  where c.id = p_capture_id and c.workstation_id = p_workstation_id and not c.uploaded and c.deleted_at is null
    and c.bytes = p_bytes and c.created_at > now() - interval '10 minutes';
  if not found then raise exception 'Captura não reservada.' using errcode = '42501'; end if;
end;
$$;

create or replace function public.workstation_captures_list_v1(
  p_organization_id uuid, p_workstation_id uuid default null, p_windows_user text default null,
  p_from timestamptz default null, p_to timestamptz default null, p_time_from time default null, p_time_to time default null,
  p_before timestamptz default null, p_limit integer default 48)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); pol jsonb; v_tz text; v_limit integer := greatest(1, least(coalesce(p_limit, 48), 120)); v_min timestamptz; r jsonb; v_more boolean;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.captures.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  pol := private.ws_screen_policy_v1(p_organization_id); v_tz := coalesce(pol->'schedule'->>'tz', 'America/Sao_Paulo');
  v_min := now() - make_interval(days => (pol->>'capture_retention_days')::integer);
  with q as (
    select c.id, c.workstation_id, w.name as workstation_name, c.taken_at, c.monitor_index, c.width, c.height, c.bytes, c.windows_user
    from public.workstation_captures c join public.workstations w on w.id = c.workstation_id
    where c.organization_id = p_organization_id and c.deleted_at is null and c.uploaded and c.taken_at >= v_min
      and (p_workstation_id is null or c.workstation_id = p_workstation_id)
      and (p_windows_user is null or c.windows_user ilike '%' || replace(replace(replace(left(p_windows_user, 60), '%', ''), '_', ''), chr(92), '') || '%')
      and (p_from is null or c.taken_at >= p_from) and (p_to is null or c.taken_at < p_to)
      and (p_time_from is null or (c.taken_at at time zone v_tz)::time >= p_time_from)
      and (p_time_to is null or (c.taken_at at time zone v_tz)::time < p_time_to)
      and (p_before is null or c.taken_at < p_before)
    order by c.taken_at desc limit v_limit + 1)
  select coalesce(jsonb_agg((to_jsonb(x) - 'rn') order by x.taken_at desc) filter (where x.rn <= v_limit), '[]'::jsonb), coalesce(bool_or(x.rn > v_limit), false)
  into r, v_more from (select q.*, row_number() over (order by q.taken_at desc) rn from q) x;
  if not exists (select 1 from public.workstation_events e where e.organization_id = p_organization_id and e.event_type = 'capture.listed'
                 and e.actor_user_id = v_uid and e.occurred_at > now() - interval '60 seconds') then
    perform private.ws_event_v1(p_organization_id,
      (select w.id from public.workstations w where w.id = p_workstation_id and w.organization_id = p_organization_id), 'capture.listed', v_uid,
      jsonb_build_object('workstation', p_workstation_id, 'user_filter', p_windows_user is not null, 'from', p_from, 'to', p_to));
  end if;
  return jsonb_build_object('items', r, 'has_more', v_more,
    'usage', (select jsonb_build_object('count', count(*), 'bytes', coalesce(sum(bytes), 0)) from public.workstation_captures where organization_id = p_organization_id and deleted_at is null and uploaded),
    'retention_days', pol->'capture_retention_days', 'storage_limit_mb', pol->'capture_storage_limit_mb');
end;
$$;

-- Autoriza (e audita) o acesso aos arquivos das capturas; a Edge Function assina as URLs temporárias.
create or replace function public.workstation_capture_access_v1(p_organization_id uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); r jsonb; v_min timestamptz;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.captures.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ids, 1), 0) not between 1 and 60 then raise exception 'Seleção inválida.' using errcode = '22023'; end if;
  v_min := now() - make_interval(days => (private.ws_screen_policy_v1(p_organization_id)->>'capture_retention_days')::integer);
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'path', c.storage_path)), '[]'::jsonb) into r
  from public.workstation_captures c where c.organization_id = p_organization_id and c.id = any(p_ids) and c.deleted_at is null and c.uploaded and c.taken_at >= v_min;
  if jsonb_array_length(r) > 0 then
    perform private.ws_event_v1(p_organization_id, null, 'capture.viewed', v_uid,
      jsonb_build_object('count', jsonb_array_length(r), 'ids', (select jsonb_agg(x->>'id') from jsonb_array_elements(r) x)));
  end if;
  return r;
end;
$$;

create or replace function public.workstation_captures_delete_v1(p_organization_id uuid, p_ids uuid[])
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); r jsonb;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.captures.delete') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ids, 1), 0) not between 1 and 200 then raise exception 'Seleção inválida.' using errcode = '22023'; end if;
  with d as (update public.workstation_captures set deleted_at = now(), deleted_by = v_uid
    where organization_id = p_organization_id and id = any(p_ids) and deleted_at is null returning id, storage_path)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'path', storage_path)), '[]'::jsonb) into r from d;
  if jsonb_array_length(r) > 0 then
    perform private.ws_event_v1(p_organization_id, null, 'capture.deleted', v_uid,
      jsonb_build_object('count', jsonb_array_length(r), 'ids', (select jsonb_agg(x->>'id') from jsonb_array_elements(r) x)));
  end if;
  return r;
end;
$$;

-- Serviço (Edge Function): arquivos a remover do Storage — vencidos, acima da cota, excluídos ou abandonados no envio.
create or replace function public.workstation_capture_expired_v1(p_organization_id uuid, p_limit integer default 100)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare pol jsonb := private.ws_screen_policy_v1(p_organization_id); v_over bigint; r jsonb;
begin
  update public.workstation_captures set deleted_at = now()
    where organization_id = p_organization_id and deleted_at is null
      and ((uploaded and taken_at < now() - make_interval(days => (pol->>'capture_retention_days')::integer))
        or (not uploaded and created_at < now() - interval '15 minutes'));
  select coalesce(sum(bytes), 0) - (pol->>'capture_storage_limit_mb')::bigint * 1048576 into v_over
    from public.workstation_captures where organization_id = p_organization_id and deleted_at is null;
  if v_over > 0 then
    update public.workstation_captures set deleted_at = now() where id in (
      select id from (select id, bytes, sum(bytes) over (order by taken_at) running from public.workstation_captures
                      where organization_id = p_organization_id and deleted_at is null) o where o.running - o.bytes < v_over);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'path', storage_path)), '[]'::jsonb) into r from (
    select id, storage_path from public.workstation_captures where organization_id = p_organization_id and deleted_at is not null
    order by deleted_at limit greatest(1, least(coalesce(p_limit, 100), 500))) x;
  return r;
end;
$$;

create or replace function public.workstation_capture_purged_v1(p_ids uuid[])
returns void language sql security definer set search_path = ''
as $$ delete from public.workstation_captures where id = any(p_ids) and deleted_at is not null $$;

-- 10) Manutenção --------------------------------------------------------------------------------------------------------
do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('private.ws_maintenance_v1()'::regprocedure) into definition;
  if position('workstation_live_sessions' in definition) = 0 then
    amended := replace(definition, 'delete from public.workstation_enrollment_codes where expires_at < now() - interval ''7 days'';',
      'delete from public.workstation_enrollment_codes where expires_at < now() - interval ''7 days'';
  update public.workstation_live_sessions set status = case when status = ''requested'' then ''expired'' else ''ended'' end, ended_at = now(), end_reason = ''maintenance''
    where status in (''requested'',''active'') and (expires_at < now() or last_ping_at < now() - interval ''10 minutes'');
  delete from public.workstation_live_sessions where requested_at < now() - interval ''365 days'';');
    if amended = definition then raise exception 'ws_maintenance_v1 mudou; revisar a migration'; end if;
    execute amended;
  end if;
end
$migration$;

-- 11) Realtime: só sinalização e controle, com autorização por tópico --------------------------------------------------
grant usage on schema realtime to workstation_device;
grant select, insert on realtime.messages to workstation_device;
drop policy if exists workstation_rt_read on realtime.messages;
drop policy if exists workstation_rt_write on realtime.messages;
create policy workstation_rt_read on realtime.messages for select to authenticated, workstation_device
  using (extension = 'broadcast' and public.workstation_realtime_allowed_v1(realtime.topic(), 'read'));
create policy workstation_rt_write on realtime.messages for insert to authenticated, workstation_device
  with check (extension = 'broadcast' and public.workstation_realtime_allowed_v1(realtime.topic(), 'write'));

-- 12) Privilégios ----------------------------------------------------------------------------------------------------------
revoke all on function private.ws_schedule_ok_v1(jsonb), private.ws_screen_policy_v1(uuid), private.ws_in_schedule_v1(uuid),
  private.ws_url_list_ok_v1(text[], text[]), private.ws_telemetry_v1(jsonb), private.ws_live_sweep_v1(uuid), private.ws_screen_sync_v1(uuid),
  private.ws_live_policy_ok_v1(uuid), private.ws_live_recheck_v1()
  from public, anon, authenticated, service_role;

revoke all on function public.workstation_realtime_allowed_v1(text, text) from public, anon;
grant execute on function public.workstation_realtime_allowed_v1(text, text) to authenticated, workstation_device;

do $grants$
declare f text;
begin
  -- CRM (usuários autenticados com permissão verificada dentro da função)
  foreach f in array array[
    'workstation_screen_policy_get_v1(uuid)', 'workstation_screen_policy_save_v1(uuid, jsonb)', 'workstation_screen_station_set_v1(uuid, boolean, boolean)',
    'workstation_stream_settings_save_v1(uuid, jsonb)', 'workstation_update_policy_save_v1(uuid, jsonb)', 'workstation_update_request_v1(uuid, uuid[])',
    'workstations_overview_v1(uuid)', 'workstation_screens_overview_v1(uuid)', 'workstations_enrollable_orgs_v1()', 'workstation_live_request_v1(uuid, integer, text)',
    'workstation_live_sessions_v1(uuid, integer)', 'workstation_stream_test_context_v1(uuid)',
    'workstation_captures_list_v1(uuid, uuid, text, timestamptz, timestamptz, time, time, timestamptz, integer)',
    'workstation_capture_access_v1(uuid, uuid[])', 'workstation_captures_delete_v1(uuid, uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, workstation_device', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  -- Visualizador e computador (a função identifica o papel)
  foreach f in array array['workstation_live_end_v1(uuid, text)', 'workstation_live_report_v1(uuid, jsonb)', 'workstation_live_ice_context_v1(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, workstation_device', f);
  end loop;
  -- Somente o computador
  foreach f in array array['workstation_live_accept_v1(uuid)', 'workstation_capture_authorize_v1(timestamptz, integer, integer, integer, integer, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to workstation_device', f);
  end loop;
  -- Somente serviço
  foreach f in array array['workstation_capture_expired_v1(uuid, integer)', 'workstation_capture_purged_v1(uuid[])', 'workstation_capture_commit_v1(uuid, uuid, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated, workstation_device', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end
$grants$;

commit;

-- Reversão (manual, apenas se necessário):
--   drop policy if exists workstation_rt_read on realtime.messages; drop policy if exists workstation_rt_write on realtime.messages;
--   drop function if exists public.workstations_enrollable_orgs_v1(), public.workstation_capture_purged_v1(uuid[]), public.workstation_capture_expired_v1(uuid, integer),
--     public.workstations_overview_v1(uuid), public.workstation_screens_overview_v1(uuid), public.workstation_live_request_v1(uuid, integer, text),
--     public.workstation_live_end_v1(uuid, text), public.workstation_live_report_v1(uuid, jsonb), public.workstation_live_accept_v1(uuid),
--     public.workstation_live_ice_context_v1(uuid), public.workstation_stream_test_context_v1(uuid), public.workstation_live_sessions_v1(uuid, integer),
--     public.workstation_captures_delete_v1(uuid, uuid[]), public.workstation_capture_access_v1(uuid, uuid[]),
--     public.workstation_captures_list_v1(uuid, uuid, text, timestamptz, timestamptz, time, time, timestamptz, integer),
--     public.workstation_capture_commit_v1(uuid, uuid, integer), public.workstation_capture_authorize_v1(timestamptz, integer, integer, integer, integer, text),
--     public.workstation_update_request_v1(uuid, uuid[]), public.workstation_update_policy_save_v1(uuid, jsonb),
--     public.workstation_stream_settings_save_v1(uuid, jsonb), public.workstation_screen_station_set_v1(uuid, boolean, boolean),
--     public.workstation_screen_policy_save_v1(uuid, jsonb), public.workstation_screen_policy_get_v1(uuid), public.workstation_realtime_allowed_v1(text, text),
--     private.ws_screen_sync_v1(uuid), private.ws_live_sweep_v1(uuid), private.ws_live_policy_ok_v1(uuid), private.ws_live_recheck_v1(), private.ws_telemetry_v1(jsonb), private.ws_url_list_ok_v1(text[], text[]),
--     private.ws_in_schedule_v1(uuid), private.ws_screen_policy_v1(uuid), private.ws_schedule_ok_v1(jsonb);
--   drop table if exists public.workstation_live_sessions, public.workstation_captures, public.workstation_update_policies,
--     public.workstation_stream_settings, public.workstation_screen_policies;
--   alter table public.workstations drop column if exists live_state, drop column if exists telemetry, drop column if exists monitor_count,
--     drop column if exists screen_live_allowed, drop column if exists screen_capture_allowed, drop column if exists update_requested_at;
--   (workstation_device_sync_v1 e ws_maintenance_v1: reaplicar as definições da migration 20261223190000.)
--   Bucket workstation-captures: esvaziar pela API do Storage antes de remover.
--   delete from public.permissions where key in ('workstations.screens.live','workstations.captures.view','workstations.captures.delete','workstations.stream.manage','workstations.updates.manage');
