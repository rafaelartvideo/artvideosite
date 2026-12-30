-- Avisos padrão por empresa em banco descartável: importação única, versão, travas e privilégios.
-- Depende do estado deixado pelos testes anteriores do catálogo.
do $test$
declare
  union_org constant uuid := '10000000-0000-4000-8000-000000000001';
  org_a constant uuid := '10000000-0000-4000-8000-000000000002';
  admin_id constant text := '20000000-0000-4000-8000-000000000001';
  user_a constant text := '20000000-0000-4000-8000-000000000002';
  queue_on constant uuid := '30000000-0000-4000-8000-0000000000a1';
  queue_off constant uuid := '30000000-0000-4000-8000-0000000000a2';
  queue_other_voice constant uuid := '30000000-0000-4000-8000-0000000000a3';
  busy_sha constant text := repeat('1', 64);
  v jsonb; audio uuid; n integer; denied boolean;
begin
  insert into public.pbx_queues (id, organization_id) values (queue_on, union_org), (queue_off, union_org), (queue_other_voice, union_org);
  insert into public.pbx_queue_reception (queue_id, organization_id, enabled, voice) values
    (queue_on, union_org, true, 'feminino'), (queue_off, union_org, false, 'feminino'), (queue_other_voice, union_org, true, 'masculino');
  assert (select count(*) from public.pbx_audio_org_defaults) = 0, 'a migration criou aviso padrão';

  denied := false; begin perform public.pbx_catalog_import_default(org_a, 'busy', 'feminino', busy_sha, 4, 64044);
  exception when insufficient_privilege then denied := true; end; assert denied, 'empresa comum importou';
  denied := false; begin perform public.pbx_catalog_import_default(union_org, 'welcome', 'feminino', busy_sha, 4, 64044);
  exception when check_violation then denied := true; end; assert denied, 'função fora da lista';

  v := public.pbx_catalog_import_default(union_org, 'busy', 'feminino', busy_sha, 4, 64044);
  assert (v ->> 'imported')::boolean, 'não importou';
  audio := (v ->> 'audio_id')::uuid;
  assert (select provisioning_status from public.pbx_queues where id = queue_on) = 'applied', 'importar os mesmos bytes reaplicou a fila';
  v := public.pbx_catalog_import_default(union_org, 'busy', 'feminino', repeat('2', 64), 4, 64044);
  assert not (v ->> 'imported')::boolean, 'importou duas vezes';
  select count(*) into n from public.pbx_catalog_audio_versions where audio_id = audio; assert n = 1, 'segunda importação criou versão';
  assert (select availability from public.pbx_catalog_audio where id = audio) = 'selected', 'não ficou exclusivo';
  perform set_config('request.jwt.claim.sub', user_a, false);
  assert position(audio::text in public.pbx_catalog_for_company(org_a)::text) = 0, 'outra empresa vê o exclusivo';

  perform set_config('request.jwt.claim.sub', admin_id, false);
  assert position(union_org::text in (select x -> 'defaults' from jsonb_array_elements(public.pbx_catalog_admin() -> 'audios') x
    where x ->> 'id' = audio::text)::text) > 0, 'uso como padrão não aparece';
  denied := false; begin perform public.pbx_catalog_delete(audio); exception when check_violation then denied := true; end; assert denied, 'excluiu aviso padrão';
  denied := false; begin perform public.pbx_catalog_save(audio, 'x1', 'musica_espera', null, 'feminino', 'selected', array[union_org], true);
  exception when check_violation then denied := true; end; assert denied, 'categoria incompatível';
  denied := false; begin perform public.pbx_catalog_save(audio, 'x1', 'aviso_especial', null, 'masculino', 'selected', array[union_org], true);
  exception when check_violation then denied := true; end; assert denied, 'voz trocada';

  -- Fila que não pode ser reaplicada agora: o padrão continua na versão anterior e é tentado de novo.
  insert into public.fixture_blocked_queue values (queue_on);
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, repeat('5', 64), 4, 64044);
  assert v ->> 'targets_requeued' = '0' and v ->> 'targets_deferred' = '1', 'adiamento: ' || v::text;
  assert (select h.sha256 from public.pbx_audio_org_defaults d join public.pbx_catalog_audio_versions h on h.id = d.version_id
    where d.audio_id = audio) = busy_sha, 'padrão avançou sem reaplicar a fila';
  delete from public.fixture_blocked_queue;

  -- Nova versão: o padrão acompanha e só a fila que toca o aviso (mesma voz, recepção ativa) é reaplicada.
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, repeat('3', 64), 4, 64044);
  assert v ->> 'targets_requeued' = '1', 'reaplicação: ' || v::text;
  assert (select provisioning_status from public.pbx_queues where id = queue_on) = 'pending', 'fila ativa não reaplicada';
  assert (select provisioning_status from public.pbx_queues where id = queue_off) = 'applied', 'fila sem recepção reaplicada';
  assert (select provisioning_status from public.pbx_queues where id = queue_other_voice) = 'applied', 'fila de outra voz reaplicada';
  assert (select d.version_id = a.current_version_id from public.pbx_audio_org_defaults d join public.pbx_catalog_audio a on a.id = d.audio_id
    where d.audio_id = audio), 'padrão não acompanhou a versão';

  -- Sem acesso: mantém a versão já usada e não recebe novas.
  update public.pbx_queues set provisioning_status = 'applied';
  v := public.pbx_catalog_save(audio, 'x1', 'aviso_especial', null, 'feminino', 'selected', array[org_a], false);
  assert v ->> 'companies_in_transition' = '1', 'transição: ' || v::text;
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, repeat('4', 64), 4, 64044);
  assert v ->> 'targets_requeued' = '0', 'sem acesso recebeu versão nova';
  assert (select h.sha256 from public.pbx_audio_org_defaults d join public.pbx_catalog_audio_versions h on h.id = d.version_id
    where d.audio_id = audio) = repeat('3', 64), 'perdeu a versão aplicada';

  set local role authenticated;
  denied := false; begin perform 1 from public.pbx_audio_org_defaults; exception when insufficient_privilege then denied := true; end; assert denied, 'tabela aberta ao CRM';
  denied := false; begin perform public.pbx_catalog_import_default(union_org, 'timeout', 'feminino', busy_sha, 4, 64044);
  exception when insufficient_privilege then denied := true; end; assert denied, 'CRM importou';
  set local role service_role;
  select count(*) into n from public.pbx_audio_org_defaults; assert n = 1, 'ponte não lê os padrões';
  denied := false; begin delete from public.pbx_audio_org_defaults; exception when insufficient_privilege then denied := true; end; assert denied, 'serviço apaga padrão';
  reset role;
end $test$;
