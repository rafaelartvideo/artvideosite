// Identifica o formato real de um arquivo pelos primeiros bytes (magic bytes).
// Nunca confie só no MIME ou na extensão informados pelo cliente.
// Cópias idênticas: src/shared/domain/file-signature.mjs e blocos BEGIN/END nas Edge Functions
// (scripts/quality/file-signature-sync.test.mjs confere que continuam iguais).
// BEGIN file-signature
export const FILE_SIGNATURE_HEADER_BYTES = 1024;

const ascii = (bytes, start, end) => String.fromCharCode(...bytes.subarray(start, end));
const startsWith = (bytes, signature) => signature.every((value, index) => bytes[index] === value);

// "%PDF-" precisa estar no início do arquivo (aceita só BOM UTF-8 e espaços antes).
function startsWithPdf(bytes) {
  let offset = 0;
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) offset = 3;
  while (offset < 16 && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[offset])) offset += 1;
  return ascii(bytes, offset, offset + 5) === "%PDF-";
}

/** @param {Uint8Array} bytes primeiros bytes do arquivo (até FILE_SIGNATURE_HEADER_BYTES). */
export function sniffFileType(bytes) {
  if (!bytes || bytes.length < 4) return null;
  if (startsWith(bytes, [0x4d, 0x5a]) || startsWith(bytes, [0x7f, 0x45, 0x4c, 0x46])
    || startsWith(bytes, [0xcf, 0xfa, 0xed, 0xfe]) || startsWith(bytes, [0xca, 0xfe, 0xba, 0xbe])) return { mime: "application/x-executable", kind: "executable" };
  if (startsWithPdf(bytes)) return { mime: "application/pdf", kind: "pdf" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", kind: "image" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", kind: "image" };
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") return { mime: "image/webp", kind: "image" };
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp") {
    const brand = ascii(bytes, 8, 12);
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1", "avif"].includes(brand)) return { mime: "image/heic", kind: "image" };
    return brand === "qt  " ? { mime: "video/quicktime", kind: "video" } : { mime: "video/mp4", kind: "video" };
  }
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: "video/webm", kind: "video" };
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return { mime: "application/zip", kind: "zip" };
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return { mime: "application/x-ole", kind: "ole" };
  return null;
}

const MP4_FAMILY = new Set(["video/mp4", "video/quicktime"]);

/**
 * O conteúdo real combina com o tipo declarado? Imagens, PDF e vídeos precisam bater com o formato;
 * qualquer outro tipo declarado só não pode ser executável nem ter conteúdo de outra família de mídia.
 */
export function contentMatchesDeclaredType(sniffed, declaredMime) {
  const declared = String(declaredMime ?? "").split(";")[0].trim().toLowerCase();
  if (sniffed?.kind === "executable") return false;
  const media = declared.startsWith("video/") || declared.startsWith("image/") || declared === "application/pdf";
  if (!media) return !sniffed || !["image", "video", "pdf"].includes(sniffed.kind);
  if (!sniffed) return false;
  if (declared.startsWith("video/")) return sniffed.kind === "video" && (sniffed.mime === declared || (MP4_FAMILY.has(sniffed.mime) && MP4_FAMILY.has(declared)));
  return sniffed.mime === declared;
}
// END file-signature
