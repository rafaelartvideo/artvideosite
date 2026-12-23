-- Gestão de atualizações do Union World Windows: modo (automático / baixar e perguntar / manual), canal (estável / prévia),
-- janela de instalação, versões pausadas, liberação gradual, estado reportado por estação, histórico de versões publicadas
-- e pedido de verificação. Não destrutiva: só acrescenta colunas, tabela e funções; nada é removido nem reescrito em dados.
-- Ordem de publicação: banco (esta migration) -> Edge Function workstation-app-releases -> site.
begin;

-- 1) Política de atualização da empresa -------------------------------------------------------------------------------
alter table public.workstation_update_policies
  add column if not exists mode text not null default 'automatic' check (mode in ('automatic','download_confirm','manual')),
  add column if not exists channel text not null default 'stable' check (channel in ('stable','prerelease')),
  add column if not exists window_enabled boolean not null default false,
  add column if not exists window_start time not null default '00:00',
  add column if not exists window_end time not null default '06:00',
  add column if not exists window_days smallint[] not null default array[1,2,3,4,5,6,7]::smallint[],
  add column if not exists window_timezone text not null default 'America/Sao_Paulo',
  add column if not exists paused_versions text[] not null default '{}'::text[],
  add column if not exists rollout_percent smallint not null default 100 check (rollout_percent between 0 and 100);

-- Quem já desligou a atualização automática continua só com pedido manual.
update public.workstation_update_policies set mode = 'manual' where auto_update = false and mode = 'automatic';

-- 2) Estado de atualização por estação ----------------------------------------------------------------------------------
alter table public.workstations
  add column if not exists update_status jsonb not null default '{}'::jsonb,
  add column if not exists update_status_at timestamptz,
  add column if not exists update_check_requested_at timestamptz;

