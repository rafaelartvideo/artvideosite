import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ListOrdered, PhoneCall, Users, Workflow, type LucideIcon } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { supabase } from "@/lib/supabase";
import { completeCentralSetup } from "../application/pbx-central";
import { useCentralProgress } from "../application/use-central-progress";
import {
  SETUP_STEPS, canFinishSetup, firstPendingIndex, readSkippedSteps, setupProgress, stepState, writeSetupDoneHint,
  writeSkippedSteps, type SetupCounts, type SetupSection, type SetupStepDefinition,
} from "../domain/setup-wizard";
import { PBX_OPEN_SETUP_EVENT } from "./UnionPbxAgentPanel";
import { PbxSettingsPreparation, PbxWizardNavigation } from "./PbxSettingsPreparation";
import { UnionPbxExtensionsPage } from "./UnionPbxExtensionsPage";
import { UnionPbxQueuesPage } from "./UnionPbxQueuesPage";
import { UnionPbxFlowsPage } from "./UnionPbxFlowsPage";
import { UnionPbxTrunksPage } from "./UnionPbxTrunksPage";
import { listUniversalTelephony } from "../application/universal-telephony";

const STEP_ICON: Record<SetupSection, LucideIcon> = { ramais: Users, filas: ListOrdered, fluxos: Workflow, troncos: PhoneCall };

/**
 * Assistente de configuração inicial: visão geral e passo a passo. Incorpora os formulários de configuração
 * existentes; o progresso vem dos cadastros reais (etapa só fica concluída quando há cadastro de verdade).
 *
 * Enquanto a configuração inicial não foi concluída, a tela do PABX fica bloqueada: o assistente reabre
 * sempre que a pessoa entra na tela ou fecha uma configuração, e "Fazer depois" devolve para Ferramentas
 * (`onDismiss`). O módulo do PABX fica sempre visível ao fundo e o assistente abre por cima dele: a tela
 * não é escondida nem trocada enquanto o estado é consultado, então nada pisca.
 */
