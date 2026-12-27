import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import type { UnvalidatedWhatsAppGate } from "../application/useUnvalidatedWhatsAppGate";

export function UnvalidatedWhatsAppPrompt({ gate, message, confirmLabel }: {
  gate: UnvalidatedWhatsAppGate;
  message: string;
  confirmLabel: string;
}) {
  return <AdminDialog
    open={gate.prompt !== null}
    onClose={gate.dismiss}
    title="Número não validado"
    className="w-[calc(100vw-1.5rem)] max-w-md"
    footer={<>
      <BtnSecondary onClick={gate.goToNumber}>{gate.prompt === "unavailable" ? "Voltar" : "Não, validar"}</BtnSecondary>
      <BtnPrimary onClick={gate.createAnyway}>{confirmLabel}</BtnPrimary>
    </>}
  >
    <p className="text-sm text-foreground">{message}</p>
    {gate.prompt === "unavailable" && <p role="status" className="mt-2 text-xs text-muted-foreground">O WhatsApp da empresa está desconectado: o envio do código está indisponível no momento.</p>}
  </AdminDialog>;
}

export const CUSTOMER_CREATION_PROMPT = {
  message: "Deseja criar o cliente sem validar o número de WhatsApp?",
  confirmLabel: "Sim, criar cliente",
};
export const ORDER_CREATION_PROMPT = {
  message: "Deseja criar a ordem de serviço sem validar o número de WhatsApp do cliente?",
  confirmLabel: "Sim, criar OS",
};
