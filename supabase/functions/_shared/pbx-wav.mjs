// Validação técnica dos áudios do catálogo, no formato que o Asterisk reproduz sem conversão:
// WAV PCM 16 bits, mono, 8 kHz. Módulo puro (usado pela Edge Function e pelos testes).
export const PBX_WAV_RATE = 8000;
export const PBX_MAX_NOTICE_SECONDS = 60;
export const PBX_MAX_MUSIC_SECONDS = 180;
export const PBX_MAX_WAV_BYTES = 44 + PBX_MAX_MUSIC_SECONDS * PBX_WAV_RATE * 2;

/** @param {Uint8Array} raw @param {number} maxSeconds @returns {{durationSeconds:number,sizeBytes:number}} */
export function inspectPbxWav(raw, maxSeconds = PBX_MAX_NOTICE_SECONDS) {
  const fail = (message) => { throw new Error(message); };
  if (!(raw instanceof Uint8Array) || raw.length < 46 || raw.length > PBX_MAX_WAV_BYTES) fail("Tamanho do áudio inválido.");
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const tag = (offset) => String.fromCharCode(...raw.subarray(offset, offset + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE" || view.getUint32(4, true) !== raw.length - 8) fail("O arquivo não é um WAV íntegro.");
  let offset = 12, format = null, data = null;
  while (offset + 8 <= raw.length) {
    const id = tag(offset), size = view.getUint32(offset + 4, true), start = offset + 8;
    if (start + size > raw.length) fail("O arquivo está incompleto.");
    if ((id === "fmt " && format) || (id === "data" && data)) fail("O arquivo não é um WAV íntegro.");
    if (id === "fmt " && size >= 16) format = {
      codec: view.getUint16(start, true), channels: view.getUint16(start + 2, true),
      rate: view.getUint32(start + 4, true), bits: view.getUint16(start + 14, true),
    };
    else if (id === "data") data = { start, size };
    offset = start + size + (size % 2);
  }
  if (!format || format.codec !== 1 || format.channels !== 1 || format.rate !== PBX_WAV_RATE || format.bits !== 16) {
    fail("Use WAV PCM de 16 bits, mono, 8 kHz.");
  }
  if (!data || data.size < 2 || data.size % 2) fail("O áudio está vazio ou incompleto.");
  const durationSeconds = data.size / (PBX_WAV_RATE * 2);
  if (durationSeconds > maxSeconds) fail(`O áudio deve ter no máximo ${maxSeconds} segundos.`);
  let audible = false;
  for (let index = data.start; index < data.start + data.size; index += 2) {
    if (Math.abs(view.getInt16(index, true)) > 64) { audible = true; break; }
  }
  if (!audible) fail("O áudio está em silêncio.");
  return { durationSeconds, sizeBytes: raw.length };
}
