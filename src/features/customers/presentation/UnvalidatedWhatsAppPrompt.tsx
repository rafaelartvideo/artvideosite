import { useEffect, useId, useState, type ChangeEvent } from "react";
import { FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { validWhatsAppJustification, whatsAppJustificationLength } from "../domain/whatsapp-validation.mjs";
import { AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import type { UnvalidatedWhatsAppGate } from "../application/useUnvalidatedWhatsAppGate";

export function UnvalidatedWhatsAppPrompt({ gate, message, confirmLabel }: {
  gate: UnvalidatedWhatsAppGate;
  message: string;
  confirmLabel: string;
}) {
  const [reason,setReason]=useState("");
  const fieldId=useId();
  useEffect(()=>{ if(gate.prompt!==null)setReason(""); },[gate.prompt]);
  const count=whatsAppJustificationLength(reason);
  return <AdminDialog
    open={gate.prompt !== null}
    onClose={gate.dismiss}
    title="Número não validado"
    className="w-[calc(100vw-1.5rem)] max-w-md"
    footer={<>
      <BtnSecondary disabled={gate.savingJustification} onClick={gate.goToNumber}>{gate.prompt === "unavailable" ? "Voltar" : "Não, validar"}</BtnSecondary>
      <BtnPrimary loading={gate.savingJustification} disabled={!validWhatsAppJustification(reason)||gate.savingJustification} onClick={()=>void gate.createAnyway(reason)}>{confirmLabel}</BtnPrimary>
    </>}
  >
    <p className="text-sm text-foreground">{message}</p>
    {gate.prompt === "unavailable" && <p role="status" className="mt-2 text-xs text-muted-foreground">O envio ou a confirmação da validação está indisponível no momento.</p>}
    <div className="mt-4 space-y-1">
      <FTextarea id={fieldId} label="Justificativa" required rows={4} value={reason} maxLength={2000}
        disabled={gate.savingJustification} placeholder="Explique por que o número não foi validado."
        onChange={(event:ChangeEvent<HTMLTextAreaElement>)=>setReason(event.target.value)} />
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>Mínimo de 50 caracteres</span><span className={count<50?"text-destructive":"text-muted-foreground"}>{count}/50</span></div>
      {gate.justificationError&&<p role="alert" className="text-xs text-destructive">{gate.justificationError}</p>}
    </div>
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

