import type { PublicIntakeGuard } from "../domain/public-intake-guard.mjs";
import { invokePublicQuoteIntake } from "./public-intake.gateway";

/** Envia o orçamento de reparo pela Edge Function (limites e sinais anti-spam). */
export async function createPublicQuote(payload: Record<string, unknown>, guard: PublicIntakeGuard) {
  return invokePublicQuoteIntake({ action: "submit_repair", params: payload, guard });
}
