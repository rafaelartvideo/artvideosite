import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Activity, Monitor, ExternalLink, PanelTop, X, ClipboardCopy, ClipboardPaste, Download, Eye, Maximize2, Minimize2, MousePointer2, RefreshCw, Square, TriangleAlert, Upload, Wrench } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { useDetachedAdminWindow } from "@/shared/ui/admin/useDetachedAdminWindow";
import { getScreenConfig } from "../infrastructure/screens.gateway";
import { ConfirmDialog, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { PortalContainerProvider } from "@/shared/ui/primitives/portal-container";
import { keyMessage, normalizedPoint, pointerMessage } from "../domain/remote-protocol";
import { viewerLiveState } from "../domain/live-state";
import { FPS_OPTIONS, PRESET_OPTIONS, captureStats, formatBytes, pathLabel, resolutionLabel } from "../domain/screens-format";
import { LiveViewer, initialStatus, type FileTransfer, type ViewerMode, type ViewerProfile, type ViewerStatus } from "../infrastructure/live-viewer";
import { LiveStateBadge } from "./LiveStateBadge";
import { turnReason } from "./turn-reason";

const ZOOM_OPTIONS = [{ value: "fit", label: "Ajustar à janela" }, { value: "1", label: "Tamanho real" }, { value: "1.5", label: "150%" }, { value: "2", label: "200%" }];
/** O agente anterior só tem dois níveis; resolução e quadros não são ajustáveis nele. */
const LEGACY_QUALITY_OPTIONS = [{ value: "auto", label: "Normal" }, { value: "high", label: "Alta qualidade" }];
const WIDTH_CHOICES = [{ width: 1280, label: "720p" }, { width: 1920, label: "1080p" }, { width: 2560, label: "1440p" }, { width: 3840, label: "2160p" }];
const TOOLBAR_HIDE_MS = 2500;

export function LiveViewerDialog({ organizationId, station, initialMode, canSupport, onClose, preview }: {
  organizationId: string; station: { id: string; name: string }; initialMode: ViewerMode; canSupport: boolean; onClose: () => void;
  preview?: { expanded: boolean; canExpand: boolean; onExpand: () => void; onCollapse: () => void };
}) {
  const compact = !!preview && !preview.expanded;
  const [mode, setMode] = useState<ViewerMode>(initialMode);
  const titleText = `${mode === "support" ? "Suporte remoto" : "Tela"} · ${station.name}`;
  const { detached, detach, reintegrate, error: detachError } = useDetachedAdminWindow(titleText);
  const uiWindow = detached?.popup ?? window;
  const config = useQuery({ queryKey: ["workstations", organizationId, "screen-config"], queryFn: () => getScreenConfig(organizationId), staleTime: 15_000 });
  const policy = config.data?.screen;
  const [attempt, setAttempt] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [hasSnapshot, setHasSnapshot] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<LiveViewer | null>(null);
  const [status, setStatus] = useState<ViewerStatus>(initialStatus);
  const [confirmMonitor,setConfirmMonitor] = useState<number | null>(null);
  const [fps, setFps] = useState(preview ? 30 : 0);
  const [width, setWidth] = useState(preview ? 1280 : 0);
  const [quality, setQuality] = useState<ViewerProfile>("auto");
  const [zoom, setZoom] = useState("fit");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const [toolbarHidden, setToolbarHidden] = useState(false);
  const [showStats, setShowStats] = useState(true);
  const [control, setControl] = useState(true);
  const [transfers, setTransfers] = useState<FileTransfer[]>([]);
  const [clipboardOpen, setClipboardOpen] = useState(false);
  const [clipboardText, setClipboardText] = useState("");
  const monitorRef = useRef(0);
  const dragging = useRef(false);
  const pendingMove = useRef<string | null>(null);
  const moveFrame = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);

  // Radix monta o conteúdo do portal depois do componente pai. Vincule a mídia no instante em que cada elemento realmente monta.
  const attachVideoStream = useCallback((video: HTMLVideoElement, stream: MediaStream | null) => {
    video.muted = true;
    if (video.srcObject !== stream) { setVideoReady(false); video.srcObject = stream; }
    if (stream) void video.play().catch(() => undefined);
  }, []);
  const bindCanvas = useCallback((node: HTMLCanvasElement | null) => {
    if (!node) return; // preserve o último quadro em memória até a nova superfície montar
    const previous = canvasRef.current;
    if (previous && previous !== node && previous.width && previous.height) {
      node.width = previous.width; node.height = previous.height;
      node.getContext("2d")?.drawImage(previous, 0, 0);
    }
    canvasRef.current = node;
  }, []);
  const bindVideo = useCallback((node: HTMLVideoElement | null) => {
    const previous = videoRef.current;
    if (!node && previous && previous.readyState >= 2 && previous.videoWidth && previous.videoHeight && canvasRef.current) {
      const canvas = canvasRef.current;
      try {
        canvas.width = previous.videoWidth; canvas.height = previous.videoHeight;
        canvas.getContext("2d")?.drawImage(previous, 0, 0);
        setHasSnapshot(true);
      } catch { setHasSnapshot(false); }
    }
    videoRef.current = node;
    if (node) { setVideoReady(false); attachVideoStream(node, streamRef.current); }
  }, [attachVideoStream]);

  useEffect(() => {
    let cancelled = false;
    setTransfers([]); setClipboardText(""); setConfirmMonitor(null); setStatus(initialStatus);
    streamRef.current = null; setVideoReady(false); setHasSnapshot(false);
    if (videoRef.current) attachVideoStream(videoRef.current, null);
    if (canvasRef.current) { canvasRef.current.width = 0; canvasRef.current.height = 0; }
    const viewer = new LiveViewer(station.id, monitorRef.current, "auto", {
      onStatus: next => { if (!cancelled) { monitorRef.current = next.pendingMonitor ?? next.monitor; setStatus(next); } },
      onStream: stream => { if (cancelled) return; if (streamRef.current !== stream) setHasSnapshot(false); streamRef.current = stream; const video = videoRef.current; if (video) attachVideoStream(video, stream); },
      onFrame: bitmap => {
        const canvas = canvasRef.current;
        if (!canvas || cancelled) { bitmap.close(); return; }
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) { canvas.width = bitmap.width; canvas.height = bitmap.height; setSize({ width: bitmap.width, height: bitmap.height }); }
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
      },
      onClipboard: text => { if (!cancelled) { setClipboardText(text); setClipboardOpen(true); } },
      onTransfer: transfer => { if (!cancelled) setTransfers(list => [...list.filter(t => t.id !== transfer.id || t.direction !== transfer.direction), transfer].slice(-4)); },
      onDownload: (name, blob) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = name; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      },
      onNotice: message => notifyAdmin(message, "error"),
    }, mode);
    viewerRef.current = viewer;
    void viewer.start();
    // Fecha a sessão também ao sair da página (aba fechada ou recarregada).
    const onUnload = () => { void viewer.stop(); };
    window.addEventListener("pagehide", onUnload);
    return () => { cancelled = true; window.removeEventListener("pagehide", onUnload); void viewer.stop(); viewerRef.current = null; };
  }, [station.id, mode, attempt, attachVideoStream]);
  useEffect(() => { if (detachError) notifyAdmin(detachError, "error"); }, [detachError]);

  const live = status.state === "live";
  const controlling = mode === "support" && live && control && status.grants.input && !compact && status.pendingMonitor === null;
  useEffect(() => { if (!controlling) viewerRef.current?.releaseInput(); }, [controlling]);

  useEffect(() => {
    const doc = uiWindow.document;
    const onChange = () => { const active = doc.fullscreenElement === shellRef.current; setFullscreen(active); if (!active) setToolbarHidden(false); };
    onChange();
    doc.addEventListener("fullscreenchange", onChange);
    return () => doc.removeEventListener("fullscreenchange", onChange);
  }, [uiWindow]);

  const hideTimer = useRef<number>(0);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const revealToolbar = useCallback(() => {
    setToolbarHidden(false);
    window.clearTimeout(hideTimer.current);
    if (uiWindow.document.fullscreenElement && !toolbarRef.current?.matches(":hover") && !toolbarRef.current?.contains(uiWindow.document.activeElement)) hideTimer.current = window.setTimeout(() => setToolbarHidden(true), TOOLBAR_HIDE_MS);
  }, [uiWindow]);
  useEffect(() => { if (fullscreen) revealToolbar(); return () => window.clearTimeout(hideTimer.current); }, [fullscreen, revealToolbar]);

  const toggleFullscreen = () => {
    if (uiWindow.document.fullscreenElement) { void uiWindow.document.exitFullscreen().catch(() => undefined); return; }
    (uiWindow.document.activeElement as HTMLElement | null)?.blur();
    void shellRef.current?.requestFullscreen?.().catch(() => notifyAdmin("Tela cheia indisponível neste navegador.", "error"));
  };

  const pointAt = (event: { clientX: number; clientY: number; currentTarget: Element }, clamp: boolean) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return normalizedPoint(event.clientX - rect.left, event.clientY - rect.top, rect, size, clamp);
  };
  const flushMove = () => { moveFrame.current = 0; if (pendingMove.current) { viewerRef.current?.sendInput(pendingMove.current); pendingMove.current = null; } };
  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!controlling) return;
    const point = pointAt(event, dragging.current);
    if (!point) return;
    pendingMove.current = pointerMessage("mm", point);
    if (!moveFrame.current) moveFrame.current = requestAnimationFrame(flushMove);
  };
  const onPointerButton = (kind: "md" | "mu") => (event: ReactPointerEvent<HTMLElement>) => {
    if (!controlling || event.button > 2) return;
    const point = pointAt(event, kind === "mu");
    if (!point) return;
    event.preventDefault();
    if (kind === "md") { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); (event.currentTarget.closest("[data-remote-stage]") as HTMLElement | null)?.focus(); }
    else dragging.current = false;
    viewerRef.current?.sendInput(pointerMessage(kind, point, { button: event.button }));
  };

  // A roda precisa de um ouvinte não passivo para não rolar a janela do CRM junto.
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !controlling) return;
    const onWheel = (event: WheelEvent) => {
      const media = stage.querySelector<HTMLElement>("[data-remote-surface]:not(.invisible)");
      if (!media) return;
      event.preventDefault();
      const rect = media.getBoundingClientRect();
      const point = normalizedPoint(event.clientX - rect.left, event.clientY - rect.top, rect, size);
      const unit = event.deltaMode === 1 ? 40 : 1;
      if (point) viewerRef.current?.sendInput(pointerMessage("wh", point, { dx: event.deltaX * unit, dy: event.deltaY * unit }));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [controlling, size, detached]);

  // Teclado: só com a área do vídeo em foco. Ouvinte na captura da janela para que Esc e Tab
  // vão ao computador atendido em vez de fechar o modal ou mudar o foco do CRM.
  useEffect(() => {
    if (!controlling) return;
    const forward = (kind: "kd" | "ku") => (event: KeyboardEvent) => {
      if (!stageRef.current?.contains(event.target as Node)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      viewerRef.current?.sendInput(keyMessage(kind, event));
    };
    const down = forward("kd"), up = forward("ku");
    uiWindow.addEventListener("keydown", down, true);
    uiWindow.addEventListener("keyup", up, true);
    const release = () => { dragging.current = false; pendingMove.current = null; viewerRef.current?.releaseInput(); };
    uiWindow.addEventListener("blur", release);
    return () => { release(); uiWindow.removeEventListener("keydown", down, true); uiWindow.removeEventListener("keyup", up, true); uiWindow.removeEventListener("blur", release); };
  }, [controlling, uiWindow]);

  const sendLocalClipboard = async () => {
    try {
      const text = await uiWindow.navigator.clipboard.readText();
      if (!text) { notifyAdmin("A área de transferência deste computador está vazia.", "error"); return; }
      if (viewerRef.current?.sendClipboard(text)) notifyAdmin("Texto enviado para a área de transferência do computador.");
      else notifyAdmin("Não foi possível enviar o texto.", "error");
    } catch { notifyAdmin("O navegador não permitiu ler a área de transferência.", "error"); }
  };

  const display = status.displays.find(d => d.i === status.monitor);
  const monitorOptions = Array.from({ length: Math.max(1, Math.min(8, status.monitors)) }, (_, index) => {
    const info = status.displays.find(d => d.i === index);
    return { value: String(index), label: info ? `Monitor ${index + 1} · ${info.w}×${info.h}${info.primary ? " · principal" : ""}` : `Monitor ${index + 1}` };
  });
  const requestMonitor = (index: number) => {
    if (!viewerRef.current?.setMonitor(index)) notifyAdmin("Não foi possível solicitar a troca de monitor.", "error");
  };
  const selectMonitor = (value: string) => {
    const index = Number(value);
    if (mode === "support" && index !== status.monitor) { setConfirmMonitor(index); return; }
    requestMonitor(index);
  };
  const switchingMonitor = status.pendingMonitor !== null;
  const monitorMenu = status.monitors > 1 && <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild><AdminIconButton ariaLabel="Trocar monitor" title="Trocar monitor" disabled={!live || switchingMonitor}><Monitor size={16}/></AdminIconButton></DropdownMenuTrigger>
    <DropdownMenuContent align="end" side="top" className="z-[170] min-w-52">
      <DropdownMenuRadioGroup value={String(status.monitor)} onValueChange={selectMonitor}>
        {monitorOptions.map(option => <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
  const maxFps = policy?.live_max_fps ?? 60;
  const maxWidth = Math.min(policy?.live_max_width || 7680, display?.w || 7680);
  const fpsOptions = [{ value: "0", label: "FPS padrão" }, ...[...new Set([...FPS_OPTIONS, maxFps])].filter(n => n <= maxFps).sort((a, b) => a - b).map(n => ({ value: String(n), label: `${n} FPS` }))];
  // A expansão não muda o alvo inicialmente solicitado pela miniatura, evitando reconfigurar o codificador ao abrir o modal.
  const effectiveFps = preview && fps > 0 ? Math.min(fps, maxFps) : fps <= maxFps ? fps : 0;
  const effectiveWidth = preview && width > 0 ? Math.min(width, maxWidth) : width <= maxWidth ? width : 0;
  const widthOptions = [{ value: "0", label: "Resolução padrão" }, ...WIDTH_CHOICES.filter(o => o.width <= maxWidth).map(o => ({ value: String(o.width), label: o.label })), ...(effectiveWidth && !WIDTH_CHOICES.some(o => o.width === effectiveWidth) ? [{ value: String(effectiveWidth), label: `${effectiveWidth} px` }] : [])];
  const tune = (next: { fps?: number; width?: number; quality?: ViewerProfile }) => {
    const value = { fps: effectiveFps, width: effectiveWidth, quality, ...next };
    setFps(value.fps); setWidth(value.width); setQuality(value.quality);
  };
  // Apply the selected settings again after reconnecting or switching between viewing/support.
  useEffect(() => {
    if (live) viewerRef.current?.tune(effectiveFps, effectiveWidth, quality);
  }, [live, effectiveFps, effectiveWidth, quality]);
  const turnMissing = status.turn && !status.turn.configured;
  const agent = status.agent;
  const stats: [string, string][] = [
    ["FPS recebidos", `${status.fps}${agent?.targetFps ? ` de ${agent.targetFps}` : ""}`],
    ["FPS solicitado", `${effectiveFps || maxFps}`],
    ...(agent?.level != null ? [["Adaptação", `Nível ${agent.level}`]] as [string, string][] : []),
    ["Resolução", status.width ? `${status.width}×${status.height || "?"}` : "—"],
    ...captureStats(policy?.live_capture_backend, agent),
    ["Codec", status.codec ? `${status.codec}${agent?.encoder ? ` · ${agent.hardware ? "hardware" : "software"}` : ""}` : status.encoder === "jpeg" ? "JPEG" : "—"],
    ["Taxa", `${status.kbps} kbps`],
    ["Latência", status.rttMs != null ? `${status.rttMs} ms` : "—"],
    ["Perda", status.lossPct != null ? `${status.lossPct}%` : "—"],
    ["Rota", pathLabel(status.path)],
    ...(agent?.encodeMs != null ? [["Captura · codificação", `${agent.captureMs ?? "?"} · ${agent.encodeMs} ms`], ["Descartados", String(agent.dropped ?? 0)]] as [string, string][] : []),
    ...(status.decodeMs != null ? [["Decodificação", `${status.decodeMs} ms`]] as [string, string][] : []),
    ...(agent ? [["CPU do computador", `${agent.cpu}%`]] as [string, string][] : []),
  ];
  const surfaceClass = zoom === "fit" ? "h-full w-full object-contain" : "max-w-none shrink-0";
  const surfaceStyle = zoom === "fit" || !size.width ? undefined : { width: size.width * Number(zoom), height: size.height * Number(zoom) };
  const surfaceProps = {
    "data-remote-surface": true, onPointerMove, onPointerDown: onPointerButton("md"), onPointerUp: onPointerButton("mu"),
    onContextMenu: (event: { preventDefault(): void }) => { if (controlling) event.preventDefault(); }, style: surfaceStyle,
  };
  const showingSnapshot = live && status.encoder !== "jpeg" && !videoReady && hasSnapshot;
  const showCanvas = live && (status.encoder === "jpeg" || showingSnapshot);
  const showVideo = live && status.encoder !== "jpeg";

  const closeDialog = () => { if (preview && mode === "view") preview.onCollapse(); else onClose(); };
  const title = <span className="flex min-w-0 items-center gap-2"><span className="min-w-0 break-words">{titleText}</span><LiveStateBadge state={viewerLiveState(status.state)} /></span>;
  const content = <div ref={shellRef} onPointerMove={fullscreen ? e => { if (!toolbarHidden || e.clientY < 48) revealToolbar(); } : undefined} className={`relative flex min-h-0 flex-1 flex-col overflow-hidden bg-card ${fullscreen ? "h-dvh" : "h-full"}`}>
      <PortalContainerProvider container={fullscreen ? shellRef.current ?? undefined : detached?.host.ownerDocument.body}>
        <div ref={toolbarRef} role="toolbar" aria-label="Controles da transmissão" onPointerEnter={fullscreen ? () => window.clearTimeout(hideTimer.current) : undefined} onPointerLeave={fullscreen ? revealToolbar : undefined} onFocusCapture={fullscreen ? () => window.clearTimeout(hideTimer.current) : undefined} onBlurCapture={fullscreen ? revealToolbar : undefined} className={`shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2 ${fullscreen && toolbarHidden ? "hidden" : "flex"}`}>
          {status.monitors > 1 && <div className="w-44"><AdminSelect ariaLabel="Monitor" value={String(status.monitor)} options={monitorOptions} disabled={!live || switchingMonitor}
            onValueChange={selectMonitor} /></div>}
          {!status.legacy && <div className="w-48"><AdminSelect ariaLabel="Resolução" value={String(effectiveWidth)} options={widthOptions} disabled={!live || config.isPending} onValueChange={value => tune({ width: Number(value) })} /></div>}
          {!status.legacy && <div className="w-32"><AdminSelect ariaLabel="Quadros por segundo" value={String(effectiveFps)} options={fpsOptions} disabled={!live || config.isPending} onValueChange={value => tune({ fps: Number(value) })} /></div>}
          <div className="w-36"><AdminSelect ariaLabel="Qualidade" value={quality} options={status.legacy ? LEGACY_QUALITY_OPTIONS : [{ value: "auto", label: "Automática" }, ...PRESET_OPTIONS]} disabled={!live} onValueChange={value => tune({ quality: value as ViewerProfile })} /></div>
          <div className="w-40"><AdminSelect ariaLabel="Zoom" value={zoom} options={ZOOM_OPTIONS} disabled={!live} onValueChange={setZoom} /></div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {turnMissing && <AdminIconButton ariaLabel="TURN não configurado" variant="warning" title={`O servidor TURN não está configurado (${turnReason(status.turn?.reason)}). Em redes diferentes a conexão direta pode falhar.`}><TriangleAlert size={16} /></AdminIconButton>}
            <AdminIconButton ariaLabel={showStats ? "Ocultar dados da transmissão" : "Mostrar dados da transmissão"} aria-pressed={showStats} onClick={() => setShowStats(v => !v)}><Activity size={16} /></AdminIconButton>
            <AdminIconButton ariaLabel={fullscreen ? "Sair da tela cheia" : "Tela cheia"} onClick={toggleFullscreen}>{fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</AdminIconButton>
            {canSupport && <AdminButton size="sm" variant="tertiary" onClick={() => setMode(current => current === "support" ? "view" : "support")}>
              {mode === "support" ? <><Eye size={14} /> Só visualizar</> : <><Wrench size={14} /> Suporte remoto</>}</AdminButton>}
            {(status.state === "failed" || status.state === "ended") && <AdminButton size="sm" variant="secondary" onClick={() => setAttempt(n => n + 1)}><RefreshCw size={14} /> Tentar novamente</AdminButton>}
            <AdminButton size="sm" variant="danger" onClick={onClose}><Square size={14} /> Encerrar</AdminButton>
          </div>
          {mode === "support" && <div className="flex w-full flex-wrap items-center gap-2 border-t border-border pt-2">
            <AdminButton size="sm" variant={controlling ? "primary" : "secondary"} aria-pressed={control} disabled={!live || !status.grants.input} onClick={() => setControl(v => !v)}><MousePointer2 size={14} /> {control ? "Controlando mouse e teclado" : "Controle pausado"}</AdminButton>
            <AdminButton size="sm" variant="secondary" disabled={!live || !status.grants.clipboard} onClick={() => sendLocalClipboard()}><ClipboardPaste size={14} /> Enviar meu texto copiado</AdminButton>
            <AdminButton size="sm" variant="secondary" disabled={!live || !status.grants.clipboard} onClick={() => { viewerRef.current?.requestClipboard(); }}><ClipboardCopy size={14} /> Pedir texto copiado</AdminButton>
            <AdminButton size="sm" variant="secondary" disabled={!live || !status.grants.files_send} onClick={() => fileInput.current?.click()}><Upload size={14} /> Enviar arquivo</AdminButton>
            <AdminButton size="sm" variant="secondary" disabled={!live || !status.grants.files_receive} onClick={() => { const problem = viewerRef.current?.requestFile(); if (problem) notifyAdmin(problem, "error"); }}><Download size={14} /> Pedir arquivo</AdminButton>
            <input ref={fileInput} type="file" className="hidden" onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; const problem = viewerRef.current?.sendFile(file); if (problem) notifyAdmin(problem, "error"); }} />
          </div>}
        </div>

        <div ref={stageRef} data-remote-stage tabIndex={controlling ? 0 : -1} onBlur={() => viewerRef.current?.releaseInput()}
          aria-label={controlling ? `Controle de ${station.name}: o que você digitar aqui é enviado ao computador` : `Tela de ${station.name}`}
          className={`relative flex min-h-0 flex-1 items-center justify-center bg-black outline-none focus-visible:ring-2 focus-visible:ring-primary/60 ${zoom === "fit" ? "overflow-hidden" : "overflow-auto"}`}>
          <canvas ref={bindCanvas} {...surfaceProps} className={`${surfaceClass} ${showingSnapshot ? "absolute inset-0 z-10 pointer-events-none" : showCanvas ? "" : "invisible absolute"} ${controlling ? "cursor-crosshair touch-none" : ""}`} aria-label={`Tela de ${station.name}`} />
          <video ref={bindVideo} autoPlay muted playsInline onPlaying={() => setVideoReady(true)} {...surfaceProps} onResize={event => setSize({ width: event.currentTarget.videoWidth, height: event.currentTarget.videoHeight })}
            className={`${surfaceClass} ${showVideo ? "" : "invisible absolute"} ${controlling ? "cursor-crosshair touch-none" : ""}`} aria-label={`Tela de ${station.name} (vídeo)`} />
          {live && switchingMonitor && <div role="status" className="absolute inset-0 z-20 grid place-items-center bg-black/75 p-6 text-sm text-white">Trocando de monitor…</div>}
          {!live && <p role="status" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/80">{status.message ?? (status.state === "ended" ? "Transmissão encerrada." : "Conectando…")}</p>}
        </div>

        {!fullscreen && <div className="max-h-[32dvh] shrink-0 space-y-2 overflow-y-auto border-t border-border px-3 py-2">
          {showStats && policy && <p className="text-xs text-muted-foreground">Limites da empresa: {maxFps} FPS · {resolutionLabel(policy.live_max_width)} · {policy.live_max_kbps} kbps</p>}
          {showStats && live && !status.legacy && agent?.targetFps != null && agent.targetFps < (effectiveFps || maxFps) && <p className="text-xs text-muted-foreground">O alvo do agente está abaixo do solicitado. Confira o perfil de qualidade, os limites da empresa e a adaptação de rede.</p>}
          {showStats && <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Dados medidos da transmissão">
            {stats.map(([label, value]) => <div key={label} className="flex gap-1"><dt className="text-muted-foreground">{label}:</dt><dd className="font-medium tabular-nums">{live ? value : "—"}</dd></div>)}
          </dl>}
          {transfers.map(t => <p key={`${t.direction}-${t.id}`} role="status" className={`break-words text-xs ${t.state === "error" ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
            {t.direction === "send" ? "Envio" : "Recebimento"} · {t.name}{t.size ? ` · ${formatBytes(t.done)} de ${formatBytes(t.size)}` : ""}{t.message ? ` · ${t.message}` : ""}
          </p>)}
          {clipboardOpen && <div className="space-y-1">
            <FTextarea label="Texto copiado no computador" rows={3} value={clipboardText} readOnly />
            <div className="flex justify-end gap-2">
              <AdminButton size="sm" variant="secondary" onClick={() => { setClipboardOpen(false); setClipboardText(""); }}>Descartar</AdminButton>
              <AdminButton size="sm" onClick={() => { void uiWindow.navigator.clipboard.writeText(clipboardText); notifyAdmin("Texto copiado."); }}>Copiar</AdminButton>
            </div>
          </div>}
          {status.legacy && live && <p className="text-xs text-muted-foreground">Este computador usa uma versão anterior do Union World: só há qualidade Normal e Alta. Atualize o agente para escolher resolução e quadros por segundo.</p>}
          {policy?.notice_mode === "full" && status.notice && live && <p className="break-words text-xs text-muted-foreground">Aviso configurado para o computador: “{status.notice}”</p>}
          {status.state === "failed" && <p role="alert" className="break-words text-xs font-semibold text-red-600 dark:text-red-400">{status.message}{status.iceState ? ` (estado ICE: ${status.iceState})` : ""}</p>}
          {mode === "support" && <p className="text-xs text-muted-foreground">Nada é executado sem a autorização da pessoa no computador, que pode encerrar a qualquer momento. Telas protegidas do Windows (UAC, bloqueio) não são controladas.</p>}
        </div>}
        {confirmMonitor !== null && <ConfirmDialog title="Trocar monitor" message="O suporte remoto será reiniciado e precisará de nova autorização no computador." confirmLabel="Trocar monitor" tone="primary" onCancel={() => setConfirmMonitor(null)} onConfirm={() => { const index = confirmMonitor; setConfirmMonitor(null); requestMonitor(index); }} />}
      </PortalContainerProvider>
    </div>;
  if (compact) return <div className="relative h-full w-full overflow-hidden bg-black">
    <canvas ref={bindCanvas} className={`h-full w-full object-contain ${showingSnapshot ? "absolute inset-0 z-10 pointer-events-none" : showCanvas ? "" : "invisible absolute inset-0"}`} aria-label={`Tela de ${station.name}`} />
    <video ref={bindVideo} autoPlay muted playsInline onPlaying={() => setVideoReady(true)} className={`h-full w-full object-contain ${showVideo ? "" : "invisible absolute inset-0"}`} aria-label={`Vídeo de ${station.name}`} />
    <LiveStateBadge state={viewerLiveState(status.state)} className="absolute left-2 top-2" />
    {!live && <p role="status" className="absolute inset-0 grid place-items-center p-8 text-center text-xs text-white/80 pointer-events-none">{status.message ?? "Conectando…"}</p>}
    {live && switchingMonitor && <div role="status" className="absolute inset-0 z-10 grid place-items-center bg-black/75 text-xs text-white">Trocando de monitor…</div>}
    {live && <span className="absolute bottom-2 left-2 rounded bg-card/90 px-2 py-1 text-xs tabular-nums">{status.monitors > 1 ? `Monitor ${status.monitor + 1} · ` : ""}{status.fps} FPS{agent?.targetFps ? ` / ${agent.targetFps}` : ""}</span>}
    <div className="absolute bottom-2 right-2 flex gap-1">
      {(status.state === "failed" || status.state === "ended") && <AdminIconButton ariaLabel="Tentar novamente" title="Tentar novamente" onClick={() => setAttempt(n => n + 1)}><RefreshCw size={16}/></AdminIconButton>}
      {monitorMenu}
      <AdminIconButton ariaLabel="Expandir transmissão" title="Expandir transmissão" disabled={!preview?.canExpand} onClick={() => preview?.onExpand()}><Maximize2 size={16}/></AdminIconButton>
    </div>
  </div>;
  return detached
    ? createPortal(<PortalContainerProvider container={detached.host.ownerDocument.body}><section className="flex h-dvh min-h-0 flex-col overflow-hidden bg-card text-foreground">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2"><h1 className="min-w-0 text-base font-bold">{title}</h1><div className="flex shrink-0 items-center gap-1">
          <AdminButton size="sm" variant="secondary" onClick={reintegrate}><PanelTop size={15}/> Reintegrar ao CRM</AdminButton>
          <AdminIconButton ariaLabel="Fechar" onClick={onClose}><X size={15}/></AdminIconButton>
        </div></header>{content}
      </section></PortalContainerProvider>, detached.host)
    : <AdminDialog open title={title} onClose={closeDialog} minimizable={false}
        headerActions={<AdminButton size="sm" variant="secondary" className="admin-desktop-window-control hidden md:inline-flex" onClick={detach}><ExternalLink size={16}/> Destacar janela</AdminButton>}
        className="!w-[calc(100vw-1.5rem)] !max-w-[1200px] !h-[min(860px,calc(100dvh-1.5rem))]" bodyClassName="flex min-h-0 flex-col !overflow-hidden !p-0">{content}</AdminDialog>;
}
