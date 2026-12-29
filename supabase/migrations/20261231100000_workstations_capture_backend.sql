-- Estações de trabalho: mecanismo de captura da tela escolhido pela empresa (automático, Windows Graphics Capture, DXGI ou GDI)
-- e registro do mecanismo efetivamente usado em cada transmissão.
-- Migration não destrutiva: uma coluna com padrão 'auto' e redefinição de funções. Agentes anteriores ignoram a chave nova
-- (settings.v2.capture) e continuam como antes.
-- Reversão: restaurar as funções de 20261225100000 (a coluna pode ficar).
begin;

alter table public.workstation_screen_policies
  add column if not exists live_capture_backend text not null default 'auto' check (live_capture_backend in ('auto','wgc','dxgi','gdi'));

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
    'live_capture_backend', coalesce(s.live_capture_backend, 'auto'),
    'notice_text', coalesce(s.notice_text, 'A tela deste computador está sendo compartilhada com a administração da empresa.'),
    'version', coalesce(s.version, 0))
  from (select 1) d left join public.workstation_screen_policies s on s.organization_id = p_org;
$$;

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
      'hw', (p_pol->>'live_hw_accel')::boolean, 'adaptive', (p_pol->>'live_adaptive')::boolean, 'notice_mode', p_pol->>'notice_mode',
      'capture', p_pol->>'live_capture_backend'))
$$;

create or replace function public.workstation_screen_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur jsonb; n jsonb; v_mon boolean;
  v_live boolean; v_cap boolean; v_sched jsonb; v_scope text; v_notice text; v_codec text; v_preset text; v_mode text; v_capture text; v_hw boolean; v_adaptive boolean;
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
  v_capture := coalesce(p_policy->>'live_capture_backend', cur->>'live_capture_backend');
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
  if v_capture not in ('auto','wgc','dxgi','gdi') then raise exception 'Mecanismo de captura inválido.' using errcode = '22023'; end if;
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
    live_codec, live_quality_preset, live_hw_accel, live_adaptive, notice_mode, live_capture_backend)
  values (p_organization_id, v_live, v_cap, v_scope, coalesce((p_policy->>'schedule_enabled')::boolean, (cur->>'schedule_enabled')::boolean), v_sched,
    i_cap, w_cap, q_cap, ret, lim, fps, w_live, q_live, kbps, sess, mins, v_notice, v_uid, v_codec, v_preset, v_hw, v_adaptive, v_mode, v_capture)
  on conflict (organization_id) do update set live_enabled = excluded.live_enabled, capture_enabled = excluded.capture_enabled,
    scope = excluded.scope, schedule_enabled = excluded.schedule_enabled, schedule = excluded.schedule,
    capture_interval_seconds = excluded.capture_interval_seconds, capture_max_width = excluded.capture_max_width,
    capture_quality = excluded.capture_quality, capture_retention_days = excluded.capture_retention_days,
    capture_storage_limit_mb = excluded.capture_storage_limit_mb, live_max_fps = excluded.live_max_fps,
    live_max_width = excluded.live_max_width, live_quality = excluded.live_quality, live_max_kbps = excluded.live_max_kbps,
    live_max_sessions = excluded.live_max_sessions, live_max_minutes = excluded.live_max_minutes, notice_text = excluded.notice_text,
    live_codec = excluded.live_codec, live_quality_preset = excluded.live_quality_preset, live_hw_accel = excluded.live_hw_accel,
    live_adaptive = excluded.live_adaptive, notice_mode = excluded.notice_mode, live_capture_backend = excluded.live_capture_backend,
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

-- Métricas da conexão: passa a guardar o mecanismo informado pelo computador (só valores conhecidos).
do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.workstation_live_report_v1(uuid,jsonb)'::regprocedure) into definition;
  if position('''capture'', case' in definition) = 0 then
    amended := replace(definition, '''capture_ms'', private.ws_num_v1(p_stats->''capture_ms'', 10000),',
      '''capture_ms'', private.ws_num_v1(p_stats->''capture_ms'', 10000),
      ''capture'', case when p_stats->>''capture'' in (''wgc'',''dxgi'',''gdi'') then p_stats->>''capture'' end,');
    if amended = definition then raise exception 'workstation_live_report_v1 mudou; revisar a migration'; end if;
    execute amended;
  end if;
end
$migration$;

commit;
