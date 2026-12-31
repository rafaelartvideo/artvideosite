export type WorkstationStatus = "active" | "revoked";

export type WorkstationRow = {
  id: string;
  name: string;
  hostname: string | null;
  os: string | null;
  agent_version: string | null;
  status: WorkstationStatus;
  enrolled_at: string;
  last_seen_at: string | null;
  online: boolean;
  windows_user: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  agents: Partial<Record<AgentKey, boolean>>;
};

export type AgentKey = "print" | "monitoring";
export const AGENT_LABELS: Record<AgentKey, string> = { print: "Impressão", monitoring: "Monitoramento" };
export const AGENT_KEYS: readonly AgentKey[] = ["print", "monitoring"];

export type WorkstationPolicy = {
  monitoring_enabled: boolean;
  presence_enabled: boolean;
  foreground_app_enabled: boolean;
  inventory_enabled: boolean;
  heartbeat_seconds: number;
  idle_threshold_seconds: number;
  retention_days: number;
  screen_view_enabled: false;
  screen_capture_enabled: false;
  version: number;
};

export const POLICY_LIMITS = {
  heartbeat_seconds: { min: 30, max: 600 },
  idle_threshold_seconds: { min: 60, max: 3600 },
  retention_days: { min: 7, max: 365 },
} as const;

export const EVENT_LABELS: Record<string, string> = {
  "workstation.enrolled": "Computador vinculado",
  "workstation.code_created": "Código de vínculo gerado",
  "workstation.renamed": "Computador renomeado",
  "workstation.revoked": "Computador revogado",
  "workstation.identity_disabled": "Identidade do computador desativada",
  "workstation.monitoring_viewed": "Monitoramento consultado",
  "workstation.agent_toggled": "Agente ativado ou desativado",
  "workstation.policy_updated": "Política de monitoramento alterada",
  "device.agent_started": "Agente iniciado",
  "device.agent_stopped": "Agente parado",
  "device.boot": "Computador ligado",
  "device.shutdown": "Computador desligado",
  "device.lock": "Sessão bloqueada",
  "device.unlock": "Sessão desbloqueada",
  "device.update_applied": "Atualização instalada",
  "device.update_failed": "Falha na atualização",
  "device.update_rejected": "Atualização recusada",
  "device.connection_lost": "Serviço do agente indisponível",
  "device.connection_restored": "Serviço do agente restabelecido",
  "diagnostic.log_requested": "Registro técnico solicitado",
  "diagnostic.log_received": "Registro técnico recebido",
  "update.pilot_changed": "Prévia em um computador alterada",
  "device.inventory_changed": "Inventário alterado",
  "screen.live_requested": "Transmissão de tela solicitada",
  "screen.live_started": "Transmissão de tela iniciada",
  "screen.live_ended": "Transmissão de tela encerrada",
  "screen.policy_updated": "Política de telas alterada",
  "screen.station_scope_updated": "Liberação de tela por computador alterada",
  "screen.remote_requested": "Suporte remoto solicitado",
  "screen.remote_consent_granted": "Suporte remoto autorizado no computador",
  "screen.remote_consent_denied": "Suporte remoto recusado no computador",
  "screen.remote_transfer": "Transferência durante o suporte remoto",
  "screen.remote_transfer_limit": "Limite de transferências do suporte atingido",
  "screen.remote_policy_updated": "Política de suporte remoto alterada",
  "screen.station_remote_updated": "Liberação de suporte remoto por computador alterada",
  "workstation.code_revoked": "Código de vínculo revogado",
  "screen.stream_settings_updated": "Configuração STUN/TURN alterada",
  "capture.listed": "Galeria de capturas consultada",
  "capture.viewed": "Capturas abertas",
  "capture.deleted": "Capturas excluídas",
  "update.policy_updated": "Política de atualização alterada",
  "update.requested": "Atualização solicitada",
};

export const eventLabel = (type: string) => EVENT_LABELS[type] ?? type;

/** 3 725 s → "1 h 02 min". Sem dado → "—". */
export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0 ? `${hours} h ${String(minutes).padStart(2, "0")} min` : `${minutes} min`;
}

export function formatLastSeen(lastSeen: string | null, now: number = Date.now()): string {
  if (!lastSeen) return "Nunca conectou";
  const diff = Math.max(0, Math.round((now - Date.parse(lastSeen)) / 1000));
  if (diff < 90) return "agora há pouco";
  if (diff < 3600) return `há ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.round(diff / 3600)} h`;
  return `há ${Math.round(diff / 86400)} d`;
}

export function validatePolicy(policy: Pick<WorkstationPolicy, "heartbeat_seconds" | "idle_threshold_seconds" | "retention_days">): string | null {
  const { heartbeat_seconds: hb, idle_threshold_seconds: idle, retention_days: days } = policy;
  const L = POLICY_LIMITS;
  if (!Number.isInteger(hb) || hb < L.heartbeat_seconds.min || hb > L.heartbeat_seconds.max) return "O intervalo de sinal deve ficar entre 30 e 600 segundos.";
  if (!Number.isInteger(idle) || idle < L.idle_threshold_seconds.min || idle > L.idle_threshold_seconds.max) return "O tempo de inatividade deve ficar entre 60 e 3600 segundos.";
  if (!Number.isInteger(days) || days < L.retention_days.min || days > L.retention_days.max) return "A retenção deve ficar entre 7 e 365 dias.";
  return null;
}
