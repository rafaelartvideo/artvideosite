-- Reserva de disco: só a administração da Union, dentro da faixa, com auditoria e sem alterar o resto.
do $test$
declare
  admin_id text := '20000000-0000-4000-8000-000000000001';
  user_a text := '20000000-0000-4000-8000-000000000002';
  vps uuid; denied boolean;
begin
  select id into vps from public.pbx_vps_hosts limit 1;
  assert (select recording_min_free_bytes from public.pbx_vps_hosts where id = vps) = 5368709120, 'padrão';

  perform set_config('request.jwt.claim.sub', user_a, false);
  denied := false; begin perform public.pbx_vps_storage_settings(); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa vê a infraestrutura';
  denied := false; begin perform public.pbx_set_vps_storage_reserve(vps, 1073741824); exception when insufficient_privilege then denied := true; end; assert denied, 'empresa alterou';

  perform set_config('request.jwt.claim.sub', admin_id, false);
  denied := false; begin perform public.pbx_set_vps_storage_reserve(vps, 0); exception when check_violation then denied := true; end; assert denied, 'zero aceito';
  denied := false; begin perform public.pbx_set_vps_storage_reserve(vps, 999999999999); exception when check_violation then denied := true; end; assert denied, 'acima do máximo';
  perform public.pbx_set_vps_storage_reserve(vps, 10737418240);
  assert (public.pbx_vps_storage_settings()->0->>'recording_min_free_bytes')::bigint = 10737418240, 'não gravou';
  assert exists (select 1 from public.pbx_provisioning_audit where action = 'storage.reserve'), 'sem auditoria';

  set local role anon;
  denied := false; begin perform public.pbx_vps_storage_settings(); exception when insufficient_privilege then denied := true; end; assert denied, 'anônimo';
  reset role;
end $test$;
