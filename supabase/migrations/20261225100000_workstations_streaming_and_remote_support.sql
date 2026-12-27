-- Estações de trabalho: transmissão (15/30/60 quadros, resolução nativa, codec, qualidade), modo de aviso, suporte remoto
-- autorizado, capacidades do agente e revogação de códigos de vínculo.
-- Migration não destrutiva: colunas e tabelas novas com padrão seguro, limites ampliados (nunca reduzidos) e redefinição de funções.
-- Compatibilidade: o agente 0.1.x anterior continua lendo as chaves antigas (max_fps, max_width, quality, max_kbps), já limitadas ao
-- que ele entende; as novas vão em "v2". O suporte remoto só é oferecido a quem declara a capacidade 'remote'.
-- Reversão: ver o final do arquivo.
begin;

-- 1) Permissões (sem concessão automática) -----------------------------------------------------------------------
insert into public.permissions (key, label, description, module_name, sort_order) values
 ('workstations.remote.control','Controlar mouse e teclado no suporte remoto','Envia mouse e teclado em uma sessão de suporte autorizada pelo usuário do computador.','Estações de trabalho',5520),
 ('workstations.remote.clipboard','Compartilhar área de transferência no suporte','Envia e solicita texto da área de transferência, por ação explícita, durante o suporte.','Estações de trabalho',5521),
 ('workstations.remote.files_send','Enviar arquivos no suporte remoto','Envia arquivos para o computador durante o suporte autorizado.','Estações de trabalho',5522),
 ('workstations.remote.files_receive','Receber arquivos no suporte remoto','Pede um arquivo ao usuário do computador, que escolhe o que enviar.','Estações de trabalho',5523)
on conflict (key) do update set label = excluded.label, description = excluded.description, module_name = excluded.module_name, sort_order = excluded.sort_order;
update public.permissions set description = 'Assiste à tela das estações autorizadas, com o aviso no computador conforme o modo definido pela empresa.'
  where key = 'workstations.screens.live';

-- 2) Transmissão: novos campos e limites ampliados ---------------------------------------------------------------
alter table public.workstation_screen_policies
  add column if not exists live_codec text not null default 'auto' check (live_codec in ('auto','h264','vp8')),
  add column if not exists live_quality_preset text not null default 'normal' check (live_quality_preset in ('economy','normal','high','max')),
  add column if not exists live_hw_accel boolean not null default true,
  add column if not exists live_adaptive boolean not null default true,
  add column if not exists notice_mode text not null default 'full' check (notice_mode in ('full','discreet','off'));
alter table public.workstation_screen_policies drop constraint if exists workstation_screen_policies_live_max_fps_check;
alter table public.workstation_screen_policies add constraint workstation_screen_policies_live_max_fps_check check (live_max_fps between 1 and 60);
alter table public.workstation_screen_policies drop constraint if exists workstation_screen_policies_live_max_width_check;
alter table public.workstation_screen_policies add constraint workstation_screen_policies_live_max_width_check check (live_max_width = 0 or live_max_width between 480 and 7680);
alter table public.workstation_screen_policies drop constraint if exists workstation_screen_policies_live_max_kbps_check;
alter table public.workstation_screen_policies add constraint workstation_screen_policies_live_max_kbps_check check (live_max_kbps between 200 and 50000);
-- Padrões só para configurações novas; o que a empresa já salvou é preservado.
alter table public.workstation_screen_policies alter column live_max_fps set default 30;
alter table public.workstation_screen_policies alter column live_max_width set default 0;
alter table public.workstation_screen_policies alter column live_max_kbps set default 16000;

alter table public.workstation_live_sessions
  add column if not exists mode text not null default 'view' check (mode in ('view','support')),
  add column if not exists consent text check (consent is null or consent in ('granted','denied')),
  add column if not exists grants jsonb not null default '{}'::jsonb;
alter table public.workstation_live_sessions drop constraint if exists workstation_live_sessions_profile_check;
alter table public.workstation_live_sessions add constraint workstation_live_sessions_profile_check
  check (profile in ('thumb','normal','full','auto','economy','high','max'));

alter table public.workstations
  add column if not exists screen_remote_allowed boolean not null default false,
  add column if not exists capabilities text[] not null default '{}'::text[];

create table if not exists public.workstation_remote_policies (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default false,
  scope text not null default 'selected' check (scope in ('all','selected')),
  allow_input boolean not null default true,
  allow_clipboard boolean not null default false,
  allow_files_send boolean not null default false,
  allow_files_receive boolean not null default false,
  max_minutes integer not null default 30 check (max_minutes between 5 and 240),
  version integer not null default 1,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.workstation_remote_policies enable row level security;
revoke all on public.workstation_remote_policies from public, anon, authenticated;

-- 3) Leitura de políticas -----------------------------------------------------------------------------------------
create or replace function private.ws_screen_policy_v1(p_org uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'live_enabled', coalesce(s.live_enabled, false), 'capture_enabled', coalesce(s.capture_enabled, false),
    'scope', coalesce(s.scope, 'selected'), 'schedule_enabled', coalesce(s.schedule_enabled, true),
    'schedule', coalesce(s.schedule, '{"days":[1,2,3,4,5],"from":"08:00","to":"18:00","tz":"America/Sao_Paulo"}'::jsonb),
    'capture_interval_seconds', coalesce(s.capture_interval_seconds, 300), 'capture_max_width', coalesce(s.capture_max_width, 1280),
    'capture_quality', coalesce(s.capture_quality, 60), 'capture_retention_days', coalesce(s.capture_retention_days, 7),
    'capture_storage_limit_mb', coalesce(s.capture_storage_limit_mb, 1024), 'live_max_fps', coalesce(s.live_max_fps, 30),
    'live_max_width', coalesce(s.live_max_width, 0), 'live_quality', coalesce(s.live_quality, 55),
    'live_max_kbps', coalesce(s.live_max_kbps, 16000), 'live_max_sessions', coalesce(s.live_max_sessions, 5),
    'live_max_minutes', coalesce(s.live_max_minutes, 30), 'live_codec', coalesce(s.live_codec, 'auto'),
    'live_quality_preset', coalesce(s.live_quality_preset, 'normal'), 'live_hw_accel', coalesce(s.live_hw_accel, true),
    'live_adaptive', coalesce(s.live_adaptive, true), 'notice_mode', coalesce(s.notice_mode, 'full'),
    'notice_text', coalesce(s.notice_text, 'A tela deste computador está sendo compartilhada com a administração da empresa.'),
    'version', coalesce(s.version, 0))
  from (select 1) d left join public.workstation_screen_policies s on s.organization_id = p_org;