export function PbxInitialSetupAssistant({ organizationId, canManage, autoOpen, settingsOpen = false, onDismiss }: {
  organizationId: string; canManage: boolean; autoOpen: boolean; settingsOpen?: boolean;
  onDismiss?: () => void;
}) {
  const [requested, setRequested] = useState(false);
  // Só consulta o servidor quando o PABX está em uso na tela ou o assistente foi pedido explicitamente.
  const { progress, error, refresh } = useCentralProgress(organizationId, canManage && (autoOpen || requested));
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"overview" | "wizard">("overview");
  const [stepIndex, setStepIndex] = useState(0);
  const [counts, setCounts] = useState<SetupCounts>({});
  const [countsReady, setCountsReady] = useState(false);
  const [skipped, setSkipped] = useState<SetupSection[]>(() => readSkippedSteps(organizationId));
  const [finishing, setFinishing] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [locks, setLocks] = useState(0);
  const [countRetry,setCountRetry] = useState(0);
  const registerLock = useCallback((delta:number) => setLocks(n=>Math.max(0,n+delta)), []);
  const navBlocked=locks>0||finishing;
  const inlineBack=useCallback(()=>{},[]); // section editors own their cancel actions


  const needsSetup = canManage && progress?.status === "active" && !progress.setup_completed_at;
  const blocking = autoOpen && needsSetup;

  useEffect(() => {
    if (progress?.status === "active") writeSetupDoneHint(organizationId, Boolean(progress.setup_completed_at));
  }, [organizationId, progress]);

  // Abre ao entrar na tela quando a configuração inicial estiver pendente.
  useEffect(() => {
    if (blocking && !settingsOpen) setOpen(true);
  }, [blocking, settingsOpen]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ organizationId?: string }>).detail;
      if (canManage && detail?.organizationId === organizationId) { setRequested(true); refresh(); setMode("overview"); setOpen(true); }
    };
    window.addEventListener(PBX_OPEN_SETUP_EVENT, handler);
    return () => window.removeEventListener(PBX_OPEN_SETUP_EVENT, handler);
  }, [canManage, organizationId, refresh]);

  // Cadastros reais, inclusive as linhas SIP universais. Reconsulta após salvar ou cancelar o editor.
  useEffect(() => {
    if (!open || settingsOpen || navBlocked || preparing) return;
    const controller=new AbortController();
    setCountsReady(false);
    void Promise.all(SETUP_STEPS.map(async step => {
      const result=await supabase.from(step.table).select("id", { count: "exact", head: true }).eq("organization_id", organizationId).abortSignal(controller.signal);
      let count=result.error?null:result.count??0;
      if(step.section==="troncos"){
        try {
          const universal=await listUniversalTelephony(supabase,organizationId,controller.signal);
          count=Math.max(count??0,universal.document.connections.length);
        } catch { if(!count)count=null; }
      }
      return [step.table,count] as const;
    })).then(entries => { if (!controller.signal.aborted) { setCounts(Object.fromEntries(entries)); setCountsReady(true); } })
      .catch(()=>{if(!controller.signal.aborted){setCounts({});setCountsReady(true);}});
    return () => controller.abort();
  }, [open, settingsOpen, organizationId, mode, stepIndex, navBlocked, preparing, countRetry]);

  const canFinish = canFinishSetup(counts, skipped);
  const done = useMemo(() => setupProgress(counts, skipped), [counts, skipped]);

  // "Fazer depois" (ou fechar) com a configuração pendente volta para Ferramentas; o acesso só abre depois de concluir.
  const close = useCallback(() => { if(navBlocked)return; setOpen(false); setPreparing(false); setMode("overview"); if (blocking) onDismiss?.(); }, [blocking, onDismiss,navBlocked]);

  function start() { setStepIndex(canFinish?0:firstPendingIndex(counts, skipped)); setMode("wizard"); }

  function skipStep(step: SetupStepDefinition) {
    const next = Array.from(new Set([...skipped, step.section]));
    setSkipped(next); writeSkippedSteps(organizationId, next);
    setStepIndex(index => Math.min(index + 1, SETUP_STEPS.length - 1));
  }

  async function finish() {
    if (!canFinish) return;
    setFinishing(true);
    const ok = await completeCentralSetup(organizationId);
    setFinishing(false);
    if (!ok) { notifyAdmin("Não foi possível concluir a configuração. Tente novamente.", "error"); return; }
    writeSetupDoneHint(organizationId, true);
    notifyAdmin("Configuração inicial concluída.");
    setOpen(false); setMode("overview"); refresh();
  }

  // Não empilhar com modais normais abertos fora do assistente.
  if (!canManage || settingsOpen || !(open && progress?.status === "active")) return null;

  const step = SETUP_STEPS[stepIndex];
  const state = stepState(step, counts, skipped);
  const last = stepIndex === SETUP_STEPS.length - 1;
  const countUnavailable=countsReady&&counts[step.table]==null;

  const overviewFooter = <div className="flex flex-wrap justify-end gap-2">
    <AdminButton variant="secondary" onClick={close}>{blocking ? "Fazer depois e voltar" : "Fechar"}</AdminButton>
    <AdminButton onClick={start} disabled={!countsReady}>{done.completed > 0 ? "Continuar" : "Iniciar"} <ChevronRight size={14} /></AdminButton>
  </div>;

  const wizardFooter = <div className="flex w-full flex-wrap items-center justify-between gap-2">
    <AdminButton variant="secondary" disabled={navBlocked||preparing} onClick={() => (stepIndex === 0 ? setMode("overview") : setStepIndex(stepIndex - 1))}><ChevronLeft size={14} /> Voltar</AdminButton>
    <div className="flex flex-wrap justify-end gap-2">
      {!step.required && state === "pending" && <AdminButton variant="secondary" disabled={navBlocked||preparing||!countsReady} onClick={() => skipStep(step)}>Pular etapa</AdminButton>}
      {last
        ? needsSetup
          ? <AdminButton loading={finishing} disabled={!canFinish||navBlocked||preparing||!countsReady} onClick={() => void finish()}>Concluir configuração</AdminButton>
          : <AdminButton disabled={navBlocked} onClick={close}>Fechar</AdminButton>
        : <AdminButton disabled={state === "pending"||navBlocked||preparing||!countsReady} onClick={() => setStepIndex(stepIndex + 1)}>Próxima etapa <ChevronRight size={14} /></AdminButton>}
    </div>
  </div>;

  return <AdminDialog open={open} onClose={close} minimizable={false} title="Configuração inicial do PABX"
    description={mode === "overview"
      ? "Sua central está ativa. Configure o essencial em poucos passos para liberar o telefone."
      : "Etapa " + (stepIndex + 1) + " de " + SETUP_STEPS.length + " · " + step.title}
    closable={!navBlocked} className="!w-[calc(100vw-1.5rem)] !max-w-[900px] !h-[min(760px,calc(100dvh_-_var(--admin-shell-header-height,4rem)_-_3rem))]" transitionKey={mode + ":" + (mode === "wizard" ? stepIndex : "")}
    footer={mode === "overview" ? overviewFooter : wizardFooter}>
    {mode === "overview"
      ? <div className="space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">O assistente leva você por {SETUP_STEPS.length} etapas, na ordem certa. {countsReady ? done.completed + " de " + done.total + " já estão em dia." : "Verificando o que já foi configurado..."}</p>
        <ol className="divide-y divide-border rounded-xl border border-border" aria-label="Etapas da configuração inicial">
          {SETUP_STEPS.map((item, index) => {
            const itemState = countsReady ? stepState(item, counts, skipped) : "pending";
            const ItemIcon = STEP_ICON[item.section];
            return <li key={item.section} className="flex items-center gap-3 p-3 sm:px-4">
              <StepMarker index={index} state={itemState} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground">{item.title}</p>
                <p className="text-xs leading-5 text-muted-foreground">{item.summary}</p>
              </div>
              <ItemIcon size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            </li>;
          })}
        </ol>
      </div>
      : <div className="space-y-5">
        <ol className="flex items-center" aria-label="Progresso da configuração">
          {SETUP_STEPS.map((item, index) => {
            const itemState = stepState(item, counts, skipped);
            return <li key={item.section} className={"flex items-center " + (index < SETUP_STEPS.length - 1 ? "flex-1" : "")} aria-current={index === stepIndex ? "step" : undefined}>
              <div className="flex min-w-0 flex-col items-center gap-1" title={item.title}><StepMarker index={index} state={itemState} current={index === stepIndex} /><span className="hidden text-center text-[11px] text-muted-foreground sm:block">{item.title}</span></div>
              {index < SETUP_STEPS.length - 1 && <span className={"mx-1.5 h-px flex-1 " + (itemState === "pending" ? "bg-border" : "bg-emerald-500/50")} aria-hidden="true" />}
            </li>;
          })}
        </ol>
        <section className="space-y-4" aria-labelledby="pbx-setup-step-title">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="min-w-0">
              <h3 id="pbx-setup-step-title" className="text-base font-semibold">{step.title}</h3>
              <p className="text-sm text-muted-foreground">{step.summary}</p>
            </div>
            <span role="status" className="text-xs text-muted-foreground">{!countsReady?"Verificando cadastros...":countUnavailable?"Consulta indisponível":state==="done"?counts[step.table]+" cadastrado(s)":state==="skipped"?"Etapa pulada":step.required?"Obrigatória":"Opcional"}</span>
          </header>
          {countUnavailable&&<AdminButton variant="secondary" onClick={()=>setCountRetry(n=>n+1)}>Reconsultar cadastros</AdminButton>}
          <PbxWizardNavigation.Provider value={registerLock}>
            <PbxSettingsPreparation.Provider value={setPreparing}>
              {step.section==="ramais"?<UnionPbxExtensionsPage key={organizationId+step.section} onBack={inlineBack}/>:
               step.section==="filas"?<UnionPbxQueuesPage key={organizationId+step.section} onBack={inlineBack}/>:
               step.section==="fluxos"?<UnionPbxFlowsPage key={organizationId+step.section} onBack={inlineBack}/>:
               <UnionPbxTrunksPage key={organizationId+step.section} onBack={inlineBack}/>}
            </PbxSettingsPreparation.Provider>
          </PbxWizardNavigation.Provider>
          {navBlocked&&!finishing&&<p className="text-xs text-muted-foreground" role="status">Salve ou cancele a edição atual para ir para outra etapa.</p>}
        </section>
      </div>}
  </AdminDialog>;
}

function StepMarker({ index, state, current = false }: { index: number; state: "done" | "skipped" | "pending"; current?: boolean }) {
  const tone = state === "done" ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
    : state === "skipped" ? "bg-muted text-muted-foreground"
    : current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground";
  return <span className={"flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold " + tone + (current ? " ring-2 ring-primary/40" : "")} aria-hidden="true">
    {state === "done" ? <Check size={15} strokeWidth={3} /> : index + 1}
  </span>;
}
