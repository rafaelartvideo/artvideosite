import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Eye, Monitor, MonitorOff, Square, Wrench } from "lucide-react";
import { AdminButton, AdminCard } from "@/shared/ui/admin/AdminLayout";
import { AdminModuleLoading, LoadingSpinner, EmptyState } from "@/shared/ui/admin/AdminFeedback";
import { canSupport, canWatch, STATE_LABELS, type ScreenStation } from "../domain/screens-format";
import { formatLastSeen } from "../domain/workstation-format";
import { isStaleCapture, stationLiveState } from "../domain/live-state";
import type { ViewerMode } from "../infrastructure/live-viewer";
import { getScreenConfig, getScreensOverview, viewCaptures } from "../infrastructure/screens.gateway";
import { LiveStateBadge } from "./LiveStateBadge";
import { LiveViewerDialog } from "./LiveViewerDialog";
import { HealthUnavailable } from "./HealthUnavailable";
import { useStationHealth } from "./useStationHealth";
import { faultsOf, faultText, type StationFault } from "../domain/health-format";

type Props = { organizationId: string; canLive: boolean; canCaptures: boolean; canRemote: boolean };

export function LiveTab({ organizationId, canLive, canCaptures, canRemote }: Props) {
  return <LiveTabSessions key={organizationId} organizationId={organizationId} canLive={canLive} canCaptures={canCaptures} canRemote={canRemote} />;
}

function LiveTabSessions({ organizationId, canLive, canCaptures, canRemote }: Props) {
  const [watching, setWatching] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [supporting, setSupporting] = useState<ScreenStation | null>(null);
  const config = useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), enabled: canLive, refetchInterval: 15_000, staleTime: 8_000 });
  // Só a lista é consultada aqui: nenhum vídeo é aberto até alguém pedir para assistir.
  const overview = useQuery({ queryKey: ["workstations", organizationId, "screens"], queryFn: () => getScreensOverview(organizationId), refetchInterval: 15_000, staleTime: 8_000 });
  const data = overview.data;
  const health = useStationHealth(organizationId);
  const reason = !data?.monitoring_enabled ? "O monitoramento está desligado. Ative em Configurações → Monitoramento."
    : !data?.live_enabled ? "A visualização ao vivo está desligada. Ative em Configurações → Transmissão."
      : !data?.in_schedule ? "Fora do horário permitido para visualização." : null;
  const live = canLive && !reason && !overview.isError;
  // O modo de aviso só define o que o computador mostra na tela; não muda quem pode assistir. A bandeja do Windows sempre indica a sessão.
  const previewAllowed = live && !config.isError;
  const maxSessions = config.data?.screen.live_max_sessions ?? 1;
  const stop = (id: string) => { setWatching(previous => previous.filter(value => value !== id)); setExpanded(previous => previous === id ? null : previous); void overview.refetch(); };
  useEffect(() => {
    setWatching(previous => { const next = previewAllowed ? previous.filter(id => data?.stations.some(station => station.id === id && canWatch(station, live))) : []; return next.length === previous.length ? previous : next; });
    setExpanded(previous => previous && previewAllowed && data?.stations.some(station => station.id === previous && canWatch(station, live)) ? previous : null);
    setSupporting(previous => previous && data?.stations.some(station => station.id === previous.id && canSupport(station, live, canRemote && data?.remote_enabled === true)) ? previous : null);
  }, [previewAllowed, data, live, canRemote]);
  if (overview.isError) return <p role="alert" className="text-sm text-red-600">Não foi possível carregar o monitoramento ao vivo. <button className="underline" onClick={() => void overview.refetch()}>Tentar novamente</button></p>;
  if (!data) return <AdminModuleLoading className="flex-1" label="Carregando monitoramento ao vivo" />;
  return <div className="space-y-3">
    {reason && <AdminCard className="p-3 text-sm"><p role="status">{reason}</p></AdminCard>}
    <HealthUnavailable show={health.isError} />
    {data.stations.length === 0 ? <EmptyState icon={MonitorOff} title="Nenhum computador vinculado" message="Vincule um computador para acompanhar a tela." /> :
      <div className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {data.stations.map(station => {
          const active = previewAllowed && watching.includes(station.id) && canWatch(station, live);
          const supportable = canSupport(station, live, canRemote && data.remote_enabled === true);
          return <StationCard key={station.id} organizationId={organizationId} station={station} canCaptures={canCaptures}
            faults={faultsOf(station.online, health.byStation.get(station.id))}
            watchable={previewAllowed && watching.length < maxSessions && canWatch(station, live)} supportable={supportable && !active}
            preview={active ? <LiveViewerDialog organizationId={organizationId} station={station} initialMode="view" canSupport={supportable} onClose={() => stop(station.id)}
              preview={{ expanded: expanded === station.id, canExpand: expanded === null || expanded === station.id, onExpand: () => setExpanded(previous => previous ?? station.id), onCollapse: () => setExpanded(previous => previous === station.id ? null : previous) }} /> : undefined}
            expanded={expanded === station.id} onStop={active ? () => stop(station.id) : undefined}
            onOpen={mode => { if (mode === "support") setSupporting(station); else if (previewAllowed) setWatching(previous => previous.includes(station.id) || previous.length >= maxSessions ? previous : [...previous, station.id]); }} />;
        })}
      </div>}
    {supporting && <LiveViewerDialog organizationId={organizationId} station={supporting} initialMode="support" canSupport={canSupport(supporting, live, canRemote && data.remote_enabled === true)}
      onClose={() => { setSupporting(null); void overview.refetch(); }} />}
  </div>;
}

