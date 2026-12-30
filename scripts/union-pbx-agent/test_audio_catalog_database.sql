-- Regras do catálogo em banco descartável: isolamento entre empresas, transição, travas e privilégios.
do $test$
declare
  union_org constant uuid := '10000000-0000-4000-8000-000000000001';
  org_a constant uuid := '10000000-0000-4000-8000-000000000002';
  org_b constant uuid := '10000000-0000-4000-8000-000000000003';
  admin_id constant text := '20000000-0000-4000-8000-000000000001';
  user_a constant text := '20000000-0000-4000-8000-000000000002';
  user_b constant text := '20000000-0000-4000-8000-000000000003';
  queue_a constant uuid := '30000000-0000-4000-8000-000000000002';
  queue_b constant uuid := '30000000-0000-4000-8000-000000000003';
  flow_b constant uuid := '40000000-0000-4000-8000-000000000003';
  sha1 constant text := repeat('a', 64);
  sha2 constant text := repeat('b', 64);
  sha3 constant text := repeat('c', 64);
  v jsonb; audio uuid; music uuid; own uuid; n integer; denied boolean;
begin
  assert (select count(*) from public.pbx_preview_publications where source = 'custom') = 1, 'prévia existente não foi preservada';
  assert (select count(*) from public.pbx_audio_selections) = 0, 'a migration ativou áudio em alguma fila';

  -- Empresa não administra o catálogo nem vê a infraestrutura.
  perform set_config('request.jwt.claim.sub', user_b, false);
  denied := false; begin perform public.pbx_catalog_admin(); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa leu o catálogo global';
  denied := false; begin perform public.pbx_platform_release_status(); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa leu a infraestrutura';
  assert not public.pbx_catalog_authorize_upload(null, org_b), 'envio próprio sem liberação';

  v := public.pbx_catalog_register_version(admin_id::uuid, null, null, 'Boas-vindas', 'boas_vindas', null, null, sha1, 5, 80044);
  audio := (v ->> 'audio_id')::uuid;
  assert position(audio::text in public.pbx_catalog_for_company(org_b)::text) = 0, 'áudio novo apareceu antes da disponibilidade';

  -- Exclusivo da empresa B.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_save(audio, 'Boas-vindas', 'boas_vindas', null, null, 'selected', array[org_b], true);
  perform set_config('request.jwt.claim.sub', user_b, false);
  assert position(audio::text in public.pbx_catalog_for_company(org_b)::text) > 0, 'B não vê o exclusivo';
  assert private.pbx_catalog_object_access(sha1 || '.wav'), 'B não ouve o exclusivo';
  denied := false; begin perform public.pbx_save_audio_selection(org_b, 'queue', queue_b, jsonb_build_object('welcome', audio));
  exception when check_violation then denied := true; end; assert denied, 'agente antigo aceitou catálogo';
  perform set_config('request.jwt.claim.sub', user_a, false);
  assert position(audio::text in public.pbx_catalog_for_company(org_a)::text) = 0, 'A vê o exclusivo de B';
  assert not private.pbx_catalog_object_access(sha1 || '.wav'), 'A ouve o exclusivo de B';
  denied := false; begin perform public.pbx_catalog_for_company(org_b); exception when insufficient_privilege then denied := true; end; assert denied, 'A consultou B';
  denied := false; begin perform public.pbx_save_audio_selection(org_a, 'queue', queue_b, jsonb_build_object('welcome', audio));
  exception when insufficient_privilege then denied := true; end; assert denied, 'A alterou fila de B';

  -- Disponível para todas; B usa em fluxo e fila, A usa em fila.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_save(audio, 'Boas-vindas', 'boas_vindas', null, null, 'all', null, true);
  update public.pbx_agents set audio_catalog_ready_at = now();
  perform set_config('request.jwt.claim.sub', user_b, false);
  perform public.pbx_save_audio_selection(org_b, 'flow', flow_b, jsonb_build_object('welcome', audio));
  perform public.pbx_save_audio_selection(org_b, 'queue', queue_b, jsonb_build_object('welcome', audio));
  assert (select provisioning_status from public.pbx_queues where id = queue_b) = 'pending', 'fila não foi reaplicada';
  perform set_config('request.jwt.claim.sub', user_a, false);
  perform public.pbx_save_audio_selection(org_a, 'queue', queue_a, jsonb_build_object('welcome', audio));

  update public.pbx_queues set provisioning_status = 'applied';
  update public.pbx_call_flows set provisioning_status = 'applied';
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, sha2, 5, 80044);
  assert v ->> 'targets_requeued' = '3' and v ->> 'targets_deferred' = '0', 'fluxo antes da fila: ' || v::text;

  -- Destino indisponível em uma empresa não impede as demais.
  update public.pbx_queues set provisioning_status = 'applied';
  update public.pbx_call_flows set provisioning_status = 'applied';
  update public.pbx_queues set provisioning_status = 'failed' where id = queue_b;
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, sha3, 5, 80044);
  assert v ->> 'targets_requeued' = '2' and v ->> 'targets_deferred' = '1', 'isolamento por destino: ' || v::text;
  assert (select s.version_id <> a.current_version_id from public.pbx_audio_selections s join public.pbx_catalog_audio a on a.id = s.audio_id
    where s.target_id = flow_b), 'fluxo adiado perdeu a versão anterior';
  update public.pbx_queues set provisioning_status = 'applied';
  perform set_config('request.jwt.claim.sub', admin_id, false);
  v := public.pbx_catalog_save(audio, 'Boas-vindas', 'boas_vindas', null, null, 'all', null, true);
  assert v ->> 'targets_deferred' = '0', 'adiado não foi retomado';

  denied := false; begin perform public.pbx_catalog_delete(audio); exception when check_violation then denied := true; end; assert denied, 'excluiu áudio em uso';

  -- Retirada da disponibilidade: quem usa continua com a versão aplicada e não recebe novas.
  v := public.pbx_catalog_save(audio, 'Boas-vindas', 'boas_vindas', null, null, 'union', '{}', true);
  assert v ->> 'companies_in_transition' = '2', 'transição: ' || v::text;
  v := public.pbx_catalog_register_version(admin_id::uuid, audio, null, null, null, null, null, repeat('d', 64), 5, 80044);
  assert v ->> 'targets_requeued' = '0', 'empresa sem acesso recebeu versão nova';
  perform set_config('request.jwt.claim.sub', user_b, false);
  assert (public.pbx_audio_selection(org_b, 'queue', queue_b) -> 0 ->> 'revoked')::boolean, 'transição não sinalizada';
  assert private.pbx_catalog_object_access(sha3 || '.wav') and not private.pbx_catalog_object_access(repeat('d', 64) || '.wav'), 'acesso fora da versão fixada';

  -- Papel do CRM: tabelas fechadas, sem gravação direta no bucket e sem registrar versão.
  insert into storage.objects (bucket_id, name) values ('pbx-audio-catalog', sha3 || '.wav');
  set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'pbx-audio-catalog'; assert n = 1, 'B não lê o objeto fixado';
  select count(*) into n from public.pbx_preview_publications where organization_id <> org_b; assert n = 0, 'prévias de outra empresa';
  denied := false; begin perform 1 from public.pbx_catalog_audio; exception when insufficient_privilege then denied := true; end; assert denied, 'tabela aberta ao CRM';
  denied := false; begin perform public.pbx_catalog_register_version(user_b::uuid, null, null, 'x', 'outros', null, null, sha1, 5, 80044);
  exception when insufficient_privilege then denied := true; end; assert denied, 'CRM registrou versão';
  denied := false; begin insert into storage.objects (bucket_id, name) values ('pbx-audio-catalog', sha1 || '.wav');
  exception when insufficient_privilege then denied := true; end; assert denied, 'upload direto no bucket';
  perform set_config('request.jwt.claim.sub', user_a, false);
  select count(*) into n from storage.objects where bucket_id = 'pbx-audio-catalog'; assert n = 1, 'A não lê a versão que usa';
  set local role anon;
  select count(*) into n from storage.objects where bucket_id = 'pbx-audio-catalog'; assert n = 0, 'anônimo lê o catálogo';
  set local role service_role;
  denied := false; begin delete from public.pbx_audio_selections; exception when insufficient_privilege then denied := true; end; assert denied, 'serviço apaga seleções';
  denied := false; begin truncate public.pbx_catalog_audio_audit; exception when insufficient_privilege then denied := true; end; assert denied, 'serviço apaga auditoria';
  reset role;
  denied := false; begin truncate public.pbx_catalog_audio_audit; exception when check_violation then denied := true; end; assert denied, 'auditoria truncável';
  denied := false; begin update public.pbx_catalog_audio_audit set action = 'x'; exception when check_violation then denied := true; end; assert denied, 'auditoria editável';

  -- Áudio próprio e limite de duração.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_set_own_uploads(org_b, true);
  perform set_config('request.jwt.claim.sub', user_b, false);
  assert public.pbx_catalog_authorize_upload(null, org_b), 'liberação não valeu';
  perform set_config('request.jwt.claim.sub', user_a, false);
  assert not public.pbx_catalog_authorize_upload(null, org_b), 'A publica em nome de B';
  own := (public.pbx_catalog_register_version(user_b::uuid, null, org_b, 'Próprio', 'boas_vindas', null, null, repeat('e', 64), 5, 80044) ->> 'audio_id')::uuid;
  assert not public.pbx_catalog_authorize_upload(own, org_a), 'A substitui o áudio próprio de B';
  insert into storage.objects (bucket_id, name) values ('pbx-audio-catalog', repeat('e', 64) || '.wav');
  set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'pbx-audio-catalog' and name = repeat('e', 64) || '.wav'; assert n = 0, 'A lê o arquivo próprio de B';
  assert position(own::text in public.pbx_catalog_for_company(org_a)::text) = 0, 'A lista o áudio próprio de B';
  perform set_config('request.jwt.claim.sub', user_b, false);
  select count(*) into n from storage.objects where bucket_id = 'pbx-audio-catalog' and name = repeat('e', 64) || '.wav'; assert n = 1, 'B não lê o próprio arquivo';
  reset role;
  perform set_config('request.jwt.claim.sub', admin_id, false);
  denied := false; begin perform public.pbx_catalog_save(own, 'Próprio', 'boas_vindas', null, null, 'all', null, true);
  exception when check_violation then denied := true; end; assert denied, 'áudio próprio virou global';
  music := (public.pbx_catalog_register_version(admin_id::uuid, null, null, 'Espera', 'musica_espera', null, null, repeat('f', 64), 120, 1920044) ->> 'audio_id')::uuid;
  denied := false; begin perform public.pbx_catalog_save(music, 'Espera', 'aviso_periodico', null, null, 'union', '{}', true);
  exception when check_violation then denied := true; end; assert denied, 'música longa virou aviso';
  denied := false; begin perform public.pbx_catalog_register_version(admin_id::uuid, null, null, 'Longo', 'outros', null, null, repeat('9', 64), 61, 976044);
  exception when check_violation then denied := true; end; assert denied, 'aviso acima de 60 s';
  assert position(union_org::text in public.pbx_platform_release_status()::text) > 0, 'central da Union fora da situação';
end $test$;
