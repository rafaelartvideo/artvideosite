import { supabase } from "@/lib/supabase";

type IntakeResponse = { success?: boolean; protocol?: string; error?: string; [key: string]: unknown };

/**
 * Entrada pública de orçamentos: reserva de protocolo e envio passam pela Edge Function,
 * que aplica limites por origem e por contato antes de gravar.
 */
export async function invokePublicQuoteIntake(body: Record<string, unknown>): Promise<IntakeResponse> {
  const { data, error } = await supabase.functions.invoke<IntakeResponse>("public-quote-intake", { body });
  if (!error) return data ?? { success: false };
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try { return { success: false, ...(await context.json()) }; } catch { /* resposta sem JSON */ }
  }
  return { success: false, error: "Não foi possível enviar agora. Verifique a conexão e tente novamente." };
}
