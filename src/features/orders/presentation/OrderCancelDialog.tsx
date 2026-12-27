import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Plus, X } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { supabase } from "@/lib/supabase";

const DEFAULT_REASONS = [
  "OS aberta em duplicidade",
  "Erro no cadastro da OS",
  "Desistência do cliente",
  "Equipamento não entregue à assistência",
  "Atendimento registrado indevidamente",
];

export function OrderCancelDialog({
  order, open, loading = false, onClose, onConfirm,
}: {
  order: any;
  open: boolean;
  loading?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}) {
  const organizationId = order?.organization_id;
  const [reason, setReason] = useState("");
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const client = useQueryClient();
  const key = ["orders", "cancellation-reasons", organizationId];
  const reasons = useQuery({
    queryKey: key,
    enabled: open && Boolean(organizationId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("service_order_cancellation_reasons")
        .select("reason").eq("organization_id", organizationId).order("reason");
      if (error) throw error;
      return (data || []).map((row: {reason:string}) => row.reason) as string[];
    },
  });

  useEffect(() => {
    if (open) { setReason(""); setCreating(false); setDraft(""); setError(""); }
  }, [open, order?.id, organizationId]);

  const unique = new Map<string,string>();
  for (const item of [...DEFAULT_REASONS, ...(reasons.data || []), ...(reason ? [reason] : [])]) {
    const normalized = item.trim().toLocaleLowerCase("pt-BR");
    if (!unique.has(normalized)) unique.set(normalized, item);
  }
  const options = Array.from(unique.values()).sort((a,b)=>a.localeCompare(b,"pt-BR"));
  const busy = loading || saving;
  const create = async () => {
    const name = draft.trim();
    if (!organizationId || busy || name.length < 3 || name.length > 200) return;
    const duplicate = unique.get(name.toLocaleLowerCase("pt-BR"));
    if (duplicate) { setReason(duplicate); setCreating(false); setDraft(""); return; }
    setSaving(true); setError("");
    try {
      const { error } = await (supabase as any).from("service_order_cancellation_reasons")
        .insert({ organization_id: organizationId, reason: name });
      if (error) {
        if (error.code === "23505") {
          const refreshed = await reasons.refetch();
          const existing = refreshed.data?.find(item=>item.toLocaleLowerCase("pt-BR")===name.toLocaleLowerCase("pt-BR"));
          if (existing) { setReason(existing); setCreating(false); setDraft(""); return; }
        }
        throw error;
      }
      client.setQueryData<string[]>(key, current => [...new Set([...(current || []), name])]);
      void client.invalidateQueries({queryKey:key});
      setReason(name); setCreating(false); setDraft("");
      notifyAdmin("Motivo cadastrado com sucesso.", "success");
    } catch (err) { setError(systemErrorMessage(err, "Não foi possível cadastrar o motivo.")); }
    finally { setSaving(false); }
  };
  if (!open) return null;

  const valid = !creating && reason.trim().length >= 3;
  return <AdminDialog
    open
    onClose={() => { if (!busy) onClose(); }}
    title="Cancelar OS"
    description={`OS ${order?.os_number || ""}`}
    minimizable={false}
    className="max-w-lg"
    footer={<div className="flex w-full min-w-0 items-center justify-end gap-2">
      <BtnSecondary disabled={busy} onClick={onClose} className="shrink-0">Fechar</BtnSecondary>
      <AdminButton
        variant="quaternary"
        disabled={busy || !valid}
        loading={loading}
        loadingText="Cancelando..."
        aria-label="Confirmar cancelamento"
        className="min-w-0 flex-1 sm:flex-none"
        onClick={() => void onConfirm(reason.trim())}
      >
        <span className="sm:hidden">Confirmar</span><span className="hidden sm:inline">Confirmar cancelamento</span>
      </AdminButton>
    </div>}
  >
    <div className="min-w-0 space-y-4">
      <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
        <AlertTriangle size={18} className="mt-0.5 shrink-0" />
        <p>Após confirmar, a OS ficará cancelada e não poderá ser concluída.</p>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
        <FSelect label="Motivo do cancelamento" required value={reason} disabled={busy||creating} loading={reasons.isPending && Boolean(organizationId)}
          options={[{value:"",label:"Selecione o motivo..."},...options.map(item=>({value:item,label:item}))]}
          onChange={(event:any)=>setReason(event.target.value)}/>
        <AdminIconButton variant="tertiary" ariaLabel="Adicionar motivo" title="Adicionar motivo" className="!size-10"
          disabled={busy||creating||!organizationId} onClick={()=>{setDraft("");setError("");setCreating(true);}}><Plus size={17}/></AdminIconButton>
      </div>
      {creating && <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2">
        <FInput label="Novo motivo" required autoFocus maxLength={200} disabled={busy} value={draft}
          onChange={(event:any)=>setDraft(event.target.value)}
          onKeyDown={(event:any)=>{if(event.key==="Enter"){event.preventDefault();void create();}if(event.key==="Escape"){event.stopPropagation();if(!busy){setCreating(false);setDraft("");setError("");}}}}/>
        <AdminIconButton variant="success" ariaLabel="Salvar motivo" title="Salvar motivo" className="!size-10" loading={saving} disabled={busy||draft.trim().length<3} onClick={()=>void create()}><Check size={17}/></AdminIconButton>
        <AdminIconButton ariaLabel="Fechar novo motivo" title="Fechar novo motivo" className="!size-10" disabled={busy} onClick={()=>{setCreating(false);setDraft("");setError("");}}><X size={17}/></AdminIconButton>
      </div>}
      {error && <p role="alert" className="break-words text-xs text-destructive">{error}</p>}
      {reasons.isError && <p className="text-xs text-destructive">Não foi possível consultar os motivos cadastrados. <button type="button" className="underline" onClick={()=>void reasons.refetch()}>Tentar novamente</button></p>}
    </div>
  </AdminDialog>;
}
