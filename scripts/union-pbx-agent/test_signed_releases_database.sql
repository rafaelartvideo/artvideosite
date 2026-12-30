-- Versões assinadas: publicação sem repetição, autorização, estados, agendamento, conclusão confirmada e reversão.
create function private.fixture_release(p_sequence bigint, p_version text) returns uuid language sql as $$
  select public.pbx_release_publish(jsonb_build_object('sequence', p_sequence, 'version', p_version, 'manifest', '{"m":1}',
    'signature', repeat('A', 86) || '==', 'package_sha256', repeat('a', 64), 'package_size', 100, 'key_id', 'k1', 'commit', 'abc', 'notes', '["nota"]'::jsonb))
$$;

do $test$
declare
  admin_id text := '20000000-0000-4000-8000-000000000001';
  user_a text := '20000000-0000-4000-8000-000000000002';
  vps uuid; r1 uuid; r2 uuid; r3 uuid; u uuid; v jsonb; denied boolean;
begin
  insert into public.pbx_vps_hosts (name, release) values ('vps-teste', '{"version":"2.0.1","digest":"x","drift":[]}') returning id into vps;
  r1 := private.fixture_release(1, '2.0.1'); r2 := private.fixture_release(2, '2.1.0');
  denied := false; begin perform private.fixture_release(2, '2.2.0'); exception when unique_violation then denied := true; end; assert denied, 'sequência repetida';
  denied := false; begin perform private.fixture_release(1, '9.0.0'); exception when unique_violation then denied := true; end; assert denied, 'sequência antiga';

  perform set_config('request.jwt.claim.sub', user_a, false);
  denied := false; begin perform public.pbx_release_overview(); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa vê a infraestrutura';
  denied := false; begin perform public.pbx_request_vps_update(vps, r2, null); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa atualizou a VPS';
  denied := false; begin perform public.pbx_set_vps_auto_update(vps, true); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa ligou a automática';
  denied := false; begin perform public.pbx_request_vps_rollback(vps); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa reverteu';
  denied := false; begin perform public.pbx_withdraw_release(r2); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa retirou versão';

  perform set_config('request.jwt.claim.sub', admin_id, false);
  assert public.pbx_vps_next_update(vps) is null, 'atualizou sem pedido';
  denied := false; begin perform public.pbx_request_vps_rollback(vps); exception when check_violation then denied := true; end; assert denied, 'reverteu sem atualização';

  -- Agendada: não é entregue antes da hora e pode ser cancelada antes de iniciar.
  u := public.pbx_request_vps_update(vps, r2, now() + interval '1 day');
  assert public.pbx_vps_next_update(vps) is null, 'entregou antes da hora';
  denied := false; begin perform public.pbx_request_vps_update(vps, r2, null); exception when check_violation then denied := true; end; assert denied, 'duas atualizações';
  perform public.pbx_cancel_vps_update(u);
  assert (select state = 'cancelled' and finished_at is not null from public.pbx_vps_updates where id = u), 'não cancelou';

  -- Entregue uma única vez; concluída só com a versão informada pela própria VPS.
  u := public.pbx_request_vps_update(vps, r2, null);
  v := public.pbx_vps_next_update(vps);
  assert v->>'action' = 'install' and v->>'manifest' is not null and v->>'sequence' = '2', 'pedido: ' || coalesce(v::text, 'nulo');
  assert public.pbx_vps_next_update(vps) is null, 'entregue duas vezes';
  denied := false; begin perform public.pbx_vps_report_update(vps, u, 'done', null); exception when check_violation then denied := true; end; assert denied, 'VPS declarou concluída';
  denied := false; begin perform public.pbx_vps_report_update(gen_random_uuid(), u, 'failed', null); exception when insufficient_privilege then denied := true; end; assert denied, 'outra VPS relatou';
  perform public.pbx_vps_report_update(vps, u, 'waiting_window', 'chamadas');
  perform public.pbx_cancel_vps_update(u);
  assert public.pbx_vps_report_update(vps, u, 'waiting_window', null)->>'cancel' = 'true', 'VPS não soube do cancelamento';
  perform public.pbx_vps_report_update(vps, u, 'installing', null);
  denied := false; begin perform public.pbx_cancel_vps_update(u); exception when check_violation then denied := true; end; assert denied, 'cancelou durante a instalação';
  perform public.pbx_vps_report_update(vps, u, 'validating', null);
  assert public.pbx_vps_next_update(vps) is null and (select state from public.pbx_vps_updates where id = u) = 'validating', 'concluiu sem confirmar a versão';
  update public.pbx_vps_hosts set release = '{"version":"2.1.0","digest":"y","drift":["agent.py"]}' where id = vps;
  perform public.pbx_vps_next_update(vps);
  assert (select state from public.pbx_vps_updates where id = u) = 'validating', 'concluiu com divergência';
  update public.pbx_vps_hosts set release = '{"version":"2.1.0","digest":"y","drift":[]}' where id = vps;
  perform public.pbx_vps_next_update(vps);
  assert (select state = 'done' and finished_at is not null from public.pbx_vps_updates where id = u), 'não concluiu';
  perform public.pbx_vps_report_update(vps, u, 'failed', 'relato atrasado');
  assert (select state from public.pbx_vps_updates where id = u) = 'done', 'relato atrasado reabriu';

  -- Retrocesso recusado; reversão só do que o CRM instalou.
  denied := false; begin perform public.pbx_request_vps_update(vps, r1, null); exception when check_violation then denied := true; end; assert denied, 'retrocesso';
  u := public.pbx_request_vps_rollback(vps);
  assert public.pbx_vps_next_update(vps)->>'action' = 'rollback', 'reversão não entregue';
  perform public.pbx_vps_report_update(vps, u, 'rolled_back', null);
  assert (select finished_at is not null from public.pbx_vps_updates where id = u), 'reversão aberta';
  update public.pbx_vps_hosts set release = '{"version":"2.0.1","digest":"x","drift":[]}' where id = vps;

  -- Automática: só versão nunca tentada; a revertida (2.1.0) não se repete sozinha.
  perform public.pbx_set_vps_auto_update(vps, true);
  assert public.pbx_vps_next_update(vps) is null, 'repetiu versão revertida';
  r3 := private.fixture_release(3, '2.2.0');
  v := public.pbx_vps_next_update(vps);
  assert v->>'sequence' = '3', 'automática não entregou: ' || coalesce(v::text, 'nulo');
  select id into u from public.pbx_vps_updates where vps_id = vps and finished_at is null;
  assert (select automatic from public.pbx_vps_updates where id = u), 'não marcada como automática';
  -- Retirada da versão cancela o que ainda não começou.
  perform public.pbx_vps_report_update(vps, u, 'downloading', null);
  perform public.pbx_withdraw_release(r3);
  assert public.pbx_vps_report_update(vps, u, 'verifying', null)->>'cancel' = 'true', 'retirada não cancelou';
  perform public.pbx_vps_report_update(vps, u, 'cancelled', null);
  assert public.pbx_vps_next_update(vps) is null, 'ofereceu versão retirada';

  -- Sem retorno por 12 horas vira falha, liberando nova tentativa manual.
  perform public.pbx_set_vps_auto_update(vps, false);
  u := public.pbx_request_vps_update(vps, r2, null);
  perform public.pbx_vps_next_update(vps);
  update public.pbx_vps_updates set state = 'installing', updated_at = now() - interval '13 hours' where id = u;
  perform public.pbx_vps_next_update(vps);
  assert (select state from public.pbx_vps_updates where id = u) = 'failed', 'ficou presa';

  -- Cancelada depois de entregue e sem resposta do atualizador: não é entregue de novo e acaba encerrada.
  u := public.pbx_request_vps_update(vps, r2, null);
  perform public.pbx_vps_next_update(vps);
  perform public.pbx_cancel_vps_update(u);
  assert public.pbx_vps_next_update(vps) is null and (select finished_at is null from public.pbx_vps_updates where id = u), 'encerrou cedo';
  update public.pbx_vps_updates set claimed_at = now() - interval '11 minutes' where id = u;
  assert public.pbx_vps_next_update(vps) is null, 'entregou pedido cancelado';
  assert (select state = 'cancelled' and finished_at is not null from public.pbx_vps_updates where id = u), 'pedido cancelado ficou preso';

  v := public.pbx_release_overview();
  assert jsonb_array_length(v->'releases') = 3 and jsonb_array_length(v->'hosts') = 1 and jsonb_array_length(v->'history') >= 5, 'visão: ' || v::text;

  set local role authenticated;
  denied := false; begin perform 1 from public.pbx_releases; exception when insufficient_privilege then denied := true; end; assert denied, 'versões abertas';
  denied := false; begin perform public.pbx_release_publish('{}'); exception when insufficient_privilege then denied := true; end; assert denied, 'CRM publicou versão';
  denied := false; begin perform public.pbx_vps_next_update(vps); exception when insufficient_privilege then denied := true; end; assert denied, 'CRM consumiu pedido';
  set local role anon;
  denied := false; begin perform public.pbx_release_overview(); exception when insufficient_privilege then denied := true; end; assert denied, 'anônimo';
  reset role;
end $test$;
