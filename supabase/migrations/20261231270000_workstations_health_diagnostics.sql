-- Estações de trabalho: saúde dos serviços do agente, histórico de quedas e recuperações, diagnóstico pelo CRM e prévia por computador.
-- Só acrescenta. Agentes anteriores não chamam as funções novas e continuam iguais (sem saúde informada, não aparecem como falha).

begin;

alter table public.workstations
  add column if not exists health jsonb,
  add column if not exists health_at timestamptz,
  add column if not exists update_pilot boolean not null default false,
  add column if not exists log_requested_at timestamptz,
  add column if not exists log_requested_by uuid,
  add column if not exists probe_at timestamptz;

-- Último registro técnico pedido pelo CRM (um por computador, sem leitura direta).
create table if not exists public.workstation_diagnostics (
  workstation_id uuid primary key references public.workstations(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  lines jsonb not null default '[]'::jsonb,
  requested_by uuid,
  collected_at timestamptz not null default now()
);
alter table public.workstation_diagnostics enable row level security;
revoke all on table public.workstation_diagnostics from public, anon, authenticated, workstation_device;

-- Defesa adicional: o agente já remove dados sensíveis antes de enviar.
create or replace function private.ws_redact_v1(p text)
returns text language sql immutable set search_path = ''
as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              regexp_replace(coalesce(p, ''), '[[:cntrl:]]+', ' ', 'g'),
              'eyJ[A-Za-z0-9_-]{8,}(\.[A-Za-z0-9_-]+){0,2}', '[token]', 'g'),
            '((password|senha|secret|token|refresh_token|access_token|authorization|credential|apikey)["'']?[ ]*[:=][ ]*["'']?(bearer[ ]+)?)[^ "'',;&]+', '\1[oculto]', 'gi'),
          '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[e-mail]', 'g'),
        '([A-Za-z]:[\\/]+Users[\\/]+)[^\\/"'']+', '\1[usuario]', 'gi'),
      '[A-Za-z0-9_+=]{40,}', '[token]', 'g'),
    300)
$$;

-- Aceita apenas os serviços e estados conhecidos.
create or replace function private.ws_health_services_v1(p jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare k text; v jsonb; r jsonb := '{}'::jsonb; v_since timestamptz;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return r; end if;
  foreach k in array array['control','print','capture','upload'] loop
    v := p -> k;
    continue when v is null or jsonb_typeof(v) <> 'object' or coalesce(v->>'s', '') not in ('ok','down','off');
    begin v_since := (v->>'since')::timestamptz; exception when others then v_since := null; end;
    if v_since not between now() - interval '30 days' and now() + interval '5 minutes' then v_since := null; end if;
    r := r || jsonb_build_object(k, jsonb_strip_nulls(jsonb_build_object(
      's', v->>'s',
      'r', case when v->>'r' ~ '^[a-z_]{1,40}$' then v->>'r' end,
      'd', nullif(left(private.ws_redact_v1(v->>'d'), 160), ''),
      'since', v_since)));
  end loop;
  return r;
end $$;

-- Chamada do computador, depois do sincronismo: estado dos serviços, quedas e recuperações guardadas e verificação do canal de aviso.
create or replace function public.workstation_device_health_v1(p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); w public.workstations%rowtype; ev jsonb; n integer := 0; v_at timestamptz; v_service text;
  v_type text; v_seconds integer; v_probe boolean := false; v_room integer;
  v_services text[] := array['server','control','print','capture','upload'];
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into w from public.workstations where device_user_id = v_uid for update;
  if not found then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if w.status <> 'active' or not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then
    return jsonb_build_object('status', 'revoked');
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) > 16384 then
    raise exception 'Carga inválida.' using errcode = '22023';
  end if;

  if jsonb_typeof(p_payload->'services') = 'object' then
    -- Sem mudança, regrava no máximo a cada 30 segundos.
    update public.workstations set health = jsonb_build_object('services', private.ws_health_services_v1(p_payload->'services')), health_at = now()
      where id = w.id and (health_at is null or health_at < now() - interval '30 seconds'
        or health is distinct from jsonb_build_object('services', private.ws_health_services_v1(p_payload->'services')));
  end if;

  if jsonb_typeof(p_payload->'events') = 'array' then
    select 200 - count(*) into v_room from public.workstation_events
      where workstation_id = w.id and event_type in ('device.connection_lost','device.connection_restored') and created_at > now() - interval '1 day';
    for ev in select * from jsonb_array_elements(p_payload->'events') loop
      n := n + 1; exit when n > 30 or v_room <= 0;
      v_service := ev->>'service';
      v_type := case ev->>'type' when 'lost' then 'device.connection_lost' when 'restored' then 'device.connection_restored' end;
      continue when v_type is null or v_service is null or not v_service = any(v_services);
      begin v_at := (ev->>'at')::timestamptz; exception when others then continue; end;
      continue when v_at is null or v_at < now() - interval '7 days' or v_at > now() + interval '5 minutes';
      -- Dois serviços que caem no mesmo instante não podem colidir no índice de eventos do dispositivo.
      v_at := v_at + array_position(v_services, v_service) * interval '1 microsecond';
      begin v_seconds := least(greatest((ev->>'seconds')::numeric, 0), 2592000)::integer; exception when others then v_seconds := null; end;
      insert into public.workstation_events (organization_id, workstation_id, event_type, detail, occurred_at)
      values (w.organization_id, w.id, v_type, jsonb_strip_nulls(jsonb_build_object(
        'service', v_service, 'reason', case when ev->>'reason' ~ '^[a-z_]{1,40}$' then ev->>'reason' end, 'seconds', v_seconds)), v_at)
      on conflict do nothing;
      v_room := v_room - 1;
    end loop;
  end if;

  -- Verificação de ponta a ponta do aviso do banco ao computador: o canal pode parecer aberto e não entregar nada.
  -- No máximo um a cada 30 segundos por computador.
  if p_payload->>'probe' ~ '^[0-9a-f]{32}$' and (w.probe_at is null or w.probe_at < now() - interval '30 seconds') then
    begin
      perform realtime.send(jsonb_build_object('nonce', p_payload->>'probe'), 'probe', 'wsdev:' || w.id::text, true);
      update public.workstations set probe_at = now() where id = w.id;
      v_probe := true;
    exception when others then v_probe := false;
    end;
  end if;

  delete from public.workstation_diagnostics where workstation_id = w.id and collected_at < now() - interval '7 days';

  return jsonb_build_object('status', 'active', 'probe_sent', v_probe,
    'log_requested', w.log_requested_at is not null and w.log_requested_at > now() - interval '1 day');
