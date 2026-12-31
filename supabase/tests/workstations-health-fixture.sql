-- Banco descartável: valida permissões, isolamento, limites e sigilo das funções de saúde e diagnóstico das estações.
-- Uso: pg_virtualenv psql -v ON_ERROR_STOP=1 -f supabase/tests/workstations-health-fixture.sql
create role anon; create role authenticated; create role service_role; create role workstation_device;
create schema auth; create schema private; create schema realtime;

create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table realtime.sent (topic text, event text, payload jsonb, private boolean);
create function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql
  as $$ insert into realtime.sent values ($3, $2, $1, $4) $$;

create table public.organizations (id uuid primary key, status text not null default 'active');
create table public.workstations (
  id uuid primary key, organization_id uuid not null references public.organizations(id), name text, agent_version text, os_description text,
  status text not null default 'active', device_user_id uuid, last_seen_at timestamptz, capabilities text[] not null default '{}',
  monitor_count smallint, screen_live_allowed boolean not null default false, screen_capture_allowed boolean not null default false,
  update_requested_at timestamptz, update_check_requested_at timestamptz);
create table public.workstation_events (
  id bigint generated always as identity primary key, organization_id uuid, workstation_id uuid, event_type text,
  actor_user_id uuid, detail jsonb not null default '{}', occurred_at timestamptz not null default now(), created_at timestamptz not null default now());
create unique index workstation_events_device_uidx on public.workstation_events (workstation_id, event_type, occurred_at) where actor_user_id is null;
create table public.workstation_live_sessions (
  id uuid primary key default gen_random_uuid(), workstation_id uuid, organization_id uuid, requested_by uuid, status text, mode text default 'view',
  requested_at timestamptz default now(), accepted_at timestamptz, ended_at timestamptz, end_reason text, expires_at timestamptz, connection jsonb);
create table public.workstation_agents (workstation_id uuid, agent_key text, enabled boolean);
create table public.workstation_policies (organization_id uuid, monitoring_enabled boolean);
create table public.workstation_update_policies (
  organization_id uuid primary key, mode text, channel text, pinned_version text, paused_versions text[], rollout_percent integer);

create table private.grants_test (user_id uuid, organization_id uuid, permission text);
create function private.ws_can_v1(p_org uuid, p_key text) returns boolean language sql stable
  as $$ select exists (select 1 from private.grants_test g where g.user_id = auth.uid() and g.organization_id = p_org and g.permission = p_key) $$;
create function private.ws_event_v1(p_org uuid, p_ws uuid, p_type text, p_actor uuid, p_detail jsonb) returns void language sql
  as $$ insert into public.workstation_events (organization_id, workstation_id, event_type, actor_user_id, detail) values (p_org, p_ws, p_type, p_actor, coalesce(p_detail, '{}')) $$;
create function private.ws_read_audit_v1(p_org uuid, p_ws uuid, p_what text) returns void language sql
  as $$ select private.ws_event_v1(p_org, p_ws, 'workstation.monitoring_viewed', auth.uid(), jsonb_build_object('what', p_what)) $$;