-- 3) Versões publicadas (espelho do que o GitHub Releases publica, conferido pela assinatura do manifesto) ----------------
create table if not exists public.workstation_app_releases (
  channel text not null check (channel in ('stable','prerelease')),
  version text not null check (version ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$'),
  build integer check (build is null or build > 0),
  published_at timestamptz not null,
  notes text[] not null default '{}'::text[] check (coalesce(array_length(notes, 1), 0) <= 40),
  size_bytes bigint check (size_bytes is null or size_bytes > 0),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  min_version text check (min_version is null or min_version ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$'),
  blocked_versions text[] not null default '{}'::text[],
  require_authenticode boolean not null default false,
  fetched_at timestamptz not null default now(),
  primary key (channel, version)
);
create index if not exists workstation_app_releases_recent_idx on public.workstation_app_releases (channel, published_at desc);
alter table public.workstation_app_releases enable row level security;
revoke all on public.workstation_app_releases from public, anon, authenticated, workstation_device;
-- Sem política: só a Edge Function (service role) grava; o CRM lê pela função abaixo.

-- 4) Funções privadas ---------------------------------------------------------------------------------------------------
-- Chave de ordenação de versões ("0.1.9" > "0.1.10" falso): compara números, não texto.
create or replace function private.ws_ver_key_v1(p text)
returns integer[] language sql immutable set search_path = ''
as $$
  -- Sempre quatro segmentos ("0.1.9" = "0.1.9.0"), para a comparação de arrays não depender do tamanho.
  select case when p ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$'
    then (string_to_array(p, '.')::integer[]) || array_fill(0, array[4 - array_length(string_to_array(p, '.'), 1)]) end
$$;

-- Estado reportado pelo aplicativo: só códigos conhecidos, números limitados e texto curto sem caracteres de controle.
create or replace function private.ws_update_status_v1(p jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare v_state text; v_progress integer; v_mode text; v_channel text; v_target text; v_error text; v_checked timestamptz;
begin
  if p is null or jsonb_typeof(p) <> 'object' or pg_column_size(p) > 2048 then return null; end if;
  v_state := p->>'state';
  if v_state is null or v_state not in ('idle','up_to_date','available','downloading','ready','waiting_confirmation','waiting_window',
                                         'waiting_busy','installing','failed','paused','blocked','elevation_required') then return null; end if;
  v_progress := case when jsonb_typeof(p->'progress') = 'number' then least(greatest((p->>'progress')::numeric, 0), 100)::integer else 0 end;
  v_mode := case when p->>'mode' in ('automatic','download_confirm','manual') then p->>'mode' end;
  v_channel := case when p->>'channel' in ('stable','prerelease') then p->>'channel' end;
  v_target := case when p->>'target' ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then p->>'target' end;
  v_error := case when v_state = 'failed' then left(regexp_replace(coalesce(p->>'error', ''), '[[:cntrl:]]', ' ', 'g'), 200) end;
  begin v_checked := (p->>'checked_at')::timestamptz; exception when others then v_checked := null; end;
  if v_checked is not null and (v_checked > now() + interval '5 minutes' or v_checked < now() - interval '30 days') then v_checked := null; end if;
  return jsonb_strip_nulls(jsonb_build_object('state', v_state, 'progress', v_progress, 'mode', v_mode, 'channel', v_channel,
    'target', v_target, 'error', nullif(v_error, ''), 'checked_at', v_checked));
end;
$$;

-- Janela de instalação no fuso da empresa (atravessa a meia-noite quando início > fim). Sem janela: sempre permitido.
create or replace function private.ws_update_window_v1(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare u public.workstation_update_policies%rowtype; local_ts timestamp; t time; dow integer; prev_dow integer; ok boolean; ends timestamptz;
begin
  select * into u from public.workstation_update_policies where organization_id = p_org;
  if not found or not u.window_enabled then return jsonb_build_object('enabled', false, 'allowed_now', true, 'ends_at', null); end if;
  -- Fuso que deixou de existir: falha fechada (não instala) sem derrubar a sincronização do computador.
  begin local_ts := now() at time zone u.window_timezone;
  exception when others then return jsonb_build_object('enabled', true, 'allowed_now', false, 'ends_at', null);
  end;
  t := local_ts::time;
  dow := extract(isodow from local_ts)::integer; prev_dow := case when dow = 1 then 7 else dow - 1 end;
  if u.window_start < u.window_end then
    ok := t >= u.window_start and t < u.window_end and dow = any(u.window_days);
    ends := case when ok then (local_ts::date + u.window_end) at time zone u.window_timezone end;
  else
    ok := (t >= u.window_start and dow = any(u.window_days)) or (t < u.window_end and prev_dow = any(u.window_days));
    ends := case when not ok then null
                 when t >= u.window_start then ((local_ts::date + 1) + u.window_end) at time zone u.window_timezone
                 else (local_ts::date + u.window_end) at time zone u.window_timezone end;
  end if;
  return jsonb_build_object('enabled', true, 'allowed_now', ok, 'ends_at', ends);
end;
$$;

create or replace function private.ws_update_policy_json_v1(p_org uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'mode', coalesce(u.mode, 'automatic'), 'channel', coalesce(u.channel, 'stable'), 'pinned_version', u.pinned_version,
    'paused_versions', to_jsonb(coalesce(u.paused_versions, '{}'::text[])), 'rollout_percent', coalesce(u.rollout_percent, 100),
    'window', jsonb_build_object('enabled', coalesce(u.window_enabled, false), 'start', to_char(coalesce(u.window_start, '00:00'::time), 'HH24:MI'),
      'end', to_char(coalesce(u.window_end, '06:00'::time), 'HH24:MI'), 'days', to_jsonb(coalesce(u.window_days, array[1,2,3,4,5,6,7]::smallint[])),
      'timezone', coalesce(u.window_timezone, 'America/Sao_Paulo')))
  from (select 1) d left join public.workstation_update_policies u on u.organization_id = p_org
$$;

-- Bloco "update" entregue ao aplicativo a cada sincronização (inclui os campos antigos, para as versões já instaladas).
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
    'update', jsonb_build_object(
       'auto', coalesce(v_up.mode, 'automatic') = 'automatic', 'mode', coalesce(v_up.mode, 'automatic'),
       'channel', coalesce(v_up.channel, 'stable'), 'pinned_version', v_up.pinned_version,
       'paused_versions', to_jsonb(coalesce(v_up.paused_versions, '{}'::text[])), 'rollout_percent', coalesce(v_up.rollout_percent, 100),
       'window', private.ws_update_window_v1(w.organization_id),
       'requested', w.update_requested_at is not null, 'check_requested', w.update_check_requested_at is not null));
end;
$$;

-- 5) Sincronização do dispositivo: aceita o estado de atualização e o recibo da verificação -----------------------------
do $migration$
declare definition text; amended text;
begin
  select pg_get_functiondef('public.workstation_device_sync_v1(jsonb)'::regprocedure) into definition;
  if position('ws_update_status_v1' in definition) = 0 then
    amended := replace(definition, '''update_applied'',''update_failed'']', '''update_applied'',''update_failed'',''update_rejected'']');
    if amended = definition then raise exception 'workstation_device_sync_v1 mudou (eventos); revisar a migration'; end if;
    definition := amended;
    amended := replace(definition, 'update_requested_at = case when p_payload->>''update_ack'' = ''true'' then null else update_requested_at end,',
      'update_requested_at = case when p_payload->>''update_ack'' = ''true'' then null else update_requested_at end,
    update_check_requested_at = case when p_payload->>''update_check_ack'' = ''true'' then null else update_check_requested_at end,
    update_status = coalesce(private.ws_update_status_v1(p_payload->''update''), update_status),
    update_status_at = case when private.ws_update_status_v1(p_payload->''update'') is not null then now() else update_status_at end,');
    if amended = definition then raise exception 'workstation_device_sync_v1 mudou (update); revisar a migration'; end if;
    execute amended;
  end if;
end
$migration$;

-- 6) CRM: visão geral, política, pedidos ----------------------------------------------------------------------------------
create or replace function public.workstation_updates_overview_v1(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_pol jsonb; v_hb integer; v_channel text; v_pinned text; v_target text; v_key integer[]; v_res jsonb;
begin
  if (select auth.uid()) is null or not private.ws_can_v1(p_organization_id, 'workstations.view') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  v_pol := private.ws_update_policy_json_v1(p_organization_id);
  v_channel := v_pol->>'channel'; v_pinned := v_pol->>'pinned_version';
  v_hb := (private.ws_policy_v1(p_organization_id)->>'heartbeat_seconds')::integer;
  -- Versão-alvo: a fixada pela empresa ou a mais recente do canal que não esteja pausada nem bloqueada.
  select coalesce(v_pinned, (
    select r.version from public.workstation_app_releases r
    where r.channel = v_channel and not (r.version = any(array(select jsonb_array_elements_text(v_pol->'paused_versions'))))
      and not exists (select 1 from public.workstation_app_releases b where b.channel = v_channel and r.version = any(b.blocked_versions))
    order by private.ws_ver_key_v1(r.version) desc limit 1)) into v_target;
  v_key := private.ws_ver_key_v1(v_target);
  with s as (
    select w.id, w.name, w.agent_version, w.last_seen_at, w.update_requested_at, w.update_check_requested_at, w.update_status, w.update_status_at,
      coalesce(w.last_seen_at > now() - make_interval(secs => v_hb * 3 + 30), false) as online,
      case when v_key is null or private.ws_ver_key_v1(w.agent_version) is null then null
           else private.ws_ver_key_v1(w.agent_version) < v_key end as outdated,
      case when w.update_status_at > now() - interval '2 days' then w.update_status->>'state' end as st
    from public.workstations w where w.organization_id = p_organization_id and w.status = 'active')
  select jsonb_build_object(
    'policy', v_pol, 'target_version', v_target,
    'latest', jsonb_build_object(
      'stable', (select to_jsonb(x) from (select version, build, published_at, notes, size_bytes, min_version from public.workstation_app_releases
                  where channel = 'stable' order by private.ws_ver_key_v1(version) desc limit 1) x),
      'prerelease', (select to_jsonb(x) from (select version, build, published_at, notes, size_bytes, min_version from public.workstation_app_releases
                  where channel = 'prerelease' order by private.ws_ver_key_v1(version) desc limit 1) x)),
    'releases', coalesce((select jsonb_agg(to_jsonb(x) order by x.published_at desc) from (
        select channel, version, build, published_at, notes, size_bytes,
          (version = any(array(select jsonb_array_elements_text(v_pol->'paused_versions')))) as paused,
          exists (select 1 from public.workstation_app_releases b where b.channel = r.channel and r.version = any(b.blocked_versions)) as blocked
        from public.workstation_app_releases r order by published_at desc limit 40) x), '[]'::jsonb),
    'releases_checked_at', (select max(fetched_at) from public.workstation_app_releases),
    'counts', jsonb_build_object(
      'total', count(*), 'online', count(*) filter (where online),
      'updated', count(*) filter (where outdated is false), 'outdated', count(*) filter (where outdated is true),
      'unknown', count(*) filter (where outdated is null),
      'pending', count(*) filter (where update_requested_at is not null or st in ('available','ready','waiting_confirmation','waiting_window','waiting_busy')),
      'downloading', count(*) filter (where st = 'downloading'), 'installing', count(*) filter (where st = 'installing'),
      'failed', count(*) filter (where st in ('failed','elevation_required'))),
    'stations', coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', name, 'agent_version', agent_version, 'online', online, 'last_seen_at', last_seen_at, 'outdated', outdated,
      'update_requested', update_requested_at is not null, 'check_requested', update_check_requested_at is not null,
      'status', case when st is not null then update_status end, 'status_at', update_status_at) order by name), '[]'::jsonb))
  into v_res from s;
  return v_res;
