import { supabase } from "@/lib/supabase";
import {
  FrameAssembler, MAX_CLIPBOARD_CHARS, ackMessage, byeMessage, legacyProfile, monitorMessage, parseDeviceMessage, profileMessage, rxMessage, tuneMessage, videoRxSample,
  type DeviceDisplay, type DeviceStats, type InboundVideoCounters, type QualityProfile,
} from "../domain/frame-protocol";
import { FILE_CHUNK_SIZE, MAX_FILE_BYTES, clipboardGetMessage, clipboardSetMessage, fileMessage, packFileChunk, parseFileChunk, releaseMessage, remoteErrorText } from "../domain/remote-protocol";
import { NO_GRANTS, type ConnectionPath, type RemoteGrants } from "../domain/screens-format";
import { DEVICE_WAIT_HINT, DEVICE_WAIT_HINT_MS, DEVICE_WAIT_TIMEOUT_MS, NEGOTIATION_TIMEOUT_MS, endReason, firstFrameFailure, negotiationFailure, type LiveFailure } from "../domain/live-failure";
import { endLive, getIceConfig, reportLive, requestLive, requestRemoteSupport, type IceConfig } from "./screens.gateway";

export type ViewerState = "idle" | "requesting" | "waiting_device" | "connecting" | "starting_capture" | "awaiting_consent" | "live" | "reconnecting" | "ending" | "failed" | "ended";
export type ViewerProfile = QualityProfile;
export type ViewerMode = "view" | "support";
export type ViewerStatus = {
  state: ViewerState; message: string | null; path: ConnectionPath; localType: string | null; remoteType: string | null;
  rttMs: number | null; fps: number; kbps: number; width: number; height: number; monitors: number; monitor: number; pendingMonitor: number | null; monitorSwitchAck: boolean; notice: string | null;
  turn: IceConfig["turn"] | null; iceState: string | null; encoder: string; mode: ViewerMode; grants: RemoteGrants; displays: DeviceDisplay[]; legacy: boolean;
  codec: string | null; lossPct: number | null; jitterMs: number | null; decodeMs: number | null; agent: DeviceStats | null;
};
export const initialStatus: ViewerStatus = {
  state: "idle", message: null, path: "unknown", localType: null, remoteType: null, rttMs: null, fps: 0, kbps: 0, width: 0, height: 0, monitors: 1, monitor: 0, pendingMonitor: null, monitorSwitchAck: false,
  notice: null, turn: null, iceState: null, encoder: "jpeg", mode: "view", grants: NO_GRANTS, displays: [], legacy: false, codec: null, lossPct: null, jitterMs: null, decodeMs: null, agent: null,
};
export type FileTransfer = { id: number; name: string; direction: "send" | "receive"; size: number; done: number; state: "waiting" | "active" | "done" | "error"; message?: string };

type Handlers = {
  onStatus(status: ViewerStatus): void; onFrame(bitmap: ImageBitmap): void; onStream?(stream: MediaStream | null): void;
  onClipboard?(text: string): void; onTransfer?(transfer: FileTransfer): void; onDownload?(name: string, blob: Blob): void; onNotice?(message: string): void;
};
const MAX_RECONNECTS = 2;
const FIRST_FRAME_TIMEOUT_MS = 25_000;
const CLOSE_REASON_WAIT_MS = 1500;

/** Formatos aceitos, em ordem de preferência: H.264 (perfil base, pacotização 1) e VP8 como reserva. */
function preferredCodecs() {
  const all = RTCRtpReceiver.getCapabilities?.("video")?.codecs ?? [];
  const h264 = all.filter(c => c.mimeType.toLowerCase() === "video/h264" && /packetization-mode=1/.test(c.sdpFmtpLine ?? "") && /profile-level-id=42/i.test(c.sdpFmtpLine ?? ""));
  const vp8 = all.filter(c => c.mimeType.toLowerCase() === "video/vp8");
  return [...h264, ...vp8];
}

/**
 * Visualizador de tela no navegador. O vídeo trafega só por WebRTC, direto ou via TURN: como trilha de vídeo (H.264 ou VP8) ou, como
 * alternativa, em quadros JPEG pelo canal de dados; o Realtime do Supabase leva apenas a sinalização. Cada sessão é autorizada e auditada no
 * banco, expira sozinha e é encerrada quando a autorização acaba. No modo suporte, os comandos só são enviados com liberação vigente, e o
 * computador só os executa depois de a pessoa aceitar.
 */
