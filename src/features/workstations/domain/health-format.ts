/** Saúde dos serviços de cada computador: rótulos e regras puras. "Online" sozinho não significa que tudo funciona. */
export type StationFault = { service: string; reason?: string; detail?: string; since?: string };
export type StationHealth = { id: string; at: string | null; pilot: boolean; status: "ok" | "degraded" | "unknown"; down: StationFault[] };

export const SERVICE_LABELS: Record<string, string> = {
  server: "Conexão com o CRM", control: "Avisos em tempo real", print: "Impressão", capture: "Captura de tela", upload: "Envio de capturas",
};

export const FAULT_REASONS: Record<string, string> = {
  channel_lost: "canal desconectado",
  probe_lost: "o canal está aberto, mas os avisos não chegam",
  server_unreachable: "servidor inacessível",
  not_authorized: "computador não autorizado",
  port_busy: "porta local ocupada",
  service_error: "o serviço não está respondendo",
  capture_failed: "o mecanismo de captura não entregou imagem",
  upload_failed: "envio não concluído",
};

export const serviceLabel = (service: string) => SERVICE_LABELS[service] ?? "Serviço do agente";

export function faultText(fault: StationFault): string {
  const reason = fault.reason ? FAULT_REASONS[fault.reason] : undefined;
  return reason ? `${serviceLabel(fault.service)}: ${reason}` : serviceLabel(fault.service);
}

export const healthMap = (stations: StationHealth[] | undefined) => new Map((stations ?? []).map(station => [station.id, station]));

/** Só vale para computador no ar: fora do ar, "Offline" já diz tudo. */
export const faultsOf = (online: boolean, health: StationHealth | undefined): StationFault[] =>
  online && health?.status === "degraded" ? health.down : [];

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${Math.round(seconds % 60)} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export type DiagnosticService = { s: "ok" | "down" | "off"; r?: string; d?: string; since?: string };
export const SERVICE_STATE_LABELS: Record<DiagnosticService["s"], string> = { ok: "Funcionando", down: "Indisponível", off: "Desativado" };

export type DiagnosticEvent = { id: number; type: string; at: string; detail: { service?: string; reason?: string; seconds?: number } };

/** Uma linha do histórico: o que caiu ou voltou, e por quanto tempo ficou fora. */
export function diagnosticEventText(event: DiagnosticEvent, fallback: (type: string) => string): string {
  const { service, reason, seconds } = event.detail ?? {};
  if (event.type === "device.connection_lost") return `${serviceLabel(service ?? "")} caiu${reason && FAULT_REASONS[reason] ? ` (${FAULT_REASONS[reason]})` : ""}`;
  if (event.type === "device.connection_restored") return `${serviceLabel(service ?? "")} voltou${seconds != null ? ` após ${formatDuration(seconds)}` : ""}`;
  return fallback(event.type);
}

export type StationDiagnostics = {
  station: {
    id: string; name: string; agent_version: string | null; os: string | null; status: string; last_seen_at: string | null; online: boolean;
    capabilities: string[]; monitors: number | null; health_at: string | null; services: Record<string, DiagnosticService>; pilot: boolean; log_requested_at: string | null;
  };
  events: DiagnosticEvent[];
  sessions_allowed: boolean;
  sessions: Array<{ id: string; mode: string | null; status: string; requested_at: string; accepted_at: string | null; ended_at: string | null; end_reason: string | null; connection: Record<string, unknown> }>;
  log: { lines: string[]; collected_at: string } | null;
};