end;
$$;

create or replace function public.workstation_update_policy_save_v1(p_organization_id uuid, p_policy jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid()); cur public.workstation_update_policies%rowtype; v_mode text; v_channel text; v_pin text; v_rollout integer;
  v_paused text[]; v_w jsonb; v_wen boolean; v_ws time; v_we time; v_days smallint[]; v_tz text; v_item text;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.updates.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if p_policy is null or jsonb_typeof(p_policy) <> 'object' or pg_column_size(p_policy) > 4096 then raise exception 'Política inválida.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('ws_update_policy:' || p_organization_id::text));
  select * into cur from public.workstation_update_policies where organization_id = p_organization_id;
  -- "auto_update" (antigo) continua aceito: verdadeiro = automático, falso = manual.
  v_mode := coalesce(p_policy->>'mode', case when jsonb_typeof(p_policy->'auto_update') = 'boolean' then case when (p_policy->>'auto_update')::boolean then 'automatic' else 'manual' end end,
                     cur.mode, 'automatic');
  if v_mode not in ('automatic','download_confirm','manual') then raise exception 'Modo de atualização inválido.' using errcode = '22023'; end if;
  v_channel := coalesce(p_policy->>'channel', cur.channel, 'stable');
  if v_channel not in ('stable','prerelease') then raise exception 'Canal inválido.' using errcode = '22023'; end if;
  v_pin := case when p_policy ? 'pinned_version' then nullif(btrim(p_policy->>'pinned_version'), '') else cur.pinned_version end;
  if v_pin is not null and v_pin !~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then raise exception 'Versão inválida.' using errcode = '22023'; end if;
  begin v_rollout := coalesce((p_policy->>'rollout_percent')::integer, cur.rollout_percent, 100); exception when others then v_rollout := -1; end;
  if v_rollout not between 0 and 100 then raise exception 'Percentual de liberação inválido.' using errcode = '22023'; end if;
  if p_policy ? 'paused_versions' then
    if jsonb_typeof(p_policy->'paused_versions') <> 'array'
       or (case when jsonb_typeof(p_policy->'paused_versions') = 'array' then jsonb_array_length(p_policy->'paused_versions') > 20 else true end) then
      raise exception 'Versões pausadas inválidas.' using errcode = '22023';
    end if;
    v_paused := '{}';
    for v_item in select jsonb_array_elements_text(p_policy->'paused_versions') loop
      if v_item !~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' then raise exception 'Versão pausada inválida.' using errcode = '22023'; end if;
      if not (v_item = any(v_paused)) then v_paused := v_paused || v_item; end if;
    end loop;
  else v_paused := coalesce(cur.paused_versions, '{}'); end if;

  v_w := coalesce(p_policy->'window', '{}'::jsonb);
  if jsonb_typeof(v_w) <> 'object' then raise exception 'Janela inválida.' using errcode = '22023'; end if;
  begin
    v_wen := coalesce((v_w->>'enabled')::boolean, cur.window_enabled, false);
    if v_w ? 'start' and (v_w->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Horário da janela inválido.' using errcode = '22023'; end if;
    v_ws := coalesce((v_w->>'start')::time, cur.window_start, '00:00'::time);
    v_we := coalesce((v_w->>'end')::time, cur.window_end, '06:00'::time);
  exception when others then raise exception 'Horário da janela inválido.' using errcode = '22023'; end;
  if v_ws = v_we then raise exception 'O início e o fim da janela não podem ser iguais.' using errcode = '22023'; end if;
  if v_w ? 'days' then
    if jsonb_typeof(v_w->'days') <> 'array'
       or (case when jsonb_typeof(v_w->'days') = 'array' then jsonb_array_length(v_w->'days') not between 1 and 7 else true end) then raise exception 'Dias da janela inválidos.' using errcode = '22023'; end if;
    begin
      select coalesce(array_agg(distinct d::smallint order by d::smallint), '{}') into v_days from jsonb_array_elements_text(v_w->'days') d;
    exception when others then raise exception 'Dias da janela inválidos.' using errcode = '22023'; end;
    if exists (select 1 from unnest(v_days) d where d not between 1 and 7) then raise exception 'Dias da janela inválidos.' using errcode = '22023'; end if;
  else v_days := coalesce(cur.window_days, array[1,2,3,4,5,6,7]::smallint[]); end if;
  v_tz := coalesce(nullif(btrim(v_w->>'timezone'), ''), cur.window_timezone, 'America/Sao_Paulo');
  if not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = v_tz) then raise exception 'Fuso horário inválido.' using errcode = '22023'; end if;

  insert into public.workstation_update_policies as u (organization_id, auto_update, mode, channel, pinned_version, paused_versions, rollout_percent,
      window_enabled, window_start, window_end, window_days, window_timezone, updated_by)
  values (p_organization_id, v_mode = 'automatic', v_mode, v_channel, v_pin, v_paused, v_rollout, v_wen, v_ws, v_we, v_days, v_tz, v_uid)
  on conflict (organization_id) do update set auto_update = excluded.auto_update, mode = excluded.mode, channel = excluded.channel,
    pinned_version = excluded.pinned_version, paused_versions = excluded.paused_versions, rollout_percent = excluded.rollout_percent,
    window_enabled = excluded.window_enabled, window_start = excluded.window_start, window_end = excluded.window_end,
    window_days = excluded.window_days, window_timezone = excluded.window_timezone, updated_by = excluded.updated_by, updated_at = now();
  perform private.ws_event_v1(p_organization_id, null, 'update.policy_updated', v_uid, jsonb_build_object('mode', v_mode, 'channel', v_channel,
    'pinned_version', v_pin, 'paused', coalesce(array_length(v_paused, 1), 0), 'rollout_percent', v_rollout, 'window_enabled', v_wen));
  return private.ws_update_policy_json_v1(p_organization_id);