export class LiveViewer {
  private status: ViewerStatus = { ...initialStatus };
  private sessionId: string | null = null;
  private channel: ReturnType<typeof supabase.channel> | null = null;
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private assembler = new FrameAssembler();
  private ice: IceConfig | null = null;
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private offered = false;
  private stopped = false;
  private reconnects = 0;
  private timers: ReturnType<typeof setInterval>[] = [];
  private bytesWindow: { at: number; bytes: number }[] = [];
  private frameTimes: number[] = [];
  private disconnectedAt: number | null = null;
  private decoding = false;
  private videoCounters: InboundVideoCounters | null = null;
  private videoRates = { kbps: 0, fps: 0 };
  private decodeTotals = { time: 0, frames: 0 };
  private gotFrame = false;
  private channelOpenedAt = 0;
  private consentPending = false;
  private offeredAt = 0;
  private captureStarted = false;
  private retryReason = "";
  private monitorSwitchTimer: ReturnType<typeof setTimeout> | null = null;
  private monitorRestartGeneration = 0;
  private nextTransfer = 1;
  private upload: { transfer: FileTransfer; file: Blob } | null = null;
  private download: { transfer: FileTransfer; parts: BlobPart[] } | null = null;

  constructor(private readonly workstationId: string, private monitor: number, private profile: ViewerProfile, private readonly handlers: Handlers, private readonly mode: ViewerMode = "view") {}

  get current() { return this.status; }
  private set(patch: Partial<ViewerStatus>) { this.status = { ...this.status, ...patch }; this.handlers.onStatus(this.status); }

  private reconnectingMessage() { return `Reconectando (tentativa ${this.reconnects} de ${MAX_RECONNECTS}). ${this.retryReason}`.trim(); }
  /** Durante uma nova tentativa, o motivo da anterior continua na tela junto da etapa atual. */
  private step(message: string) { return this.reconnects > 0 ? `${this.reconnectingMessage()} ${message}` : message; }

  async start(): Promise<void> {
    this.stopped = false; this.gotFrame = false; this.channelOpenedAt = 0; this.offeredAt = 0; this.captureStarted = false; this.consentPending = this.mode === "support";
    this.set({ ...initialStatus, mode: this.mode, state: this.reconnects > 0 ? "reconnecting" : "requesting", monitor: this.monitor, message: this.reconnects > 0 ? this.reconnectingMessage() : "Solicitando a transmissão…" });
    // Fechar, falhar ou trocar de monitor no meio deste início invalida o que ainda estiver em andamento.
    const generation = this.monitorRestartGeneration;
    try {
      const request = this.mode === "support"
        ? await requestRemoteSupport(this.workstationId, this.monitor, this.profile)
        : await requestLive(this.workstationId, this.monitor, this.profile);
      if (this.stopped) { void endLive(request.session, "viewer_closed").catch(() => undefined); return; }
      this.sessionId = request.session;
      this.ice = await getIceConfig({ sessionId: request.session });
      if (this.stopped) return;
      this.set({ turn: this.ice.turn, state: "waiting_device", message: this.step("Aguardando o computador responder…") });
      await this.openChannel(request.topic);
      if (this.stopped || this.sessionId !== request.session) return;
      this.timers.push(setInterval(() => void this.tick(), 4000));
      this.timers.push(setInterval(() => void this.sendVideoReport(), 2000));
      this.timers.push(setInterval(() => void this.watchFirstFrame(), 300));
      this.timers.push(setTimeout(() => { if (this.status.state === "waiting_device") this.set({ message: DEVICE_WAIT_HINT }); }, DEVICE_WAIT_HINT_MS) as unknown as ReturnType<typeof setInterval>);
      this.timers.push(setTimeout(() => { if (this.status.state === "waiting_device") void this.fail("O computador não respondeu. Confira se está ligado, online e com o agente em execução.", "not_accepted"); }, DEVICE_WAIT_TIMEOUT_MS) as unknown as ReturnType<typeof setInterval>);
    } catch (error) {
      if (generation !== this.monitorRestartGeneration) return;
      await this.fail(error instanceof Error ? error.message : "Não foi possível iniciar a transmissão.");
    }
  }

