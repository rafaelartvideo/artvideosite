import { useCallback, useEffect, useState } from "react";
import { Check, ChevronRight, Circle } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { supabase } from "@/lib/supabase";
import { completeCentralSetup } from "../application/pbx-central";
import { useCentralProgress } from "../application/use-central-progress";
import { PBX_OPEN_SETUP_EVENT } from "./UnionPbxAgentPanel";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";

type SetupStep = { section: UnionPbxSection; title: string; help: string; table: string };
const STEPS: SetupStep[] = [
  { section: "troncos", title: "Troncos SIP", help: "Cadastre a linha da operadora para ligar e receber chamadas externas.", table: "pbx_sip_trunk_configs" },
  { section: "ramais", title: "Ramais", help: "Crie os ramais e vincule cada um ao funcionário.", table: "pbx_extensions" },
  { section: "filas", title: "Filas", help: "Defina como as chamadas são distribuídas entre os ramais.", table: "pbx_queues" },
  { section: "fluxos", title: "URA e horários", help: "Monte o atendimento automático e os horários de funcionamento.", table: "pbx_call_flows" },
];

/**
 * Assistente de configuração inicial. Reaproveita as telas existentes; o progresso vem dos cadastros reais.
 *
 * Enquanto a configuração inicial não foi concluída, a tela do PABX fica bloqueada: o assistente reabre
 * sempre que a pessoa entra na tela ou fecha uma configuração, e "Fazer depois" devolve para Ferramentas
 * (`onDismiss`). `onBlockedChange` avisa o shell para esconder o discador enquanto o bloqueio vale.
 */
export function PbxInitialSetupAssistant({ organizationId, canManage, autoOpen, settingsOpen = false, onOpenSection, onDismiss, onBlockedChange }: {
  organizationId: string; canManage: boolean; autoOpen: boolean; settingsOpen?: boolean;
  onOpenSection: (section: UnionPbxSection) => void; onDismiss?: () => void; onBlockedChange?: (blocked: boolean) => void;
}) {
  const [requested, setRequested] = useState(false);
  // Só consulta o servidor quando o PABX está em uso na tela ou o assistente foi pedido explicitamente.
  const { progress, refresh } = useCentralProgress(organizationId, canManage && (autoOpen || requested));
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [finishing, setFinishing] = useState(false);

  const needsSetup = canManage && progress?.status === "active" && !progress.setup_completed_at;

  // Na tela do PABX, a configuração inicial pendente bloqueia o acesso até ser concluída.
  const blocking = autoOpen && needsSetup;
  useEffect(() => {
    onBlockedChange?.(blocking);
    return () => onBlockedChange?.(false);
  }, [blocking, onBlockedChange]);

  // Abre ao entrar na tela e reabre quando a tela de configuração de uma etapa é fechada.
  useEffect(() => {
    if (blocking && !settingsOpen) setOpen(true);
  }, [blocking, settingsOpen]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ organizationId?: string }>).detail;
      if (canManage && detail?.organizationId === organizationId) { setRequested(true); refresh(); setOpen(true); }
    };
    window.addEventListener(PBX_OPEN_SETUP_EVENT, handler);
    return () => window.removeEventListener(PBX_OPEN_SETUP_EVENT, handler);
  }, [canManage, organizationId, refresh]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all(STEPS.map(async step => {
      const { count, error } = await supabase.from(step.table).select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
      return [step.table, error ? null : count ?? 0] as const;
    })).then(entries => { if (!cancelled) setCounts(Object.fromEntries(entries)); });
    return () => { cancelled = true; };
  }, [open, organizationId]);

  // "Fazer depois" (ou fechar) com a configuração pendente volta para Ferramentas; o acesso só abre depois de concluir.
  const close = useCallback(() => { setOpen(false); if (blocking) onDismiss?.(); }, [blocking, onDismiss]);

  async function finish() {
    setFinishing(true);
    const ok = await completeCentralSetup(organizationId);
    setFinishing(false);
    if (!ok) { notifyAdmin("Não foi possível concluir a configuração. Tente novamente.", "error"); return; }
    notifyAdmin("Configuração inicial concluída.");
    setOpen(false); refresh();
  }

  if (!canManage || !(open && (needsSetup || progress?.status === "active"))) return null;
  return <AdminDialog open={open} onClose={close} minimizable={false} title="Configuração inicial do PABX"
    description={needsSetup ? "Sua central está ativa. Configure as etapas e conclua para liberar o acesso ao telefone." : "Sua central está ativa. Siga as etapas na ordem que preferir; cada uma abre a tela de configuração correspondente."}
    className="!w-[calc(100vw-1.5rem)] !max-w-[560px]"
    footer={<div className="flex flex-wrap justify-end gap-2">
      <AdminButton variant="secondary" onClick={close}>{blocking ? "Fazer depois e voltar" : "Fechar"}</AdminButton>
      {needsSetup && <AdminButton loading={finishing} onClick={() => void finish()}>Concluir configuração</AdminButton>}
    </div>}>
    <ol className="divide-y divide-border rounded-xl border border-border" aria-label="Etapas da configuração inicial">
      {STEPS.map((step, index) => {
        const count = counts[step.table];
        const done = typeof count === "number" && count > 0;
        return <li key={step.section} className="flex items-center gap-3 p-3 sm:px-4">
          <span className={"flex h-7 w-7 shrink-0 items-center justify-center rounded-full " + (done ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-muted text-muted-foreground")} aria-hidden="true">
            {done ? <Check size={15} strokeWidth={3} /> : <Circle size={9} />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">{index + 1}. {step.title}{done && <span className="ml-2 text-xs font-normal text-muted-foreground">{count} cadastrado(s)</span>}</p>
            <p className="text-xs leading-5 text-muted-foreground">{step.help}</p>
          </div>
          <AdminButton size="sm" variant={done ? "secondary" : "primary"} onClick={() => { setOpen(false); onOpenSection(step.section); }}>
            {done ? "Revisar" : "Configurar"} <ChevronRight size={14} />
          </AdminButton>
        </li>;
      })}
    </ol>
    <p className="mt-3 text-xs leading-5 text-muted-foreground">Gravações, histórico e demais recursos ficam disponíveis no menu do PABX a qualquer momento.</p>
  </AdminDialog>;
}
