import type { WorkstationRow } from "./workstation-format";

export type ScreenPolicy = {
  live_enabled: boolean; capture_enabled: boolean; scope: "all" | "selected"; schedule_enabled: boolean;
  schedule: { days: number[]; from: string; to: string; tz: string };
  capture_interval_seconds: number; capture_max_width: number; capture_quality: number; capture_retention_days: number; capture_storage_limit_mb: number;
  live_max_fps: number; live_max_width: number; live_quality: number; live_max_kbps: number; live_max_sessions: number; live_max_minutes: number;
  notice_text: string; version: number;
};
export type StreamSettings = { stun_urls: string[] | null; turn_urls: string[] | null; turn_enabled: boolean; ice_policy: "all" | "relay" };
export type ScreenPermissions = { settings: boolean; stream: boolean; updates: boolean; live: boolean; captures: boolean; delete_captures: boolean; audit: boolean };
export type ScreenConfig = { screen: ScreenPolicy; stream: StreamSettings; update: { auto_update: boolean; pinned_version: string | null }; can: ScreenPermissions };

export type OverviewStation = {
  id: string; name: string; agent_version: string | null; online: boolean; last_seen_at: string | null; state: "active" | "idle" | "locked" | null;
  telemetry: { cpu_pct?: number; ram_mb?: number; net_kbps?: number; queue?: number }; monitors: number | null; update_requested: boolean;
  live_allowed: boolean; capture_allowed: boolean;
};
export type Overview = {
  total: number; online: number; offline: number; active: number; idle: number; locked: number; monitoring_enabled: boolean;
  live_allowed: number; capture_allowed: number; versions: Record<string, number>; update_failures_24h: number; offline_over_24h: number;
  active_sessions: number; stations: OverviewStation[];
};

export type ScreenStation = {
  id: string; name: string; hostname: string | null; windows_user: string | null; monitors: number | null; online: boolean; last_seen_at: string | null;
  state: "active" | "idle" | "locked" | null; live_allowed: boolean; capture_allowed: boolean;
  latest_capture: { id: string; taken_at: string; monitor: number; width: number; height: number } | null;
  session: { id: string; status: "requested" | "active"; mine: boolean; by: string | null } | null;
};
export type ScreensOverview = { monitoring_enabled: boolean; live_enabled: boolean; capture_enabled: boolean; in_schedule: boolean; schedule: ScreenPolicy["schedule"]; stations: ScreenStation[] };

export type CaptureItem = { id: string; workstation_id: string; workstation_name: string; taken_at: string; monitor_index: number; width: number; height: number; bytes: number; windows_user: string | null };
export type CaptureList = { items: CaptureItem[]; has_more: boolean; usage: { count: number; bytes: number }; retention_days: number; storage_limit_mb: number };

export type LiveSessionRow = {
  id: string; workstation_id: string; workstation_name: string; requested_by_name: string | null; status: string; monitor_index: number; profile: string;
  requested_at: string; accepted_at: string | null; ended_at: string | null; end_reason: string | null; connection: { path?: string; rtt_ms?: number; kbps?: number; fps?: number; ice_state?: string; failure?: string };
};

export const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;
export const STATE_LABELS = { active: "Em uso", idle: "Ocioso", locked: "Bloqueado" } as const;

/** Compara versões "a.b.c": negativo se a < b. Versão ausente/ilegível vale menos que qualquer versão válida. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number {
  const parse = (value: string | null | undefined) => (value && /^\d+(\.\d+){1,3}$/.test(value) ? value.split(".").map(Number) : null);
  const left = parse(a), right = parse(b);
  if (!left && !right) return 0;
  if (!left) return -1;
  if (!right) return 1;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
export const isOutdated = (installed: string | null | undefined, latest: string | null | undefined) => !!latest && compareVersions(installed, latest) < 0;

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function validateScreenPolicy(p: Pick<ScreenPolicy, "capture_interval_seconds" | "capture_max_width" | "capture_quality" | "capture_retention_days" | "capture_storage_limit_mb" | "live_max_fps" | "live_max_width" | "live_quality" | "live_max_kbps" | "live_max_sessions" | "live_max_minutes" | "notice_text"> & { schedule: ScreenPolicy["schedule"]; schedule_enabled: boolean }): string | null {
  const within = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  if (p.notice_text.trim().length < 10 || p.notice_text.trim().length > 200) return "O aviso ao usuário deve ter entre 10 e 200 caracteres.";
  if (!within(p.capture_interval_seconds, 60, 3600)) return "O intervalo das capturas deve ficar entre 60 e 3600 segundos.";
  if (!within(p.capture_max_width, 640, 1920) || !within(p.live_max_width, 480, 1920)) return "Resolução fora dos limites.";
  if (!within(p.capture_quality, 30, 90) || !within(p.live_quality, 30, 85)) return "Qualidade fora dos limites.";
  if (!within(p.capture_retention_days, 1, 90)) return "A retenção das capturas deve ficar entre 1 e 90 dias.";
  if (!within(p.capture_storage_limit_mb, 100, 51200)) return "O limite de armazenamento deve ficar entre 100 MB e 50 GB.";
  if (!within(p.live_max_fps, 1, 15) || !within(p.live_max_kbps, 200, 6000) || !within(p.live_max_sessions, 1, 20) || !within(p.live_max_minutes, 5, 240)) return "Limites da transmissão fora da faixa permitida.";
  if (p.schedule_enabled) {
    if (!p.schedule.days.length) return "Escolha ao menos um dia da semana para o horário permitido.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.schedule.from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.schedule.to)) return "Horário permitido inválido.";
  }
  return null;
}

/** Estações elegíveis para a grade ao vivo: online, autorizadas e sem sessão de outra pessoa. */
export const canWatch = (station: ScreenStation, live: boolean) => live && station.online && station.live_allowed && (!station.session || station.session.mine);

export type ConnectionPath = "direct" | "relay" | "unknown";
export const pathLabel = (path: ConnectionPath | string | undefined) => path === "direct" ? "Conexão direta" : path === "relay" ? "Via servidor TURN (relay)" : "Caminho em verificação";

export type { WorkstationRow };