end;
$$;

-- Pede que as estações procurem uma versão nova agora (não instala nada por si só).
create or replace function public.workstation_update_check_request_v1(p_organization_id uuid, p_workstation_ids uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := (select auth.uid()); n integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.updates.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  if coalesce(array_length(p_workstation_ids, 1), 0) not between 1 and 200 then raise exception 'Seleção inválida.' using errcode = '22023'; end if;
  update public.workstations set update_check_requested_at = now()
    where organization_id = p_organization_id and status = 'active' and id = any(p_workstation_ids);
  get diagnostics n = row_count;
  perform private.ws_event_v1(p_organization_id, null, 'update.check_requested', v_uid, jsonb_build_object('stations', n));
  return n;
end;
$$;

-- Versões publicadas: o CRM só lê; quem grava é a Edge Function (service role), depois de conferir a assinatura de cada manifesto.
create or replace function public.workstation_app_releases_sync_v1(p_releases jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare r jsonb; n integer := 0;
begin
  if p_releases is null or jsonb_typeof(p_releases) <> 'array' or jsonb_array_length(p_releases) > 100 then raise exception 'Carga inválida.' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_releases) loop
    insert into public.workstation_app_releases as t (channel, version, build, published_at, notes, size_bytes, sha256, min_version, blocked_versions, require_authenticode, fetched_at)
    values (r->>'channel', r->>'version', nullif(r->>'build', '')::integer, (r->>'published_at')::timestamptz,
      coalesce(array(select left(x, 300) from jsonb_array_elements_text(coalesce(r->'notes', '[]'::jsonb)) x limit 40), '{}'),
      nullif(r->>'size', '')::bigint, nullif(r->>'sha256', ''), nullif(r->>'min_version', ''),
      coalesce(array(select left(x, 20) from jsonb_array_elements_text(coalesce(r->'blocked', '[]'::jsonb)) x where x ~ '^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$' limit 100), '{}'),
      coalesce((r->>'require_authenticode')::boolean, false), now())
    on conflict (channel, version) do update set build = excluded.build, published_at = excluded.published_at, notes = excluded.notes,
      size_bytes = excluded.size_bytes, sha256 = excluded.sha256, min_version = excluded.min_version, blocked_versions = excluded.blocked_versions,
      require_authenticode = excluded.require_authenticode, fetched_at = now();
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- 7) Privilégios --------------------------------------------------------------------------------------------------------
revoke all on function private.ws_ver_key_v1(text), private.ws_update_status_v1(jsonb), private.ws_update_window_v1(uuid),
  private.ws_update_policy_json_v1(uuid), private.ws_screen_sync_v1(uuid) from public, anon, authenticated, service_role;

