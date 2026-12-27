import { supabase } from "@/lib/supabase";

/** Dados públicos da OS a partir do link privado (token aleatório). */
export async function getPublicOrderByToken(token: string) {
  return supabase.rpc("track_service_order_by_token_v1", { p_token: token });
}

/**
 * Comprovantes antigos: número da OS + 4 últimos dígitos do telefone cadastrado.
 * A Edge Function aplica limite de tentativas e devolve só o token privado.
 */
export async function resolveLegacyServiceOrderToken(osNumber: string, phoneLast4: string) {
  return supabase.functions.invoke<{ token?: string; error?: string }>("service-order-tracking", {
    body: { os_number: osNumber, phone_last4: phoneLast4 },
  });
}
