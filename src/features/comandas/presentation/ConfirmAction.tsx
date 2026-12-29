import { useState } from "react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";

/**
 * Confirmação na mesma camada das janelas (abre por cima da janela da mesa), com rótulo próprio e
 * botão que fica ocupado até a operação terminar.
 */
export function ConfirmAction({ title, message, confirmLabel, variant = "primary", onConfirm, onCancel }: {
  title: string; message: string; confirmLabel: string; variant?: "primary" | "success" | "danger";
  onConfirm: () => Promise<unknown>; onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    try { await onConfirm(); } finally { setBusy(false); }
  };
  return <AdminDialog open coverShell minimizable={false} title={title} onClose={() => { if (!busy) onCancel(); }}
    footer={<div className="flex justify-end gap-2">
      <AdminButton variant="secondary" disabled={busy} onClick={onCancel}>Não</AdminButton>
      <AdminButton variant={variant} loading={busy} onClick={confirm}>{confirmLabel}</AdminButton>
    </div>}>
    <p className="text-sm">{message}</p>
  </AdminDialog>;
}
