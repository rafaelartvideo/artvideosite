import type { WorkstationRow } from "./workstation-format";

export type ScreenPolicy = {
  live_enabled: boolean; capture_enabled: boolean; scope: "all" | "selected"; schedule_enabled: boolean;
  schedule: { days: number[]; from: string; to: string; tz: string };
  capture_interval_seconds: number; capture_max_width: number; capture_quality: number; capture_retention_days: number; capture_storage_limit_mb: number;
  live_max_fps: number; live_max_width: number; live_quality: number; live_max_kbps: number; live_max_sessions: number; live_max_minutes: number;
  notice_text: string; version: number;
  live_codec: LiveCodec; live_quality_preset: QualityPreset; live_hw_accel: boolean; live_adaptive: boolean; notice_mode: NoticeMode;
  live_capture_backend?: CaptureMechanism;
};
export type NoticeMode = "full" | "discreet" | "off";
export type LiveCodec = "auto" | "h264" | "vp8";
export type QualityPreset = "economy" | "normal" | "high" | "max";
export type CaptureMechanism = "auto" | "wgc" | "dxgi" | "gdi";
export const CAPTURE_OPTIONS: { value: CaptureMechanism; label: string; help: string }[] = [
  { value: "auto", label: "Automático (recomendado)", help: "No Windows 11 usa o Windows Graphics Capture sem a borda amarela, quando o Windows autoriza; no Windows 10 usa o DXGI, que não mostra borda. Somente neste modo o computador passa para outro mecanismo quando o primeiro falha." },
  { value: "wgc", label: "Windows Graphics Capture", help: "Usa somente a captura do Windows pela placa de vídeo. No Windows 10 ela mostra a borda amarela, que não pode ser removida. Se falhar, a transmissão informa o motivo." },
  { value: "dxgi", label: "DXGI Desktop Duplication", help: "Usa somente o DXGI, sem borda. Pode não funcionar em sessão remota e em alguns notebooks com duas placas; nesses casos a transmissão informa o motivo." },
  { value: "gdi", label: "GDI (compatibilidade)", help: "Usa somente a captura pelo processador, para computadores em que os outros falham. Usa mais CPU." },
];

/** Nome do mecanismo que o computador informou estar usando; agentes anteriores não informam. */
export function captureLabel(mechanism: string | null | undefined, border?: boolean | null): string {
  const name = mechanism === "wgc" ? "Windows Graphics Capture" : mechanism === "dxgi" ? "DXGI Desktop Duplication" : mechanism === "gdi" ? "GDI" : null;
  if (!name) return "—";
  return mechanism === "wgc" && typeof border === "boolean" ? `${name} · ${border ? "com borda do Windows" : "sem borda"}` : name;
}

/**
 * Linhas das estatísticas que separam o mecanismo configurado pela empresa do que o computador está usando, com o motivo da reserva.
 * <paramref name="requested"/> é o que o computador já aplicou; agentes anteriores não o informam.
 */
export function captureStats(configured: string | undefined, agent: { capture?: string; border?: boolean; captureRequested?: string; captureNote?: string } | null | undefined): [string, string][] {
  const chosen = !configured ? "—" : configured === "auto" ? "Automático" : captureLabel(configured);
  const applying = Boolean(configured && agent?.captureRequested && agent.captureRequested !== configured);
  const rows: [string, string][] = [["Captura configurada", applying ? `${chosen} · aplicando…` : chosen], ["Captura em uso", captureLabel(agent?.capture, agent?.border)]];
  const note = agent?.captureNote ?? (agent && !agent.captureRequested && agent.capture && configured && configured !== "auto" && agent.capture !== configured
    ? "atualize o aplicativo deste computador para ver o motivo" : undefined);
  if (note) rows.push(["Motivo da reserva", note]);
  return rows;
}

/** O que um suporte remoto pode fazer; vale a interseção de permissão do operador, política da empresa e consentimento. */
export type RemoteGrants = { input: boolean; clipboard: boolean; files_send: boolean; files_receive: boolean };
export const NO_GRANTS: RemoteGrants = { input: false, clipboard: false, files_send: false, files_receive: false };
export type RemotePolicy = {
  enabled: boolean; scope: "all" | "selected"; allow_input: boolean; allow_clipboard: boolean; allow_files_send: boolean; allow_files_receive: boolean;
  max_minutes: number; version: number;
};

