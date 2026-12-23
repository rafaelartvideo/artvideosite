-- 1) Limpeza agendada das capturas: roda por conta própria (pg_cron -> Edge Function workstation-capture-retention), sem depender de
--    novas capturas nem de alguém abrir a galeria. Respeita a retenção e a cota de cada empresa (as mesmas regras de
--    workstation_capture_expired_v1). A função só é chamada quando há o que limpar.
-- 2) Emissão de credenciais ICE/TURN auditada e limitada por sessão; o teste de conectividade também é auditado e limitado.
-- Não destrutiva: só acrescenta tabela, índice e funções e substitui duas funções de leitura por versões que registram auditoria.
begin;

-- 1) Credencial privada do agendador (a Edge Function a confere; nunca sai do banco em resposta de API) -------------------------
create table if not exists private.workstation_retention_worker (
  singleton boolean primary key default true check (singleton),
  token text not null check (length(token) = 64),
  function_url text not null check (function_url ~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/workstation-capture-retention$'),
  created_at timestamptz not null default now()
);
alter table private.workstation_retention_worker enable row level security;
revoke all on private.workstation_retention_worker from public, anon, authenticated, service_role;

do $seed$
declare v_def text; v_host text;
begin
  if exists (select 1 from private.workstation_retention_worker) then return; end if;
  -- O endereço do projeto é o mesmo que os outros agendadores já usam; é lido do que está instalado, sem repetir o valor aqui.
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'schedule_sac_digital_worker' limit 1;
  v_host := substring(coalesce(v_def, '') from 'https://[a-z0-9-]+\.supabase\.co');
  if v_host is null then
    raise notice 'Endereço do projeto não localizado: a limpeza agendada não foi configurada (configure private.workstation_retention_worker).';
    return;
  end if;
  insert into private.workstation_retention_worker (token, function_url)
  values (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), v_host || '/functions/v1/workstation-capture-retention');
end
$seed$;

create or replace function public.workstation_retention_token_ok_v1(p_token text)
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce(length(p_token) = 64 and exists (select 1 from private.workstation_retention_worker where token = p_token), false) $$;

-- Empresas com algo a limpar: arquivos já marcados para remoção, vencidos pela retenção, não enviados há mais de 15 minutos ou acima da cota.
create or replace function public.workstation_retention_orgs_v1(p_limit integer default 25)
returns uuid[] language plpgsql stable security definer set search_path = ''
as $$
declare r uuid[];
begin
  select coalesce(array_agg(x.organization_id), '{}') into r from (
    select g.organization_id from (select o.id as organization_id from public.organizations o) g
    cross join lateral (select private.ws_screen_policy_v1(g.organization_id) as pol) p
    where exists (
        select 1 from public.workstation_captures c where c.organization_id = g.organization_id
          and (c.deleted_at is not null
            or (c.uploaded and c.taken_at < now() - make_interval(days => (p.pol->>'capture_retention_days')::integer))
            or (not c.uploaded and c.created_at < now() - interval '15 minutes')))
      or (select coalesce(sum(c.bytes), 0) from public.workstation_captures c where c.organization_id = g.organization_id and c.deleted_at is null)
          > (p.pol->>'capture_storage_limit_mb')::bigint * 1048576
    -- Ordem que muda a cada minuto: uma empresa que sempre falha não impede as demais de serem atendidas quando há mais de p_limit pendentes.
    order by md5(g.organization_id::text || date_trunc('minute', now())::text)
    limit greatest(1, least(coalesce(p_limit, 25), 100))) x;
  return r;
end;
$$;

-- Disparo agendado: só chama a função quando existe trabalho; a URL e o segredo vêm da tabela privada, não de quem executa.
create or replace function private.ws_retention_tick_v1()
returns void language plpgsql security definer set search_path = ''
as $$
declare w private.workstation_retention_worker%rowtype;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then return; end if;
  select * into w from private.workstation_retention_worker where singleton;
  if not found then return; end if;
  if coalesce(array_length(public.workstation_retention_orgs_v1(1), 1), 0) = 0 then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 60000)'
    using w.function_url, jsonb_build_object('Content-Type', 'application/json', 'x-retention-key', w.token), '{}'::jsonb;
end;
$$;

do $cron$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('workstations-capture-retention', '*/15 * * * *', $job$select private.ws_retention_tick_v1();$job$);
  else
    raise notice 'pg_cron ausente: a limpeza agendada das capturas não foi agendada.';
  end if;
end
$cron$;

-- Índices que sustentam a consulta de pendências (arquivos marcados e envios abandonados).
create index if not exists workstation_captures_deleted_idx on public.workstation_captures (organization_id) where deleted_at is not null;
create index if not exists workstation_captures_unuploaded_idx on public.workstation_captures (organization_id, created_at) where not uploaded and deleted_at is null;

