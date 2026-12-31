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
export type DeviceDisplay = { i: number; name: string; w: number; h: number; primary: boolean; dpi: number; hz: number };
export type DeviceGrants = { input: boolean; clipboard: boolean; files_send: boolean; files_receive: boolean };
export type DeviceStats = {
  t: "stats"; rtt: number; kbps: number; fps: number; w: number; path: string; cpu: number;
  h?: number; ram?: number; targetFps?: number; targetKbps?: number; codec?: string; encoder?: string; hardware?: boolean; captureMs?: number; encodeMs?: number; dropped?: number; level?: number;
  capture?: "wgc" | "dxgi" | "gdi"; border?: boolean;
  captureRequested?: "auto" | "wgc" | "dxgi" | "gdi"; captureNote?: string;
};
export type DeviceMessage =
  | { t: "hello"; monitors: number; monitor: number; notice: string; encoder: string; monitorSwitchAck?: boolean; mode?: "view" | "support"; grants?: DeviceGrants; displays?: DeviceDisplay[] }
  | DeviceStats
  | { t: "bye"; reason: string }
  | { t: "consent"; state: "waiting" | "granted" | "denied" }
  | { t: "grants"; grants: DeviceGrants }
  | { t: "clip"; text: string }
  | { t: "error"; code: string }
  | { t: "file"; op: "accept" | "done" | "offer" | "end" | "error"; id: number; name?: string; size?: number; reason?: string };

export const MAX_CLIPBOARD_CHARS = 60_000;
const grantsOf = (value: unknown): DeviceGrants => {
  const g = (value ?? {}) as Record<string, unknown>;
  return { input: g.input === true, clipboard: g.clipboard === true, files_send: g.files_send === true, files_receive: g.files_receive === true };
};

export function parseDeviceMessage(text: string): DeviceMessage | null {
  // Só o texto da área de transferência pode ser grande; o resto continua curto.
  if (text.length > (text.startsWith('{"t":"clip"') ? MAX_CLIPBOARD_CHARS * 6 + 100 : 4096)) return null;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const short = (v: unknown, max: number) => String(v ?? "").slice(0, max);
    const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    if (value.t === "hello") return {
      t: "hello", monitors: Number(value.monitors) || 1, monitor: Number(value.monitor) || 0, notice: short(value.notice, 300), encoder: short(value.encoder ?? "jpeg", 30),
      ...(value.monitor_switch_ack === true ? { monitorSwitchAck: true } : {}),
      ...(value.mode !== undefined ? { mode: value.mode === "support" ? "support" as const : "view" as const, grants: grantsOf(value.grants) } : {}),
      ...(Array.isArray(value.displays) ? { displays: value.displays.slice(0, 8).map((d: any) => ({
        i: number(d?.i), name: short(d?.name, 80), w: number(d?.w), h: number(d?.h), primary: d?.primary === true, dpi: number(d?.dpi), hz: number(d?.hz),
      })) } : {}),
    };
    if (value.t === "stats") return {
      t: "stats", rtt: Number(value.rtt) || 0, kbps: Number(value.kbps) || 0, fps: Number(value.fps) || 0, w: Number(value.w) || 0, path: ["direct", "relay"].includes(String(value.path)) ? String(value.path) : "unknown", cpu: Number(value.cpu) || 0,
      ...(["wgc", "dxgi", "gdi"].includes(String(value.capture)) ? { capture: value.capture as "wgc" | "dxgi" | "gdi", ...(typeof value.border === "boolean" ? { border: value.border } : {}) } : {}),
      ...(["auto", "wgc", "dxgi", "gdi"].includes(String(value.capture_requested)) ? { captureRequested: value.capture_requested as "auto" | "wgc" | "dxgi" | "gdi" } : {}),
      ...(typeof value.capture_note === "string" && value.capture_note ? { captureNote: short(value.capture_note, 160) } : {}),
      ...(value.encoder !== undefined ? {
        h: number(value.h), ram: number(value.ram), targetFps: number(value.target_fps), targetKbps: number(value.target_kbps), codec: short(value.codec, 10), encoder: short(value.encoder, 30),
        hardware: value.hw === true, captureMs: number(value.capture_ms), encodeMs: number(value.encode_ms), dropped: number(value.dropped), level: number(value.level),
      } : {}),
    };
    if (value.t === "bye") return { t: "bye", reason: short(value.reason, 60) };
    if (value.t === "consent" && ["waiting", "granted", "denied"].includes(String(value.state))) return { t: "consent", state: value.state as "waiting" | "granted" | "denied" };
    if (value.t === "grants") return { t: "grants", grants: grantsOf(value.grants) };
    if (value.t === "clip" && value.op === "text" && typeof value.text === "string") return { t: "clip", text: value.text.slice(0, MAX_CLIPBOARD_CHARS) };
    if (value.t === "error") return { t: "error", code: short(value.code, 40) };
    if (value.t === "file" && ["accept", "done", "offer", "end", "error"].includes(String(value.op))) return {
      t: "file", op: value.op as "accept", id: number(value.id),
      ...(value.name !== undefined ? { name: short(value.name, 200) } : {}),
      ...(value.size !== undefined ? { size: number(value.size) } : {}),
      ...(value.reason !== undefined ? { reason: short(value.reason, 40) } : {}),
    };
  } catch { /* mensagem fora do formato */ }
  return null;
}

export const ackMessage = (frameId: number) => JSON.stringify({ t: "ack", id: frameId });
export type QualityProfile = "thumb" | "normal" | "full" | "auto" | "economy" | "high" | "max";
export const profileMessage = (profile: QualityProfile) => JSON.stringify({ t: "profile", p: profile });
/**
 * Agentes anteriores à transmissão nova (o "hello" deles não traz "mode") só entendem os perfis thumb, normal e full:
 * ajustes de resolução e quadros são ignorados por eles, e Alta/Máxima qualidade precisam ir como "full".
 */
export const legacyProfile = (profile: string): "normal" | "full" => (["high", "max", "full"].includes(profile) ? "full" : "normal");
/** Ajuste durante a sessão: 0 significa "o que a empresa definir". O computador nunca passa dos limites da política. */
export const tuneMessage = (fps: number, width: number, quality: QualityProfile) => JSON.stringify({ t: "tune", fps, w: width, q: quality });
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
