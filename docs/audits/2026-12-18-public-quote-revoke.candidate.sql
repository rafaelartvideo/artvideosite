-- FASE 2 — RASCUNHO NÃO APLICADO. Não está em supabase/migrations de propósito.
--
-- Aplicar SOMENTE depois de:
--   1. migration 20261218192000_public_quote_intake_rate_limits.sql aplicada;
--   2. Edge Function public-quote-intake publicada;
--   3. site publicado com os formulários usando a Edge Function;
--   4. teste manual: um orçamento de reparo e um de serviço (com foto) concluídos.
--
-- Efeito: o navegador deixa de chamar as RPCs diretamente; só a Edge Function (service_role),
-- com limites e verificações, cria orçamentos e reserva protocolos.
-- Reversão: grant execute on function <assinatura> to anon, authenticated;
begin;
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
commit;
