// Atualizações do Union World Windows no CRM: tipos do que o banco devolve, rótulos e validação da política.

export type UpdateMode = "automatic" | "download_confirm" | "manual";
export type UpdateChannel = "stable" | "prerelease";

export type InstallWindowPolicy = { enabled: boolean; start: string; end: string; days: number[]; timezone: string };
export type UpdatePolicy = {
  mode: UpdateMode; channel: UpdateChannel; pinned_version: string | null; paused_versions: string[]; rollout_percent: number; window: InstallWindowPolicy;
};

export type ReleaseSummary = { version: string; build: number | null; published_at: string; notes: string[]; size_bytes: number | null; min_version: string | null };
export type ReleaseEntry = ReleaseSummary & { channel: UpdateChannel; paused: boolean; blocked: boolean };

export type UpdateStateCode =
  | "idle" | "up_to_date" | "available" | "downloading" | "ready" | "waiting_confirmation" | "waiting_window" | "waiting_busy"
  | "installing" | "failed" | "paused" | "blocked" | "elevation_required";
export type StationUpdateStatus = { state: UpdateStateCode; progress?: number; mode?: UpdateMode; channel?: UpdateChannel; target?: string; error?: string; checked_at?: string };

export type UpdatesStation = {
  id: string; name: string; agent_version: string | null; online: boolean; last_seen_at: string | null; outdated: boolean | null;
  update_requested: boolean; check_requested: boolean; status: StationUpdateStatus | null; status_at: string | null;
};
export type UpdatesOverview = {
  policy: UpdatePolicy; target_version: string | null;
  latest: { stable: ReleaseSummary | null; prerelease: ReleaseSummary | null };
  releases: ReleaseEntry[]; releases_checked_at: string | null;
  counts: { total: number; online: number; updated: number; outdated: number; unknown: number; pending: number; downloading: number; installing: number; failed: number };
  stations: UpdatesStation[];
};

export const MODE_OPTIONS: Array<{ value: UpdateMode; label: string; description: string }> = [
  { value: "automatic", label: "Automático", description: "Baixa e instala sozinho, fora de transmissões e do horário de trabalho em andamento." },
  { value: "download_confirm", label: "Baixar e perguntar", description: "Baixa em segundo plano e pede a confirmação da pessoa antes de instalar." },
  { value: "manual", label: "Manual", description: "Só atualiza quando você solicita aqui ou quando a pessoa pede no aplicativo." },
];
export const CHANNEL_OPTIONS: Array<{ value: UpdateChannel; label: string }> = [
  { value: "stable", label: "Estável (recomendado)" },
  { value: "prerelease", label: "Prévia (testes)" },
];
export const WEEKDAYS: Array<{ day: number; label: string }> = [
  { day: 1, label: "Seg" }, { day: 2, label: "Ter" }, { day: 3, label: "Qua" }, { day: 4, label: "Qui" }, { day: 5, label: "Sex" }, { day: 6, label: "Sáb" }, { day: 7, label: "Dom" },
];

export const UPDATE_STATE_LABELS: Record<UpdateStateCode, string> = {
  idle: "Aguardando verificação", up_to_date: "Atualizado", available: "Atualização disponível", downloading: "Baixando", ready: "Pronta para instalar",
  waiting_confirmation: "Aguardando confirmação da pessoa", waiting_window: "Aguardando a janela de instalação", waiting_busy: "Aguardando o computador ficar livre",
  installing: "Instalando", failed: "Falhou", paused: "Versão pausada", blocked: "Versão bloqueada", elevation_required: "Instalação por máquina: exige administrador",
};
export const FAILURE_STATES: ReadonlySet<UpdateStateCode> = new Set(["failed", "elevation_required"]);

const VERSION = /^[0-9]{1,3}(\.[0-9]{1,5}){1,3}$/;
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
export const isVersion = (value: string) => VERSION.test(value);

export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number), right = b.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

/** Mensagem de erro em português, ou null quando a política pode ser salva. */
export function validateUpdatePolicy(policy: UpdatePolicy): string | null {
  if (policy.pinned_version && !isVersion(policy.pinned_version)) return "Informe a versão fixada no formato 0.1.20.";
  if (!Number.isInteger(policy.rollout_percent) || policy.rollout_percent < 0 || policy.rollout_percent > 100) return "A liberação gradual deve ficar entre 0% e 100%.";
  if (policy.paused_versions.some(version => !isVersion(version))) return "Há uma versão pausada inválida.";
  const w = policy.window;
  if (w.enabled) {
    if (!TIME.test(w.start) || !TIME.test(w.end)) return "Informe o início e o fim da janela no formato HH:MM.";
    if (w.start === w.end) return "O início e o fim da janela não podem ser iguais.";
    if (w.days.length === 0) return "Escolha ao menos um dia para a janela de instalação.";
  }
  return null;
}

/** Texto curto do estado de uma estação; o estado reportado vale por 2 dias (o banco já descarta o que é mais antigo). */
export function stationUpdateText(station: UpdatesStation): string {
  if (station.update_requested) return "Atualização solicitada";
  if (station.status) {
    const label = UPDATE_STATE_LABELS[station.status.state] ?? "—";
    if (station.status.state === "downloading") return `${label} ${station.status.progress ?? 0}%`;
    if (station.status.target && ["available", "ready", "waiting_confirmation", "waiting_window", "waiting_busy", "installing"].includes(station.status.state)) return `${label} (${station.status.target})`;
    return label;
  }
  if (station.outdated === true) return "Desatualizada";
  if (station.outdated === false) return "Atualizada";
  return "Sem informação";
}

export const windowSummary = (policy: UpdatePolicy) => {
  const w = policy.window;
  if (!w.enabled) return "Qualquer horário";
  const days = WEEKDAYS.filter(d => w.days.includes(d.day)).map(d => d.label).join(", ");
  return `${days} das ${w.start} às ${w.end} (${w.timezone})`;
};

export const formatBytes = (bytes: number | null) => bytes == null ? "—" : bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1).replace(".", ",")} MB` : `${Math.ceil(bytes / 1024)} KB`;
