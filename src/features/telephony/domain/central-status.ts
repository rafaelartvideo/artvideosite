/** Regras puras da central PABX por empresa: estados, etapas reais, cadência de consulta e ações permitidas. */
import type { StatusTone } from "@/shared/domain/status-tone";

export type CentralStatus = "not_activated" | "pending" | "provisioning" | "active" | "disconnected" | "failed" | "suspended";
export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";
export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type CentralActionKind = "provision" | "restart" | "validate" | "suspend" | "resume" | "revoke" | "rotate_key" | "update_agent";

export type ProgressStep = { key: string; position: number; status: StepStatus; detail: string | null; started_at: string | null; finished_at: string | null };
export type ProgressJob = { id: string; kind: CentralActionKind; status: JobStatus; attempt: number; max_attempts: number; created_at: string; finished_at: string | null; steps: ProgressStep[] };
export type CentralProgress = {
  organization_id: string; status: CentralStatus; stored_status: string | null; source: "provisioned" | "adopted" | null; is_platform: boolean;
  module_enabled: boolean; setup_completed_at: string | null; activated_at: string | null; last_seen_at: string | null;
  error: string | null; job: ProgressJob | null;
};

export const CENTRAL_STATUS_LABEL: Record<CentralStatus, string> = {
  not_activated: "Não ativada",
  pending: "Aguardando provisionamento",
  provisioning: "Provisionando",
  active: "Ativa",
  disconnected: "Desconectada",
  failed: "Falha na configuração",
  suspended: "Suspensa",
};

export const CENTRAL_STATUS_TONE: Record<CentralStatus, StatusTone> = {
  not_activated: "neutral", pending: "pending", provisioning: "progress", active: "success",
  disconnected: "waiting", failed: "danger", suspended: "review",
};

export const CENTRAL_STATUS_HELP: Record<CentralStatus, string> = {
  not_activated: "O módulo está liberado, mas a central telefônica desta empresa ainda não foi ativada.",
  pending: "A ativação foi solicitada e aguarda a VPS iniciar o processo.",
  provisioning: "A central está sendo preparada. Você pode fechar esta janela; o processo continua.",
  active: "A central está ativa e se comunicando com o CRM.",
  disconnected: "A central foi ativada, mas não há comunicação recente com a VPS. Chamadas já em andamento não são afetadas.",
  failed: "A ativação não foi concluída. Nenhuma outra empresa foi afetada.",
  suspended: "A central está suspensa. Novas configurações e credenciais ficam bloqueadas até ela ser reativada.",
};

/** Etapas na ordem de exibição; os rótulos são os apresentados ao administrador. */
export const STEP_LABEL: Record<string, string> = {
  prepare: "Preparando central",
  profile: "Criando perfil exclusivo",
  secure_channel: "Configurando comunicação segura",
  services: "Iniciando serviços",
  validate: "Validando conexão",
  activated: "Central ativada",
  run: "Executando operação",
};

export const ACTION_LABEL: Record<CentralActionKind, string> = {
  provision: "Ativar central", restart: "Reiniciar serviço", validate: "Validar conexão", suspend: "Suspender central",
  resume: "Reativar central", revoke: "Revogar autorização", rotate_key: "Rotacionar chave", update_agent: "Atualizar agente",
};

const STATUSES = new Set<string>(Object.keys(CENTRAL_STATUS_LABEL));
const STEP_STATUSES = new Set<string>(["pending", "running", "done", "failed", "skipped"]);
const JOB_STATUSES = new Set<string>(["queued", "running", "succeeded", "failed", "cancelled"]);
const KINDS = new Set<string>(Object.keys(ACTION_LABEL));
const text = (value: unknown, max = 240) => (typeof value === "string" ? value.slice(0, max) : null);

