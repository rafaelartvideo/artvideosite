import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Clipboard, History, Package, Server, Wrench } from "lucide-react";
import { AdminButton, AdminModalMenu, AdminSectionEmpty } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { fetchInfrastructure, registerVps, renewVpsEnrollment, revokeVps, setVpsEnabled, type InfraCentral, type InfraHost, type Infrastructure } from "../application/pbx-central";
import { ACTION_LABEL, CENTRAL_STATUS_LABEL, STEP_LABEL, hostState, hostSummary, infraDiagnostics, infraRefreshMs, type CentralActionKind, type CentralStatus, type VpsReconcile } from "../domain/central-status";
import { CentralStatusBadge } from "./PbxCentralSteps";
import { PbxCentralActions } from "./PbxCentralActions";
import { PbxCentralActivationDialog } from "./PbxCentralActivationDialog";
import { PbxActionConfirmation } from "./PbxActionConfirmation";
import { PbxManualRecoveryPanel } from "./PbxManualRecoveryPanel";
import { PbxReleasePanel } from "./PbxReleasePanel";
import { PbxVpsStorage } from "./PbxVpsStorage";
import { fetchVpsStorage } from "../application/pbx-storage";

type Tab = "overview" | "companies" | "release" | "history";
type Token = { token: string; vpsId: string; expiresAt: string };

const when = (value: string | null) => (value ? new Date(value).toLocaleString("pt-BR") : "—");

/**
 * Infraestrutura PABX: exclusiva do administrador geral. Reúne VPS, centrais, histórico e a recuperação
 * técnica manual. O servidor valida o perfil em cada RPC; esconder a tela aqui é apenas conveniência.
 */