end $$;

-- Só aceita o registro quando o CRM pediu.
create or replace function public.workstation_device_log_v1(p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); w public.workstations%rowtype; v_lines jsonb;
begin
  if v_uid is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into w from public.workstations where device_user_id = v_uid for update;
  if not found or w.status <> 'active' or not exists (select 1 from public.organizations o where o.id = w.organization_id and o.status = 'active') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.log_requested_at is null or w.log_requested_at < now() - interval '1 day' then return jsonb_build_object('ok', false); end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or pg_column_size(p_lines) > 131072 then
    raise exception 'Carga inválida.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(private.ws_redact_v1(t.line) order by t.i), '[]'::jsonb) into v_lines
    from (select line, i from jsonb_array_elements_text(p_lines) with ordinality as e(line, i) order by i desc limit 200) t;
  insert into public.workstation_diagnostics (workstation_id, organization_id, lines, requested_by, collected_at)
  values (w.id, w.organization_id, v_lines, w.log_requested_by, now())
  on conflict (workstation_id) do update set lines = excluded.lines, requested_by = excluded.requested_by, collected_at = now();
  update public.workstations set log_requested_at = null, log_requested_by = null where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'diagnostic.log_received', null, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;

-- Saúde resumida para as telas. "degraded": o computador está no ar, mas um serviço essencial não.
create or replace function public.workstation_health_overview_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare r jsonb; v_admin boolean;
begin
  if (select auth.uid()) is null or not (private.ws_can_v1(p_organization_id, 'workstations.view')
      or private.ws_can_v1(p_organization_id, 'workstations.screens.live') or private.ws_can_v1(p_organization_id, 'workstations.captures.view')) then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  -- O texto da falha pode citar o computador: fica para quem administra; os demais veem o serviço e o motivo.
  v_admin := private.ws_can_v1(p_organization_id, 'workstations.settings.manage');
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id, 'at', w.health_at, 'pilot', w.update_pilot,
    'status', case
      when w.health_at is null or w.health_at < now() - interval '15 minutes' then 'unknown'
      when d.down = '[]'::jsonb then 'ok' else 'degraded' end,
    'down', case when w.health_at >= now() - interval '15 minutes' then d.down else '[]'::jsonb end)), '[]'::jsonb)
  into r
  from public.workstations w
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('service', e.key, 'reason', e.value->>'r', 'detail', case when v_admin then e.value->>'d' end, 'since', e.value->>'since')) order by e.key), '[]'::jsonb) as down
    from jsonb_each(coalesce(w.health->'services', '{}'::jsonb)) e where e.value->>'s' = 'down') d
  where w.organization_id = p_organization_id and w.status = 'active';
  return jsonb_build_object('stations', r);