$$;

-- Configurações entregues ao computador e ao visualizador. As chaves antigas ficam dentro do que o agente anterior aceita.
create or replace function private.ws_live_settings_v1(p_pol jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'max_fps', least((p_pol->>'live_max_fps')::integer, 15),
    'max_width', case when (p_pol->>'live_max_width')::integer = 0 then 1920 else least((p_pol->>'live_max_width')::integer, 1920) end,
    'quality', (p_pol->>'live_quality')::integer,
    'max_kbps', least((p_pol->>'live_max_kbps')::integer, 6000),
    'v2', jsonb_build_object('fps', (p_pol->>'live_max_fps')::integer, 'width', (p_pol->>'live_max_width')::integer,
      'kbps', (p_pol->>'live_max_kbps')::integer, 'codec', p_pol->>'live_codec', 'preset', p_pol->>'live_quality_preset',
      'hw', (p_pol->>'live_hw_accel')::boolean, 'adaptive', (p_pol->>'live_adaptive')::boolean, 'notice_mode', p_pol->>'notice_mode'))
$$;

create or replace function private.ws_remote_policy_v1(p_org uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('enabled', coalesce(r.enabled, false), 'scope', coalesce(r.scope, 'selected'),
    'allow_input', coalesce(r.allow_input, true), 'allow_clipboard', coalesce(r.allow_clipboard, false),
    'allow_files_send', coalesce(r.allow_files_send, false), 'allow_files_receive', coalesce(r.allow_files_receive, false),
    'max_minutes', coalesce(r.max_minutes, 30), 'version', coalesce(r.version, 0))
  from (select 1) d left join public.workstation_remote_policies r on r.organization_id = p_org;
$$;

-- A empresa e a estação permitem suporte remoto neste computador?
create or replace function private.ws_remote_ok_v1(p_ws uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((select (pol->>'enabled')::boolean and (pol->>'scope' = 'all' or w.screen_remote_allowed)
    from public.workstations w cross join lateral (select private.ws_remote_policy_v1(w.organization_id) as pol) p
    where w.id = p_ws), false)
$$;

-- O que a empresa e a estação permitem agora, sem olhar quem está operando.
create or replace function private.ws_remote_policy_grants_v1(p_ws uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare w public.workstations%rowtype; pol jsonb; ok boolean;
begin
  select * into w from public.workstations where id = p_ws;
  pol := private.ws_remote_policy_v1(w.organization_id);
  ok := private.ws_remote_ok_v1(p_ws);
  return jsonb_build_object(
    'input', ok and (pol->>'allow_input')::boolean, 'clipboard', ok and (pol->>'allow_clipboard')::boolean,
    'files_send', ok and (pol->>'allow_files_send')::boolean, 'files_receive', ok and (pol->>'allow_files_receive')::boolean);
end;
$$;

-- O que a pessoa conectada (auth.uid) pode fazer neste computador: permissão dela E política da empresa E estação.
create or replace function private.ws_remote_grants_v1(p_ws uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_org uuid; pol jsonb;
begin
  select organization_id into v_org from public.workstations where id = p_ws;
  pol := private.ws_remote_policy_grants_v1(p_ws);
  return jsonb_build_object(
    'input', (pol->>'input')::boolean and private.ws_can_v1(v_org, 'workstations.remote.control'),
    'clipboard', (pol->>'clipboard')::boolean and private.ws_can_v1(v_org, 'workstations.remote.clipboard'),
    'files_send', (pol->>'files_send')::boolean and private.ws_can_v1(v_org, 'workstations.remote.files_send'),
    'files_receive', (pol->>'files_receive')::boolean and private.ws_can_v1(v_org, 'workstations.remote.files_receive'));
end;
$$;

-- Liberação de uma sessão só diminui: o que não foi pedido e consentido nunca aparece depois.
create or replace function private.ws_grants_and_v1(a jsonb, b jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_object_agg(k, coalesce((a->>k)::boolean, false) and coalesce((b->>k)::boolean, false))
  from unnest(array['input','clipboard','files_send','files_receive']) k
$$;

create or replace function private.ws_any_grant_v1(p jsonb)
returns boolean language sql immutable set search_path = ''
as $$ select coalesce((p->>'input')::boolean or (p->>'clipboard')::boolean or (p->>'files_send')::boolean or (p->>'files_receive')::boolean, false) $$;

-- 4) Encerramento automático: agora também por perda da política de suporte; no suporte o visualizador precisa se reportar. --
create or replace function private.ws_live_sweep_v1(p_ws uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare r record; v_ok boolean; v_remote boolean;
begin
  if not exists (select 1 from public.workstation_live_sessions where workstation_id = p_ws and status in ('requested','active')) then return; end if;
  v_ok := private.ws_live_policy_ok_v1(p_ws);
  v_remote := private.ws_remote_ok_v1(p_ws);
  for r in
    with u as (
      update public.workstation_live_sessions set status = case when status = 'requested' then 'expired' else 'ended' end, ended_at = now(),
        end_reason = case when expires_at <= now() then 'time_limit' when not v_ok then 'policy_changed'
                          when mode = 'support' and not v_remote then 'remote_disabled'
                          when status = 'requested' then 'not_accepted' else 'viewer_gone' end
      where workstation_id = p_ws and status in ('requested','active')
        and (not v_ok or (mode = 'support' and not v_remote) or expires_at <= now() or (status = 'requested' and requested_at < now() - interval '90 seconds')
             or (status = 'active' and last_ping_at < now() - case when mode = 'support' then interval '30 seconds' else interval '90 seconds' end))
      returning id, organization_id, end_reason)
    select * from u
  loop
    perform private.ws_event_v1(r.organization_id, p_ws, 'screen.live_ended', null, jsonb_build_object('session', r.id, 'reason', r.end_reason, 'by_system', true));
    perform realtime.send(jsonb_build_object('session', r.id), 'live_end', 'wsdev:' || p_ws::text, true);
  end loop;
end;
$$;

drop trigger if exists ws_live_recheck_stations on public.workstations;
create trigger ws_live_recheck_stations after update of status, screen_live_allowed, screen_remote_allowed on public.workstations
  for each row when (old.status is distinct from new.status or old.screen_live_allowed is distinct from new.screen_live_allowed
                     or old.screen_remote_allowed is distinct from new.screen_remote_allowed)
  execute function private.ws_live_recheck_v1();
drop trigger if exists ws_live_recheck_remote on public.workstation_remote_policies;
create trigger ws_live_recheck_remote after insert or update on public.workstation_remote_policies
  for each row execute function private.ws_live_recheck_v1();

-- 5) Salvar políticas ---------------------------------------------------------------------------------------------
create or replace function public.workstation_screen_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur jsonb; n jsonb; v_mon boolean;
  v_live boolean; v_cap boolean; v_sched jsonb; v_scope text; v_notice text; v_codec text; v_preset text; v_mode text; v_hw boolean; v_adaptive boolean;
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
  v_codec := coalesce(p_policy->>'live_codec', cur->>'live_codec');
  v_preset := coalesce(p_policy->>'live_quality_preset', cur->>'live_quality_preset');
  v_mode := coalesce(p_policy->>'notice_mode', cur->>'notice_mode');
  v_hw := coalesce((p_policy->>'live_hw_accel')::boolean, (cur->>'live_hw_accel')::boolean);
  v_adaptive := coalesce((p_policy->>'live_adaptive')::boolean, (cur->>'live_adaptive')::boolean);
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
  if v_codec not in ('auto','h264','vp8') then raise exception 'Codec inválido.' using errcode = '22023'; end if;
  if v_preset not in ('economy','normal','high','max') then raise exception 'Qualidade inválida.' using errcode = '22023'; end if;
  if v_mode not in ('full','discreet','off') then raise exception 'Modo de aviso inválido.' using errcode = '22023'; end if;
  if i_cap not between 60 and 3600 then raise exception 'O intervalo das capturas deve ficar entre 60 e 3600 segundos.' using errcode = '22023'; end if;
  if w_cap not between 640 and 1920 or (w_live <> 0 and w_live not between 480 and 7680) then raise exception 'Resolução fora dos limites.' using errcode = '22023'; end if;
  if q_cap not between 30 and 90 or q_live not between 30 and 85 then raise exception 'Qualidade fora dos limites.' using errcode = '22023'; end if;
  if ret not between 1 and 90 then raise exception 'A retenção das capturas deve ficar entre 1 e 90 dias.' using errcode = '22023'; end if;
  if lim not between 100 and 51200 then raise exception 'O limite de armazenamento deve ficar entre 100 MB e 50 GB.' using errcode = '22023'; end if;
  if fps not between 1 and 60 or kbps not between 200 and 50000 or sess not between 1 and 20 or mins not between 5 and 240 then
    raise exception 'Limites da transmissão fora da faixa permitida.' using errcode = '22023';
  end if;
  select coalesce(p.monitoring_enabled, false) into v_mon from (select 1) d left join public.workstation_policies p on p.organization_id = p_organization_id;
  if (v_live or v_cap) and not v_mon then
    raise exception 'Ative o monitoramento das estações antes de habilitar transmissão ou capturas de tela.' using errcode = '22023';
  end if;
  insert into public.workstation_screen_policies as s (organization_id, live_enabled, capture_enabled, scope, schedule_enabled, schedule,
    capture_interval_seconds, capture_max_width, capture_quality, capture_retention_days, capture_storage_limit_mb,
    live_max_fps, live_max_width, live_quality, live_max_kbps, live_max_sessions, live_max_minutes, notice_text, updated_by,
    live_codec, live_quality_preset, live_hw_accel, live_adaptive, notice_mode)
  values (p_organization_id, v_live, v_cap, v_scope, coalesce((p_policy->>'schedule_enabled')::boolean, (cur->>'schedule_enabled')::boolean), v_sched,
    i_cap, w_cap, q_cap, ret, lim, fps, w_live, q_live, kbps, sess, mins, v_notice, v_uid, v_codec, v_preset, v_hw, v_adaptive, v_mode)
  on conflict (organization_id) do update set live_enabled = excluded.live_enabled, capture_enabled = excluded.capture_enabled,
    scope = excluded.scope, schedule_enabled = excluded.schedule_enabled, schedule = excluded.schedule,
    capture_interval_seconds = excluded.capture_interval_seconds, capture_max_width = excluded.capture_max_width,
    capture_quality = excluded.capture_quality, capture_retention_days = excluded.capture_retention_days,
    capture_storage_limit_mb = excluded.capture_storage_limit_mb, live_max_fps = excluded.live_max_fps,
    live_max_width = excluded.live_max_width, live_quality = excluded.live_quality, live_max_kbps = excluded.live_max_kbps,
    live_max_sessions = excluded.live_max_sessions, live_max_minutes = excluded.live_max_minutes, notice_text = excluded.notice_text,
    live_codec = excluded.live_codec, live_quality_preset = excluded.live_quality_preset, live_hw_accel = excluded.live_hw_accel,
    live_adaptive = excluded.live_adaptive, notice_mode = excluded.notice_mode,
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

create or replace function public.workstation_remote_policy_get_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return private.ws_remote_policy_v1(p_organization_id);
end;
$$;

create or replace function public.workstation_remote_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); cur jsonb; n jsonb; v_scope text; v_max integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' then raise exception 'Política inválida.' using errcode = '22023'; end if;
  cur := private.ws_remote_policy_v1(p_organization_id);
  v_scope := coalesce(p_policy->>'scope', cur->>'scope');
  v_max := coalesce((p_policy->>'max_minutes')::integer, (cur->>'max_minutes')::integer);
  if v_scope not in ('all','selected') then raise exception 'Abrangência inválida.' using errcode = '22023'; end if;
  if v_max not between 5 and 240 then raise exception 'A duração do suporte deve ficar entre 5 e 240 minutos.' using errcode = '22023'; end if;
  insert into public.workstation_remote_policies as r (organization_id, enabled, scope, allow_input, allow_clipboard, allow_files_send, allow_files_receive, max_minutes, updated_by)
  values (p_organization_id, coalesce((p_policy->>'enabled')::boolean, (cur->>'enabled')::boolean), v_scope,
    coalesce((p_policy->>'allow_input')::boolean, (cur->>'allow_input')::boolean), coalesce((p_policy->>'allow_clipboard')::boolean, (cur->>'allow_clipboard')::boolean),
    coalesce((p_policy->>'allow_files_send')::boolean, (cur->>'allow_files_send')::boolean), coalesce((p_policy->>'allow_files_receive')::boolean, (cur->>'allow_files_receive')::boolean),
    v_max, v_uid)
  on conflict (organization_id) do update set enabled = excluded.enabled, scope = excluded.scope, allow_input = excluded.allow_input,
    allow_clipboard = excluded.allow_clipboard, allow_files_send = excluded.allow_files_send, allow_files_receive = excluded.allow_files_receive,
    max_minutes = excluded.max_minutes, updated_by = excluded.updated_by, updated_at = now(), version = r.version + 1;
  n := private.ws_remote_policy_v1(p_organization_id);
  perform private.ws_event_v1(p_organization_id, null, 'screen.remote_policy_updated', v_uid, jsonb_build_object('before', cur, 'after', n));
  return n;
end;
$$;

create or replace function public.workstation_remote_station_set_v1(p_workstation_id uuid, p_allowed boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or v_uid is null or not private.ws_can_v1(w.organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_allowed is null then raise exception 'Valor inválido.' using errcode = '22023'; end if;
  update public.workstations set screen_remote_allowed = p_allowed where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'screen.station_remote_updated', v_uid, jsonb_build_object('allowed', p_allowed));
end;
$$;

-- 6) Pedido de sessão (visualização ou suporte) ------------------------------------------------------------------
create or replace function private.ws_live_request_v1(p_workstation_id uuid, p_monitor integer, p_profile text, p_mode text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); w public.workstations%rowtype; pol jsonb; v_pol jsonb; v_hb integer; v_id uuid := gen_random_uuid();
  v_open integer; v_other record; v_exp timestamptz; v_name text; v_grants jsonb := '{}'::jsonb; v_minutes integer;
begin
  select * into w from public.workstations where id = p_workstation_id;
  if not found or v_uid is null or not private.ws_can_v1(w.organization_id, 'workstations.screens.live') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.status <> 'active' then raise exception 'Este computador foi desvinculado.' using errcode = '22023'; end if;
  if p_profile not in ('thumb','normal','full','auto','economy','high','max') then raise exception 'Perfil inválido.' using errcode = '22023'; end if;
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
  v_minutes := (pol->>'live_max_minutes')::integer;
  if p_mode = 'support' then
    if not private.ws_remote_ok_v1(w.id) then raise exception 'O suporte remoto não está liberado para esta estação.' using errcode = '22023'; end if;
    if not ('remote' = any(w.capabilities)) then raise exception 'Atualize o Union World deste computador para usar o suporte remoto.' using errcode = '22023'; end if;
    v_grants := private.ws_remote_grants_v1(w.id);
    if not private.ws_any_grant_v1(v_grants) then raise exception 'Você não tem permissão de suporte remoto.' using errcode = '42501'; end if;
    v_minutes := least(v_minutes, (private.ws_remote_policy_v1(w.organization_id)->>'max_minutes')::integer);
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
    perform private.ws_event_v1(w.organization_id, w.id, 'screen.live_ended', v_uid, jsonb_build_object('session', v_other.id, 'reason', 'replaced'));
    perform realtime.send(jsonb_build_object('session', v_other.id), 'live_end', 'wsdev:' || w.id::text, true);
  end if;
  select count(*) into v_open from public.workstation_live_sessions where organization_id = w.organization_id and status in ('requested','active') and expires_at > now();
  if v_open >= (pol->>'live_max_sessions')::integer then
    raise exception 'Limite de transmissões simultâneas da empresa atingido (%).', pol->>'live_max_sessions' using errcode = '22023';
  end if;
  v_exp := now() + make_interval(mins => v_minutes);
  insert into public.workstation_live_sessions (id, organization_id, workstation_id, requested_by, monitor_index, profile, expires_at, mode, grants)
  values (v_id, w.organization_id, w.id, v_uid, p_monitor, p_profile, v_exp, p_mode, v_grants);
  select full_name into v_name from public.profiles where id = v_uid;
  perform private.ws_event_v1(w.organization_id, w.id, case when p_mode = 'support' then 'screen.remote_requested' else 'screen.live_requested' end, v_uid,
    jsonb_build_object('session', v_id, 'monitor', p_monitor, 'profile', p_profile, 'by', v_name, 'grants', v_grants));
  perform realtime.send(jsonb_build_object('session', v_id), 'live_request', 'wsdev:' || w.id::text, true);
  return jsonb_build_object('session', v_id, 'topic', 'wslive:' || v_id::text, 'expires_at', v_exp, 'workstation', w.name,
    'mode', p_mode, 'grants', v_grants, 'settings', private.ws_live_settings_v1(pol));
end;
$$;

create or replace function public.workstation_live_request_v1(p_workstation_id uuid, p_monitor integer default 0, p_profile text default 'normal')
returns jsonb language sql security definer set search_path = ''
as $$ select private.ws_live_request_v1(p_workstation_id, p_monitor, p_profile, 'view') $$;

create or replace function public.workstation_remote_request_v1(p_workstation_id uuid, p_monitor integer default 0, p_profile text default 'auto')
returns jsonb language sql security definer set search_path = ''
as $$ select private.ws_live_request_v1(p_workstation_id, p_monitor, p_profile, 'support') $$;

create or replace function public.workstation_live_accept_v1(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; w public.workstations%rowtype; pol jsonb; v_uid uuid := (select auth.uid()); v_by text; v_mon boolean;
  v_settings jsonb;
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
          and coalesce((select a.enabled from public.workstation_agents a where a.workstation_id = w.id and a.agent_key = 'monitoring'), true))
     or (s.mode = 'support' and not private.ws_remote_ok_v1(w.id)) then
    update public.workstation_live_sessions set status = 'failed', ended_at = now(), end_reason = 'policy_denied' where id = s.id;
    return jsonb_build_object('ok', false, 'reason', 'policy_denied');
  end if;
  update public.workstation_live_sessions set status = 'active', accepted_at = now(), last_ping_at = now() where id = s.id;
  select full_name into v_by from public.profiles where id = s.requested_by;
  perform private.ws_event_v1(w.organization_id, w.id, 'screen.live_started', null,
    jsonb_build_object('session', s.id, 'by', v_by, 'monitor', s.monitor_index, 'profile', s.profile, 'mode', s.mode));
  -- Com alguém controlando o computador sempre há indicação na tela: o modo "desativado" vale só para visualização.
  v_settings := private.ws_live_settings_v1(pol);
  if s.mode = 'support' and pol->>'notice_mode' = 'off' then v_settings := jsonb_set(v_settings, '{v2,notice_mode}', '"discreet"'); end if;
  -- "grants" informa o que foi pedido; no suporte, nada é executado antes do consentimento do usuário do computador.
  return jsonb_build_object('ok', true, 'topic', 'wslive:' || s.id::text, 'monitor', s.monitor_index, 'profile', s.profile, 'expires_at', s.expires_at,
    'viewer', v_by, 'notice', pol->'notice_text', 'mode', s.mode, 'grants', s.grants, 'settings', v_settings);
end;
$$;

-- O usuário do computador aceita ou recusa o suporte remoto. Só o próprio computador da sessão grava a resposta.
create or replace function public.workstation_remote_consent_v1(p_session_id uuid, p_granted boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where device_user_id = v_uid and status = 'active';
  if v_uid is null or not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  perform private.ws_live_sweep_v1(w.id);
  select * into s from public.workstation_live_sessions where id = p_session_id and workstation_id = w.id for update;
  if not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if s.mode <> 'support' or s.status <> 'active' or s.expires_at <= now() or s.consent is not null or p_granted is null
     or not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then
    return jsonb_build_object('ok', false);
  end if;
  update public.workstation_live_sessions set consent = case when p_granted then 'granted' else 'denied' end,
    status = case when p_granted then status else 'ended' end, ended_at = case when p_granted then ended_at else now() end,
    end_reason = case when p_granted then end_reason else 'consent_denied' end
    where id = s.id;
  perform private.ws_event_v1(s.organization_id, s.workstation_id,
    case when p_granted then 'screen.remote_consent_granted' else 'screen.remote_consent_denied' end, null, jsonb_build_object('session', s.id));
  return jsonb_build_object('ok', true, 'grants', case when p_granted
    then private.ws_grants_and_v1(s.grants, private.ws_remote_policy_grants_v1(w.id)) else '{}'::jsonb end);
end;
$$;

-- Auditoria de transferências e área de transferência: só o tipo e o tamanho, nunca o conteúdo nem o nome do arquivo.
-- O computador registra ANTES de transferir e desiste se a resposta não for verdadeira: nada passa sem registro.
create or replace function public.workstation_remote_event_v1(p_session_id uuid, p_kind text, p_bytes bigint)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; w public.workstations%rowtype; v_uid uuid := (select auth.uid()); v_grant text; v_count integer;
begin
  select * into w from public.workstations where device_user_id = v_uid and status = 'active';
  if v_uid is null or not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  perform private.ws_live_sweep_v1(w.id);
  select * into s from public.workstation_live_sessions where id = p_session_id and workstation_id = w.id for update;
  if not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  v_grant := case p_kind when 'clipboard_sent' then 'clipboard' when 'clipboard_received' then 'clipboard'
                         when 'file_sent' then 'files_send' when 'file_received' then 'files_receive' end;
  if v_grant is null or s.mode <> 'support' or s.status <> 'active' or s.expires_at <= now() or s.consent is distinct from 'granted'
     or not coalesce((private.ws_grants_and_v1(s.grants, private.ws_remote_policy_grants_v1(w.id))->>v_grant)::boolean, false) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  select count(*) into v_count from public.workstation_events e where e.workstation_id = s.workstation_id and e.event_type = 'screen.remote_transfer'
    and e.detail->>'session' = s.id::text and (e.detail->>'kind' like 'file%') = (p_kind like 'file%');
  if v_count >= 200 then
    if not exists (select 1 from public.workstation_events e where e.workstation_id = s.workstation_id
        and e.event_type = 'screen.remote_transfer_limit' and e.detail->>'session' = s.id::text) then
      perform private.ws_event_v1(s.organization_id, s.workstation_id, 'screen.remote_transfer_limit', null, jsonb_build_object('session', s.id));
    end if;
    return false;
  end if;
  perform private.ws_event_v1(s.organization_id, s.workstation_id, 'screen.remote_transfer', null,
    jsonb_build_object('session', s.id, 'kind', p_kind, 'bytes', greatest(0, least(coalesce(p_bytes, 0), 1000000000))));
  return true;
end;
$$;

-- Métricas da conexão; no suporte, cada relatório do visualizador confirma de novo as permissões dele.
create or replace function public.workstation_live_report_v1(p_session_id uuid, p_stats jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; v_uid uuid := (select auth.uid()); v_dev boolean; clean jsonb; v_grants jsonb;
begin
  select * into s from public.workstation_live_sessions where id = p_session_id;
  if not found then return jsonb_build_object('status', 'unknown'); end if;
  v_dev := exists (select 1 from public.workstations w where w.id = s.workstation_id and w.device_user_id = v_uid);
  if v_uid is null or not (s.requested_by = v_uid or v_dev) then raise exception 'Acesso negado' using errcode = '42501'; end if;
  perform private.ws_live_sweep_v1(s.workstation_id);
  select * into s from public.workstation_live_sessions where id = p_session_id for update;
  if s.status not in ('requested','active') or s.expires_at <= now() then return jsonb_build_object('status', s.status, 'reason', s.end_reason); end if;
  if not v_dev then
    v_grants := case when s.mode = 'support' then private.ws_grants_and_v1(s.grants, private.ws_remote_grants_v1(s.workstation_id)) else '{}'::jsonb end;
    if not private.ws_can_v1(s.organization_id, 'workstations.screens.live') or (s.mode = 'support' and not private.ws_any_grant_v1(v_grants)) then
      update public.workstation_live_sessions set status = 'ended', ended_at = now(), end_reason = 'permission_lost' where id = s.id;
      perform private.ws_event_v1(s.organization_id, s.workstation_id, 'screen.live_ended', v_uid, jsonb_build_object('session', s.id, 'reason', 'permission_lost'));
      perform realtime.send(jsonb_build_object('session', s.id), 'live_end', 'wsdev:' || s.workstation_id::text, true);
      return jsonb_build_object('status', 'ended', 'reason', 'permission_lost');
    end if;
    if s.mode = 'support' then
      update public.workstation_live_sessions set grants = v_grants where id = s.id;
      s.grants := v_grants;
    end if;
  end if;
  if p_stats is not null and jsonb_typeof(p_stats) = 'object' and pg_column_size(p_stats) <= 2048
     and (s.last_report_at is null or s.last_report_at < now() - interval '4 seconds') then
    clean := jsonb_strip_nulls(jsonb_build_object(
      'path', case when p_stats->>'path' in ('direct','relay','unknown') then p_stats->>'path' end,
      'rtt_ms', private.ws_num_v1(p_stats->'rtt_ms', 60000), 'kbps', private.ws_num_v1(p_stats->'kbps', 100000),
      'fps', private.ws_num_v1(p_stats->'fps', 120), 'width', private.ws_num_v1(p_stats->'width', 7680), 'height', private.ws_num_v1(p_stats->'height', 4320),
      'target_fps', private.ws_num_v1(p_stats->'target_fps', 120), 'encode_ms', private.ws_num_v1(p_stats->'encode_ms', 10000),
      'capture_ms', private.ws_num_v1(p_stats->'capture_ms', 10000),
      'ice_state', case when p_stats->>'ice_state' ~ '^[a-z-]{1,24}$' then p_stats->>'ice_state' end,
      'local_type', case when p_stats->>'local_type' in ('host','srflx','prflx','relay') then p_stats->>'local_type' end,
      'remote_type', case when p_stats->>'remote_type' in ('host','srflx','prflx','relay') then p_stats->>'remote_type' end,
      'failure', case when p_stats->>'failure' ~ '^[a-z0-9_ -]{1,60}$' then p_stats->>'failure' end,
      'cpu_pct', private.ws_num_v1(p_stats->'cpu_pct', 100), 'encoder', case when p_stats->>'encoder' ~ '^[A-Za-z0-9_ .-]{1,30}$' then p_stats->>'encoder' end,
      -- Só o visualizador informa o que de fato chegou e foi decodificado; é isso que o painel chama de "ao vivo".
      'viewer_fps', case when not v_dev then private.ws_num_v1(p_stats->'fps', 120) end,
      'by', case when v_dev then 'device' else 'viewer' end));
    update public.workstation_live_sessions set connection = connection || clean || jsonb_build_object('updated_at', now()), last_report_at = now() where id = s.id;
  end if;
  if not v_dev then update public.workstation_live_sessions set last_ping_at = now() where id = s.id and last_ping_at < now() - interval '4 seconds'; end if;
  -- O computador recebe só o que foi consentido, que a política ainda permite e com o operador presente (a permissão dele
  -- é reconferida a cada relatório do visualizador: sem relatório recente, nada é liberado).
  if v_dev and s.mode = 'support' then
    s.grants := case when s.consent = 'granted' and s.last_ping_at > now() - interval '15 seconds'
      then private.ws_grants_and_v1(s.grants, private.ws_remote_policy_grants_v1(s.workstation_id)) else '{}'::jsonb end;
  end if;
  return jsonb_build_object('status', s.status, 'mode', s.mode, 'consent', s.consent, 'grants', s.grants);
end;
$$;

-- 7) Sincronização do computador: configurações novas em "v2" e capacidades declaradas ---------------------------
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
    'live', jsonb_build_object('enabled', v_live, 'pending', case when v_live then v_pending else '[]'::jsonb end) || private.ws_live_settings_v1(pol),
    'capture', jsonb_build_object('enabled', v_cap, 'interval_seconds', pol->'capture_interval_seconds',
       'max_width', pol->'capture_max_width', 'quality', pol->'capture_quality'),
    'notice', pol->'notice_text',
    'update', jsonb_build_object(
       'auto', coalesce(v_up.mode, 'automatic') = 'automatic', 'mode', coalesce(v_up.mode, 'automatic'),
       'channel', coalesce(v_up.channel, 'stable'), 'pinned_version', v_up.pinned_version,
       'paused_versions', to_jsonb(coalesce(v_up.paused_versions, '{}'::text[])), 'rollout_percent', coalesce(v_up.rollout_percent, 100),
       'window', private.ws_update_window_v1(w.organization_id),
       'requested', w.update_requested_at is not null, 'check_requested', w.update_check_requested_at is not null));
end;
$$;

create or replace function private.ws_capabilities_v1(p jsonb)
returns text[] language sql immutable set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'array' then null else
    coalesce((select array_agg(distinct v) from jsonb_array_elements_text(p) v where v in ('h264','h264_hw','remote','notices','fps60')), '{}'::text[]) end
$$;

create or replace function private.ws_telemetry_v1(p jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select case when p is null or jsonb_typeof(p) <> 'object' then null else jsonb_strip_nulls(jsonb_build_object(
    'cpu_pct', private.ws_num_v1(p->'cpu_pct', 100), 'agent_cpu_pct', private.ws_num_v1(p->'agent_cpu_pct', 100),
    'ram_mb', private.ws_num_v1(p->'ram_mb', 1000000),
    'net_kbps', private.ws_num_v1(p->'net_kbps', 1000000), 'queue', private.ws_num_v1(p->'queue', 100000))) end
$$;

do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.workstation_device_sync_v1(jsonb)'::regprocedure) into definition;
  if position('ws_capabilities_v1' in definition) = 0 then
    amended := replace(definition, 'update_status_at = case when private.ws_update_status_v1(p_payload->''update'') is not null then now() else update_status_at end,',
      'update_status_at = case when private.ws_update_status_v1(p_payload->''update'') is not null then now() else update_status_at end,
    capabilities = coalesce(private.ws_capabilities_v1(p_payload->''capabilities''), ''{}''::text[]),');
    if amended = definition then raise exception 'workstation_device_sync_v1 mudou (capacidades); revisar a migration'; end if;
    execute amended;
  end if;
end
$migration$;

-- 8) Leituras do CRM ----------------------------------------------------------------------------------------------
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
        and e.event_type = 'device.update_failed' and e.occurred_at > now() - interval '1 day'),
    'offline_over_24h', count(*) filter (where last_seen_at is null or last_seen_at < now() - interval '1 day'),
    'active_sessions', (select count(*) from public.workstation_live_sessions x where x.organization_id = p_organization_id and x.status in ('requested','active') and x.expires_at > now()),
    'stations', coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'agent_version', agent_version, 'online', online, 'last_seen_at', last_seen_at,
      'state', case when online then live_state end, 'telemetry', case when online then telemetry else '{}'::jsonb end,
      'monitors', monitor_count, 'update_requested', update_requested_at is not null,
      'live_allowed', screen_live_allowed, 'capture_allowed', screen_capture_allowed, 'remote_allowed', screen_remote_allowed,
      'capabilities', to_jsonb(capabilities),
      'streaming', exists (select 1 from public.workstation_live_sessions x where x.workstation_id = s.id and x.status = 'active' and x.expires_at > now())
    ) order by name), '[]'::jsonb))
  into r from s;
  return r;