create function private.ws_policy_v1(p_org uuid) returns jsonb language sql as $$ select '{"heartbeat_seconds":60}'::jsonb $$;
create function private.ws_screen_policy_v1(p_org uuid) returns jsonb language sql as $$ select '{"live_enabled":true,"capture_enabled":false,"scope":"all"}'::jsonb $$;
create function private.ws_in_schedule_v1(p_org uuid) returns boolean language sql as $$ select true $$;
create function private.ws_live_sweep_v1(p_ws uuid) returns void language sql as $$ select $$;
create function private.ws_live_settings_v1(p_pol jsonb) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function private.ws_update_window_v1(p_org uuid) returns jsonb language sql as $$ select '{"enabled":false}'::jsonb $$;
create function private.ws_screen_sync_v1(p_ws uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
create table public.workstation_enrollment_codes (expires_at timestamptz);
create function private.ws_maintenance_v1() returns void language plpgsql as $$
begin
  delete from public.workstation_enrollment_codes where expires_at < now() - interval '7 days';
end $$;
-- Só o trecho da cota, como no sincronismo real.
create function public.workstation_device_sync_v1(p_payload jsonb) returns jsonb language plpgsql as $$
declare w public.workstations%rowtype;
begin
  select * into w from public.workstations where id = (p_payload->>'id')::uuid;
  if (select count(*) from public.workstation_events where workstation_id = w.id and actor_user_id is null and created_at > now() - interval '1 day') < 300 then
    insert into public.workstation_events (organization_id, workstation_id, event_type) values (w.organization_id, w.id, 'device.update_failed');
  end if;
  return '{}'::jsonb;
end $$;

\ir ../migrations/20261231270000_workstations_health_diagnostics.sql

insert into public.organizations (id) values ('00000000-0000-4000-8000-00000000000a'), ('00000000-0000-4000-8000-00000000000b');
insert into public.workstations (id, organization_id, name, device_user_id, last_seen_at) values
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'Recepção', '20000000-0000-4000-8000-000000000001', now()),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000b', 'Outra empresa', '20000000-0000-4000-8000-000000000002', now());
insert into private.grants_test values
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'workstations.view'),
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'workstations.settings.manage'),
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'workstations.updates.manage'),
  ('30000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-00000000000a', 'workstations.audit.view'),
  ('30000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-00000000000a', 'workstations.settings.manage'),
  ('30000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000a', 'workstations.view');

