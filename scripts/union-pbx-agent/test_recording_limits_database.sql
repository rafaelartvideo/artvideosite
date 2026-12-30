-- Limites de gravação: tetos da Union, ilimitado, retenção, capacidade, limpeza e isolamento.
-- A chamada começa depois da política salva (o banco recusa o contrário).
create function private.fixture_call(p_org uuid) returns jsonb
language plpgsql as $$
declare v_id uuid := gen_random_uuid(); v_event text := 'e' || replace(gen_random_uuid()::text, '-', ''); v_start timestamptz := clock_timestamp();
begin
  insert into public.pbx_call_logs values (v_id, p_org, (select id from public.pbx_agents where organization_id = p_org limit 1),
    v_event, 'inbound', v_start, 'ANSWERED', v_start, v_start + interval '1 millisecond', 60);
  return jsonb_build_object('event_id', v_event);
end $$;

create function private.fixture_upload(p_org uuid, p_size bigint) returns jsonb language plpgsql as $$
declare v jsonb := private.fixture_call(p_org); r jsonb;
begin
  r := private.pbx_prepare_recording_upload((select id from public.pbx_agents where organization_id = p_org limit 1),
    v || jsonb_build_object('policy_revision', (select revision from private.pbx_recording_policy_versions
      where organization_id = p_org and (policy->>'enabled')::boolean order by created_at desc limit 1),
      'scope', 'inbound', 'size_bytes', p_size, 'sha256', repeat('a', 64), 'duration_seconds', 30));
  if r ? 'blocked' then return r; end if;
  insert into storage.objects (bucket_id, name, metadata) values ('pbx-call-recordings', r->>'storage_path', jsonb_build_object('size', p_size::text));
  assert private.pbx_finish_recording_upload((select id from public.pbx_agents where organization_id = p_org limit 1), (r->>'id')::uuid), 'envio não concluído';
  return r;
end $$;

do $test$
declare
  admin_id text := '20000000-0000-4000-8000-000000000001';
  user_a text := '20000000-0000-4000-8000-000000000002';
  user_b text := '20000000-0000-4000-8000-000000000003';
  org_a uuid := '10000000-0000-4000-8000-000000000002';
  org_b uuid := '10000000-0000-4000-8000-000000000003';
  agent_a uuid; agent_b uuid; v jsonb; r jsonb; first_b uuid; denied boolean; base jsonb; days interval;
