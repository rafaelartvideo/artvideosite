import { invokePublicQuoteIntake } from "./public-intake.gateway";

/** Reserva um protocolo curto, único e sequencial (ORC-1, ORC-2...), com limite por origem. */
export async function reservePublicQuoteProtocol(): Promise<string> {
  const data = await invokePublicQuoteIntake({ action: "reserve_protocol" });
  if (!data.success || typeof data.protocol !== "string" || !/^ORC-[1-9][0-9]*$/.test(data.protocol)) {
    throw new Error(data.error || "Não foi possível gerar o protocolo. Tente novamente.");
  }
  return data.protocol;
}