export function PbxInfrastructureDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const [recovery, setRecovery] = useState<InfraCentral | null>(null);
  const [data, setData] = useState<Infrastructure | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [activating, setActivating] = useState<InfraCentral | null>(null);
  const [token, setToken] = useState<Token | null>(null);
  const [vpsName, setVpsName] = useState("VPS principal");
  const [registering, setRegistering] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<InfraHost | null>(null);
  const dataRef = useRef<Infrastructure | null>(null);
  const [reserves, setReserves] = useState<Record<string, number>>({});
  const [reconciles, setReconciles] = useState<Record<string, VpsReconcile | null>>({});
  const refresh = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const run = async () => {
      const result = await fetchInfrastructure({ signal: controller.signal }).catch(() => ({ data: null, error: "Consulta cancelada ou sem resposta." }));
      if (cancelled) return;
      setLoading(false);
      if (result.error) setError(result.error); else { setError(null); setData(result.data); dataRef.current = result.data; }
      timer = setTimeout(run, infraRefreshMs(dataRef.current?.jobs ?? [], typeof document !== "undefined" && document.hidden));
    };
    void run();
    return () => { cancelled = true; if (timer) clearTimeout(timer); controller.abort(); };
  }, [open, revision]);

  useEffect(() => { if (!open) { setRecovery(null); setToken(null); setTab("overview"); } }, [open]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchVpsStorage().then(result => {
      if (cancelled || !result.data) return;
      setReserves(Object.fromEntries(result.data.map(item => [item.id, Number(item.recording_min_free_bytes)])));
      setReconciles(Object.fromEntries(result.data.map(item => [item.id, item.reconcile ?? null])));
    });
    return () => { cancelled = true; };
  }, [open, revision]);

  async function addVps() {
    if (registering) return;
    setRegistering(true);
    const result = await registerVps(vpsName.trim());
    setRegistering(false);
    if ("error" in result) { notifyAdmin(result.error, "error"); return; }
    setToken(result); refresh();
  }
  async function newToken(host: InfraHost) {
    const result = await renewVpsEnrollment(host.id);
    if ("error" in result) { notifyAdmin(result.error, "error"); return; }
    setToken(result);
  }
  async function toggleHost(host: InfraHost) {
    const message = await setVpsEnabled(host.id, !host.enabled);
    if (message) notifyAdmin(message, "error"); else { notifyAdmin(host.enabled ? "VPS pausada para novas ativações." : "VPS retomada."); refresh(); }
  }
  async function doRevoke(host: InfraHost) {
    const message = await revokeVps(host.id);
    if (message) notifyAdmin(message, "error"); else { notifyAdmin("VPS revogada. Centrais instaladas continuam atendendo."); refresh(); }
    setConfirmRevoke(null);
  }

  const hosts = data?.hosts ?? [];
  const centrals = data?.centrals ?? [];
  const diagnostics = data ? infraDiagnostics(hosts, centrals, reserves, reconciles) : [];

  return <AdminModalMenu open={open} onClose={onClose} viewKey={recovery ? "recovery:" + recovery.organization_id : tab} minimizable={false}
    title={recovery ? "Recuperação técnica · " + recovery.organization_name : "Infraestrutura PABX"}
    onBack={recovery ? () => setRecovery(null) : undefined}
    className="!w-[calc(100vw-1.5rem)] !max-w-[980px]">
    {recovery ? <PbxManualRecoveryPanel organizationId={recovery.organization_id} legacyProfile={recovery.is_platform} registrationEnabled /> : <div className="space-y-5">
      <AdminSubsectionTabs<Tab> ariaLabel="Infraestrutura PABX" value={tab} onChange={setTab} items={[
        { id: "overview", label: "VPS e saúde", Icon: Server }, { id: "companies", label: "Empresas", Icon: Activity, count: centrals.length },
        { id: "release", label: "Versões", Icon: Package }, { id: "history", label: "Histórico", Icon: History }]} />
      {error && <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2 text-xs text-red-700 dark:text-red-400">{error}</p>}
      {loading && !data ? <AdminWorkspaceSkeleton variant="cards" rows={2} /> : tab === "release" ? <PbxReleasePanel /> : tab === "overview" ? <>
        {diagnostics.length > 0 && <section aria-label="Diagnósticos" className="space-y-2 rounded-lg border border-border p-3">
          <h3 className="text-sm font-semibold text-foreground">Diagnósticos</h3>
          <ul className="space-y-1.5">{diagnostics.map((item, index) => <li key={index} className={"text-xs leading-5 " + (item.level === "danger" ? STATUS_TONE_CLASSES.danger.text : STATUS_TONE_CLASSES.waiting.text)}>{item.text}</li>)}</ul>
        </section>}
        {hosts.length === 0 ? <AdminSectionEmpty>Nenhuma VPS cadastrada. Cadastre a VPS para gerar o token de instalação único.</AdminSectionEmpty>
          : <div className="grid gap-3 md:grid-cols-2">{hosts.map(host => {
            const state = hostState(host); const summary = hostSummary(host.metrics);
            const disconnected = centrals.filter(item => item.vps_id === host.id && item.status === "disconnected").length;
            return <article key={host.id} className="space-y-3 rounded-xl border border-border bg-card p-4" aria-label={"VPS " + host.name}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><h3 className="truncate text-sm font-semibold text-foreground">{host.name}</h3>
                  <p className="text-xs text-muted-foreground">Última comunicação: {when(host.last_seen_at)}</p></div>
                <span className={"rounded-md border px-2 py-1 text-xs font-semibold " + STATUS_TONE_CLASSES[state.tone].badge}>{state.label}</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                <dt className="text-muted-foreground">Agente</dt><dd className="text-right text-foreground">{host.agent_version ?? "—"}</dd>
                <dt className="text-muted-foreground">Asterisk</dt><dd className="text-right text-foreground">{host.asterisk_version ?? "—"}</dd>
                <dt className="text-muted-foreground">CPU</dt><dd className="text-right text-foreground">{summary.cpu}</dd>
                <dt className="text-muted-foreground">Memória</dt><dd className="text-right text-foreground">{summary.memory}</dd>
                <dt className="text-muted-foreground">Armazenamento</dt><dd className="text-right text-foreground">{summary.disk}</dd>
                <dt className="text-muted-foreground">Chamadas ativas</dt><dd className="text-right text-foreground">{summary.calls}</dd>
                <dt className="text-muted-foreground">Empresas vinculadas</dt><dd className="text-right text-foreground">{host.centrals_total} de {host.max_centrals}</dd>
                <dt className="text-muted-foreground">Ativas · desconectadas · suspensas</dt><dd className="text-right text-foreground">{host.centrals_active - disconnected} · {disconnected} · {host.centrals_suspended}</dd>
              </dl>
              {!host.revoked && <PbxVpsStorage vpsId={host.id} metrics={host.metrics} reserve={reserves[host.id] ?? null} onSaved={refresh} />}
              {!host.revoked && <div className="flex flex-wrap gap-2">
                {host.enrolled && <AdminButton size="sm" variant="secondary" onClick={() => void toggleHost(host)}>{host.enabled ? "Pausar ativações" : "Retomar"}</AdminButton>}
                <AdminButton size="sm" variant="secondary" onClick={() => void newToken(host)}>{host.enrolled ? "Reinstalar (novo token)" : "Gerar token"}</AdminButton>
                <AdminButton size="sm" variant="danger" onClick={() => setConfirmRevoke(host)}>Revogar VPS</AdminButton>
              </div>}
            </article>;
          })}</div>}
        <section className="space-y-3 rounded-xl border border-border p-4" aria-label="Cadastrar VPS">
          <h3 className="text-sm font-semibold text-foreground">Cadastrar nova VPS</h3>
          <p className="text-xs leading-5 text-muted-foreground">Gera um token de uso único (30 minutos) para a instalação inicial do provisionador. Depois dela, nenhuma ativação exige acesso à VPS.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-[200px] flex-1 space-y-1 text-xs font-semibold text-foreground">Nome da VPS
              <FInput value={vpsName} maxLength={80} onChange={event => setVpsName(event.target.value)} /></label>
            <AdminButton loading={registering} disabled={vpsName.trim().length < 2} onClick={() => void addVps()}>Gerar token de instalação</AdminButton>
          </div>
          {token && <div className="space-y-2 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3" role="status">
            <p className="text-xs font-semibold text-foreground">Token exibido uma única vez · válido até {when(token.expiresAt)}</p>
            <code className="block break-all rounded bg-background p-2 text-xs text-foreground">{token.token}</code>
            <div className="flex flex-wrap gap-2">
              <AdminButton size="sm" variant="secondary" onClick={() => { void navigator.clipboard?.writeText(token.token); notifyAdmin("Token copiado."); }}><Clipboard size={14} /> Copiar token</AdminButton>
              <AdminButton size="sm" variant="ghost" onClick={() => setToken(null)}>Ocultar</AdminButton>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">No PowerShell, na raiz do repositório: <code>scripts\union-pbx-agent\install-provisioner.ps1 -VpsHost &lt;endereço da VPS&gt;</code>. O script pede este token de forma oculta.</p>
          </div>}
        </section>
      </> : tab === "companies" ? (centrals.length === 0
        ? <AdminSectionEmpty>Nenhuma central registrada ainda. Libere o módulo PABX de uma empresa e use Ativar central.</AdminSectionEmpty>
        : <div className="divide-y divide-border rounded-xl border border-border">{centrals.map(central => {
          const status = central.status as CentralStatus;
          const running = data?.jobs.some(job => job.organization_id === central.organization_id && (job.status === "queued" || job.status === "running")) ?? false;
          return <div key={central.organization_id} className="space-y-2 p-3 sm:px-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0"><p className="truncate text-sm font-semibold text-foreground">{central.organization_name}</p>
                <p className="text-xs text-muted-foreground">{central.source === "adopted" ? "Central existente (preservada)" : "Provisionada pelo CRM"} · última comunicação: {when(central.last_seen_at)}</p></div>
              <CentralStatusBadge status={status in CENTRAL_STATUS_LABEL ? status : "not_activated"} />
            </div>
            {central.error && status !== "active" && <p className="text-xs text-red-700 dark:text-red-400">{central.error}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <PbxCentralActions organizationId={central.organization_id} status={status} source={central.source} isPlatform={central.is_platform} busy={running}
                onActivate={() => setActivating(central)} onRequested={refresh} />
              <AdminButton size="sm" variant="ghost" onClick={() => setRecovery(central)}><Wrench size={14} /> Recuperação técnica</AdminButton>
            </div>
          </div>;
        })}</div>)
      : (data?.jobs.length ? <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Histórico de provisionamentos">{data.jobs.map(job => <li key={job.id} className="space-y-1.5 p-3 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-foreground">{ACTION_LABEL[job.kind as CentralActionKind] ?? job.kind} · {job.organization_name}</p>
            <span className="text-xs text-muted-foreground">{job.status === "succeeded" ? "Concluída" : job.status === "failed" ? "Falhou" : job.status === "cancelled" ? "Cancelada" : job.status === "running" ? "Em execução" : "Na fila"} · tentativa {job.attempt}/{job.max_attempts} · {when(job.created_at)}</span>
          </div>
          <p className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">{job.steps.map(step => <span key={step.key} className="rounded border border-border px-1.5 py-0.5">{STEP_LABEL[step.key] ?? step.key}: {step.status === "done" ? "ok" : step.status === "failed" ? "falhou" : step.status === "running" ? "em curso" : "pendente"}</span>)}</p>
          {job.error && <p className="text-xs text-red-700 dark:text-red-400">{job.error}</p>}
        </li>)}</ul> : <AdminSectionEmpty>Nenhum provisionamento registrado.</AdminSectionEmpty>)}
    </div>}
    {activating && <PbxCentralActivationDialog organizationId={activating.organization_id} organizationName={activating.organization_name} open
      onClose={() => { setActivating(null); refresh(); }} onFinished={refresh} />}
    {confirmRevoke && <PbxActionConfirmation title="Revogar VPS" confirmLabel="Revogar" destructive
      description={"A identidade de " + confirmRevoke.name + " deixa de valer e ordens pendentes são canceladas. Centrais já instaladas continuam atendendo chamadas. Para voltar a provisionar será preciso um novo token."}
      onConfirm={() => doRevoke(confirmRevoke)} onCancel={() => setConfirmRevoke(null)} />}
  </AdminModalMenu>;
}