  private async openChannel(topic: string): Promise<void> {
    const channel = supabase.channel(topic, { config: { private: true, broadcast: { self: false, ack: false } } });
    this.channel = channel;
    channel.on("broadcast", { event: "device_ready" }, () => { if (!this.offered) void this.createOffer(); });
    channel.on("broadcast", { event: "answer" }, ({ payload }) => void this.onAnswer(String(payload?.sdp ?? "")));
    channel.on("broadcast", { event: "ice" }, ({ payload }) => void this.onRemoteCandidate(payload));
    // O computador avisa por aqui quando desiste antes de o canal de dados existir.
    channel.on("broadcast", { event: "bye" }, ({ payload }) => { if (this.channel === channel) void this.onDeviceEnded(String(payload?.reason ?? "")); });
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("O canal de sinalização não respondeu.")), 15_000);
      channel.subscribe((state: string) => {
        if (state === "SUBSCRIBED") { clearTimeout(timeout); resolve(); }
        else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT" || state === "CLOSED") { clearTimeout(timeout); reject(new Error("Sem permissão para o canal de sinalização.")); }
      });
    });
  }

  private async createOffer(): Promise<void> {
    if (this.offered || !this.ice || this.stopped) return;
    this.offered = true;
    this.offeredAt = Date.now();
    this.set({ state: "connecting", message: this.step("Negociando a conexão…") });
    const pc = new RTCPeerConnection({ iceServers: this.ice.iceServers, iceTransportPolicy: this.ice.icePolicy === "relay" ? "relay" : "all" });
    this.pc = pc;
    pc.onicecandidate = (event) => {
      if (event.candidate) void this.channel?.send({ type: "broadcast", event: "ice", payload: { candidate: event.candidate.candidate, sdpMid: event.candidate.sdpMid, sdpMLineIndex: event.candidate.sdpMLineIndex } });
    };
    pc.oniceconnectionstatechange = () => this.set({ iceState: pc.iceConnectionState });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") void this.recoverFrom(this.offeredAt ? this.negotiationSnapshot() : { code: "connection_failed", message: "A conexão falhou." });
      else if (pc.connectionState === "disconnected") this.disconnectedAt = Date.now();
      else if (pc.connectionState === "connected") this.disconnectedAt = null;
    };
    // Pede vídeo (só recepção). Sem H.264 nem VP8 no navegador, a negociação não inclui vídeo e o computador usa o canal de dados.
    try {
      const codecs = preferredCodecs();
      if (codecs.length > 0) {
        const transceiver = pc.addTransceiver("video", { direction: "recvonly" });
        transceiver.setCodecPreferences?.(codecs);
      }
    } catch { /* navegador sem suporte: segue com o canal de dados */ }
    pc.ontrack = (event) => {
      // Menor atraso possível: não acumula quadros em buffer no navegador.
      try { (event.receiver as any).playoutDelayHint = 0; (event.receiver as any).jitterBufferTarget = 0; } catch { /* sem suporte */ }
      this.handlers.onStream?.(event.streams[0] ?? new MediaStream([event.track]));
    };
    const dc = pc.createDataChannel("uw", { ordered: true });
    dc.binaryType = "arraybuffer";
    this.dc = dc;
    dc.onopen = () => {
      // O contador de reconexões só zera quando chega vídeo: canal aberto sem imagem não pode repetir para sempre.
      this.channelOpenedAt = Date.now(); this.offeredAt = 0;
      this.set({ state: this.consentPending ? "awaiting_consent" : "starting_capture", message: this.consentPending ? "Aguardando a autorização no computador…" : "Conectado. O computador está iniciando a captura da tela…" });
      void this.dc?.send(profileMessage(this.profile));
    };
    // O canal pode fechar antes de o motivo chegar pela sinalização: espera um instante por ele antes de reconectar sem explicação.
    dc.onclose = () => { if (!this.stopped && this.channelOpenedAt) setTimeout(() => { if (this.dc === dc && !this.stopped) void this.recover("O computador encerrou a transmissão."); }, CLOSE_REASON_WAIT_MS); };
    dc.onmessage = (event) => this.onMessage(event.data);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.channel?.send({ type: "broadcast", event: "offer", payload: { sdp: offer.sdp } });
  }

  private async onAnswer(sdp: string): Promise<void> {
    if (!this.pc || !sdp || this.pc.signalingState !== "have-local-offer") return;
    await this.pc.setRemoteDescription({ type: "answer", sdp });
    for (const candidate of this.pendingCandidates.splice(0)) await this.pc.addIceCandidate(candidate).catch(() => undefined);
  }

  private async onRemoteCandidate(payload: any): Promise<void> {
    const candidate: RTCIceCandidateInit = { candidate: String(payload?.candidate ?? ""), sdpMid: payload?.sdpMid ?? "0", sdpMLineIndex: Number(payload?.sdpMLineIndex ?? 0) };
    if (!candidate.candidate) return;
    if (!this.pc?.remoteDescription) { if (this.pendingCandidates.length < 64) this.pendingCandidates.push(candidate); return; }
    await this.pc.addIceCandidate(candidate).catch(() => undefined);
  }

  private markLive(): void {
    if (this.gotFrame || this.stopped) return;
    this.gotFrame = true; this.reconnects = 0; this.retryReason = "";
    this.set({ state: "live", message: null });
  }

  private negotiationSnapshot(): LiveFailure {
    return negotiationFailure({ answered: !!this.pc?.remoteDescription, iceState: this.pc?.iceConnectionState ?? null, connectionState: this.pc?.connectionState ?? null });
  }

  /** "Ao vivo" só depois de o navegador decodificar o primeiro quadro de verdade. */
  private async watchFirstFrame(): Promise<void> {
    if (this.offeredAt && Date.now() - this.offeredAt > NEGOTIATION_TIMEOUT_MS) {
      const failure = this.negotiationSnapshot();
      this.offeredAt = 0;
      await this.recoverFrom(failure);
      return;
    }
    if (this.gotFrame || !this.pc || !this.channelOpenedAt || this.consentPending) return;
    if (Date.now() - this.channelOpenedAt > FIRST_FRAME_TIMEOUT_MS) { this.channelOpenedAt = 0; await this.recoverFrom(firstFrameFailure(this.captureStarted, this.status.agent?.captureNote)); return; }
    const pc = this.pc;
    try {
      let decoded = 0;
      (await pc.getStats()).forEach((entry: any) => { if (entry.type === "inbound-rtp" && (entry.kind === "video" || entry.mediaType === "video")) decoded = Number(entry.framesDecoded) || 0; });
      if (decoded > 0 && !this.stopped && this.pc === pc) this.markLive();
    } catch { /* tenta no próximo ciclo */ }
  }

  private onMessage(data: unknown): void {
    if (typeof data === "string") { this.onText(data); return; }
    if (!(data instanceof ArrayBuffer)) return;
    const chunk = parseFileChunk(data);
    if (chunk) { this.onFileChunk(chunk.id, chunk.data); return; }
    this.bytesWindow.push({ at: Date.now(), bytes: data.byteLength });
    const frame = this.assembler.add(data);
    if (!frame) return;
    // Confirma para o computador controlar a taxa: no máximo um quadro sendo decodificado por vez (o resto é descartado).
    void this.dc?.send(ackMessage(frame.frameId));
    if (this.decoding) return;
    this.decoding = true;
    const peer = this.pc;
    createImageBitmap(new Blob([frame.jpeg.buffer.slice(frame.jpeg.byteOffset, frame.jpeg.byteOffset + frame.jpeg.byteLength) as ArrayBuffer], { type: "image/jpeg" }))
      .then((bitmap) => { if (this.stopped || this.pc !== peer) { bitmap.close(); return; } this.frameTimes.push(Date.now()); this.markLive(); this.handlers.onFrame(bitmap); })
      .catch(() => undefined)
      .finally(() => { if (this.pc === peer) this.decoding = false; });
  }

  private onText(data: string): void {
    const message = parseDeviceMessage(data);
    if (!message) return;
    switch (message.t) {
      case "hello":
        // Agente anterior: o perfil escolhido é reenviado no formato que ele entende (também depois de reconectar).
        if (message.mode === undefined && legacyProfile(this.profile) === "full") this.send(profileMessage("full"));
        // O agente confirma a seleção (ou a correção do índice, se um monitor foi removido).
        this.monitor = message.monitor;
        this.captureStarted = true;
        if (!this.gotFrame && !this.consentPending) this.set({ message: "Captura iniciada no computador. Aguardando o primeiro quadro de vídeo…" });
        this.clearMonitorSwitchTimer();
        this.set({ legacy: message.mode === undefined, monitors: message.monitors, monitor: message.monitor, pendingMonitor: null, monitorSwitchAck: message.monitorSwitchAck === true, notice: message.notice, encoder: message.encoder, displays: message.displays ?? [],
          ...(this.mode === "support" && !this.consentPending && message.grants ? { grants: message.grants } : {}) });
        break;
      case "stats": this.set({ agent: message }); break;
      case "consent":
        if (message.state === "waiting") { this.consentPending = true; this.set({ state: "awaiting_consent", message: "Aguardando a autorização no computador…" }); }
        else if (message.state === "granted") {
          this.consentPending = false; this.channelOpenedAt = Date.now();
          if (!this.gotFrame) this.set({ state: "starting_capture", message: "Autorizado. O computador está iniciando a captura da tela…" });
        } else void this.finish("A pessoa no computador não autorizou o suporte remoto.");
        break;
      case "grants": this.set({ grants: this.mode === "support" && !this.consentPending ? message.grants : NO_GRANTS }); break;
      case "clip": if (this.mode === "support") this.handlers.onClipboard?.(message.text); break;
      case "error": this.handlers.onNotice?.(remoteErrorText(message.code)); break;
      case "file": this.onFileMessage(message); break;
      case "bye": void this.onDeviceEnded(message.reason); break;
    }
  }

  /** Encerramento informado pelo computador ou pelo servidor, sempre com o motivo que existir. */
  private async onDeviceEnded(reason: string): Promise<void> {
    if (this.stopped || reason === "viewer_closed") return;
    if (reason === "local_user") { await this.finish("A pessoa no computador encerrou a transmissão."); return; }
    // Sem o canal aberto, o que este navegador observou diz em qual etapa parou; o computador só sabe que a conexão falhou.
    if (this.offeredAt && (reason === "connection_failed" || reason === "connect_timeout")) { const failure = this.negotiationSnapshot(); this.offeredAt = 0; await this.recoverFrom(failure); return; }
    const known = endReason(reason);
    if (known?.retry) await this.recover(known.message, false, known.code);
    else if (known) await this.fail(known.message, known.code);
    else await this.fail(`O computador encerrou a transmissão${reason ? ` (${reason})` : ""}.`);
  }

  private onFileMessage(message: { op: string; id: number; name?: string; size?: number; reason?: string }): void {
    if (this.upload && this.upload.transfer.id === message.id) {
      if (message.op === "accept") void this.pumpUpload(message.name);
      else if (message.op === "done") this.endTransfer("upload", { state: "done", done: this.upload.transfer.size, message: message.name ? `Salvo no computador como ${message.name}` : "Enviado" });
      else if (message.op === "error") this.endTransfer("upload", { state: "error", message: remoteErrorText(message.reason) });
      return;
    }
    const current = this.download;
    if (!current || current.transfer.id !== message.id) return;
    if (message.op === "offer") {
      if ((message.size ?? 0) > MAX_FILE_BYTES) { this.dc?.send(fileMessage("cancel", message.id)); this.endTransfer("download", { state: "error", message: remoteErrorText("too_large") }); return; }
      current.transfer = { ...current.transfer, name: message.name ?? "arquivo", size: message.size ?? 0, state: "active" };
      this.handlers.onTransfer?.(current.transfer);
    } else if (message.op === "end") {
      if (current.transfer.done !== current.transfer.size) { this.endTransfer("download", { state: "error", message: remoteErrorText("size_mismatch") }); return; }
      this.handlers.onDownload?.(current.transfer.name, new Blob(current.parts));
      this.endTransfer("download", { state: "done", message: "Recebido" });
    } else if (message.op === "error") this.endTransfer("download", { state: "error", message: remoteErrorText(message.reason) });
  }

  private onFileChunk(id: number, data: Uint8Array): void {
    const current = this.download;
    if (!current || current.transfer.id !== id || current.transfer.state !== "active") return;
    const done = current.transfer.done + data.length;
    if (done > current.transfer.size) { this.endTransfer("download", { state: "error", message: remoteErrorText("size_mismatch") }); return; }
    current.parts.push(data.slice());
    current.transfer = { ...current.transfer, done };
    this.handlers.onTransfer?.(current.transfer);
  }

  private endTransfer(which: "upload" | "download", patch: Partial<FileTransfer>): void {
    const current = which === "upload" ? this.upload : this.download;
    if (!current) return;
    this.handlers.onTransfer?.({ ...current.transfer, ...patch });
    if (which === "upload") this.upload = null; else this.download = null;
  }

  private async pumpUpload(savedName: string | undefined): Promise<void> {
    const current = this.upload;
    if (!current) return;
    current.transfer = { ...current.transfer, state: "active", name: savedName ?? current.transfer.name };
    let offset = 0;
    while (offset < current.file.size) {
      if (this.upload !== current || !this.dc || this.dc.readyState !== "open") return;
      if (!this.status.grants.files_send) { this.dc.send(fileMessage("cancel", current.transfer.id)); this.endTransfer("upload", { state: "error", message: remoteErrorText("permission_lost") }); return; }
      if (this.dc.bufferedAmount > 512 * 1024) { await new Promise(resolve => setTimeout(resolve, 20)); continue; }
      const part = new Uint8Array(await current.file.slice(offset, offset + FILE_CHUNK_SIZE).arrayBuffer());
      if (this.upload !== current || this.dc?.readyState !== "open") return;
      this.dc.send(packFileChunk(current.transfer.id, part) as Uint8Array<ArrayBuffer>);
      offset += part.length;
      current.transfer = { ...current.transfer, done: offset };
      this.handlers.onTransfer?.(current.transfer);
    }
    this.dc?.send(fileMessage("end", current.transfer.id));
  }

  /** A cada 2 s lê a trilha de vídeo recebida e informa perda, jitter e RTT ao computador, que ajusta bitrate, resolução e quadros. */
  private async sendVideoReport(): Promise<void> {
    if (!this.pc || this.dc?.readyState !== "open" || this.status.encoder === "jpeg") return;
    const pc = this.pc;
    try {
      const report = await pc.getStats();
      if (this.stopped || this.pc !== pc || this.dc?.readyState !== "open") return;
      let counters: InboundVideoCounters | null = null, jitterMs = 0, rttMs = 0, width = 0, height = 0, codecId = "", decodeTime = 0;
      report.forEach((entry: any) => {
        if (entry.type === "inbound-rtp" && (entry.kind === "video" || entry.mediaType === "video")) {
          counters = { bytes: Number(entry.bytesReceived) || 0, packets: Number(entry.packetsReceived) || 0, lost: Number(entry.packetsLost) || 0, frames: Number(entry.framesDecoded) || 0, at: Date.now() };
          jitterMs = (Number(entry.jitter) || 0) * 1000;
          width = Number(entry.frameWidth) || 0; height = Number(entry.frameHeight) || 0; codecId = String(entry.codecId ?? ""); decodeTime = Number(entry.totalDecodeTime) || 0;
        } else if (entry.type === "candidate-pair" && entry.state === "succeeded" && typeof entry.currentRoundTripTime === "number") rttMs = entry.currentRoundTripTime * 1000;
      });
      if (!counters) return;
      const current = counters as InboundVideoCounters;
      const sample = videoRxSample(this.videoCounters, current);
      this.videoCounters = current;
      this.videoRates = { kbps: sample.kbps, fps: sample.fps };
      const frames = current.frames - this.decodeTotals.frames;
      const decodeMs = frames > 0 ? Math.round(((decodeTime - this.decodeTotals.time) * 1000 / frames) * 10) / 10 : this.status.decodeMs;
      this.decodeTotals = { time: decodeTime, frames: current.frames };
      const mime = codecId ? String((report as any).get?.(codecId)?.mimeType ?? "") : "";
      this.set({ width, height, codec: mime ? mime.replace(/^video\//i, "") : this.status.codec, lossPct: Math.round(sample.loss * 1000) / 10, jitterMs: Math.round(jitterMs), decodeMs, fps: sample.fps, kbps: sample.kbps });
      this.dc.send(rxMessage(sample.loss, jitterMs, rttMs));
    } catch { /* estatística indisponível neste instante */ }
  }

  private async tick(): Promise<void> {
    const tickPeer = this.pc;
    const tickSession = this.sessionId;
    const now = Date.now();
    this.bytesWindow = this.bytesWindow.filter((entry) => now - entry.at <= 4000);
    this.frameTimes = this.frameTimes.filter((time) => now - time <= 4000);
    const video = this.status.encoder !== "jpeg";
    const kbps = video ? this.videoRates.kbps : Math.round((this.bytesWindow.reduce((sum, entry) => sum + entry.bytes, 0) * 8) / 1000 / 4);
    const fps = video ? this.videoRates.fps : Math.round((this.frameTimes.length / 4) * 10) / 10;
    let path: ConnectionPath = this.status.path, localType = this.status.localType, remoteType = this.status.remoteType, rtt = this.status.rttMs;
    if (this.pc) {
      try {
        const report = await this.pc.getStats();
        const byId = new Map<string, any>();
        report.forEach((entry) => byId.set(entry.id, entry));
        let pair: any = null;
        report.forEach((entry: any) => { if (entry.type === "transport" && entry.selectedCandidatePairId) pair = byId.get(entry.selectedCandidatePairId); });
        if (!pair) report.forEach((entry: any) => { if (entry.type === "candidate-pair" && entry.state === "succeeded" && (entry.nominated || entry.selected)) pair = entry; });
        if (pair) {
          localType = byId.get(pair.localCandidateId)?.candidateType ?? null; remoteType = byId.get(pair.remoteCandidateId)?.candidateType ?? null;
          path = localType === "relay" || remoteType === "relay" ? "relay" : localType ? "direct" : "unknown";
          if (typeof pair.currentRoundTripTime === "number") rtt = Math.round(pair.currentRoundTripTime * 1000);
        }
      } catch { /* estatística indisponível neste instante */ }
    }
    if (this.stopped || this.pc !== tickPeer || this.sessionId !== tickSession) return;
    this.set({ kbps, fps, path, localType, remoteType, rttMs: rtt });
    if (this.disconnectedAt && now - this.disconnectedAt > 10_000) { await this.recover("A conexão com o computador foi perdida."); return; }
    const sessionId = this.sessionId;
    if (!sessionId || this.stopped) return;
    try {
      const result = await reportLive(sessionId, { path, local_type: localType, remote_type: remoteType, rtt_ms: rtt, kbps, fps, ice_state: this.status.iceState?.toLowerCase(), width: this.status.width, height: this.status.height });
      if (this.stopped || this.sessionId !== sessionId) return;
      if (result.status !== "active" && result.status !== "requested") {
        await this.finish(endReason(result.reason)?.message
          ?? (result.status === "ended" || result.status === "expired" ? "A transmissão foi encerrada (política, horário, permissão ou limite de tempo)." : "A sessão não está mais disponível."));
        return;
      }
      // O servidor só confirma o que continua permitido; a liberação nunca aumenta por aqui sem o computador confirmar.
      if (this.mode === "support" && result.grants) {
        const g = this.status.grants;
        const next = { input: g.input && !!result.grants.input, clipboard: g.clipboard && !!result.grants.clipboard, files_send: g.files_send && !!result.grants.files_send, files_receive: g.files_receive && !!result.grants.files_receive };
        if (JSON.stringify(next) !== JSON.stringify(g)) this.set({ grants: next });
      }
    } catch { /* falha momentânea de rede: o próximo ciclo tenta de novo */ }
  }

  private send(text: string): boolean {
    if (this.dc?.readyState !== "open") return false;
    try { this.dc.send(text); return true; } catch { return false; }
  }

  setProfile(profile: ViewerProfile) { this.profile = profile; this.send(profileMessage(profile)); }
  tune(fps: number, width: number, profile: ViewerProfile) {
    this.profile = profile;
    this.send(this.status.legacy ? profileMessage(legacyProfile(profile)) : tuneMessage(fps, width, profile));
  }
  private clearMonitorSwitchTimer() {
    if (this.monitorSwitchTimer !== null) clearTimeout(this.monitorSwitchTimer);
    this.monitorSwitchTimer = null;
  }

  setMonitor(index: number): boolean {
    if (this.status.state !== "live" || this.status.pendingMonitor !== null ||
      !Number.isInteger(index) || index < 0 || index >= Math.min(8, this.status.monitors)) return false;
    if (index === this.status.monitor) return true;
    // Versões anteriores não confirmam a troca. Abre uma nova sessão autorizada
    // com o monitor solicitado. Suporte exige novo consentimento em cada sessão.
    if (!this.status.monitorSwitchAck || this.mode === "support") {
      void this.restartForMonitor(index);
      return true;
    }
    if (!this.send(monitorMessage(index))) return false;
    this.set({ pendingMonitor: index });
    this.monitorSwitchTimer = setTimeout(() => {
      this.monitorSwitchTimer = null;
      if (!this.stopped && this.status.pendingMonitor === index) void this.restartForMonitor(index);
    }, 6000);
    return true;
  }

  private async restartForMonitor(index: number) {
    const generation = ++this.monitorRestartGeneration;
    this.releaseInput();
    this.set({ state: "reconnecting", message: "Trocando de monitor…", pendingMonitor: index, grants: NO_GRANTS });
    await this.teardown("viewer_closed");
    if (generation !== this.monitorRestartGeneration) return;
    this.monitor = index;
    this.reconnects = 0;
    await this.start();
  }

  /** Mouse e teclado do suporte: só com sessão de suporte consentida e liberação vigente. */
  sendInput(message: string): boolean { return this.mode === "support" && this.status.grants.input && this.send(message); }
  releaseInput() { if (this.mode === "support") this.send(releaseMessage()); }
  /** Envio explícito do texto que o operador escolheu; nada da área de transferência é lido sozinho. */
  sendClipboard(text: string): boolean {
    return this.mode === "support" && this.status.grants.clipboard && text.length > 0 && text.length <= MAX_CLIPBOARD_CHARS && this.send(clipboardSetMessage(text));
  }
  requestClipboard(): boolean { return this.mode === "support" && this.status.grants.clipboard && this.send(clipboardGetMessage()); }

  sendFile(file: File): string | null {
    if (this.mode !== "support" || !this.status.grants.files_send) return remoteErrorText("not_allowed");
    if (this.upload) return "Aguarde o envio atual terminar.";
    if (file.size > MAX_FILE_BYTES) return remoteErrorText("too_large");
    const transfer: FileTransfer = { id: this.nextTransfer++, name: file.name, direction: "send", size: file.size, done: 0, state: "waiting" };
    this.upload = { transfer, file };
    this.handlers.onTransfer?.(transfer);
    this.send(fileMessage("offer", transfer.id, { name: file.name.slice(0, 200), size: file.size }));
    return null;
  }

  /** Pede um arquivo: quem escolhe (ou recusa) é a pessoa no computador. */
  requestFile(): string | null {
    if (this.mode !== "support" || !this.status.grants.files_receive) return remoteErrorText("not_allowed");
    if (this.download) return "Aguarde o pedido atual terminar.";
    const transfer: FileTransfer = { id: this.nextTransfer++, name: "Aguardando a escolha no computador", direction: "receive", size: 0, done: 0, state: "waiting" };
    this.download = { transfer, parts: [] };
    this.handlers.onTransfer?.(transfer);
    this.send(fileMessage("request", transfer.id));
    return null;
  }

  private recoverFrom(failure: LiveFailure) { return this.recover(failure.message, false, failure.code); }

  private async recover(reason: string, noRetry = false, code?: string): Promise<void> {
    if (this.stopped) return;
    // O consentimento vale por sessão: suporte não reconecta sozinho, para não pedir autorização sem o operador querer.
    if (noRetry || this.mode === "support" || this.reconnects >= MAX_RECONNECTS) {
      await this.fail(reason + (this.status.turn && !this.status.turn.configured && this.status.path !== "direct" ? " TURN não está configurado: redes diferentes podem não conseguir se conectar." : ""), code);
      return;
    }
    this.reconnects++;
    this.monitor = this.status.pendingMonitor ?? this.monitor;
    this.retryReason = reason;
    this.set({ state: "reconnecting", message: this.reconnectingMessage() });
    const generation = this.monitorRestartGeneration;
    await this.teardown(code ?? "reconnect");
    // Fechar a janela durante a reconexão não pode reabrir uma sessão que ninguém está vendo.
    if (generation !== this.monitorRestartGeneration) return;
    this.stopped = false;
    await this.start();
  }

  private async fail(message: string, code = "failed"): Promise<void> { this.monitorRestartGeneration++; await this.teardown(code); this.set({ state: "failed", message, grants: NO_GRANTS }); }
  private async finish(message: string): Promise<void> { this.monitorRestartGeneration++; await this.teardown("ended"); this.set({ state: "ended", message, grants: NO_GRANTS }); }

  async stop(): Promise<void> {
    this.monitorRestartGeneration++;
    this.set({ state: "ending", message: "Encerrando…", grants: NO_GRANTS });
    await this.teardown("viewer_closed");
    this.set({ state: "ended", message: null });
  }

  private async teardown(reason: string): Promise<void> {
    this.stopped = true; this.offeredAt = 0;
    this.clearMonitorSwitchTimer();
    const session = this.sessionId; this.sessionId = null;
    for (const timer of this.timers.splice(0)) { clearInterval(timer); clearTimeout(timer as unknown as number); }
    this.releaseInput();
    // O banco é avisado primeiro, para o motivo real ficar na auditoria antes de o computador responder ao "bye".
    const ended = session ? endLive(session, reason).catch(() => undefined) : null;
    this.endTransfer("upload", { state: "error", message: remoteErrorText("session_ended") });
    this.endTransfer("download", { state: "error", message: remoteErrorText("session_ended") });
    try { if (this.dc?.readyState === "open") this.dc.send(byeMessage()); } catch { /* canal já fechado */ }
    try { this.dc?.close(); this.pc?.close(); } catch { /* ignora */ }
    this.dc = null; this.pc = null; this.decoding = false; this.offered = false; this.pendingCandidates = []; this.assembler = new FrameAssembler(); this.channelOpenedAt = 0;
    this.videoCounters = null; this.videoRates = { kbps: 0, fps: 0 }; this.decodeTotals = { time: 0, frames: 0 }; this.handlers.onStream?.(null);
    const channel = this.channel; this.channel = null;
    if (channel) { try { await channel.send({ type: "broadcast", event: "bye", payload: {} }); } catch { /* ignora */ } void supabase.removeChannel(channel); }
    await ended;
  }
}
