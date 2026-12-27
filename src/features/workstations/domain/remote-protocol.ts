/**
 * Comandos do suporte remoto enviados pelo visualizador e blocos de arquivo, no formato que o agente (C#) valida.
 * Nada daqui captura o teclado do computador assistido: só traduz o que o operador faz sobre a imagem, durante uma sessão autorizada.
 */
export const FILE_CHUNK_SIZE = 12_000;
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export type PointerKind = "mm" | "md" | "mu" | "wh";
export type KeyKind = "kd" | "ku";

const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;

/** Área que a imagem realmente ocupa dentro do elemento quando exibida com "contain" (sem distorcer). */
export function contentRect(element: { width: number; height: number }, video: { width: number; height: number }) {
  if (element.width <= 0 || element.height <= 0 || video.width <= 0 || video.height <= 0) return null;
  const scale = Math.min(element.width / video.width, element.height / video.height);
  const width = video.width * scale, height = video.height * scale;
  return { left: (element.width - width) / 2, top: (element.height - height) / 2, width, height };
}

/** Posição do ponteiro (relativa ao elemento) em fração 0–1 da tela exibida; null quando está nas faixas pretas (salvo durante um arraste). */
export function normalizedPoint(offsetX: number, offsetY: number, element: { width: number; height: number }, video: { width: number; height: number }, clamp = false) {
  const rect = contentRect(element, video);
  if (!rect) return null;
  const x = (offsetX - rect.left) / rect.width, y = (offsetY - rect.top) / rect.height;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return { x: round(x), y: round(y) };
}

export const modifierBits = (event: { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }) =>
  (event.ctrlKey ? 1 : 0) | (event.altKey ? 2 : 0) | (event.shiftKey ? 4 : 0) | (event.metaKey ? 8 : 0);

export const pointerMessage = (kind: PointerKind, point: { x: number; y: number }, extra: { button?: number; dx?: number; dy?: number } = {}) =>
  JSON.stringify({ t: "in", k: kind, x: point.x, y: point.y, ...(extra.button !== undefined ? { b: extra.button } : {}), ...(extra.dx ? { dx: Math.round(extra.dx) } : {}), ...(extra.dy ? { dy: Math.round(extra.dy) } : {}) });

export const keyMessage = (kind: KeyKind, event: { code: string; key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }) =>
  JSON.stringify({ t: "in", k: kind, c: event.code.slice(0, 32), key: event.key.slice(0, 32), m: modifierBits(event) });

/** Solta tudo o que estiver pressionado no computador (perda de foco, fim do controle). */
export const releaseMessage = () => JSON.stringify({ t: "in", k: "rel" });

export const clipboardSetMessage = (text: string) => JSON.stringify({ t: "clip", op: "set", text });
export const clipboardGetMessage = () => JSON.stringify({ t: "clip", op: "get" });
export const fileMessage = (op: "offer" | "end" | "cancel" | "request", id: number, extra: { name?: string; size?: number } = {}) =>
  JSON.stringify({ t: "file", op, id, ...extra });

/** Bloco binário de arquivo: "UF" | id u32 (ordem de rede) | dados. */
export function packFileChunk(id: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(6 + data.length);
  out[0] = 0x55; out[1] = 0x46;
  new DataView(out.buffer).setUint32(2, id);
  out.set(data, 6);
  return out;
}

export function parseFileChunk(message: ArrayBuffer): { id: number; data: Uint8Array } | null {
  const bytes = new Uint8Array(message);
  if (bytes.length <= 6 || bytes[0] !== 0x55 || bytes[1] !== 0x46) return null;
  return { id: new DataView(message).getUint32(2), data: bytes.subarray(6) };
}

export const REMOTE_ERRORS: Record<string, string> = {
  not_allowed: "Ação não permitida nesta sessão.",
  too_large: "Arquivo maior que o limite de 100 MB.",
  busy: "Já existe um pedido de arquivo em andamento no computador.",
  declined: "A pessoa no computador não escolheu nenhum arquivo.",
  read_failed: "Não foi possível ler o arquivo no computador.",
  permission_lost: "A permissão foi retirada durante a transferência.",
  size_mismatch: "A transferência chegou incompleta e foi descartada.",
  cancelled: "Transferência cancelada.",
  session_ended: "A sessão terminou antes do fim da transferência.",
  action_failed: "O computador não conseguiu concluir a ação.",
};
export const remoteErrorText = (code: string | undefined) => REMOTE_ERRORS[code ?? ""] ?? "O computador recusou a ação.";