end $$;

-- Diagnóstico técnico de um computador. Sem nomes de quem assistiu e sem capturas. Sessões continuam exigindo a permissão de
-- auditoria, e "computador ligado" a de monitoramento, como nas telas que já mostram esses dados.
create or replace function public.workstation_diagnostics_v1(p_workstation_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_hb integer; r jsonb; v_audit boolean; v_mon boolean;
begin
  select * into w from public.workstations where id = p_workstation_id;
  if (select auth.uid()) is null or not found or not private.ws_can_v1(w.organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  perform private.ws_read_audit_v1(w.organization_id, w.id, 'diagnostics');
  v_audit := private.ws_can_v1(w.organization_id, 'workstations.audit.view');
  v_mon := private.ws_can_v1(w.organization_id, 'workstations.monitoring.view');
  v_hb := (private.ws_policy_v1(w.organization_id)->>'heartbeat_seconds')::integer;
  select jsonb_build_object(
    'station', jsonb_build_object('id', w.id, 'name', w.name, 'agent_version', w.agent_version, 'os', w.os_description,
      'status', w.status, 'last_seen_at', w.last_seen_at,
      'online', w.status = 'active' and w.last_seen_at is not null and w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30),
      'capabilities', to_jsonb(w.capabilities), 'monitors', w.monitor_count, 'health_at', w.health_at,
      'services', coalesce(w.health->'services', '{}'::jsonb), 'pilot', w.update_pilot, 'log_requested_at', w.log_requested_at),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'type', e.event_type, 'at', e.occurred_at, 'detail', e.detail) order by e.occurred_at desc)
      from (select id, event_type, occurred_at, detail from public.workstation_events
             where workstation_id = w.id and event_type in ('device.connection_lost','device.connection_restored','device.agent_started','device.agent_stopped',
                   'device.boot','device.update_applied','device.update_failed','device.update_rejected')
               and (v_mon or event_type <> 'device.boot')
             order by occurred_at desc limit 100) e), '[]'::jsonb),
    'sessions_allowed', v_audit,
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'mode', s.mode, 'status', s.status, 'requested_at', s.requested_at,
        'accepted_at', s.accepted_at, 'ended_at', s.ended_at, 'end_reason', s.end_reason,
        'connection', (select coalesce(jsonb_object_agg(c.key, c.value), '{}'::jsonb) from jsonb_each(coalesce(s.connection, '{}'::jsonb)) c
            where c.key in ('path','ice_state','local_type','remote_type','rtt_ms','encoder','capture','capture_requested','capture_note','failure','fps'))) order by s.requested_at desc)
      from (select * from public.workstation_live_sessions where v_audit and workstation_id = w.id order by requested_at desc limit 20) s), '[]'::jsonb),
    'log', (select jsonb_build_object('lines', d.lines, 'collected_at', d.collected_at) from public.workstation_diagnostics d
            where d.workstation_id = w.id and d.collected_at > now() - interval '7 days'))
  into r;
  return r;
end $$;

create or replace function public.workstation_log_request_v1(p_workstation_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id for update;
  if v_uid is null or not found or not private.ws_can_v1(w.organization_id, 'workstations.settings.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if w.status <> 'active' then raise exception 'Computador sem vínculo ativo.' using errcode = '22023'; end if;
  -- Um pedido pendente recente não gera outro registro de auditoria.
  if w.log_requested_at is not null and w.log_requested_at > now() - interval '2 minutes' then return; end if;
  update public.workstations set log_requested_at = now(), log_requested_by = v_uid where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'diagnostic.log_requested', v_uid, '{}'::jsonb);
end $$;

-- Prévia em um computador só: valida uma versão antes de liberá-la para os demais.
create or replace function public.workstation_update_pilot_set_v1(p_workstation_id uuid, p_pilot boolean)
returns void language plpgsql security definer set search_path = ''
as $$
declare w public.workstations%rowtype; v_uid uuid := (select auth.uid());
begin
  select * into w from public.workstations where id = p_workstation_id for update;
  if v_uid is null or not found or not private.ws_can_v1(w.organization_id, 'workstations.updates.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_pilot is null or w.status <> 'active' then raise exception 'Computador sem vínculo ativo.' using errcode = '22023'; end if;
  if w.update_pilot = p_pilot then return; end if;
  update public.workstations set update_pilot = p_pilot,
      update_check_requested_at = case when p_pilot then now() else update_check_requested_at end
    where id = w.id;
  perform private.ws_event_v1(w.organization_id, w.id, 'update.pilot_changed', v_uid, jsonb_build_object('pilot', p_pilot));
end $$;

-- Igual à definição anterior, exceto canal e liberação gradual do computador marcado para a prévia.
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
       'channel', case when w.update_pilot then 'prerelease' else coalesce(v_up.channel, 'stable') end,
       'pinned_version', case when w.update_pilot then null else v_up.pinned_version end,
       'paused_versions', to_jsonb(coalesce(v_up.paused_versions, '{}'::text[])),
       'rollout_percent', case when w.update_pilot then 100 else coalesce(v_up.rollout_percent, 100) end,
       'window', private.ws_update_window_v1(w.organization_id),
       'requested', w.update_requested_at is not null, 'check_requested', w.update_check_requested_at is not null));