function StationCard({ organizationId, station, canCaptures, watchable, supportable, onOpen, preview, expanded, onStop, faults }: {
  organizationId: string; station: ScreenStation; canCaptures: boolean; watchable: boolean; supportable: boolean; onOpen: (mode: ViewerMode) => void;
  faults: StationFault[];
  preview?: ReactNode; expanded: boolean; onStop?: () => void;
}) {
  const captureId = canCaptures ? station.latest_capture?.id : undefined;
  // Miniatura: a captura periódica autorizada mais recente (URL temporária de 60 s), sem abrir vídeo.
  const thumb = useQuery({
    queryKey: ["workstations", organizationId, "thumb", captureId], enabled: Boolean(captureId), staleTime: 4 * 60_000, retry: false,
    queryFn: async () => (await viewCaptures(organizationId, [captureId!])).items[0]?.url ?? null,
  });
  const state = stationLiveState({ ...station, degraded: faults.length > 0 });
  const stale = station.latest_capture ? isStaleCapture(station.latest_capture.taken_at, null) : false;
  const hint = !station.online ? null : !station.live_allowed ? "Tela não liberada para este computador"
    : station.session && !station.session.mine ? `${station.session.mode === "support" ? "Em suporte" : "Em visualização"} por ${station.session.by ?? "outro usuário"}` : null;
  const detail = [station.windows_user, station.online ? (station.state ? STATE_LABELS[station.state] : null) : `visto ${formatLastSeen(station.last_seen_at)}`,
    station.monitors && station.monitors > 1 ? `${station.monitors} monitores` : null].filter(Boolean).join(" · ");
  return <AdminCard className="flex min-w-0 flex-col overflow-hidden">
    <div className="relative aspect-video overflow-hidden border-b border-border bg-muted/40">
      {preview ? <>{expanded && <div className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">Transmissão aberta</div>}{preview}</> : <>{thumb.data
        ? <img src={thumb.data} alt={`Última captura de ${station.name}`} className="h-full w-full object-contain" loading="lazy" />
        : <div className="grid h-full place-items-center text-muted-foreground">{captureId && thumb.isPending ? <span className="flex flex-col items-center gap-2 text-xs" role="status"><span>Carregando miniatura...</span><span className="text-primary"><LoadingSpinner size="sm" /></span></span> : <span className="flex flex-col items-center gap-1 text-xs"><Monitor size={28} aria-hidden />Sem captura recente</span>}</div>}
      <LiveStateBadge state={state} className="absolute left-2 top-2" />
      {thumb.data && station.latest_capture && <span className={`absolute bottom-1 right-1 rounded bg-card/90 px-1.5 py-0.5 text-[11px] ${stale ? "font-semibold text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
        {stale ? "Imagem antiga · " : "Captura · "}{formatLastSeen(station.latest_capture.taken_at)}</span>}</>}
    </div>
    <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
      <div className="min-w-0">
        <h2 className="truncate text-sm font-semibold" title={station.name}>{station.name}</h2>
        <p className="truncate text-xs text-muted-foreground" title={detail}>{detail || "—"}</p>
        {hint && <p className="break-words text-xs text-muted-foreground">{hint}</p>}
        {faults.length > 0 && <p className="break-words text-xs text-amber-700 dark:text-amber-300">{faults.map(faultText).join(" · ")}</p>}
      </div>
      <div className="mt-auto flex flex-wrap justify-end gap-2">
        {supportable && <AdminButton size="sm" variant="tertiary" onClick={() => onOpen("support")}><Wrench size={14} /> Suporte</AdminButton>}
        {onStop ? <AdminButton size="sm" variant="danger" onClick={onStop}><Square size={14} /> Parar</AdminButton> : <AdminButton size="sm" disabled={!watchable} onClick={() => onOpen("view")}><Eye size={14} /> Assistir</AdminButton>}
      </div>
    </div>
  </AdminCard>;
}