begin
  select id into agent_a from public.pbx_agents where organization_id = org_a;
  select id into agent_b from public.pbx_agents where organization_id = org_b;
  assert (select retention_days = 90 and quota_bytes = 10737418240 and not retention_unlimited and not storage_unlimited and not enabled
    and revision = '50000000-0000-4000-8000-000000000001' from public.pbx_recording_policies where organization_id = org_a), 'política existente mudou';
  base := jsonb_build_object('enabled', true, 'scopes', array['inbound'], 'notice_enabled', false, 'purpose', 'Qualidade',
    'legal_basis', 'consent', 'information_reference', 'Aviso ao cliente', 'retention_days', 30, 'quota_bytes', 1073741824);

  -- Sem configuração da Union valem os tetos anteriores.
  perform set_config('request.jwt.claim.sub', user_a, false);
  v := public.pbx_recording_usage(org_a);
  assert v->'limits'->>'retention_max_days' = '90' and v->'limits'->>'storage_max_bytes' = '10737418240', 'tetos padrão: ' || v::text;
  denied := false; begin perform private.pbx_save_recording_policy(org_a, base || '{"retention_days":91}', true); exception when check_violation then denied := true; end; assert denied, 'retenção acima do teto';
  denied := false; begin perform private.pbx_save_recording_policy(org_a, base || '{"quota_bytes":11811160064}', true); exception when check_violation then denied := true; end; assert denied, 'espaço acima do teto';
  denied := false; begin perform private.pbx_save_recording_policy(org_a, base || '{"retention_unlimited":true}', true); exception when check_violation then denied := true; end; assert denied, 'retenção ilimitada sem autorização';
  denied := false; begin perform private.pbx_save_recording_policy(org_a, base || '{"storage_unlimited":true}', true); exception when check_violation then denied := true; end; assert denied, 'espaço ilimitado sem autorização';
  denied := false; begin perform public.pbx_recording_set_limits(org_a, '{"retention_unlimited":true}'); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa ampliou o próprio limite';
  denied := false; begin perform public.pbx_recording_set_ceiling(1099511627776); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa alterou o teto';
  denied := false; begin perform public.pbx_recording_admin(); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa vê a administração';
  denied := false; begin perform public.pbx_recording_usage(org_b); exception when insufficient_privilege then denied := true; end; assert denied, 'A vê o consumo de B';

  -- Ilimitado nas duas pontas, com a central recebendo valores que ela aceita.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_recording_set_limits(org_a, '{"retention_unlimited":true,"storage_unlimited":true}');
  perform set_config('request.jwt.claim.sub', user_a, false);
  perform private.pbx_save_recording_policy(org_a, base || '{"retention_unlimited":true,"storage_unlimited":true}', true);
  v := private.pbx_poll_recording_policy(agent_a);
  assert (v->>'enabled')::boolean and v->>'retention_days' = '90' and v->>'quota_bytes' = '10737418240' and not v ? 'retention_unlimited' and not v ? 'storage_unlimited', 'central: ' || v::text;
  r := private.fixture_upload(org_a, 1000000);
  assert (r->>'expires_at')::timestamptz < now() + interval '90 days 1 minute', 'envio pendente precisa ter prazo';
  assert (select expires_at = 'infinity' from public.pbx_call_recordings where id = (r->>'id')::uuid), 'gravação confirmada deve ficar sem expiração';
  assert private.pbx_authorize_recording_playback((r->>'id')::uuid)->>'expires_at' = 'infinity', 'reprodução da gravação sem expiração';
  assert jsonb_array_length(private.pbx_claim_recording_purge(agent_a)) = 0, 'apagaria gravação sem expiração';
  v := public.pbx_recording_usage(org_a);
  assert v->'quota_bytes' = 'null'::jsonb and v->'retention_days' = 'null'::jsonb and v->'available_bytes' = 'null'::jsonb and v->>'used_bytes' = '1000000'
    and v->>'total' = '1' and v->'next_expiry_at' = 'null'::jsonb and v->>'unlimited_count' = '1', 'consumo ilimitado: ' || v::text;

  -- Limitado; reduzir o teto vale só para as próximas gravações.
  perform set_config('request.jwt.claim.sub', user_b, false);
  perform private.pbx_save_recording_policy(org_b, base, true);
  r := private.fixture_upload(org_b, 1000000); first_b := (r->>'id')::uuid;
  select expires_at - created_at into days from public.pbx_call_recordings where id = first_b;
  assert days > interval '29 days' and days <= interval '30 days 1 minute', 'retenção de 30 dias: ' || days::text;
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_recording_set_limits(org_b, '{"retention_max_days":10}');
  r := private.fixture_upload(org_b, 1000000);
  assert (r->>'expires_at')::timestamptz < now() + interval '10 days 1 minute', 'teto novo não aplicado';
  assert (select expires_at - created_at > interval '29 days' from public.pbx_call_recordings where id = first_b), 'expiração antiga alterada';

  -- Capacidade: sem espaço não há erro, nada é apagado e ampliar libera o envio.
  perform public.pbx_recording_set_limits(org_b, '{"storage_max_bytes":67108864}');
  r := private.fixture_upload(org_b, 66000000);
  assert r->>'blocked' = 'company', 'limite da empresa: ' || r::text;
  assert (select count(*) from public.pbx_call_recordings where organization_id = org_b and status = 'ready') = 2, 'gravação apagada para abrir espaço';
  perform set_config('request.jwt.claim.sub', user_b, false);
  v := public.pbx_recording_usage(org_b);
  assert v->>'blocked_reason' = 'company' and v->>'quota_bytes' = '67108864', 'bloqueio não informado: ' || v::text;
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_recording_set_limits(org_b, '{"storage_max_bytes":1073741824}');
  r := private.fixture_upload(org_b, 66000000);
  assert not r ? 'blocked', 'ampliação não liberou';
  assert (select blocked_at is null from public.pbx_recording_state where organization_id = org_b), 'bloqueio não removido';

  -- Teto da plataforma protege mesmo quem é ilimitado.
  perform public.pbx_recording_set_ceiling(1073741824);
  insert into public.pbx_call_recordings (id, organization_id, agent_id, call_log_id, event_id, policy_revision, scope, size_bytes, sha256, duration_seconds, storage_path, status, expires_at, created_at)
  select x.id, org_a, agent_a, gen_random_uuid(), 'f' || x.n, gen_random_uuid(), 'inbound', 134217728, repeat('b', 64), 10, org_a || '/' || x.id || '.wav', 'ready', now() + interval '1 day', now()
  from (select gen_random_uuid() as id, n from generate_series(1, 8) n) x;
  r := private.fixture_upload(org_a, 1000000);
  assert r->>'blocked' = 'platform', 'teto da plataforma: ' || r::text;
  r := private.fixture_upload(org_b, 1000000);
  assert not r ? 'blocked', 'empresa com cota parada pelo consumo das outras';
  perform public.pbx_recording_set_ceiling(107374182400);

  -- Limpeza: exclui o vencido, audita e mantém a chamada.
  update public.pbx_call_recordings set expires_at = now() - interval '1 minute' where id = first_b;
  assert jsonb_array_length(private.pbx_claim_recording_purge(agent_b)) = 1, 'vencida não reivindicada';
  delete from storage.objects where name = org_b || '/' || first_b || '.wav';
  assert private.pbx_finish_recording_purge(agent_b, first_b), 'limpeza não concluída';
  assert (select status = 'deleted' and deleted_at is not null from public.pbx_call_recordings where id = first_b), 'sem data de exclusão';
  assert exists (select 1 from public.pbx_recording_audit where recording_id = first_b and action = 'expired_deleted'), 'exclusão sem auditoria';
  assert exists (select 1 from public.pbx_call_logs l join public.pbx_call_recordings c on c.call_log_id = l.id where c.id = first_b), 'histórico perdido';
  perform public.pbx_note_recording_cleanup(0);
  perform public.pbx_note_recording_cleanup(1);
  assert (select last_run_at is not null and last_failure_at is not null and deleted_total = 1 from public.pbx_recording_cleanup), 'execução não registrada';

  -- Plano: base, adicional e substituição.
  insert into public.platform_subscriptions (id, organization_id, plan_id, status) values ('60000000-0000-4000-8000-000000000001', org_b, '60000000-0000-4000-8000-000000000002', 'active');
  perform public.pbx_recording_set_limits(org_b, '{"storage_source":"plan","storage_max_bytes":67108864}');
  assert private.pbx_recording_limits_of(org_b)->>'storage_max_bytes' = '67108864', 'plano sem limite deve usar o da empresa';
  insert into public.platform_billing_plan_limits values ('60000000-0000-4000-8000-000000000002', 'pbx_recording_storage_bytes', 209715200);
  insert into public.platform_billing_addons values ('60000000-0000-4000-8000-000000000003', true, '{"pbx_recording_storage_bytes":1000}');
  insert into public.platform_subscription_addons (subscription_id, addon_id, quantity, status) values ('60000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000003', 2, 'active');
  assert private.pbx_recording_limits_of(org_b)->>'storage_max_bytes' = '209717200', 'plano com adicional';
  insert into public.platform_subscription_limit_overrides values ('60000000-0000-4000-8000-000000000001', 'pbx_recording_storage_bytes', 'replace', 300000000);
  assert private.pbx_recording_limits_of(org_b)->>'storage_max_bytes' = '300000000', 'plano substituído';

  -- Gravação não liberada: a central recebe desativada e a empresa não reativa.
  perform public.pbx_recording_set_limits(org_b, '{"recording_allowed":false}');
  assert not (private.pbx_poll_recording_policy(agent_b)->>'enabled')::boolean, 'central continua gravando';
  perform set_config('request.jwt.claim.sub', user_b, false);
  denied := false; begin perform private.pbx_save_recording_policy(org_b, base, true); exception when check_violation then denied := true; end; assert denied, 'ativou sem liberação';

  -- Depois da revogação (com folga), a nuvem não guarda chamada nova.
  update public.pbx_recording_limits set recording_revoked_at = now() - interval '1 hour' where organization_id = org_b;
  r := private.fixture_upload(org_b, 1000);
  assert r->>'blocked' = 'revoked', 'guardou chamada sem liberação: ' || r::text;
  -- Desativar continua possível mesmo com valores acima do limite atual.
  perform private.pbx_save_recording_policy(org_b, base || '{"enabled":false,"retention_days":3650}', false);
  assert not (select enabled from public.pbx_recording_policies where organization_id = org_b), 'não desativou';

  -- Gravações sem expiração: prévia não altera; confirmação define prazo, com 24 h de folga, e audita.
  denied := false; begin perform public.pbx_recording_expire_unlimited(org_a, 30, true); exception when insufficient_privilege then denied := true; end; assert denied, 'B definiu prazo de A';
  perform set_config('request.jwt.claim.sub', user_a, false);
  v := public.pbx_recording_expire_unlimited(org_a, 30, false);
  assert v->>'affected' = '1' and v->>'due' = '0', 'prévia: ' || v::text;
  assert (select count(*) from public.pbx_call_recordings where organization_id = org_a and expires_at = 'infinity') = 1, 'prévia alterou';
  v := public.pbx_recording_expire_unlimited(org_a, 30, true);
  assert not exists (select 1 from public.pbx_call_recordings where organization_id = org_a and (keep_forever or expires_at = 'infinity')), 'prazo não aplicado';
  assert exists (select 1 from public.pbx_recording_audit where organization_id = org_a and action = 'retention_applied'), 'prazo sem auditoria';

  perform set_config('request.jwt.claim.sub', admin_id, false);
  insert into storage.objects (bucket_id, name) values ('pbx-call-recordings', 'sobra.wav');
  v := public.pbx_recording_admin();
  assert v->>'orphan_objects' = '1' and jsonb_array_length(v->'companies') >= 2 and v->'platform'->>'ceiling_bytes' = '107374182400', 'administração: ' || v::text;
  denied := false; begin update public.pbx_recording_audit set action = 'x'; exception when check_violation then denied := true; end; assert denied, 'auditoria editável';

  set local role authenticated;
  denied := false; begin perform 1 from public.pbx_recording_limits; exception when insufficient_privilege then denied := true; end; assert denied, 'limites abertos';
  denied := false; begin perform public.pbx_note_recording_cleanup(0); exception when insufficient_privilege then denied := true; end; assert denied, 'CRM registrou limpeza';
  denied := false; begin perform private.pbx_recording_summary(org_b); exception when insufficient_privilege then denied := true; end; assert denied, 'resumo interno exposto';
  set local role anon;
  denied := false; begin perform public.pbx_recording_usage(org_b); exception when insufficient_privilege then denied := true; end; assert denied, 'anônimo vê consumo';
  reset role;
end $test$;
