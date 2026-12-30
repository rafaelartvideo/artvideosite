import { useState } from "react";
import { RefreshCw, Settings2, ShieldCheck } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { useCentralProgress } from "../application/use-central-progress";
import { CENTRAL_STATUS_HELP, centralVisualSteps, isJobActive, ACTION_LABEL, STEP_LABEL } from "../domain/central-status";
import { CentralStatusBadge, CentralStepList } from "./PbxCentralSteps";
import { PbxCentralActions } from "./PbxCentralActions";
import { PbxCentralActivationDialog } from "./PbxCentralActivationDialog";

export const PBX_OPEN_SETUP_EVENT = "uw:pbx-open-setup-assistant";

/**
 * Estado da central da empresa. Sem comandos, chaves ou campos técnicos:
 * ativação e manutenção são feitas pelo administrador geral e acompanhadas aqui.
 * A recuperação técnica manual fica somente no modal de infraestrutura.
 */
export function UnionPbxAgentPanel({ organizationId, organizationName = "Empresa", administration = false, hideHealthyStatus = false, canConfigure = false, onOpenInfrastructure }: {
  organizationId: string; organizationName?: string; administration?: boolean; hideHealthyStatus?: boolean; canConfigure?: boolean; onOpenInfrastructure?: () => void;
}) {
  const { progress, error, loading, refresh } = useCentralProgress(organizationId);
  const [activating, setActivating] = useState(false);

  if (hideHealthyStatus && !administration && !loading && progress?.status === "active" && (progress.setup_completed_at || !canConfigure)) return null;

  const status = progress?.status ?? "not_activated";
  const job = progress?.job;
  const running = isJobActive(job);
  const steps = job ? centralVisualSteps(progress) : [];
  const jobSteps = job && job.kind !== "provision" ? job.steps.map(step => ({ key: step.key, label: STEP_LABEL[step.key] ?? step.key, status: step.status, detail: step.detail })) : steps;
  const lastSeen = progress?.last_seen_at ? new Date(progress.last_seen_at).toLocaleString("pt-BR") : null;
  const moduleReleased = progress?.module_enabled !== false;

  return <section className="space-y-4 rounded-xl border border-border bg-card p-4 sm:p-5" aria-label="Central telefônica da empresa">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <ShieldCheck size={18} className="shrink-0 text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Central telefônica</h2>
        {loading ? <span role="status" className="text-xs text-muted-foreground">Consultando…</span> : <span role="status" aria-label="Estado da central"><CentralStatusBadge status={status} /></span>}
      </div>
      <div className="flex flex-wrap gap-2">
        {administration && onOpenInfrastructure && <AdminButton variant="secondary" size="sm" onClick={onOpenInfrastructure}><Settings2 size={14} /> Infraestrutura</AdminButton>}
        <AdminButton variant="secondary" size="sm" ariaLabel="Atualizar estado da central" onClick={refresh} disabled={loading}><RefreshCw size={14} /> Atualizar</AdminButton>
      </div>
    </div>

    {loading ? <AdminWorkspaceSkeleton variant="cards" rows={1} /> : <>
      <p className="text-sm text-muted-foreground">
        {!moduleReleased ? "O módulo PABX ainda não foi liberado para esta empresa." : CENTRAL_STATUS_HELP[status]}
        {lastSeen && status !== "not_activated" && <span className="block pt-1 text-xs">Última comunicação: {lastSeen}</span>}
      </p>
      {status === "not_activated" && moduleReleased && !administration && <p className="text-xs text-muted-foreground">A ativação é feita pela equipe da Union World. Você será avisado aqui quando a central estiver pronta.</p>}
      {error && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">{error}</p>}
      {administration && progress?.error && status !== "active" && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">{progress.error}</p>}
      {jobSteps.length > 0 && (running || job?.status === "failed") && <div className="rounded-lg border border-border p-3">
        {job && <p className="mb-3 text-xs font-semibold text-foreground">{ACTION_LABEL[job.kind]}{running ? " · em andamento" : " · não concluída"}</p>}
        <CentralStepList steps={jobSteps} />
      </div>}
      {status === "active" && canConfigure && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/5 p-3">
        <p className="text-sm text-foreground">{progress?.setup_completed_at?"Configuração inicial concluída.":"A central está pronta. Falta concluir a configuração inicial."}</p>
        <AdminButton size="sm" onClick={() => window.dispatchEvent(new CustomEvent(PBX_OPEN_SETUP_EVENT, { detail: { organizationId } }))}>{progress?.setup_completed_at?"Revisar configuração":"Abrir assistente"}</AdminButton>
      </div>}
      {administration && progress && moduleReleased && <PbxCentralActions organizationId={organizationId} status={status} source={progress.source} isPlatform={progress.is_platform}
        busy={running} onActivate={() => setActivating(true)} onRequested={refresh} />}
    </>}

    {administration && activating && <PbxCentralActivationDialog organizationId={organizationId} organizationName={organizationName} open
      onClose={() => { setActivating(false); refresh(); }} onFinished={refresh}
      onOpenAssistant={() => window.dispatchEvent(new CustomEvent(PBX_OPEN_SETUP_EVENT, { detail: { organizationId } }))} />}
  </section>;
}
