/** Estados visuais da conexão, derivados do que de fato aconteceu: nada é marcado como "Ao vivo" sem quadros recebidos. */
export type LiveVisualState =
  | "online" | "degraded" | "offline" | "connecting" | "negotiating" | "starting" | "awaiting_consent" | "streaming" | "reconnecting" | "ending" | "failed" | "ended";

export const LIVE_STATE_LABELS: Record<LiveVisualState, string> = {
  online: "Online", degraded: "Online com falha", offline: "Offline", connecting: "Conectando", negotiating: "Negociando", starting: "Iniciando captura", awaiting_consent: "Aguardando autorização",
  streaming: "Ao vivo", reconnecting: "Reconectando", ending: "Encerrando", failed: "Falha", ended: "Encerrada",
};

export type StationStateInput = {
  online: boolean;
  /** Algum serviço essencial do computador está indisponível. */
  degraded?: boolean;
  session: { status: "requested" | "active"; mode?: "view" | "support"; consent?: "granted" | "denied" | null; receiving?: boolean } | null;
};

export function stationLiveState(station: StationStateInput): LiveVisualState {
  if (!station.online) return "offline";
  const session = station.session;
  if (!session) return station.degraded ? "degraded" : "online";
  if (session.status === "requested") return "connecting";
  if (session.mode === "support" && !session.consent) return "awaiting_consent";
  return session.receiving ? "streaming" : "negotiating";
}

export type ViewerStateInput = "idle" | "requesting" | "waiting_device" | "connecting" | "starting_capture" | "awaiting_consent" | "live" | "reconnecting" | "ending" | "failed" | "ended";

export function viewerLiveState(state: ViewerStateInput): LiveVisualState {
  switch (state) {
    case "idle": case "requesting": case "waiting_device": return "connecting";
    case "connecting": return "negotiating";
    case "starting_capture": return "starting";
    case "live": return "streaming";
    default: return state;
  }
}

/** Captura antiga: mais de três intervalos (no mínimo 15 minutos) sem imagem nova. */
export function isStaleCapture(takenAt: string, intervalSeconds: number | null | undefined, now = Date.now()): boolean {
  const limit = Math.max(15 * 60, (intervalSeconds ?? 0) * 3) * 1000;
  return now - Date.parse(takenAt) > limit;
}
