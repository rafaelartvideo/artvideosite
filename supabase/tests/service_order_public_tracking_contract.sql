-- Executar depois de 20261218191000_secure_public_service_order_tracking.sql. Sem escrita.
do $test$
begin
  if not has_function_privilege('anon', 'public.track_service_order_by_token_v1(uuid)', 'EXECUTE') then
    raise exception 'O link privado precisa ser público (anon)';
  end if;
  if has_function_privilege('anon', 'public.service_order_tracking_lookup_v1(text,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.service_order_tracking_lookup_v1(text,text,text)', 'EXECUTE') then
    raise exception 'A consulta legada só pode ser chamada pela Edge Function (service_role)';
  end if;
  if has_function_privilege('anon', 'private.service_order_public_tracking_v1(uuid)', 'EXECUTE') then
    raise exception 'A visão pública interna não pode ser chamada por anon';
  end if;
  if has_table_privilege('anon', 'private.service_order_tracking_attempts', 'SELECT')
     or has_table_privilege('anon', 'private.service_order_tracking_os_failures', 'SELECT') then
    raise exception 'Tabelas de tentativas expostas';
  end if;
  if exists (select 1 from public.service_orders where tracking_token is null) then
    raise exception 'Há OS sem tracking_token';
  end if;
end $test$;

-- Fase 2 (docs/audits/2026-12-18-track-service-order-revoke.candidate.sql), depois do deploy do site:
-- select has_function_privilege('anon','public.track_service_order(text,uuid)','EXECUTE'); -- deve ser false
