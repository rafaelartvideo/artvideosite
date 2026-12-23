import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, ListOrdered, PhoneCall, Users, Workflow, type LucideIcon } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { supabase } from "@/lib/supabase";
import { completeCentralSetup } from "../application/pbx-central";
import { useCentralProgress } from "../application/use-central-progress";
import {
  SETUP_STEPS, canFinishSetup, firstPendingIndex, readSetupDoneHint, readSkippedSteps, setupProgress, stepState, writeSetupDoneHint,
  writeSkippedSteps, type SetupCounts, type SetupSection, type SetupStepDefinition,
} from "../domain/setup-wizard";
import { PBX_OPEN_SETUP_EVENT } from "./UnionPbxAgentPanel";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";

const STEP_ICON: Record<SetupSection, LucideIcon> = { ramais: Users, filas: ListOrdered, fluxos: Workflow, troncos: PhoneCall };

/**
 * Assistente de configuração inicial: visão geral e passo a passo. Reaproveita as telas de configuração
 * existentes; o progresso vem dos cadastros reais (etapa só fica concluída quando há cadastro de verdade).
 *
 * Enquanto a configuração inicial não foi concluída, a tela do PABX fica bloqueada: o assistente reabre
 * sempre que a pessoa entra na tela ou fecha uma configuração, e "Fazer depois" devolve para Ferramentas
 * (`onDismiss`). `onBlockedChange` avisa o shell para esconder o discador enquanto o bloqueio vale
 * (inclusive enquanto o estado ainda é consultado, para a tela não piscar).
 */
