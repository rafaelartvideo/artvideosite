-- Executar depois de 20261218190000_revoke_unneeded_anon_function_execute.sql.
-- Sem escrita, sem elevação de privilégios.
do $test$
declare
  fn text;
  revoked text[] := array[
    'public.artvideo_store_available_units_v1(uuid)',
    'public.artvideo_customer_favorite_validate_v1()',
    'public.artvideo_store_block_delivery_on_cancellation_v1()',
    'public.artvideo_store_queue_delivery_notice_v1()',
    'public.artvideo_store_queue_payment_notice_v1()',
    'public.prevent_direct_service_order_resolution()'
  ];
  public_store text[] := array[
    'public.artvideo_product_storefront_v1(uuid)',
    'public.artvideo_store_catalog_availability_v1(uuid[])',
    'public.artvideo_store_pickup_option_v1()',
    'public.artvideo_store_payment_status_v1()'
  ];
begin
  foreach fn in array revoked loop
    if has_function_privilege('anon', fn, 'EXECUTE')
       or has_function_privilege('authenticated', fn, 'EXECUTE') then
      raise exception '% ainda executável por anon/authenticated', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'EXECUTE') then
      raise exception '% perdeu o acesso de service_role', fn;
    end if;
  end loop;

  -- A vitrine pública continua acessível.
  foreach fn in array public_store loop
    if not has_function_privilege('anon', fn, 'EXECUTE') then
      raise exception 'Vitrine pública quebrada: anon sem EXECUTE em %', fn;
    end if;
  end loop;

  -- Os triggers ativos continuam ligados e habilitados.
  if (select count(*) from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and t.tgenabled <> 'D'
        and p.proname in ('artvideo_customer_favorite_validate_v1',
                          'artvideo_store_block_delivery_on_cancellation_v1',
                          'prevent_direct_service_order_resolution')) < 3 then
    raise exception 'Trigger de validação ausente ou desabilitado';
  end if;
end $test$;

-- Fumaça (somente leitura, como anon): a vitrine continua calculando disponibilidade.
-- set local role anon; select public.artvideo_store_catalog_availability_v1(array[]::uuid[]); reset role;