end;
$$;

-- Revogação apaga na hora o que foi coletado.
create or replace function private.ws_health_revoked_v1()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.workstation_diagnostics where workstation_id = new.id;
  new.health := null; new.health_at := null; new.log_requested_at := null; new.log_requested_by := null; new.update_pilot := false;
  return new;
end $$;
drop trigger if exists workstations_health_revoked on public.workstations;
create trigger workstations_health_revoked before update of status on public.workstations
  for each row when (new.status = 'revoked' and old.status is distinct from 'revoked')
  execute function private.ws_health_revoked_v1();

-- Os eventos de conexão têm cota própria: não podem consumir a cota do sincronismo (ligar, bloquear, falha de atualização).
-- A limpeza diária passa a apagar os registros técnicos vencidos, mesmo de computador desligado.
do $patch$
declare f text; old_count text; old_codes text;
begin
  old_count := 'where workstation_id = w.id and actor_user_id is null and created_at > now() - interval ''1 day'') < 300';
  f := pg_get_functiondef('public.workstation_device_sync_v1(jsonb)'::regprocedure);
  if position(old_count in f) = 0 then raise exception 'workstation_device_sync_v1 mudou: revisar a cota de eventos'; end if;
  execute replace(f, old_count,
    'where workstation_id = w.id and actor_user_id is null and event_type not like ''device.connection%'' and created_at > now() - interval ''1 day'') < 300');

  old_codes := 'delete from public.workstation_enrollment_codes';
  f := pg_get_functiondef('private.ws_maintenance_v1()'::regprocedure);
  if position(old_codes in f) = 0 then raise exception 'ws_maintenance_v1 mudou: revisar a limpeza de registros técnicos'; end if;
  if position('workstation_diagnostics' in f) = 0 then
    execute replace(f, old_codes, 'delete from public.workstation_diagnostics where collected_at < now() - interval ''7 days'';
  ' || old_codes);
  end if;
end $patch$;

revoke all on function private.ws_health_revoked_v1() from public, anon, authenticated, service_role;
revoke all on function private.ws_redact_v1(text) from public, anon, authenticated, service_role;
revoke all on function private.ws_health_services_v1(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.ws_screen_sync_v1(uuid) from public, anon, authenticated, service_role;

revoke all on function public.workstation_device_health_v1(jsonb) from public, anon, authenticated;
revoke all on function public.workstation_device_log_v1(jsonb) from public, anon, authenticated;
grant execute on function public.workstation_device_health_v1(jsonb) to workstation_device;
grant execute on function public.workstation_device_log_v1(jsonb) to workstation_device;

revoke all on function public.workstation_health_overview_v1(uuid) from public, anon, workstation_device;
revoke all on function public.workstation_diagnostics_v1(uuid) from public, anon, workstation_device;
revoke all on function public.workstation_log_request_v1(uuid) from public, anon, workstation_device;
revoke all on function public.workstation_update_pilot_set_v1(uuid, boolean) from public, anon, workstation_device;
grant execute on function public.workstation_health_overview_v1(uuid) to authenticated;
grant execute on function public.workstation_diagnostics_v1(uuid) to authenticated;
grant execute on function public.workstation_log_request_v1(uuid) to authenticated;
grant execute on function public.workstation_update_pilot_set_v1(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

commit;

-- Reversão (manual, somente se necessário): recriar private.ws_screen_sync_v1 da migration 20261225100000 (ou mais recente),
-- remover o gatilho workstations_health_revoked, a linha de workstation_diagnostics em private.ws_maintenance_v1, as funções
-- acima e a tabela. O filtro 'device.connection%' no sincronismo é inofensivo. As colunas novas podem ficar sem uso.