export function PbxInitialSetupAssistant({ organizationId, canManage, autoOpen, settingsOpen = false, onOpenSection, onDismiss, onBlockedChange }: {
  organizationId: string; canManage: boolean; autoOpen: boolean; settingsOpen?: boolean;
  onOpenSection: (section: UnionPbxSection) => void; onDismiss?: () => void; onBlockedChange?: (blocked: boolean) => void;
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

  const needsSetup = canManage && progress?.status === "active" && !progress.setup_completed_at;
  const blocking = autoOpen && needsSetup;
  // Primeira consulta ainda em andamento (e sem lembrete de que a empresa já concluiu): não mostra o telefone antes da resposta.
  const checking = autoOpen && canManage && progress === null && !error && !readSetupDoneHint(organizationId);

  useEffect(() => {
    if (progress?.status === "active") writeSetupDoneHint(organizationId, Boolean(progress.setup_completed_at));
  }, [organizationId, progress]);

  const hidden = blocking || checking;
  useEffect(() => {
    onBlockedChange?.(hidden);
    return () => onBlockedChange?.(false);
  }, [hidden, onBlockedChange]);

  // Abre ao entrar na tela e reabre quando a tela de configuração de uma etapa é fechada.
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

  // Cadastros reais de cada etapa: consultados ao abrir e de novo ao voltar de uma tela de configuração.
  useEffect(() => {
    if (!open || settingsOpen) return;
    let cancelled = false;
    void Promise.all(SETUP_STEPS.map(async step => {
      const { count, error: countError } = await supabase.from(step.table).select("id", { count: "exact", head: true }).eq("organization_id", organizationId);
      return [step.table, countError ? null : count ?? 0] as const;
    })).then(entries => { if (!cancelled) { setCounts(Object.fromEntries(entries)); setCountsReady(true); } });
    return () => { cancelled = true; };
  }, [open, settingsOpen, organizationId]);

  const canFinish = canFinishSetup(counts, skipped);
  const done = useMemo(() => setupProgress(counts, skipped), [counts, skipped]);

  // "Fazer depois" (ou fechar) com a configuração pendente volta para Ferramentas; o acesso só abre depois de concluir.
  const close = useCallback(() => { setOpen(false); setMode("overview"); if (blocking) onDismiss?.(); }, [blocking, onDismiss]);

  function start() { setStepIndex(firstPendingIndex(counts, skipped)); setMode("wizard"); }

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

  // Enquanto uma tela de configuração está aberta por cima, o assistente fica em espera (o estado é mantido).
  if (!canManage || settingsOpen || !(open && progress?.status === "active")) return null;

  const step = SETUP_STEPS[stepIndex];
  const state = stepState(step, counts, skipped);
  const last = stepIndex === SETUP_STEPS.length - 1;
  const Icon = STEP_ICON[step.section];

  const overviewFooter = <div className="flex flex-wrap justify-end gap-2">
    <AdminButton variant="secondary" onClick={close}>{blocking ? "Fazer depois e voltar" : "Fechar"}</AdminButton>
    <AdminButton onClick={start} disabled={!countsReady}>{done.completed > 0 ? "Continuar" : "Iniciar"} <ChevronRight size={14} /></AdminButton>
  </div>;

  const wizardFooter = <div className="flex w-full flex-wrap items-center justify-between gap-2">
    <AdminButton variant="secondary" onClick={() => (stepIndex === 0 ? setMode("overview") : setStepIndex(stepIndex - 1))}><ChevronLeft size={14} /> Voltar</AdminButton>
    <div className="flex flex-wrap justify-end gap-2">
      {!step.required && state === "pending" && <AdminButton variant="secondary" onClick={() => skipStep(step)}>Pular etapa</AdminButton>}
      {last
        ? needsSetup
          ? <AdminButton loading={finishing} disabled={!canFinish} onClick={() => void finish()}>Concluir configuração</AdminButton>
          : <AdminButton onClick={close}>Fechar</AdminButton>
        : <AdminButton disabled={state === "pending"} onClick={() => setStepIndex(stepIndex + 1)}>Próxima etapa <ChevronRight size={14} /></AdminButton>}
    </div>
  </div>;

  return <AdminDialog open={open} onClose={close} minimizable={false} title="Configuração inicial do PABX"
    description={mode === "overview"
      ? "Sua central está ativa. Configure o essencial em poucos passos para liberar o telefone."
      : "Etapa " + (stepIndex + 1) + " de " + SETUP_STEPS.length + " · " + step.title}
    className="!w-[calc(100vw-1.5rem)] !max-w-[560px]" transitionKey={mode + ":" + (mode === "wizard" ? stepIndex : "")}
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
              <span title={item.title}><StepMarker index={index} state={itemState} current={index === stepIndex} /></span>
              {index < SETUP_STEPS.length - 1 && <span className={"mx-1.5 h-px flex-1 " + (itemState === "pending" ? "bg-border" : "bg-emerald-500/50")} aria-hidden="true" />}
            </li>;
          })}
        </ol>
        <section className="rounded-xl border border-border p-4 sm:p-5" aria-labelledby="pbx-setup-step-title">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true"><Icon size={20} /></span>
            <div className="min-w-0 flex-1">
              <h3 id="pbx-setup-step-title" className="text-base font-semibold text-foreground">{step.title}
                <span className="ml-2 align-middle text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{step.required ? "Obrigatória" : "Opcional"}</span>
              </h3>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{step.summary}</p>
            </div>
          </div>
          <ul className="mt-4 space-y-1.5 text-sm text-foreground">
            {step.tips.map(tip => <li key={tip} className="flex gap-2"><ChevronRight size={14} className="mt-1 shrink-0 text-muted-foreground" aria-hidden="true" />{tip}</li>)}
          </ul>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-sm" role="status">
              {state === "done" ? <span className="font-medium text-emerald-600 dark:text-emerald-400">{counts[step.table]} cadastrado(s)</span>
                : state === "skipped" ? <span className="text-muted-foreground">Etapa pulada</span>
                : <span className="text-muted-foreground">{countsReady ? "Nada cadastrado ainda" : "Verificando..."}</span>}
            </p>
            <AdminButton variant={state === "done" ? "secondary" : "primary"} onClick={() => onOpenSection(step.section)}>
              {state === "done" ? "Revisar" : step.action}
            </AdminButton>
          </div>
        </section>
        {state === "pending" && <p className="text-xs leading-5 text-muted-foreground">
          {step.required ? "Conclua esta etapa para seguir. Ao fechar a tela de configuração, você volta para este passo a passo." : "Se não precisar agora, use \"Pular etapa\". Você pode configurar depois nas configurações do PABX."}
        </p>}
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