/** Valida a resposta do servidor: dado inesperado nunca chega à interface como estado real. */
export function normalizeProgress(raw: unknown): CentralProgress | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.organization_id !== "string" || typeof data.status !== "string" || !STATUSES.has(data.status)) return null;
  let job: ProgressJob | null = null;
  const rawJob = data.job as Record<string, unknown> | null | undefined;
  if (rawJob && typeof rawJob === "object" && typeof rawJob.id === "string" && JOB_STATUSES.has(String(rawJob.status)) && KINDS.has(String(rawJob.kind))) {
    const steps = (Array.isArray(rawJob.steps) ? rawJob.steps : []).flatMap((item): ProgressStep[] => {
      const step = item as Record<string, unknown>;
      if (!step || typeof step.key !== "string" || !STEP_STATUSES.has(String(step.status))) return [];
      return [{ key: step.key, position: Number(step.position) || 0, status: step.status as StepStatus, detail: text(step.detail),
        started_at: text(step.started_at, 40), finished_at: text(step.finished_at, 40) }];
    }).sort((a, b) => a.position - b.position);
    job = { id: rawJob.id, kind: rawJob.kind as CentralActionKind, status: rawJob.status as JobStatus, attempt: Number(rawJob.attempt) || 0,
      max_attempts: Number(rawJob.max_attempts) || 1, created_at: text(rawJob.created_at, 40) ?? "", finished_at: text(rawJob.finished_at, 40), steps };
  }
  return {
    organization_id: data.organization_id, status: data.status as CentralStatus, stored_status: text(data.stored_status, 20),
    source: data.source === "adopted" || data.source === "provisioned" ? data.source : null, is_platform: data.is_platform === true, module_enabled: data.module_enabled === true,
    setup_completed_at: text(data.setup_completed_at, 40), activated_at: text(data.activated_at, 40), last_seen_at: text(data.last_seen_at, 40),
    error: text(data.error), job,
  };
}

export const isJobActive = (job: ProgressJob | null | undefined) => job?.status === "queued" || job?.status === "running";

/** Cadência adaptativa: rápida enquanto há mudança, lenta depois; nunca consulta com a aba oculta. */
export function nextProgressDelayMs(polls: number, active: boolean, hidden = false): number | null {
  if (!active) return null;
  if (hidden) return 15_000;
  if (polls < 20) return 2_000;
  if (polls < 60) return 4_000;
  return 8_000;
}

export function centralVisualSteps(progress: CentralProgress | null): { key: string; label: string; status: StepStatus; detail: string | null }[] {
  const steps = progress?.job?.kind === "provision" ? progress.job.steps : [];
  return steps.map(step => ({ key: step.key, label: STEP_LABEL[step.key] ?? step.key, status: step.status, detail: step.detail }));
}

export type CentralAction = { kind: CentralActionKind; label: string; danger?: boolean; confirm?: string };

/** Ações oferecidas por estado. O banco repete essas regras; esta lista só evita botões inúteis. */
export function availableActions(status: CentralStatus, source: "provisioned" | "adopted" | null, busy: boolean, isPlatformCentral = false): CentralAction[] {
  if (busy) return [];
  const confirmSuspend = "A gestão da central é interrompida e novas credenciais ficam bloqueadas. As demais empresas não são afetadas. Os ramais já instalados continuam funcionando até uma desativação de telefonia separada.";
  if (isPlatformCentral) return status === "active" || status === "disconnected" ? [{ kind: "validate", label: ACTION_LABEL.validate }] : [];
  switch (status) {
    case "not_activated": return [{ kind: "provision", label: ACTION_LABEL.provision }];
    case "failed": return [{ kind: "provision", label: "Tentar novamente" }];
    case "pending": case "provisioning": return [];
    case "suspended": return [{ kind: "resume", label: ACTION_LABEL.resume }];
    case "active": case "disconnected": {
      const actions: CentralAction[] = [
        { kind: "validate", label: ACTION_LABEL.validate },
        { kind: "restart", label: ACTION_LABEL.restart, confirm: "Somente o serviço desta empresa será reiniciado. O Asterisk e as demais centrais não são afetados." },
        { kind: "suspend", label: ACTION_LABEL.suspend, danger: true, confirm: confirmSuspend },
        { kind: "update_agent", label: ACTION_LABEL.update_agent, confirm: "O serviço desta empresa será reiniciado para carregar a versão instalada do agente." },
      ];
      if (source !== "adopted") {
        actions.push({ kind: "rotate_key", label: ACTION_LABEL.rotate_key, confirm: "Uma chave nova é gerada na VPS e a antiga deixa de valer após a primeira comunicação com a nova." });
        actions.push({ kind: "revoke", label: ACTION_LABEL.revoke, danger: true, confirm: "A autorização é revogada e o serviço desta empresa é parado. Para voltar a usar a central será necessário ativá-la novamente, com uma chave nova." });
      }
      return actions;
    }
  }
}

