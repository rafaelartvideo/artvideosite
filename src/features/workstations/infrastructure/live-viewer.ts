import { supabase } from "@/lib/supabase";
import { FrameAssembler, ackMessage, byeMessage, monitorMessage, parseDeviceMessage, profileMessage, rxMessage, videoRxSample, type InboundVideoCounters } from "../domain/frame-protocol";
import type { ConnectionPath } from "../domain/screens-format";
import { endLive, getIceConfig, reportLive, requestLive, type IceConfig } from "./screens.gateway";

export type ViewerState = "idle" | "requesting" | "waiting_device" | "connecting" | "live" | "reconnecting" | "failed" | "ended";
export type ViewerProfile = "thumb" | "normal" | "full";
export type ViewerStatus = {
  state: ViewerState; message: string | null; path: ConnectionPath; localType: string | null; remoteType: string | null;
  rttMs: number | null; fps: number; kbps: number; width: number; monitors: number; monitor: number; notice: string | null;
  turn: IceConfig["turn"] | null; iceState: string | null; encoder: string;
};
export const initialStatus: ViewerStatus = { state: "idle", message: null, path: "unknown", localType: null, remoteType: null, rttMs: null, fps: 0, kbps: 0, width: 0, monitors: 1, monitor: 0, notice: null, turn: null, iceState: null, encoder: "jpeg" };

type Handlers = { onStatus(status: ViewerStatus): void; onFrame(bitmap: ImageBitmap): void; onStream?(stream: MediaStream | null): void };
const MAX_RECONNECTS = 2;