end;
$$;

create or replace function public.workstation_screens_overview_v1(p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_hb integer; v_pol jsonb; v_screen jsonb; v_in boolean; v_mon boolean; v_remote jsonb;
begin
  if (select auth.uid()) is null or not (private.ws_can_v1(p_organization_id, 'workstations.screens.live') or private.ws_can_v1(p_organization_id, 'workstations.captures.view')) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_pol := private.ws_policy_v1(p_organization_id); v_hb := (v_pol->>'heartbeat_seconds')::integer; v_mon := (v_pol->>'monitoring_enabled')::boolean;
  v_screen := private.ws_screen_policy_v1(p_organization_id); v_in := private.ws_in_schedule_v1(p_organization_id);
  v_remote := private.ws_remote_policy_v1(p_organization_id);
  return jsonb_build_object('monitoring_enabled', v_mon, 'live_enabled', (v_screen->>'live_enabled')::boolean,
    'capture_enabled', (v_screen->>'capture_enabled')::boolean, 'in_schedule', v_in, 'schedule', v_screen->'schedule',
    'remote_enabled', (v_remote->>'enabled')::boolean,
    'stations', coalesce((select jsonb_agg(jsonb_build_object(
      'id', w.id, 'name', w.name, 'hostname', w.hostname, 'windows_user', case when private.ws_can_v1(p_organization_id, 'workstations.monitoring.view') then w.windows_user end, 'monitors', w.monitor_count,
      'online', w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30), 'last_seen_at', w.last_seen_at, 'state', w.live_state,
      'live_allowed', (v_screen->>'scope') = 'all' or w.screen_live_allowed, 'capture_allowed', (v_screen->>'scope') = 'all' or w.screen_capture_allowed,
      'remote_allowed', private.ws_remote_ok_v1(w.id) and 'remote' = any(w.capabilities),
      'latest_capture', (select jsonb_build_object('id', c.id, 'taken_at', c.taken_at, 'monitor', c.monitor_index, 'width', c.width, 'height', c.height)
          from public.workstation_captures c where c.workstation_id = w.id and c.deleted_at is null and c.uploaded
            and c.taken_at > now() - make_interval(days => (v_screen->>'capture_retention_days')::integer) order by c.taken_at desc limit 1),
      'session', (select jsonb_build_object('id', s.id, 'status', s.status, 'mine', s.requested_by = (select auth.uid()), 'by', p.full_name,
            'mode', s.mode, 'consent', s.consent,
            'receiving', s.status = 'active' and s.last_ping_at > now() - interval '15 seconds' and coalesce((s.connection->>'viewer_fps')::numeric, 0) > 0)
          from public.workstation_live_sessions s left join public.profiles p on p.id = s.requested_by
          where s.workstation_id = w.id and s.status in ('requested','active') and s.expires_at > now() order by s.requested_at desc limit 1)
    ) order by w.name) from public.workstations w where w.organization_id = p_organization_id and w.status = 'active'), '[]'::jsonb));