export function formatPercent(used: number | undefined, total: number | undefined): string {
  if (!total || used === undefined || total <= 0) return "—";
  return Math.round((used / total) * 100) + "%";
}

export function hostSummary(metrics: Record<string, unknown> | null | undefined) {
  const value = (name: string) => (typeof metrics?.[name] === "number" ? (metrics[name] as number) : undefined);
  return {
    cpu: value("cpu_percent") === undefined ? "—" : Math.round(value("cpu_percent")!) + "%",
    memory: formatPercent(value("mem_used_mb"), value("mem_total_mb")),
    disk: formatPercent(value("disk_used_gb"), value("disk_total_gb")),
    calls: value("active_calls") === undefined ? "—" : String(Math.round(value("active_calls")!)),
  };
}

/** Consumo de disco informado pela VPS; versões antigas do provisionador não enviam estes valores. */
export function storageRows(metrics: Record<string, unknown> | null | undefined) {
  const size = (name: string) => (typeof metrics?.[name] === "number" ? (metrics[name] as number).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " GB" : "—");
  const megabytes = (name: string) => (typeof metrics?.[name] === "number" ? (metrics[name] as number).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + " MB" : "—");
  return [
    { label: "Espaço livre", value: size("disk_free_gb") }, { label: "Gravações temporárias", value: size("spool_gb") },
    { label: "Cache de áudios", value: size("cache_gb") }, { label: "Backups", value: size("backups_gb") },
    { label: "Avisos instalados", value: megabytes("audio_mb") }, { label: "Economia por cópia única", value: megabytes("audio_saved_mb") },
  ];
}

/** Mensagem segura e curta para erros do servidor (sem detalhes internos). */
export function friendlyCentralError(error: { message?: string; code?: string } | null | undefined): string {
  const message = error?.message ?? "";
  if (error?.code === "42501") return "Sem permissão para esta operação.";
  if (error?.code === "55P03") return "Já existe uma operação em andamento para esta central.";
  if (error?.code === "55000" && message) return message.slice(0, 200);
  if (error?.code === "PBX_UNCONFIRMED") return message;
  return "Não foi possível concluir a operação. Atualize e tente novamente.";
}

export type DiagnosticHost = { id: string; name: string; enabled: boolean; revoked: boolean; enrolled: boolean; online: boolean; metrics: Record<string, unknown>; centrals_failed: number };
export type DiagnosticCentral = { organization_id: string; organization_name: string; status: string; error: string | null };
export type Diagnostic = { level: "danger" | "warning"; text: string };

export type VpsReconcile = {
  checked_at: number;
  profiles: { profile: string; status: "ok" | "waiting" | "repaired" | "attention"; items: { class: string; file: string | null }[]; repaired: string[] }[];
};
const RECONCILE_TEXT: Record<string, (file: string) => string> = {
  unknown_change: file => `${file} foi alterado fora do Union World e foi mantido como está`,
  missing: file => `${file} está ausente`,
  known_format: file => `${file} está em formato antigo e aguarda a revisão dos outros itens`,
  runtime: () => "a conferência da telefonia não foi concluída",
};

