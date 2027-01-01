export type OrderImageKind = "equipment" | "label" | "solution";

export type OrderImageAttribution = { name?: string | null; actorId?: string | null; createdAt?: string | null };

export type OrderImage = {
  attribution?: OrderImageAttribution;
  mimeType?: string | null;
  key: string;
  mediaId?: string;
  storageImage?: {bucket:"logistics-evidence"|"logistics-vehicle-files"|"quote-images";path:string};
  media?: { id: string; bucket_id?: string | null; storage_path: string; mime_type?: string | null; file_name?: string | null; uploaded_by_name?: string | null; uploaded_by?: string | null; created_at?: string | null } | null;
  url?: string;
  file?: File;
  name: string;
  kind?: OrderImageKind;
};

export const EQUIPMENT_LABEL_SORT_BASE = 500;
export const SOLUTION_IMAGE_SORT_BASE = 1000;

export function orderImageKindFromSortOrder(sortOrder: unknown): OrderImageKind {
  const value = Number(sortOrder ?? 0);
  if (value >= SOLUTION_IMAGE_SORT_BASE) return "solution";
  if (value >= EQUIPMENT_LABEL_SORT_BASE) return "label";
  return "equipment";
}

export function orderImageSortOrder(kind: OrderImageKind | undefined, index: number) {
  if (kind === "solution") return SOLUTION_IMAGE_SORT_BASE + index;
  if (kind === "label") return EQUIPMENT_LABEL_SORT_BASE + index;
  return index;
}

/** Vídeos de OS: mesmos fluxos de anexo das imagens (Storage `service-images`). */
export const ORDER_VIDEO_MIME_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const ORDER_VIDEO_ACCEPT = ".mp4,.webm,.mov,video/mp4,video/webm,video/quicktime";
export const MAX_ORDER_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_ORDER_VIDEOS = 3;

const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "mov"]);

export function isOrderVideoMimeType(mimeType: unknown) {
  const value = String(mimeType ?? "").toLowerCase().split(";")[0].trim();
  return (ORDER_VIDEO_MIME_TYPES as readonly string[]).includes(value);
}

/** Alguns celulares enviam `.mov`/`.mp4` com MIME vazio; a extensão decide nesse caso. */
export function isOrderVideoFile(file: { type?: string | null; name?: string | null }) {
  if (isOrderVideoMimeType(file.type)) return true;
  if (file.type && String(file.type).startsWith("image/")) return false;
  const extension = String(file.name ?? "").split(".").pop()?.toLowerCase() ?? "";
  return VIDEO_EXTENSIONS.has(extension);
}

export function isOrderVideoImage(image: { mimeType?: string | null; file?: { type?: string | null; name?: string | null } | null; media?: { mime_type?: string | null; file_name?: string | null } | null; name?: string | null }) {
  if (image.file) return isOrderVideoFile(image.file);
  if (image.mimeType || image.media?.mime_type) return isOrderVideoMimeType(image.mimeType || image.media?.mime_type);
  return isOrderVideoFile({ type: "", name: image.media?.file_name || image.name });
}

export function videoMimeTypeForFile(file: { type?: string | null; name?: string | null }) {
  if (isOrderVideoMimeType(file.type)) return String(file.type).split(";")[0].trim().toLowerCase();
  const extension = String(file.name ?? "").split(".").pop()?.toLowerCase();
  if (extension === "mov") return "video/quicktime";
  if (extension === "webm") return "video/webm";
  return "video/mp4";
}
