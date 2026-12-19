-- Revoga EXECUTE de funções SECURITY DEFINER que o público (anon) não precisa chamar.
-- Auditoria de 18/12/2026 (advisor anon_security_definer_function_executable).
--
-- Dependências conferidas no banco real antes desta migration:
-- * artvideo_store_available_units_v1(uuid): sem chamador no front-end nem em Edge Functions.
--   É chamada só por artvideo_product_storefront_v1 e artvideo_store_catalog_availability_v1,
--   ambas SECURITY DEFINER com dono postgres, que executam como dono e não dependem do grant
--   de anon/authenticated. service_role é mantido.
-- * Funções de trigger: o acesso vinha do EXECUTE padrão de PUBLIC. O Postgres não verifica
--   EXECUTE quando o trigger dispara (só ao criar o trigger, feito pelo dono), e não permite
--   chamá-las fora de um trigger. Triggers ativos que continuam funcionando:
--     artvideo_customer_favorites.artvideo_customer_favorite_validate_trigger
--     artvideo_store_fulfillments.artvideo_store_fulfillment_cancellation_guard
--     service_orders.protect_service_order_resolution
--   artvideo_store_queue_payment_notice_v1 e artvideo_store_queue_delivery_notice_v1 estão
--   sem trigger desde 20261017001000 (substituídas pelos casos de pós-venda). Não são removidas aqui.
--
-- Reversão: grant execute on function <assinatura> to anon, authenticated;  (e, para as de
-- trigger, to public), restaurando o estado anterior.
begin;

revoke execute on function public.artvideo_store_available_units_v1(uuid)
  from public, anon, authenticated;
grant execute on function public.artvideo_store_available_units_v1(uuid) to service_role;

revoke execute on function public.artvideo_customer_favorite_validate_v1() from public, anon, authenticated;
revoke execute on function public.artvideo_store_block_delivery_on_cancellation_v1() from public, anon, authenticated;
revoke execute on function public.artvideo_store_queue_delivery_notice_v1() from public, anon, authenticated;
revoke execute on function public.artvideo_store_queue_payment_notice_v1() from public, anon, authenticated;
revoke execute on function public.prevent_direct_service_order_resolution() from public, anon, authenticated;

grant execute on function public.artvideo_customer_favorite_validate_v1() to service_role;
grant execute on function public.artvideo_store_block_delivery_on_cancellation_v1() to service_role;
grant execute on function public.artvideo_store_queue_delivery_notice_v1() to service_role;
grant execute on function public.artvideo_store_queue_payment_notice_v1() to service_role;
grant execute on function public.prevent_direct_service_order_resolution() to service_role;

commit;