/** Divergências que a VPS preservou e que precisam de uma pessoa; o que ela corrigiu sozinha não é alerta. */
export function reconcileDiagnostics(host: string, report: VpsReconcile | null | undefined, centrals: DiagnosticCentral[]): Diagnostic[] {
  return (report?.profiles ?? []).filter(profile => profile.status === "attention").map(profile => {
    const central = profile.profile === "legacy" ? "central principal"
      : centrals.find(item => item.organization_id === profile.profile)?.organization_name ?? "central sem nome";
    const reasons = profile.items.map(item => (RECONCILE_TEXT[item.class] ?? RECONCILE_TEXT.runtime)(item.file ?? "um arquivo"));
    return { level: "warning" as const, text: `${host}, ${central}: ${[...new Set(reasons)].join("; ") || RECONCILE_TEXT.runtime("")}.` };
  });
}

/** Resumo de erros e riscos para o administrador geral (somente leitura do que o servidor informou). */
export function infraDiagnostics(hosts: DiagnosticHost[], centrals: DiagnosticCentral[], reserves: Record<string, number> = {},
  reconciles: Record<string, VpsReconcile | null> = {}): Diagnostic[] {
  const found: Diagnostic[] = [];
  for (const host of hosts) {
    if (host.revoked) continue;
    if (!host.enrolled) { found.push({ level: "warning", text: `${host.name}: aguardando a instalação do provisionador (token pendente).` }); continue; }
    if (!host.enabled) { found.push({ level: "warning", text: `${host.name}: pausada; nenhuma ativação nova será enviada a ela.` }); continue; }
    if (!host.online) found.push({ level: "danger", text: `${host.name}: sem comunicação recente. Chamadas existentes não são afetadas; novas ativações ficam na fila.` });
    const num = (name: string) => (typeof host.metrics[name] === "number" ? (host.metrics[name] as number) : 0);
    if (num("cpu_percent") >= 85) found.push({ level: "warning", text: `${host.name}: uso de CPU alto (${Math.round(num("cpu_percent"))}%).` });
    if (num("mem_total_mb") > 0 && num("mem_used_mb") / num("mem_total_mb") >= 0.9) found.push({ level: "warning", text: `${host.name}: memória acima de 90%.` });
    // O provisionador mede em GB decimais; a reserva é gravada em bytes.
    const reserve = (reserves[host.id] ?? 0) / 1e9, free = typeof host.metrics.disk_free_gb === "number" ? host.metrics.disk_free_gb : null;
    if (reserve && free !== null && free < reserve) found.push({ level: "danger", text: `${host.name}: espaço livre abaixo da reserva; gravações novas não começam (as ligações seguem).` });
    else if (reserve && free !== null && free < reserve * 1.5) found.push({ level: "warning", text: `${host.name}: espaço livre próximo da reserva para gravações.` });
    if (num("disk_total_gb") > 0 && num("disk_used_gb") / num("disk_total_gb") >= 0.8) found.push({ level: "warning", text: `${host.name}: disco acima de 80%.` });
    found.push(...reconcileDiagnostics(host.name, reconciles[host.id], centrals));
  }
  for (const central of centrals) {
    if (central.status === "failed") found.push({ level: "danger", text: `${central.organization_name}: falha na configuração${central.error ? " — " + central.error : ""}` });
    else if (central.status === "disconnected") found.push({ level: "warning", text: `${central.organization_name}: central sem comunicação recente.` });
  }
  return found;
}

export function hostState(host: DiagnosticHost): { label: string; tone: StatusTone } {
  if (host.revoked) return { label: "Revogada", tone: "danger" };
  if (!host.enrolled) return { label: "Aguardando instalação", tone: "pending" };
  if (!host.enabled) return { label: "Pausada", tone: "review" };
  return host.online ? { label: "Conectada", tone: "success" } : { label: "Sem comunicação", tone: "waiting" };
}

/** Cadência do painel de infraestrutura: curta com operação em andamento, longa em repouso, pausada com a aba oculta. */
export function infraRefreshMs(jobs: { status: string }[], hidden: boolean): number {
  if (hidden) return 60_000;
  return jobs.some(job => job.status === "queued" || job.status === "running") ? 5_000 : 30_000;
}
