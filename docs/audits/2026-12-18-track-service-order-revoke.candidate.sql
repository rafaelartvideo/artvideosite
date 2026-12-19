-- FASE 2 — RASCUNHO NÃO APLICADO. Não está em supabase/migrations de propósito.
--
-- Aplicar SOMENTE depois de:
--   1. migration 20261218191000_secure_public_service_order_tracking.sql aplicada;
--   2. Edge Function service-order-tracking publicada;
--   3. site publicado com o novo ServiceTrackingSection (link privado + final do telefone);
--   4. teste manual: link privado de uma OS real e consulta legada com número + 4 dígitos.
--
-- Efeito: encerra a consulta de OS só pelo número (enumeração). Clientes com comprovantes
-- antigos continuam consultando com o número + final do telefone; links novos usam o token.
-- Reversão: grant execute on function public.track_service_order(text, uuid) to anon, authenticated;
begin;
revoke execute on function public.track_service_order(text, uuid) from public, anon, authenticated;
grant execute on function public.track_service_order(text, uuid) to service_role;
commit;
