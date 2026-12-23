import { contentMatchesDeclaredType, FILE_SIGNATURE_HEADER_BYTES, sniffFileType } from "../domain/file-signature.mjs";

const TYPE_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
};

/** Tipo informado pelo navegador; se vier vazio (alguns celulares), o da extensão. */
export function declaredTypeFor(file: { type?: string | null; name?: string | null }) {
  const type = String(file.type ?? "").split(";")[0].trim().toLowerCase();
  if (type) return type;
  return TYPE_BY_EXTENSION[String(file.name ?? "").split(".").pop()?.toLowerCase() ?? ""] ?? "";
}

/**
 * Confere os primeiros bytes (magic bytes) contra o tipo informado. Foto, PDF e vídeo precisam ter o
 * formato real correspondente; nenhum arquivo pode ser executável. Lança erro em português.
 */
export async function assertFileContentMatches(file: Blob & { type?: string; name?: string }) {
  const header = new Uint8Array(await file.slice(0, FILE_SIGNATURE_HEADER_BYTES).arrayBuffer());
  const sniffed = sniffFileType(header);
  if (!contentMatchesDeclaredType(sniffed, declaredTypeFor(file))) {
    throw new Error("O conteúdo do arquivo não corresponde ao formato informado. Selecione outro arquivo.");
  }
  return sniffed;
}
