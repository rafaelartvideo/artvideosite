/**
 * Quadros de tela recebidos pelo canal de dados do WebRTC. Mesmo formato do agente (C#), testado com os mesmos vetores:
 * cabeçalho de 16 bytes em ordem de rede — "UW" | versão=1 | tipo=1 (JPEG) | idDoQuadro u32 | índice u16 | total u16 | largura u16 | altura u16.
 */
export const FRAME_HEADER_SIZE = 16;
export const FRAME_MAX_CHUNKS = 200;
export const FRAME_MAX_BYTES = 3_000_000;

export type FrameChunk = { frameId: number; index: number; count: number; width: number; height: number; payload: Uint8Array };
export type AssembledFrame = { frameId: number; width: number; height: number; jpeg: Uint8Array };

export function parseChunk(message: ArrayBuffer | Uint8Array): FrameChunk | null {
  const bytes = message instanceof Uint8Array ? message : new Uint8Array(message);
  if (bytes.length <= FRAME_HEADER_SIZE || bytes[0] !== 0x55 || bytes[1] !== 0x57 || bytes[2] !== 1 || bytes[3] !== 1) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const index = view.getUint16(8), count = view.getUint16(10);
  if (count === 0 || count > FRAME_MAX_CHUNKS || index >= count) return null;
  return { frameId: view.getUint32(4), index, count, width: view.getUint16(12), height: view.getUint16(14), payload: bytes.subarray(FRAME_HEADER_SIZE) };
}

/** Constrói um bloco (usado nos testes e nos vetores compartilhados com o agente). */
export function buildChunk(frameId: number, index: number, count: number, width: number, height: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(FRAME_HEADER_SIZE + payload.length);
  const view = new DataView(out.buffer);
  out[0] = 0x55; out[1] = 0x57; out[2] = 1; out[3] = 1;
  view.setUint32(4, frameId); view.setUint16(8, index); view.setUint16(10, count); view.setUint16(12, width); view.setUint16(14, height);
  out.set(payload, FRAME_HEADER_SIZE);
  return out;
}

/** Remonta quadros; mantém no máximo um quadro incompleto (um quadro novo descarta o incompleto) e ignora quadros atrasados. */
export class FrameAssembler {
  private currentId = 0;
  private parts: (Uint8Array | undefined)[] | null = null;
  private received = 0;
  private width = 0;
  private height = 0;

  add(message: ArrayBuffer | Uint8Array): AssembledFrame | null {
    const chunk = parseChunk(message);
    if (!chunk) return null;
    if (this.parts === null || chunk.frameId !== this.currentId) {
      if (this.parts !== null && ((chunk.frameId - this.currentId) >>> 0) > 0x7fffffff) return null; // atrasado
      this.currentId = chunk.frameId; this.parts = new Array(chunk.count); this.received = 0; this.width = chunk.width; this.height = chunk.height;
    }
    if (chunk.count !== this.parts.length || this.parts[chunk.index]) return null;
    this.parts[chunk.index] = chunk.payload.slice();
    this.received++;
    if (this.received < this.parts.length) return null;
    const total = this.parts.reduce((sum, part) => sum + (part?.length ?? 0), 0);
    const parts = this.parts; this.parts = null;
    if (total > FRAME_MAX_BYTES) return null;
    const jpeg = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) { jpeg.set(part!, offset); offset += part!.length; }
    return { frameId: this.currentId, width: this.width, height: this.height, jpeg };
  }
}

/** Mensagens de controle (JSON) trocadas ao lado dos quadros. */
export type DeviceMessage =
  | { t: "hello"; monitors: number; monitor: number; notice: string; encoder: string }
  | { t: "stats"; rtt: number; kbps: number; fps: number; w: number; path: string; cpu: number }
  | { t: "bye"; reason: string };

export function parseDeviceMessage(text: string): DeviceMessage | null {
  if (text.length > 2048) return null;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (value.t === "hello") return { t: "hello", monitors: Number(value.monitors) || 1, monitor: Number(value.monitor) || 0, notice: String(value.notice ?? "").slice(0, 300), encoder: String(value.encoder ?? "jpeg").slice(0, 30) };
    if (value.t === "stats") return { t: "stats", rtt: Number(value.rtt) || 0, kbps: Number(value.kbps) || 0, fps: Number(value.fps) || 0, w: Number(value.w) || 0, path: ["direct", "relay"].includes(String(value.path)) ? String(value.path) : "unknown", cpu: Number(value.cpu) || 0 };
    if (value.t === "bye") return { t: "bye", reason: String(value.reason ?? "").slice(0, 60) };
  } catch { /* mensagem fora do formato */ }
  return null;
}

export const ackMessage = (frameId: number) => JSON.stringify({ t: "ack", id: frameId });
export const profileMessage = (profile: "thumb" | "normal" | "full") => JSON.stringify({ t: "profile", p: profile });
export const monitorMessage = (index: number) => JSON.stringify({ t: "monitor", i: index });
export const byeMessage = () => JSON.stringify({ t: "bye" });

/** Contadores acumulados da trilha de vídeo recebida (RTCInboundRtpStreamStats). */
export type InboundVideoCounters = { bytes: number; packets: number; lost: number; frames: number; at: number };
export type VideoRxSample = { loss: number; kbps: number; fps: number };

/** Perda, taxa de bits e quadros por segundo no intervalo entre duas leituras (nunca negativos nem acima do possível). */
export function videoRxSample(previous: InboundVideoCounters | null, current: InboundVideoCounters): VideoRxSample {
  if (!previous || current.at <= previous.at) return { loss: 0, kbps: 0, fps: 0 };
  const seconds = (current.at - previous.at) / 1000;
  const packets = Math.max(0, current.packets - previous.packets);
  const lost = Math.max(0, current.lost - previous.lost);
  const loss = packets + lost > 0 ? Math.min(1, lost / (packets + lost)) : 0;
  return {
    loss: Math.round(loss * 1000) / 1000,
    kbps: Math.round((Math.max(0, current.bytes - previous.bytes) * 8) / 1000 / seconds),
    fps: Math.round((Math.max(0, current.frames - previous.frames) / seconds) * 10) / 10,
  };
}

/** O navegador informa o que realmente chegou para o computador ajustar a taxa de bits (perda em fração 0–1, jitter e RTT em ms). */
export const rxMessage = (loss: number, jitterMs: number, rttMs: number) =>
  JSON.stringify({ t: "rx", loss: Math.min(1, Math.max(0, loss)), jitter: Math.min(10_000, Math.max(0, Math.round(jitterMs))), rtt: Math.min(60_000, Math.max(0, Math.round(rttMs))) });
