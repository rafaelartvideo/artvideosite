-- Áudios próprios e limite de armazenamento. Roda depois de test_audio_catalog_database.sql, no mesmo banco.
do $test$
declare
  admin_id text := '20000000-0000-4000-8000-000000000001';
  user_a text := '20000000-0000-4000-8000-000000000002';
  user_b text := '20000000-0000-4000-8000-000000000003';
  org_a uuid := '10000000-0000-4000-8000-000000000002';
  org_b uuid := '10000000-0000-4000-8000-000000000003';
  queue_b uuid := '30000000-0000-4000-8000-000000000003';
  own uuid; second uuid; v jsonb; denied boolean; used bigint;
begin
  select id into own from public.pbx_catalog_audio where owner_organization_id = org_b;
  perform set_config('request.jwt.claim.sub', user_b, false);
  v := public.pbx_catalog_company_library(org_b);
  assert (v ->> 'used_bytes')::bigint = 80044 and v -> 'limit_bytes' = 'null'::jsonb and jsonb_array_length(v -> 'audios') = 1,
    'consumo conta só o áudio próprio: ' || v::text;
  denied := false; begin perform public.pbx_catalog_set_storage_limit(org_b, 1); exception when insufficient_privilege then denied := true; end;
  assert denied, 'empresa alterou o próprio limite';

  perform set_config('request.jwt.claim.sub', user_a, false);
  denied := false; begin perform public.pbx_catalog_company_library(org_b); exception when insufficient_privilege then denied := true; end;
  assert denied, 'A vê a biblioteca de B';
  denied := false; begin perform public.pbx_catalog_company_delete(org_b, own); exception when insufficient_privilege then denied := true; end;
  assert denied, 'A exclui áudio de B';
  denied := false; begin perform public.pbx_catalog_company_delete(org_a, own); exception when check_violation then denied := true; end;
  assert denied, 'A exclui áudio de B pela própria empresa';

  -- Limite para dois arquivos: o segundo entra, o terceiro não; conteúdo repetido não aumenta o consumo.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_set_storage_limit(org_b, 160088);
  second := (public.pbx_catalog_register_version(user_b::uuid, null, org_b, 'Segundo', 'promocional', null, null, repeat('1', 64), 5, 80044) ->> 'audio_id')::uuid;
  assert not public.pbx_catalog_quota_allows(null, org_b, repeat('2', 64), 80044), 'conferência prévia deixou passar';
  denied := false; begin perform public.pbx_catalog_register_version(user_b::uuid, null, org_b, 'Terceiro', 'promocional', null, null, repeat('2', 64), 5, 80044);
  exception when check_violation then denied := true; end; assert denied, 'limite ultrapassado';
  denied := false; begin perform public.pbx_catalog_register_version(user_b::uuid, second, null, null, null, null, null, repeat('3', 64), 5, 80044);
  exception when check_violation then denied := true; end; assert denied, 'substituição ultrapassou o limite';
  assert public.pbx_catalog_quota_allows(null, org_b, repeat('1', 64), 80044), 'conteúdo repetido recusado';
  perform public.pbx_catalog_register_version(user_b::uuid, null, org_b, 'Cópia', 'promocional', null, null, repeat('1', 64), 5, 80044);
  -- A mesma gravação em um áudio da Union ou em outra empresa não conta para B.
  assert private.pbx_catalog_storage_bytes(org_b) = 160088, 'contagem: ' || private.pbx_catalog_storage_bytes(org_b);

  -- Reduzir o limite abaixo do consumo não apaga nem bloqueia o que não aumenta.
  perform public.pbx_catalog_set_storage_limit(org_b, 1);
  assert private.pbx_catalog_storage_bytes(org_b) = 160088, 'redução apagou arquivos';
  assert public.pbx_catalog_quota_allows(null, org_b, repeat('e', 64), 80044), 'reaproveitar o que existe foi recusado';
  perform public.pbx_catalog_set_storage_limit(org_b, null);
  assert public.pbx_catalog_quota_allows(null, org_b, repeat('2', 64), 80044), 'ilimitado recusou';

  -- Gestão pela empresa.
  update public.pbx_agents set audio_catalog_ready_at = now();
  update public.pbx_queues set provisioning_status = 'applied';
  update public.pbx_call_flows set provisioning_status = 'applied';
  perform set_config('request.jwt.claim.sub', user_b, false);
  perform public.pbx_save_audio_selection(org_b, 'queue', queue_b, jsonb_build_object('welcome', own));
  v := public.pbx_catalog_company_library(org_b);
  assert position('"name": "Fila"' in v::text) > 0, 'uso sem o nome da fila: ' || v::text;
  denied := false; begin perform public.pbx_catalog_company_save(org_b, own, 'Próprio', 'musica_espera', null, null, true);
  exception when check_violation then denied := true; end; assert denied, 'categoria incompatível com o uso';
  denied := false; begin perform public.pbx_catalog_company_delete(org_b, own); exception when check_violation then denied := true; end;
  assert denied, 'excluiu áudio em uso';
  perform public.pbx_catalog_company_save(org_b, own, 'Renomeado', 'boas_vindas', 'texto', 'feminino', false);
  assert (select name = 'Renomeado' and not active and availability = 'selected' and owner_organization_id = org_b
    from public.pbx_catalog_audio where id = own), 'edição da empresa';
  assert exists (select 1 from public.pbx_audio_selections where audio_id = own), 'desativar retirou o áudio da fila';

  perform public.pbx_save_audio_selection(org_b, 'queue', queue_b, '{"welcome":null}');
  used := private.pbx_catalog_storage_bytes(org_b);
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_set_own_uploads(org_b, false);
  perform set_config('request.jwt.claim.sub', user_b, false);
  denied := false; begin perform public.pbx_catalog_company_save(org_b, own, 'X nome', 'boas_vindas', null, null, true);
  exception when insufficient_privilege then denied := true; end; assert denied, 'editou sem liberação';
  perform public.pbx_catalog_company_delete(org_b, own);
  assert private.pbx_catalog_storage_bytes(org_b) = used - 80044, 'exclusão não liberou espaço';

  -- Desativação da Union é bloqueio; a da própria empresa não.
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_set_own_uploads(org_b, true);
  perform public.pbx_catalog_save(second, 'Segundo', 'promocional', null, null, 'selected', array[org_b], false);
  perform set_config('request.jwt.claim.sub', user_b, false);
  denied := false; begin perform public.pbx_catalog_company_save(org_b, second, 'Segundo', 'promocional', null, null, true);
  exception when check_violation then denied := true; end; assert denied, 'empresa reativou o que a Union bloqueou';
  perform public.pbx_catalog_company_save(org_b, second, 'Segundo editado', 'promocional', null, null, false);
  perform set_config('request.jwt.claim.sub', admin_id, false);
  perform public.pbx_catalog_save(second, 'Segundo editado', 'promocional', null, null, 'selected', array[org_b], true);
  perform set_config('request.jwt.claim.sub', user_b, false);
  perform public.pbx_catalog_company_save(org_b, second, 'Segundo editado', 'promocional', null, null, false);
  perform public.pbx_catalog_company_save(org_b, second, 'Segundo editado', 'promocional', null, null, true);

  -- Órfão só depois de um dia e nunca o que tem versão.
  insert into storage.objects (bucket_id, name, created_at, updated_at) values
    ('pbx-audio-catalog', repeat('7', 64) || '.wav', now() - interval '2 days', now() - interval '2 days'),
    ('pbx-audio-catalog', repeat('8', 64) || '.wav', now() - interval '2 days', now()),
    ('pbx-audio-catalog', repeat('1', 64) || '.wav', now() - interval '2 days', now() - interval '2 days');
  assert public.pbx_catalog_orphan_objects(100) = array[repeat('7', 64) || '.wav'], 'órfãos: ' || public.pbx_catalog_orphan_objects(100)::text;

  set local role authenticated;
  denied := false; begin perform public.pbx_catalog_orphan_objects(10); exception when insufficient_privilege then denied := true; end;
  assert denied, 'órfãos expostos ao CRM';
  denied := false; begin perform public.pbx_catalog_quota_allows(null, org_b, repeat('2', 64), 80044);
  exception when insufficient_privilege then denied := true; end; assert denied, 'conferência exposta ao CRM';
  set local role anon;
  denied := false; begin perform public.pbx_catalog_company_library(org_b); exception when insufficient_privilege then denied := true; end;
  assert denied, 'anônimo lê a biblioteca';
  reset role;
end $test$;
