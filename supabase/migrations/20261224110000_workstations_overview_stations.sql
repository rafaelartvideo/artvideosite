-- Visão geral das estações: corrige os tipos de evento de atualização (gravados com o prefixo "device.") e devolve o detalhe
-- por estação (versão, estado, telemetria agregada, monitores, atualização solicitada) para a tela Estações de trabalho.
-- Não destrutiva: só substitui a função de leitura.
begin;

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
      'live_allowed', screen_live_allowed, 'capture_allowed', screen_capture_allowed) order by name), '[]'::jsonb))
  into r from s;
  return r;
end;
$$;

revoke all on function public.workstations_overview_v1(uuid) from public, anon, workstation_device;
grant execute on function public.workstations_overview_v1(uuid) to authenticated;

commit;

-- Reversão: reaplicar a definição de workstations_overview_v1 da migration 20261224100000.