/**
 * Visualizador de tela no navegador. O vídeo trafega só por WebRTC, direto ou via TURN: como trilha de vídeo VP8 quando o navegador e o
 * computador negociam o codec (caminho preferido) ou, como alternativa, em quadros JPEG pelo canal de dados; o Realtime do
 * Supabase leva apenas a sinalização (oferta, resposta, candidatos ICE). Cada sessão é autorizada e auditada no banco, expira sozinha
 * e é encerrada quando a autorização acaba (o relatório periódico devolve o estado real da sessão).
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

  constructor(private readonly workstationId: string, private monitor: number, private profile: ViewerProfile, private readonly handlers: Handlers) {}

  get current() { return this.status; }
  private set(patch: Partial<ViewerStatus>) { this.status = { ...this.status, ...patch }; this.handlers.onStatus(this.status); }

  async start(): Promise<void> {
    this.stopped = false;
    this.set({ ...initialStatus, state: this.reconnects > 0 ? "reconnecting" : "requesting", monitor: this.monitor, message: this.reconnects > 0 ? "Reconectando…" : "Solicitando a transmissão…" });
    try {
      const request = await requestLive(this.workstationId, this.monitor, this.profile);
      if (this.stopped) { void endLive(request.session, "viewer_closed").catch(() => undefined); return; }
      this.sessionId = request.session;
      this.ice = await getIceConfig({ sessionId: request.session });
      if (this.stopped) return;
      this.set({ turn: this.ice.turn, state: "waiting_device", message: "Aguardando o computador responder…" });
      await this.openChannel(request.topic);
      this.timers.push(setInterval(() => void this.tick(), 4000));
      this.timers.push(setInterval(() => void this.sendVideoReport(), 2000));
      this.timers.push(setTimeout(() => { if (this.status.state === "waiting_device") void this.fail("O computador não respondeu. Confira se está ligado, online e com o agente em execução."); }, 45_000) as unknown as ReturnType<typeof setInterval>);
    } catch (error) {
      await this.fail(error instanceof Error ? error.message : "Não foi possível iniciar a transmissão.");
    }
  }

  private async openChannel(topic: string): Promise<void> {
    const channel = supabase.channel(topic, { config: { private: true, broadcast: { self: false, ack: false } } });
    this.channel = channel;
    channel.on("broadcast", { event: "device_ready" }, () => { if (!this.offered) void this.createOffer(); });
    channel.on("broadcast", { event: "answer" }, ({ payload }) => void this.onAnswer(String(payload?.sdp ?? "")));
    channel.on("broadcast", { event: "ice" }, ({ payload }) => void this.onRemoteCandidate(payload));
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
    this.set({ state: "connecting", message: "Estabelecendo a conexão…" });
    const pc = new RTCPeerConnection({ iceServers: this.ice.iceServers, iceTransportPolicy: this.ice.icePolicy === "relay" ? "relay" : "all" });
    this.pc = pc;
    pc.onicecandidate = (event) => {
      if (event.candidate) void this.channel?.send({ type: "broadcast", event: "ice", payload: { candidate: event.candidate.candidate, sdpMid: event.candidate.sdpMid, sdpMLineIndex: event.candidate.sdpMLineIndex } });
    };
    pc.oniceconnectionstatechange = () => this.set({ iceState: pc.iceConnectionState });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") void this.recover("A conexão falhou.");
      else if (pc.connectionState === "disconnected") this.disconnectedAt = Date.now();
      else if (pc.connectionState === "connected") this.disconnectedAt = null;
    };
    // Pede vídeo VP8 (só recepção). Sem suporte a VP8 no navegador, a negociação não inclui vídeo e o computador usa o canal de dados.
    try {
      const vp8 = (RTCRtpReceiver.getCapabilities?.("video")?.codecs ?? []).filter((codec) => codec.mimeType.toLowerCase() === "video/vp8");
      if (vp8.length > 0) {
        const transceiver = pc.addTransceiver("video", { direction: "recvonly" });
        transceiver.setCodecPreferences?.(vp8);
      }
    } catch { /* navegador sem suporte: segue com o canal de dados */ }
    pc.ontrack = (event) => { this.handlers.onStream?.(event.streams[0] ?? new MediaStream([event.track])); };
    const dc = pc.createDataChannel("uw", { ordered: true });
    dc.binaryType = "arraybuffer";
    this.dc = dc;
    dc.onopen = () => { this.set({ state: "live", message: null }); this.reconnects = 0; void this.dc?.send(profileMessage(this.profile)); };
    dc.onclose = () => { if (!this.stopped && this.status.state === "live") void this.recover("O computador encerrou a transmissão."); };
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

  private onMessage(data: unknown): void {
    if (typeof data === "string") {
      const message = parseDeviceMessage(data);
      if (message?.t === "hello") this.set({ monitors: message.monitors, monitor: message.monitor, notice: message.notice, encoder: message.encoder });
      else if (message?.t === "stats") this.set({ width: message.w || this.status.width });
      else if (message?.t === "bye") void this.recover("O computador encerrou a transmissão.", true);
      return;
    }
    if (!(data instanceof ArrayBuffer)) return;
    this.bytesWindow.push({ at: Date.now(), bytes: data.byteLength });
    const frame = this.assembler.add(data);
    if (!frame) return;
    // Confirma para o computador controlar a taxa: no máximo um quadro sendo decodificado por vez (o resto é descartado).
    void this.dc?.send(ackMessage(frame.frameId));
    if (this.decoding) return;
    this.decoding = true;
    createImageBitmap(new Blob([frame.jpeg.buffer.slice(frame.jpeg.byteOffset, frame.jpeg.byteOffset + frame.jpeg.byteLength) as ArrayBuffer], { type: "image/jpeg" }))
      .then((bitmap) => { this.frameTimes.push(Date.now()); this.handlers.onFrame(bitmap); })
      .catch(() => undefined)
      .finally(() => { this.decoding = false; });
  }

  /** A cada 2 s lê a trilha de vídeo recebida e informa perda, jitter e RTT ao computador, que ajusta bitrate, resolução e quadros. */
  private async sendVideoReport(): Promise<void> {
    if (!this.pc || this.dc?.readyState !== "open" || this.status.encoder === "jpeg") return;
    try {
      const report = await this.pc.getStats();
      let counters: InboundVideoCounters | null = null, jitterMs = 0, rttMs = 0;
      report.forEach((entry: any) => {
        if (entry.type === "inbound-rtp" && (entry.kind === "video" || entry.mediaType === "video")) {
          counters = { bytes: Number(entry.bytesReceived) || 0, packets: Number(entry.packetsReceived) || 0, lost: Number(entry.packetsLost) || 0, frames: Number(entry.framesDecoded) || 0, at: Date.now() };
          jitterMs = (Number(entry.jitter) || 0) * 1000;
        } else if (entry.type === "candidate-pair" && entry.state === "succeeded" && typeof entry.currentRoundTripTime === "number") rttMs = entry.currentRoundTripTime * 1000;
      });
      if (!counters) return;
      const sample = videoRxSample(this.videoCounters, counters);
      this.videoCounters = counters;
      this.videoRates = { kbps: sample.kbps, fps: sample.fps };
      this.dc.send(rxMessage(sample.loss, jitterMs, rttMs));
    } catch { /* estatística indisponível neste instante */ }
  }

  private async tick(): Promise<void> {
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
    this.set({ kbps, fps, path, localType, remoteType, rttMs: rtt });
    if (this.disconnectedAt && now - this.disconnectedAt > 10_000) { await this.recover("A conexão com o computador foi perdida."); return; }
    if (!this.sessionId) return;
    try {
      const result = await reportLive(this.sessionId, { path, local_type: localType, remote_type: remoteType, rtt_ms: rtt, kbps, fps, ice_state: this.status.iceState?.toLowerCase(), width: this.status.width });
      if (result.status !== "active" && result.status !== "requested") await this.finish(result.status === "ended" || result.status === "expired" ? "A transmissão foi encerrada (política, horário, permissão ou limite de tempo)." : "A sessão não está mais disponível.");
    } catch { /* falha momentânea de rede: o próximo ciclo tenta de novo */ }
  }

  setProfile(profile: ViewerProfile) { this.profile = profile; if (this.dc?.readyState === "open") this.dc.send(profileMessage(profile)); }
  setMonitor(index: number) { this.monitor = index; this.set({ monitor: index }); if (this.dc?.readyState === "open") this.dc.send(monitorMessage(index)); }

  private async recover(reason: string, noRetry = false): Promise<void> {
    if (this.stopped) return;
    if (noRetry || this.reconnects >= MAX_RECONNECTS) { await this.fail(reason + (this.status.turn && !this.status.turn.configured && this.status.path !== "direct" ? " TURN não está configurado: redes diferentes podem não conseguir se conectar." : "")); return; }
    this.reconnects++;
    await this.teardown("reconnect");
    this.stopped = false;
    await this.start();
  }

  private async fail(message: string): Promise<void> { await this.teardown("failed"); this.set({ state: "failed", message }); }
  private async finish(message: string): Promise<void> { await this.teardown("ended"); this.set({ state: "ended", message }); }

  async stop(): Promise<void> { await this.teardown("viewer_closed"); this.set({ state: "ended", message: null }); }

  private async teardown(reason: string): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers.splice(0)) { clearInterval(timer); clearTimeout(timer as unknown as number); }
    try { if (this.dc?.readyState === "open") this.dc.send(byeMessage()); } catch { /* canal já fechado */ }
    try { this.dc?.close(); this.pc?.close(); } catch { /* ignora */ }
    this.dc = null; this.pc = null; this.offered = false; this.pendingCandidates = []; this.assembler = new FrameAssembler();
    this.videoCounters = null; this.videoRates = { kbps: 0, fps: 0 }; this.handlers.onStream?.(null);
    const channel = this.channel; this.channel = null;
    if (channel) { try { await channel.send({ type: "broadcast", event: "bye", payload: {} }); } catch { /* ignora */ } void supabase.removeChannel(channel); }
    const session = this.sessionId; this.sessionId = null;
    if (session) await endLive(session, reason).catch(() => undefined);
  }
}
