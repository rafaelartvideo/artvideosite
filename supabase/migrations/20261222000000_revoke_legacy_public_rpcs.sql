-- Fase 2 (21/12/2026): revoga as RPCs públicas antigas de rastreio e orçamento, substituídas pelas Edge Functions
-- service-order-tracking e public-quote-intake (publicadas em 18/12). Sem chamadas nos logs nas últimas 24 h.
-- Rollback: grant execute nas mesmas funções para anon, authenticated.
revoke execute on function public.track_service_order(text, uuid) from public, anon, authenticated;
grant execute on function public.track_service_order(text, uuid) to service_role;
revoke execute on function public.artvideo_next_quote_protocol_v1() from public, anon, authenticated;
revoke execute on function public.submit_public_service_quote_v1(jsonb, jsonb, jsonb, text) from public, anon, authenticated;
revoke execute on function public.submit_public_quote_request(
  text, text, text, text, date, text, text, text, text, text, text, date,
  uuid, uuid, text, text, text, text, text, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.artvideo_next_quote_protocol_v1() to service_role;
grant execute on function public.submit_public_service_quote_v1(jsonb, jsonb, jsonb, text) to service_role;
grant execute on function public.submit_public_quote_request(
  text, text, text, text, date, text, text, text, text, text, text, date,
  uuid, uuid, text, text, text, text, text, text, text, text, text
) to service_role;
