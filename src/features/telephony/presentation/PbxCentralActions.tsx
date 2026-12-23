import { useRef, useState } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { requestCentralAction } from "../application/pbx-central";
import { ACTION_LABEL, availableActions, type CentralAction, type CentralActionKind, type CentralStatus } from "../domain/central-status";
import { PbxActionConfirmation } from "./PbxActionConfirmation";

/**
 * Ações seguras da central. São operações fixas: o CRM nunca envia comando ou parâmetro livre.
 * O servidor valida o administrador geral e o estado; esta lista só evita botões inúteis.
 */
export function PbxCentralActions({ organizationId, status, source, isPlatform = false, busy = false, onActivate, onRequested, size = "sm" }: {
  organizationId: string; status: CentralStatus; source: "provisioned" | "adopted" | null; isPlatform?: boolean; busy?: boolean;
  onActivate: () => void; onRequested: () => void; size?: "sm" | "md";
}) {
  const [confirming, setConfirming] = useState<CentralAction | null>(null);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const actions = availableActions(status, source, busy, isPlatform);

  async function run(action: CentralAction) {
    if (lock.current) return;
    lock.current = true; setSending(true);
    try {
      const result = await requestCentralAction(organizationId, action.kind as CentralActionKind, "uw-" + action.kind + "-" + crypto.randomUUID());
      if (!result.ok) { notifyAdmin(result.message, "error"); return; }
      notifyAdmin(ACTION_LABEL[action.kind] + ": pedido registrado. Acompanhe o resultado na central.", "success");
      onRequested();
    } finally { lock.current = false; setSending(false); setConfirming(null); }
  }

  if (!actions.length) return null;
  return <div className="flex flex-wrap gap-2">
    {actions.map(action => <AdminButton key={action.kind} size={size} variant={action.kind === "provision" ? "primary" : action.danger ? "danger" : "secondary"} disabled={sending}
      onClick={() => { if (action.kind === "provision") onActivate(); else if (action.confirm) setConfirming(action); else void run(action); }}>
      {action.label}
    </AdminButton>)}
    {confirming && <PbxActionConfirmation title={confirming.label} description={confirming.confirm ?? ""} confirmLabel={confirming.label}
      destructive={confirming.danger} onConfirm={() => run(confirming)} onCancel={() => setConfirming(null)} />}
  </div>;
}