-- 2) Auditoria e limite da emissão de credenciais ICE/TURN -------------------------------------------------------------------
create index if not exists workstation_events_ice_session_idx on public.workstation_events ((detail->>'session'), created_at)
  where event_type = 'live.ice_issued';

create or replace function public.workstation_live_ice_context_v1(p_session_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare s public.workstation_live_sessions%rowtype; v_uid uuid := (select auth.uid()); v_dev boolean; st public.workstation_stream_settings%rowtype; v_n integer;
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
  -- No máximo 16 emissões por sessão (visualizador + computador + reconexões): impede usar uma sessão como fonte ilimitada de credenciais.
  perform pg_advisory_xact_lock(hashtext('live.ice:' || p_session_id::text)); -- contagem e gravação atômicas por sessão
  select count(*) into v_n from public.workstation_events where event_type = 'live.ice_issued' and detail->>'session' = p_session_id::text;
  if v_n >= 16 then raise exception 'Limite de credenciais de conexão desta sessão atingido.' using errcode = '22023'; end if;
  select * into st from public.workstation_stream_settings where organization_id = s.organization_id;
  begin
    perform private.ws_event_v1(s.organization_id, s.workstation_id, 'live.ice_issued', case when v_dev then null else v_uid end,
      jsonb_build_object('session', p_session_id, 'role', case when v_dev then 'device' else 'viewer' end, 'turn_enabled', coalesce(st.turn_enabled, false)));
  exception when unique_violation then null; -- evento de computador no mesmo instante de outro: a emissão não pode falhar por causa da auditoria
  end;
  return jsonb_build_object('organization_id', s.organization_id, 'session', s.id, 'expires_at', s.expires_at,
    'stun_urls', st.stun_urls, 'turn_urls', st.turn_urls, 'turn_enabled', coalesce(st.turn_enabled, false), 'ice_policy', coalesce(st.ice_policy, 'all'));
end;
$$;

-- Teste de conectividade da tela de configurações: deixa de ser STABLE (agora grava auditoria) e é limitado por empresa.
create or replace function public.workstation_stream_test_context_v1(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare st public.workstation_stream_settings%rowtype; v_uid uuid := (select auth.uid()); v_n integer;
begin
  if v_uid is null or not private.ws_can_v1(p_organization_id, 'workstations.stream.manage') then
    raise exception 'Acesso negado' using errcode = '42501';
  end if;
  select count(*) into v_n from public.workstation_events
    where organization_id = p_organization_id and event_type = 'stream.ice_tested' and occurred_at > now() - interval '1 hour';
  if v_n >= 20 then raise exception 'Muitos testes de conexão na última hora. Tente novamente mais tarde.' using errcode = '22023'; end if;
  select * into st from public.workstation_stream_settings where organization_id = p_organization_id;
  perform private.ws_event_v1(p_organization_id, null, 'stream.ice_tested', v_uid, jsonb_build_object('turn_enabled', coalesce(st.turn_enabled, false)));
  return jsonb_build_object('organization_id', p_organization_id, 'stun_urls', st.stun_urls, 'turn_urls', st.turn_urls,
    'turn_enabled', coalesce(st.turn_enabled, false), 'ice_policy', coalesce(st.ice_policy, 'all'));
end;
$$;

-- 3) Privilégios -------------------------------------------------------------------------------------------------------------
revoke all on function private.ws_retention_tick_v1() from public, anon, authenticated, service_role;
revoke all on function public.workstation_retention_token_ok_v1(text), public.workstation_retention_orgs_v1(integer) from public, anon, authenticated, workstation_device;
grant execute on function public.workstation_retention_token_ok_v1(text), public.workstation_retention_orgs_v1(integer) to service_role;
-- Mantêm os privilégios que já tinham (create or replace preserva), reafirmados por segurança.
revoke all on function public.workstation_live_ice_context_v1(uuid) from public, anon;
grant execute on function public.workstation_live_ice_context_v1(uuid) to authenticated, workstation_device;
revoke all on function public.workstation_stream_test_context_v1(uuid) from public, anon, workstation_device;
grant execute on function public.workstation_stream_test_context_v1(uuid) to authenticated;

commit;

-- Reversão (manual): select cron.unschedule('workstations-capture-retention');
--   drop function if exists private.ws_retention_tick_v1(), public.workstation_retention_orgs_v1(integer), public.workstation_retention_token_ok_v1(text);
--   drop table if exists private.workstation_retention_worker; drop index if exists public.workstation_events_ice_session_idx, public.workstation_captures_deleted_idx, public.workstation_captures_unuploaded_idx;
--   Reaplicar as definições de workstation_live_ice_context_v1 e workstation_stream_test_context_v1 da migration 20261224100000.