create function private.expect(ok boolean, what text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FALHOU: %', what; end if; end $$;
create function private.denied(sql text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when insufficient_privilege then return true; end $$;

do $$
declare r jsonb; n integer; a constant text := '10000000-0000-4000-8000-000000000001'; t timestamptz := date_trunc('second', now()) - interval '2 minutes';
begin
  -- Computador: saúde, quedas e recuperações (duas no mesmo instante), verificação do canal e repetição sem duplicar.
  perform set_config('test.uid', '20000000-0000-4000-8000-000000000001', true);
  r := public.workstation_device_health_v1(jsonb_build_object(
    'services', jsonb_build_object('control', jsonb_build_object('s','down','r','channel_lost','since', t), 'print', jsonb_build_object('s','ok'),
                                   'capture', jsonb_build_object('s','down','r','capture_failed','d','falha em C:\Users\Maria\x para maria@exemplo.com eyJabcdefghij.abc.def'),
                                   'intruso', jsonb_build_object('s','down')),
    'events', jsonb_build_array(jsonb_build_object('type','lost','service','control','at',t,'reason','channel_lost'),
                                jsonb_build_object('type','lost','service','server','at',t,'reason','server_unreachable'),
                                jsonb_build_object('type','restored','service','server','at',t + interval '30 seconds','seconds',30),
                                jsonb_build_object('type','lost','service','desconhecido','at',t),
                                jsonb_build_object('type','lost','service','print','at', now() - interval '30 days')),
    'probe', repeat('a', 32)));
  perform private.expect((r->>'probe_sent')::boolean and not (r->>'log_requested')::boolean, 'resposta do computador');
  perform private.expect((select count(*) = 1 from realtime.sent where topic = 'wsdev:' || a and event = 'probe' and private and payload->>'nonce' = repeat('a',32)), 'verificação enviada só ao próprio computador');
  perform private.expect((select count(*) = 3 from public.workstation_events where workstation_id = a::uuid and event_type like 'device.connection_%'), 'três eventos válidos');
  perform public.workstation_device_health_v1(jsonb_build_object('events', jsonb_build_array(jsonb_build_object('type','lost','service','control','at',t))));
  perform private.expect((select count(*) = 3 from public.workstation_events where workstation_id = a::uuid and event_type like 'device.connection_%'), 'reenvio não duplica');
  perform private.expect((select not (health->'services' ? 'intruso') from public.workstations where id = a::uuid), 'serviço desconhecido ignorado');
  perform private.expect((select health->'services'->'capture'->>'d' !~ '(Maria|@|eyJ)' from public.workstations where id = a::uuid), 'detalhe sem dados pessoais');
  perform private.expect(private.ws_redact_v1('password=abc123 refresh_token: xyz C:/Users/Ana/x C:\\Users\\Bia\\y') !~ '(abc123|xyz|Ana|Bia)', 'segredos curtos e outros separadores');
  perform private.expect((public.workstation_device_health_v1(jsonb_build_object('probe', repeat('b', 32)))->>'probe_sent')::boolean = false, 'verificação limitada a uma a cada 30 s');
  perform private.expect(private.ws_health_services_v1('{"print":{"s":"ok","since":"infinity"}}') #>> '{print,since}' is null, 'data absurda descartada');

  -- Registro técnico só quando pedido.
  r := public.workstation_device_log_v1('["linha"]'::jsonb);
  perform private.expect(not (r->>'ok')::boolean, 'registro sem pedido é recusado');

  -- CRM: resumo, diagnóstico e pedido de registro.
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000001', true);
  r := public.workstation_health_overview_v1('00000000-0000-4000-8000-00000000000a');
  perform private.expect(jsonb_array_length(r->'stations') = 1 and r#>>'{stations,0,status}' = 'degraded' and jsonb_array_length(r#>'{stations,0,down}') = 2, 'resumo de falha');
  perform public.workstation_log_request_v1(a::uuid);
  perform public.workstation_log_request_v1(a::uuid);
  perform private.expect((select count(*) = 1 from public.workstation_events where event_type = 'diagnostic.log_requested' and actor_user_id = auth.uid()), 'pedido auditado uma vez');

  perform set_config('test.uid', '20000000-0000-4000-8000-000000000001', true);
  r := public.workstation_device_health_v1('{}'::jsonb);
  perform private.expect((r->>'log_requested')::boolean, 'computador vê o pedido');
  r := public.workstation_device_log_v1(jsonb_build_array('token eyJhbGciOiJIUzI1NiJ9.abc.def', 'em C:\Users\Joao\AppData', repeat('k', 60), 'sync: ok'));
  perform private.expect((r->>'ok')::boolean, 'registro aceito');

  perform set_config('test.uid', '30000000-0000-4000-8000-000000000001', true);
  r := public.workstation_diagnostics_v1(a::uuid);
  perform private.expect(r#>>'{log,lines,0}' = 'token [token]' and r#>>'{log,lines,1}' = 'em C:\Users\[usuario]\AppData' and r#>>'{log,lines,2}' = '[token]' and r#>>'{log,lines,3}' = 'sync: ok', 'registro sem segredos');
  perform private.expect(jsonb_array_length(r->'events') = 3, 'histórico no diagnóstico');
  perform private.expect(exists (select 1 from public.workstation_events where detail->>'what' = 'diagnostics' and actor_user_id = auth.uid()), 'leitura auditada');

  -- Sem a permissão de auditoria, o diagnóstico não traz sessões; sem a de administração, o resumo não traz o texto da falha.
  insert into public.workstation_live_sessions (workstation_id, organization_id, status) values (a::uuid, '00000000-0000-4000-8000-00000000000a', 'ended');
  perform private.expect(jsonb_array_length(public.workstation_diagnostics_v1(a::uuid)->'sessions') = 1, 'sessões com auditoria');
  perform private.expect(public.workstation_health_overview_v1('00000000-0000-4000-8000-00000000000a') #>> '{stations,0,down,0,detail}' is not null, 'texto da falha para quem administra');
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000003', true);
  r := public.workstation_diagnostics_v1(a::uuid);
  perform private.expect(jsonb_array_length(r->'sessions') = 0 and not (r->>'sessions_allowed')::boolean, 'sessões sem auditoria');
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000002', true);
  perform private.expect(public.workstation_health_overview_v1('00000000-0000-4000-8000-00000000000a') #>> '{stations,0,down,0,detail}' is null, 'texto da falha oculto');

  -- A cota dos eventos de conexão não consome a do sincronismo.
  insert into public.workstation_events (organization_id, workstation_id, event_type, occurred_at)
    select '00000000-0000-4000-8000-00000000000a', a::uuid, 'device.connection_lost', now() - g * interval '1 second' from generate_series(1, 320) g;
  perform public.workstation_device_sync_v1(jsonb_build_object('id', a));
  select count(*) into n from public.workstation_events where workstation_id = a::uuid and event_type = 'device.update_failed';
  perform private.expect(n = 1, 'falha de atualização registrada apesar das quedas');

  -- Isolamento e permissões.
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000001', true);
  perform private.expect(private.denied('select public.workstation_diagnostics_v1(''10000000-0000-4000-8000-000000000002'')'), 'diagnóstico de outra empresa');
  perform private.expect(private.denied('select public.workstation_health_overview_v1(''00000000-0000-4000-8000-00000000000b'')'), 'resumo de outra empresa');
  perform private.expect(private.denied('select public.workstation_log_request_v1(''10000000-0000-4000-8000-000000000002'')'), 'registro de outra empresa');
  perform private.expect(private.denied('select public.workstation_update_pilot_set_v1(''10000000-0000-4000-8000-000000000002'', true)'), 'prévia em outra empresa');
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000002', true);
  perform private.expect(private.denied('select public.workstation_diagnostics_v1(''10000000-0000-4000-8000-000000000001'')'), 'somente ver não abre o diagnóstico');
  perform private.expect(private.denied('select public.workstation_update_pilot_set_v1(''10000000-0000-4000-8000-000000000001'', true)'), 'somente ver não muda o canal');
  perform set_config('test.uid', '30000000-0000-4000-8000-000000000001', true);
  perform private.expect(private.denied('select public.workstation_device_health_v1(''{}'')'), 'usuário não se passa por computador');

  -- Prévia em um computador só; os demais continuam no canal da empresa.
  perform private.expect(private.ws_screen_sync_v1(a::uuid)#>>'{update,channel}' = 'stable', 'canal da empresa');
  perform public.workstation_update_pilot_set_v1(a::uuid, true);
  perform private.expect(private.ws_screen_sync_v1(a::uuid)#>>'{update,channel}' = 'prerelease', 'computador na prévia');
  perform private.expect(private.ws_screen_sync_v1('10000000-0000-4000-8000-000000000002')#>>'{update,channel}' = 'stable', 'outro computador no estável');
  perform public.workstation_update_pilot_set_v1(a::uuid, false);
  perform private.expect(private.ws_screen_sync_v1(a::uuid)#>>'{update,channel}' = 'stable', 'voltou ao canal da empresa');

  -- Privilégios.
  perform private.expect(has_function_privilege('workstation_device', 'public.workstation_device_health_v1(jsonb)', 'execute')
    and not has_function_privilege('authenticated', 'public.workstation_device_health_v1(jsonb)', 'execute')
    and not has_function_privilege('anon', 'public.workstation_health_overview_v1(uuid)', 'execute')
    and not has_function_privilege('workstation_device', 'public.workstation_diagnostics_v1(uuid)', 'execute')
    and not has_table_privilege('authenticated', 'public.workstation_diagnostics', 'select'), 'privilégios');
  -- Revogação apaga o que foi coletado; a limpeza diária apaga o vencido.
  update public.workstations set status = 'revoked' where id = a::uuid;
  perform private.expect((select health is null and log_requested_at is null from public.workstations where id = a::uuid)
    and not exists (select 1 from public.workstation_diagnostics where workstation_id = a::uuid), 'revogação limpa');
  insert into public.workstation_diagnostics (workstation_id, organization_id, collected_at)
    values ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-00000000000b', now() - interval '8 days');
  perform private.ws_maintenance_v1();
  perform private.expect(not exists (select 1 from public.workstation_diagnostics), 'limpeza diária');
  raise notice 'workstations-health: OK';
end $$;
