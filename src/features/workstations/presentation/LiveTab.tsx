import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Maximize2, MonitorOff, Radio, Square } from "lucide-react";
import { AdminButton, AdminCard, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { EmptyState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { STATE_LABELS, canWatch, pathLabel, type ScreenStation } from "../domain/screens-format";
import { formatLastSeen } from "../domain/workstation-format";
import { LiveViewer, initialStatus, type ViewerProfile, type ViewerStatus } from "../infrastructure/live-viewer";
import { getScreensOverview, viewCaptures } from "../infrastructure/screens.gateway";

const PROFILE_OPTIONS = [
  { value: "thumb", label: "Miniatura (economiza rede)" },
  { value: "normal", label: "Normal" },
  { value: "full", label: "Alta qualidade" },
];

export function LiveTab({ organizationId, canLive, canCaptures }: { organizationId: string; canLive: boolean; canCaptures: boolean }) {
  const [watching, setWatching] = useState<ScreenStation | null>(null);
  const overview = useQuery({ queryKey: ["workstations", organizationId, "screens"], queryFn: () => getScreensOverview(organizationId), refetchInterval: 15_000, staleTime: 8_000 });
  const data = overview.data;
  if (overview.isError) return <p role="alert" className="text-sm text-red-600">Não foi possível carregar o monitoramento ao vivo. <button className="underline" onClick={() => void overview.refetch()}>Tentar novamente</button></p>;
  if (!data) return <p className="text-sm text-muted-foreground" role="status">Carregando…</p>;
  const reason = !data.monitoring_enabled ? "O monitoramento está desligado. Ative em Configurações → Monitoramento."
    : !data.live_enabled ? "A visualização ao vivo está desligada. Ative em Configurações → Telas."
      : !data.in_schedule ? "Fora do horário permitido para visualização." : null;
  return <div className="space-y-4">
    {reason && <AdminCard className="p-4 text-sm"><p role="status">{reason}</p></AdminCard>}
    {data.stations.length === 0 ? <EmptyState icon={MonitorOff} title="Nenhum computador vinculado" message="Vincule um computador para acompanhar a tela." /> :
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {data.stations.map(station => <StationCard key={station.id} organizationId={organizationId} station={station} canLive={canLive && !reason} canCaptures={canCaptures} onWatch={() => setWatching(station)} />)}
      </div>}
    {watching && <LiveDialog station={watching} onClose={() => { setWatching(null); void overview.refetch(); }} />}
  </div>;
}

function StationCard({ organizationId, station, canLive, canCaptures, onWatch }: { organizationId: string; station: ScreenStation; canLive: boolean; canCaptures: boolean; onWatch: () => void }) {
  const captureId = canCaptures ? station.latest_capture?.id : undefined;
  // Miniatura: a captura periódica mais recente (URL temporária de 60 s), sem abrir vídeo.
  const thumb = useQuery({
    queryKey: ["workstations", organizationId, "thumb", captureId], enabled: Boolean(captureId), staleTime: 4 * 60_000, retry: false,
    queryFn: async () => (await viewCaptures(organizationId, [captureId!])).items[0]?.url ?? null,
  });
  const watchable = canWatch(station, canLive);
  const hint = !station.online ? "Computador offline" : !station.live_allowed ? "Tela não liberada para este computador" : station.session && !station.session.mine ? `Em visualização por ${station.session.by ?? "outro usuário"}` : null;
  return <AdminCard className="min-w-0 space-y-3 p-3">
    <div className="relative aspect-video overflow-hidden rounded-md border border-border bg-muted/40">
      {thumb.data ? <img src={thumb.data} alt={`Última captura de ${station.name}`} className="h-full w-full object-cover" loading="lazy" />
        : <div className="grid h-full place-items-center text-xs text-muted-foreground">{station.latest_capture ? "Carregando miniatura…" : "Sem captura recente"}</div>}
      {station.session && <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white"><Radio size={12} aria-hidden />Ao vivo</span>}
    </div>
    <div className="flex min-w-0 items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="break-words text-sm font-semibold">{station.name}</h2>
        <p className="break-words text-xs text-muted-foreground">{station.online ? (station.state ? STATE_LABELS[station.state] : "Online") : `Offline · ${formatLastSeen(station.last_seen_at)}`}{station.windows_user ? ` · ${station.windows_user}` : ""}{station.monitors && station.monitors > 1 ? ` · ${station.monitors} monitores` : ""}</p>
      </div>
      <AdminButton size="sm" disabled={!watchable} title={hint ?? undefined} onClick={onWatch}><Eye size={14} /> Assistir</AdminButton>
    </div>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
  </AdminCard>;
}

function LiveDialog({ station, onClose }: { station: ScreenStation; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<LiveViewer | null>(null);
  const [status, setStatus] = useState<ViewerStatus>(initialStatus);
  const [profile, setProfile] = useState<ViewerProfile>("normal");
  const [monitor, setMonitor] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const viewer = new LiveViewer(station.id, 0, "normal", {
      onStatus: next => { if (!cancelled) setStatus(next); },
      onStream: stream => { const video = videoRef.current; if (video && video.srcObject !== stream) video.srcObject = stream; },
      onFrame: bitmap => {
        const canvas = canvasRef.current;
        if (!canvas || cancelled) { bitmap.close(); return; }
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height; }
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
      },
    });
    viewerRef.current = viewer;
    void viewer.start();
    // Fecha a sessão também ao sair da página (aba fechada ou recarregada).
    const onUnload = () => { void viewer.stop(); };
    window.addEventListener("pagehide", onUnload);
    return () => { cancelled = true; window.removeEventListener("pagehide", onUnload); void viewer.stop(); viewerRef.current = null; };
  }, [station.id]);

  const live = status.state === "live";
  const turnMissing = status.turn && !status.turn.configured;
  const monitorOptions = Array.from({ length: Math.max(1, status.monitors) }, (_, index) => ({ value: String(index), label: `Monitor ${index + 1}` }));
  return <AdminDialog open title={`Tela de ${station.name}`} onClose={onClose} className="!max-w-[1100px]" bodyClassName="space-y-3"
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground" aria-live="polite">{live ? `${pathLabel(status.path)}${status.rttMs != null ? ` · ${status.rttMs} ms` : ""} · ${status.fps} quadros/s · ${status.kbps} kbps` : (status.message ?? "")}</p>
      <div className="flex gap-2">
        <AdminButton variant="secondary" disabled={!live} onClick={() => { void stageRef.current?.requestFullscreen?.().catch(() => notifyAdmin("Tela cheia indisponível neste navegador.", "error")); }}><Maximize2 size={14} /> Tela cheia</AdminButton>
        <AdminButton variant="danger" onClick={onClose}><Square size={14} /> Encerrar</AdminButton>
      </div></div>}>
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-44"><FSelect label="Monitor" value={String(monitor)} options={monitorOptions} disabled={!live || status.monitors < 2}
        onChange={(e: { target: { value: string } }) => { const index = Number(e.target.value); setMonitor(index); viewerRef.current?.setMonitor(index); }} /></div>
      <div className="w-56"><FSelect label="Qualidade" value={profile} options={PROFILE_OPTIONS} disabled={!live}
        onChange={(e: { target: { value: string } }) => { const next = e.target.value as ViewerProfile; setProfile(next); viewerRef.current?.setProfile(next); }} /></div>
      {live && <p className={`pb-2 text-xs font-semibold ${status.path === "relay" ? "text-amber-600" : "text-emerald-600"}`}>{status.path === "relay" ? "Passando pelo servidor TURN" : status.path === "direct" ? "Conexão direta" : "Verificando o caminho…"}</p>}
    </div>
    {status.notice && live && <p className="text-xs text-muted-foreground">Aviso exibido no computador: “{status.notice}”</p>}
    <div ref={stageRef} className="relative grid min-h-[240px] place-items-center overflow-hidden rounded-md border border-border bg-black">
      <canvas ref={canvasRef} className={`max-h-[70vh] w-full object-contain ${live && status.encoder === "jpeg" ? "" : "invisible absolute"}`} aria-label={`Tela de ${station.name}`} />
      <video ref={videoRef} autoPlay muted playsInline className={`max-h-[70vh] w-full object-contain ${live && status.encoder !== "jpeg" ? "" : "invisible absolute"}`} aria-label={`Tela de ${station.name} (vídeo)`} />
      {!live && <p role="status" className="p-6 text-center text-sm text-white/80">{status.message ?? "Conectando…"}</p>}
    </div>
    {(status.state === "failed" || turnMissing) && <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
      {status.state === "failed" && <p className="font-semibold">{status.message}</p>}
      {turnMissing && <p>O servidor TURN não está configurado ({turnReason(status.turn?.reason)}). Em redes diferentes ou atrás de firewalls restritivos a conexão direta pode falhar. Veja Configurações → Transmissão.</p>}
      {status.iceState && <p className="mt-1 text-muted-foreground">Estado ICE: {status.iceState}</p>}
    </div>}
  </AdminDialog>;
}

export function turnReason(reason: string | null | undefined): string {
  switch (reason) {
    case "turn_disabled": return "desativado para a empresa";
    case "turn_urls_missing": return "sem endereços cadastrados";
    case "turn_secret_missing": return "segredo do servidor ausente";
    case "turn_custom_unsupported": return "endereço personalizado não aceito pela plataforma";
    default: return "motivo desconhecido";
  }
}