do $grants$
declare f text;
begin
  foreach f in array array['workstation_updates_overview_v1(uuid)', 'workstation_update_policy_save_v1(uuid, jsonb)', 'workstation_update_check_request_v1(uuid, uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, workstation_device', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.workstation_app_releases_sync_v1(jsonb) from public, anon, authenticated, workstation_device;
  grant execute on function public.workstation_app_releases_sync_v1(jsonb) to service_role;
end
$grants$;

commit;

-- Reversão (manual, apenas se necessário; nada disso apaga dados de negócio). ORDEM IMPORTANTE: primeiro restaurar as funções que
-- chamam o que será removido (o PL/pgSQL não registra dependência e o sync dos computadores passaria a falhar):
--   0) Reaplicar workstation_device_sync_v1 (migration 20261224100000) e private.ws_screen_sync_v1 / public.workstation_update_policy_save_v1.
--   Só depois:
--   drop function if exists public.workstation_app_releases_sync_v1(jsonb), public.workstation_update_check_request_v1(uuid, uuid[]),
--     public.workstation_updates_overview_v1(uuid), private.ws_update_policy_json_v1(uuid), private.ws_update_window_v1(uuid),
--     private.ws_update_status_v1(jsonb), private.ws_ver_key_v1(text);
--   Reaplicar private.ws_screen_sync_v1 e public.workstation_update_policy_save_v1 da migration 20261224100000.
--   drop table if exists public.workstation_app_releases;
--   alter table public.workstations drop column if exists update_status, drop column if exists update_status_at, drop column if exists update_check_requested_at;
--   alter table public.workstation_update_policies drop column if exists mode, drop column if exists channel, drop column if exists window_enabled,
--     drop column if exists window_start, drop column if exists window_end, drop column if exists window_days, drop column if exists window_timezone,
--     drop column if exists paused_versions, drop column if exists rollout_percent;