export const FPS_OPTIONS = [15, 30, 60] as const;
/** Largura máxima transmitida; 0 = resolução nativa do monitor. O computador nunca amplia a imagem. */
export const RESOLUTION_OPTIONS = [
  { width: 0, label: "Nativa" }, { width: 1280, label: "720p" }, { width: 1920, label: "1080p" }, { width: 2560, label: "1440p" }, { width: 3840, label: "2160p" },
] as const;
export const resolutionLabel = (width: number) => RESOLUTION_OPTIONS.find(option => option.width === width)?.label ?? `Até ${width} px de largura`;
export const CODEC_OPTIONS = [
  { value: "auto", label: "Automático (H.264 quando possível)" }, { value: "h264", label: "H.264" }, { value: "vp8", label: "VP8" },
];
export const PRESET_OPTIONS = [
  { value: "economy", label: "Econômica" }, { value: "normal", label: "Normal" }, { value: "high", label: "Alta" }, { value: "max", label: "Máxima" },
];
export type StreamSettings = { stun_urls: string[] | null; turn_urls: string[] | null; turn_enabled: boolean; ice_policy: "all" | "relay" };
export type ScreenPermissions = { settings: boolean; stream: boolean; updates: boolean; live: boolean; captures: boolean; delete_captures: boolean; audit: boolean };
export type ScreenConfig = { screen: ScreenPolicy; stream: StreamSettings; update: { auto_update: boolean; pinned_version: string | null }; can: ScreenPermissions };

export type OverviewStation = {
  id: string; name: string; agent_version: string | null; online: boolean; last_seen_at: string | null; state: "active" | "idle" | "locked" | null;
  telemetry: { cpu_pct?: number; agent_cpu_pct?: number; ram_mb?: number; net_kbps?: number; queue?: number }; monitors: number | null; update_requested: boolean;
  live_allowed: boolean; capture_allowed: boolean; remote_allowed?: boolean; capabilities?: string[]; streaming?: boolean;
};
export type Overview = {
  total: number; online: number; offline: number; active: number; idle: number; locked: number; monitoring_enabled: boolean;
  live_allowed: number; capture_allowed: number; versions: Record<string, number>; update_failures_24h: number; offline_over_24h: number;
  active_sessions: number; stations: OverviewStation[];
};

export type ScreenStation = {
  id: string; name: string; hostname: string | null; windows_user: string | null; monitors: number | null; online: boolean; last_seen_at: string | null;
  state: "active" | "idle" | "locked" | null; live_allowed: boolean; capture_allowed: boolean; remote_allowed?: boolean;
  latest_capture: { id: string; taken_at: string; monitor: number; width: number; height: number } | null;
  session: { id: string; status: "requested" | "active"; mine: boolean; by: string | null; mode?: "view" | "support"; consent?: "granted" | "denied" | null; receiving?: boolean } | null;
};
export type ScreensOverview = { remote_enabled?: boolean; monitoring_enabled: boolean; live_enabled: boolean; capture_enabled: boolean; in_schedule: boolean; schedule: ScreenPolicy["schedule"]; stations: ScreenStation[] };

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
  if (!within(p.capture_max_width, 640, 1920) || !(p.live_max_width === 0 || within(p.live_max_width, 480, 7680))) return "Resolução fora dos limites.";
  if (!within(p.capture_quality, 30, 90) || !within(p.live_quality, 30, 85)) return "Qualidade fora dos limites.";
  if (!within(p.capture_retention_days, 1, 90)) return "A retenção das capturas deve ficar entre 1 e 90 dias.";
  if (!within(p.capture_storage_limit_mb, 100, 51200)) return "O limite de armazenamento deve ficar entre 100 MB e 50 GB.";
  if (!within(p.live_max_fps, 1, 60) || !within(p.live_max_kbps, 200, 50_000) || !within(p.live_max_sessions, 1, 20) || !within(p.live_max_minutes, 5, 240)) return "Limites da transmissão fora da faixa permitida.";
  if (p.schedule_enabled) {
    if (!p.schedule.days.length) return "Escolha ao menos um dia da semana para o horário permitido.";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(p.schedule.from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.schedule.to)) return "Horário permitido inválido.";
  }
  return null;
}

/** Estações elegíveis para a grade ao vivo: online, autorizadas e sem sessão de outra pessoa. */
export const canWatch = (station: ScreenStation, live: boolean) => live && station.online && station.live_allowed && (!station.session || station.session.mine);

export type ConnectionPath = "direct" | "relay" | "unknown";
/** Suporte remoto só aparece quando a empresa liberou, o computador aceita e está livre para quem está pedindo. */
export const canSupport = (station: ScreenStation, live: boolean, permitted: boolean) => permitted && !!station.remote_allowed && canWatch(station, live);

export const pathLabel = (path: ConnectionPath | string | undefined) => path === "direct" ? "Conexão direta" : path === "relay" ? "Via servidor TURN (relay)" : "Caminho em verificação";

export type { WorkstationRow };