end;
$$;

-- 9) Códigos de vínculo pendentes ---------------------------------------------------------------------------------
create or replace function public.workstations_pending_codes_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label, 'created_at', c.created_at, 'expires_at', c.expires_at,
      'created_by_name', p.full_name) order by c.created_at desc)
    from public.workstation_enrollment_codes c left join public.profiles p on p.id = c.created_by
    where c.organization_id = p_organization_id and c.used_at is null and c.expires_at > now()), '[]'::jsonb);
end;
$$;

create or replace function public.workstations_revoke_code_v1(p_code_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare c public.workstation_enrollment_codes%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into c from public.workstation_enrollment_codes where id = p_code_id for update;
  if not found or v_uid is null or not private.ws_can_v1(c.organization_id, 'workstations.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if c.used_at is not null or c.expires_at <= now() then return; end if;
  update public.workstation_enrollment_codes set expires_at = now(), reserved_at = null, reservation = null where id = c.id;
  perform private.ws_event_v1(c.organization_id, null, 'workstation.code_revoked', v_uid, jsonb_build_object('label', c.label));
end;
$$;

-- 10) Privilégios ---------------------------------------------------------------------------------------------------
revoke all on function private.ws_live_settings_v1(jsonb), private.ws_remote_policy_v1(uuid), private.ws_remote_ok_v1(uuid),
  private.ws_remote_grants_v1(uuid), private.ws_remote_policy_grants_v1(uuid), private.ws_grants_and_v1(jsonb, jsonb),
  private.ws_any_grant_v1(jsonb), private.ws_live_request_v1(uuid, integer, text, text),
  private.ws_capabilities_v1(jsonb)
  from public, anon, authenticated, service_role;

do $grants$
declare f text;
begin
  foreach f in array array['workstation_remote_policy_get_v1(uuid)', 'workstation_remote_policy_save_v1(uuid, jsonb)',
    'workstation_remote_station_set_v1(uuid, boolean)', 'workstation_remote_request_v1(uuid, integer, text)',
    'workstation_live_request_v1(uuid, integer, text)', 'workstations_pending_codes_v1(uuid)', 'workstations_revoke_code_v1(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, workstation_device', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['workstation_remote_consent_v1(uuid, boolean)', 'workstation_remote_event_v1(uuid, text, bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to workstation_device', f);
  end loop;
end
$grants$;

commit;

-- Reversão (manual, apenas se necessário), NESTA ORDEM, porque o Postgres não registra o uso de uma função dentro de outra:
--   1. encerrar as sessões com mode = 'support';
--   2. restaurar workstation_device_sync_v1 sem a linha "capabilities" (se ws_capabilities_v1 for removida antes, TODA
--      sincronização passa a falhar) e reaplicar as definições das migrations 20261224100000 a 20261224130000 para ws_screen_policy_v1,
--      ws_screen_sync_v1, ws_live_sweep_v1, ws_telemetry_v1, workstation_screen_policy_save_v1,
--      workstation_live_request_v1/accept_v1/report_v1, workstations_overview_v1 e workstation_screens_overview_v1;
--   3. remover o gatilho ws_live_recheck_remote e recriar ws_live_recheck_stations sem screen_remote_allowed;
--   4. só então remover as funções novas. As colunas e a tabela workstation_remote_policies podem permanecer sem efeito.
-- Os limites ampliados só podem voltar depois de ajustar valores salvos acima dos antigos (live_max_fps > 15,
-- live_max_width 0 ou > 1920, live_max_kbps > 6000).
