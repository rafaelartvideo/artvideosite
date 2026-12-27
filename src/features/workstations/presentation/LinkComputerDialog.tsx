import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Trash2 } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { createEnrollmentCode, listPendingCodes, revokePendingCode, type EnrollmentCode } from "../infrastructure/workstations.gateway";

const fail = (error: unknown) => notifyAdmin(systemErrorMessage(error, "Não foi possível concluir a ação."), "error");
const timeText = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

/** Vínculo por código de uso único. O código fica só na memória desta janela: não é registrado nem exibido de novo. */
export function LinkComputerDialog({ organizationId, onClose }: { organizationId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState<EnrollmentCode | null>(null);
  const [label, setLabel] = useState("");
  const [copied, setCopied] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workstations", organizationId] });
  const pending = useQuery({ queryKey: ["workstations", organizationId, "pending-codes"], queryFn: () => listPendingCodes(organizationId), staleTime: 0, refetchInterval: 30_000 });
  const create = useMutation({
    mutationFn: () => createEnrollmentCode(organizationId, label.trim() || null),
    onSuccess: created => { setCode(created); setCopied(false); void refresh(); }, onError: fail,
  });
  const revoke = useMutation({
    mutationFn: revokePendingCode,
    // Um código revogado aqui deixa de valer também o que estiver na tela.
    onSuccess: () => { setCode(null); notifyAdmin("Código revogado."); void refresh(); }, onError: fail,
  });
  const copy = async () => {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.code);
      setCopied(true); notifyAdmin("Código copiado.");
      setTimeout(() => setCopied(false), 2000);
    } catch { notifyAdmin("Não foi possível copiar. Selecione o código e copie manualmente.", "error"); }
  };
  const codes = pending.data ?? [];

  return <AdminDialog open title="Vincular computador" onClose={onClose} className="!w-[calc(100vw-1.5rem)] !max-w-[520px]"
    footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>
      {!code && <AdminButton onClick={() => create.mutateAsync()}>Gerar código</AdminButton>}</div>}>
    <div className="space-y-3">
    {!code ? <>
      <p className="text-sm text-muted-foreground">Gere um código de uso único e informe-o no aplicativo Union World do computador.</p>
      <FInput label="Nome do computador (opcional)" value={label} maxLength={80} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLabel(e.target.value)} />
    </> : <div className="space-y-1">
      <FInput label="Código de vínculo" value={code.code} readOnly data-testid="enrollment-code" className="pr-12 font-mono" onFocus={(e: React.FocusEvent<HTMLInputElement>) => e.target.select()}
        rightAction={<AdminIconButton variant="ghost" ariaLabel={copied ? "Código copiado" : "Copiar código"} onClick={copy}>{copied ? <Check size={16} className="text-emerald-600" /> : <Copy size={16} />}</AdminIconButton>} />
      <p className="text-xs text-muted-foreground">Uso único · expira às {timeText(code.expires_at)} · não será exibido novamente.</p>
    </div>}
    {codes.length > 0 && <div className="space-y-1 border-t border-border pt-3">
      <h3 className="text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">Códigos pendentes</h3>
      <ul className="divide-y divide-border">{codes.map(item => <li key={item.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
        <span className="min-w-0"><span className="block truncate font-medium">{item.label || "Sem nome"}</span>
          <span className="block text-xs text-muted-foreground">Expira às {timeText(item.expires_at)}{item.created_by_name ? ` · por ${item.created_by_name}` : ""}</span></span>
        <AdminIconButton variant="danger" ariaLabel={`Revogar código ${item.label || "sem nome"}`} onClick={() => revoke.mutateAsync(item.id)}><Trash2 size={15} /></AdminIconButton>
      </li>)}</ul>
    </div>}
    </div>
  </AdminDialog>;
}
