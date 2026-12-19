import type { PublicTrackedOrder } from "../domain/service-tracking";
import { parseServiceTrackingToken } from "../domain/service-tracking-link.mjs";
import { getPublicOrderByToken, resolveLegacyServiceOrderToken } from "../infrastructure/service-tracking.repository";

export async function findPublicServiceOrderByToken(token: string): Promise<PublicTrackedOrder | null> {
  const normalized = parseServiceTrackingToken(token);
  if (!normalized) return null;
  const { data: order, error } = await getPublicOrderByToken(normalized);
  if (error) throw error;
  return (order as PublicTrackedOrder | null) || null;
}

export type LegacyLookupResult = { token: string } | { error: string };

/** Troca número da OS + final do telefone pelo token privado. */
export async function resolveLegacyServiceOrder(osNumber: string, phoneLast4: string): Promise<LegacyLookupResult> {
  const { data, error } = await resolveLegacyServiceOrderToken(osNumber, phoneLast4);
  const token = parseServiceTrackingToken(data?.token || "");
  if (token) return { token };
  let message = data?.error || "";
  const context = (error as { context?: unknown } | null)?.context;
  if (!message && context instanceof Response) {
    try { message = String((await context.json())?.error || ""); } catch { /* resposta sem JSON */ }
  }
  return { error: message || "Não foi possível consultar sua OS agora. Tente novamente." };
}
