import { VIDEO_MIN_OPTIMIZE_BYTES } from "./video-encoding.ts";
export type UploadImagePreset = "service-photo" | "service-label" | "document-image" | "evidence-photo" | "catalog-image" | "whatsapp-image" | "sac-image";

type ImagePresetConfig = {
  maxDimension: number;
  quality: number;
  minQuality: number;
  minBytesToOptimize: number;
  targetMaxBytes: number;
};

const IMAGE_PRESETS: Record<UploadImagePreset, ImagePresetConfig> = {
  "service-photo": { maxDimension: 1600, quality: 0.80, minQuality: 0.68, minBytesToOptimize: 250 * 1024, targetMaxBytes: 900 * 1024 },
  "service-label": { maxDimension: 2200, quality: 0.88, minQuality: 0.82, minBytesToOptimize: 450 * 1024, targetMaxBytes: 1600 * 1024 },
  "document-image": { maxDimension: 1920, quality: 0.84, minQuality: 0.76, minBytesToOptimize: 350 * 1024, targetMaxBytes: 1200 * 1024 },
  // Fotos de comprovantes e evidências: WebP de alta qualidade, preservando textos pequenos.
  "evidence-photo": { maxDimension: 2560, quality: 0.90, minQuality: 0.84, minBytesToOptimize: 250 * 1024, targetMaxBytes: 1500 * 1024 },
  "catalog-image": { maxDimension: 1600, quality: 0.82, minQuality: 0.70, minBytesToOptimize: 250 * 1024, targetMaxBytes: 950 * 1024 },
  "sac-image": { maxDimension: 1600, quality: 0.80, minQuality: 0.68, minBytesToOptimize: 160 * 1024, targetMaxBytes: 900 * 1024 },
  "whatsapp-image": { maxDimension: 2560, quality: 0.86, minQuality: 0.68, minBytesToOptimize: 160 * 1024, targetMaxBytes: 3 * 1024 * 1024 },
};

const MAX_IMAGE_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_GENERIC_FILE_BYTES = 20 * 1024 * 1024;

const OPTIMIZABLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function fileBaseName(name: string) {
  const normalized = String(name || "imagem").trim();
  const dot = normalized.lastIndexOf(".");
  return (dot > 0 ? normalized.slice(0, dot) : normalized) || "imagem";
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
}

export function extensionForUploadFile(file: File) {
  if (file.type === "image/webp") return "webp";
  if (file.type === "image/jpeg") return "jpg";
  if (file.type === "image/png") return "png";
  if (file.type === "video/mp4") return "mp4";
  if (file.type === "video/webm") return "webm";
  if (file.type === "video/quicktime") return "mov";
  return file.name.split(".").pop()?.toLowerCase() || "bin";
}

// Weak keys allow selected source files and encoded results to be collected when
// their form is closed. Share concurrent preparation without recompressing results.
const preparedImages = new WeakMap<File, Map<UploadImagePreset, Promise<File>>>();

async function isAnimatedImage(file: File) {
  if (file.type !== "image/png" && file.type !== "image/webp") return false;
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const text = (bytes: Uint8Array) => String.fromCharCode(...bytes);
  const png = file.type === "image/png" && header[0] === 137 && text(header.slice(1, 4)) === "PNG";
  const webp = file.type === "image/webp" && text(header.slice(0, 4)) === "RIFF" && text(header.slice(8, 12)) === "WEBP";
  if (!png && !webp) return false;
  // Read only chunk headers, never copy all compressed pixels into JS memory.
  let offset = png ? 8 : 12;
  while (offset + 8 <= file.size) {
    const chunk = new Uint8Array(await file.slice(offset, offset + 8).arrayBuffer());
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    const kind = text(png ? chunk.slice(4, 8) : chunk.slice(0, 4));
    if (kind === "acTL" || kind === "ANIM" || kind === "ANMF") return true;
    if (png && (kind === "IDAT" || kind === "IEND")) return false;
    const length = view.getUint32(png ? 0 : 4, !png);
    const next = offset + 8 + length + (png ? 4 : length % 2);
    if (next <= offset || next > file.size) return false;
    offset = next;
  }
  return false;
}

type DecodedImage = {
  width: number; height: number;
  draw: (context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) => void;
  release: () => void;
};

async function decodeImage(file: File): Promise<DecodedImage> {
  // Some mobile decoders ignore EXIF, others apply it automatically. Decode a
  // temporary JPEG with orientation=1, then transform its pixels exactly once.
  const exif = await readJpegExifOrientation(file);
  const orientation = exif?.orientation ?? 1;
  let source: Blob = file;
  if (exif && orientation !== 1) {
    const neutral = new DataView(new ArrayBuffer(2));
    neutral.setUint16(0, 1, exif.little);
    source = new Blob([file.slice(0, exif.offset), neutral, file.slice(exif.offset + 2)], { type: file.type });
  }
  const decoded = (image: CanvasImageSource, rawWidth: number, rawHeight: number, release: () => void): DecodedImage => {
    const swapped = orientation >= 5;
    return {
      width: swapped ? rawHeight : rawWidth,
      height: swapped ? rawWidth : rawHeight,
      release,
      draw(context, x, y, width, height) {
        if (orientation === 1) { context.drawImage(image, x, y, width, height); return; }
        const w = swapped ? height : width;
        const h = swapped ? width : height;
        context.save();
        try {
          context.translate(x, y);
          switch (orientation) {
            case 2: context.transform(-1, 0, 0, 1, w, 0); break;
            case 3: context.transform(-1, 0, 0, -1, w, h); break;
            case 4: context.transform(1, 0, 0, -1, 0, h); break;
            case 5: context.transform(0, 1, 1, 0, 0, 0); break;
            case 6: context.transform(0, 1, -1, 0, h, 0); break;
            case 7: context.transform(0, -1, -1, 0, h, w); break;
            case 8: context.transform(0, -1, 1, 0, 0, w); break;
          }
          context.drawImage(image, 0, 0, w, h);
        } finally { context.restore(); }
      },
    };
  };
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(source);
      return decoded(bitmap, bitmap.width, bitmap.height, () => bitmap.close());
    } catch { /* Some mobile browsers decode through HTMLImageElement only. */ }
  }
  if (typeof Image === "undefined") throw new Error("Decodificador de imagem indisponível.");
  const url = URL.createObjectURL(source);
  const image = new Image();
  const release = () => {
    image.onload = null; image.onerror = null; image.src = "";
    URL.revokeObjectURL(url);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Não foi possível abrir a imagem."));
      image.src = url;
    });
    return decoded(image, image.naturalWidth, image.naturalHeight, release);
  } catch (error) { release(); throw error; }
}

// JPEG orientation is stored in TIFF IFD0 inside APP1. Only inspect headers;
// keep the value's byte offset so we can neutralize it without altering the original.
async function readJpegExifOrientation(file: Blob): Promise<{ orientation: number; offset: number; little: boolean } | null> {
  if (file.type !== "image/jpeg") return null;
  const data = new DataView(await file.slice(0, 512 * 1024).arrayBuffer());
  if (data.byteLength < 4 || data.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= data.byteLength) {
    if (data.getUint8(offset++) !== 0xff) return null;
    while (offset < data.byteLength && data.getUint8(offset) === 0xff) offset++;
    if (offset + 3 > data.byteLength) return null;
    const marker = data.getUint8(offset++);
    if (marker === 0xda || marker === 0xd9) return null;
    const length = data.getUint16(offset);
    const end = offset + length;
    if (length < 2 || end > data.byteLength) return null;
    const start = offset + 2;
    if (marker === 0xe1 && end - start >= 14 &&
        data.getUint32(start) === 0x45786966 && data.getUint16(start + 4) === 0) {
      const tiff = start + 6;
      const order = data.getUint16(tiff);
      if (order !== 0x4949 && order !== 0x4d4d) return null;
      const little = order === 0x4949;
      if (data.getUint16(tiff + 2, little) !== 42) return null;
      const ifd = tiff + data.getUint32(tiff + 4, little);
      if (ifd + 2 > end) return null;
      const count = data.getUint16(ifd, little);
      for (let i = 0; i < count; i++) {
        const entry = ifd + 2 + i * 12;
        if (entry + 12 > end) return null;
        if (data.getUint16(entry, little) === 0x0112 &&
            data.getUint16(entry + 2, little) === 3 && data.getUint32(entry + 4, little) === 1) {
          const value = data.getUint16(entry + 8, little);
          return value >= 1 && value <= 8 ? { orientation: value, offset: entry + 8, little } : null;
        }
      }
    }
    offset = end;
  }
  return null;
}

export async function jpegExifOrientation(file: Blob): Promise<number> {
  return (await readJpegExifOrientation(file))?.orientation ?? 1;
}

// Explicit edits bake the rotation into pixels, without modifying the source.
// Reuse the existing browser decoder and retain dimensions and transparency.
export async function rotatePhotoFile(file: File, degrees: number): Promise<File> {
  const rotation = ((degrees % 360) + 360) % 360;
  if (rotation === 0) return file;
  if (![90, 180, 270].includes(rotation) || !OPTIMIZABLE_IMAGE_TYPES.has(file.type))
    throw new Error("Formato de imagem ou rotação não suportado.");
  if (file.size > MAX_IMAGE_SOURCE_BYTES || await isAnimatedImage(file))
    throw new Error("Não é possível girar esta imagem sem comprometer o arquivo.");
  const decoded = await decodeImage(file);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const { width, height } = decoded;
    const sideways = rotation === 90 || rotation === 270;
    canvas = document.createElement("canvas");
    canvas.width = sideways ? height : width;
    canvas.height = sideways ? width : height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a rotação.");
    context.translate(canvas.width / 2, canvas.height / 2);
    context.rotate(rotation * Math.PI / 180);
    decoded.draw(context, -width / 2, -height / 2, width, height);
    const blob = await canvasToBlob(canvas, file.type, 0.97);
    if (!blob?.size || !OPTIMIZABLE_IMAGE_TYPES.has(blob.type))
      throw new Error("Não foi possível salvar a imagem girada.");
    return new File([blob], fileBaseName(file.name) + "." + extensionForUploadFile({ type: blob.type, name: file.name } as File),
      { type: blob.type, lastModified: Date.now() });
  } finally {
    decoded.release();
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

export async function prepareImageForUpload(
  file: File,
  preset: UploadImagePreset = "service-photo",
  maxBytes = MAX_IMAGE_SOURCE_BYTES,
): Promise<File> {
  if (file.size > MAX_IMAGE_SOURCE_BYTES) throw new Error("A imagem deve ter no máximo 25 MB antes da otimização.");
  let byPreset = preparedImages.get(file);
  if (!byPreset) { byPreset = new Map(); preparedImages.set(file, byPreset); }
  let preparation = byPreset.get(preset);
  if (!preparation) {
    preparation = optimizeImageForUpload(file, preset);
    byPreset.set(preset, preparation);
    // Uma falha passageira não pode ficar em cache: tentar de novo com o mesmo arquivo refaz a preparação.
    const cache = byPreset;
    void preparation.catch(() => cache.delete(preset));
  }
  const prepared = await preparation;
  if (prepared !== file) {
    let resultPresets = preparedImages.get(prepared);
    if (!resultPresets) { resultPresets = new Map(); preparedImages.set(prepared, resultPresets); }
    resultPresets.set(preset, Promise.resolve(prepared));
  }
  if (prepared.size > maxBytes) throw new Error(`A imagem excede o limite de ${maxBytes / (1024 * 1024)} MB após a otimização.`);
  return prepared;
}

async function optimizeImageForUpload(
  file: File,
  preset: UploadImagePreset = "service-photo",
): Promise<File> {
  if (file.size > MAX_IMAGE_SOURCE_BYTES) {
    throw new Error("A imagem deve ter no máximo 25 MB antes da otimização.");
  }
  if (!OPTIMIZABLE_IMAGE_TYPES.has(file.type)) return file;
  if (await isAnimatedImage(file)) return file;
  if (typeof document === "undefined") return file;

  const config = IMAGE_PRESETS[preset];
  let decoded: Awaited<ReturnType<typeof decodeImage>> | null = null;
  let canvas: HTMLCanvasElement | null = null;

  try {
    decoded = await decodeImage(file);
    const { width: sourceWidth, height: sourceHeight } = decoded;
    const largestDimension = Math.max(sourceWidth, sourceHeight);
    const scale = Math.min(1, config.maxDimension / Math.max(1, largestDimension));
    const shouldResize = scale < 1;
    const normalizeExif = preset !== "whatsapp-image" && preset !== "sac-image" && await jpegExifOrientation(file) !== 1;
    const shouldReencode = shouldResize || normalizeExif || file.size > config.minBytesToOptimize;

    if (!shouldReencode) return file;

    const width = Math.max(1, Math.round(sourceWidth * scale));
    const height = Math.max(1, Math.round(sourceHeight * scale));
    canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d", { alpha: true });
    if (!context) return file;

    decoded.draw(context, 0, 0, width, height);

    if (preset === "whatsapp-image" || preset === "sac-image") {
      // WuzAPI /chat/send/image accepts JPEG or PNG photos (WebP is a
      // sticker there). Optimize before Storage upload, using JPEG for
      // opaque photos while retaining PNG alpha transparency.
      let hasTransparency = false;
      if (file.type === "image/png" || file.type === "image/webp") {
        const alpha = context.getImageData(0, 0, width, height).data;
        for (let i = 3; i < alpha.length; i += 4) {
          if (alpha[i] !== 255) { hasTransparency = true; break; }
        }
      }
      const destinationType = hasTransparency ? "image/png" : "image/jpeg";
      let optimized: Blob | null = null;
      if (hasTransparency) {
        optimized = await canvasToBlob(canvas, destinationType, 1);
      } else {
        let quality = config.quality;
        optimized = await canvasToBlob(canvas, destinationType, quality);
        while (optimized?.size && optimized.size > config.targetMaxBytes &&
          quality > config.minQuality) {
          quality = Math.max(config.minQuality, Number((quality - 0.06).toFixed(2)));
          const next = await canvasToBlob(canvas, destinationType, quality);
          if (!next?.size || next.size >= optimized.size) break;
          optimized = next;
        }
      }
      if (!optimized?.size) return file;
      if (!shouldResize && optimized.size >= file.size * 0.98 &&
        (file.type === "image/jpeg" || file.type === "image/png")) return file;
      if (optimized.type !== "image/png" && optimized.type !== "image/jpeg") return file;
      const ext = optimized.type === "image/png" ? "png" : "jpg";
      return new File([optimized], `${fileBaseName(file.name)}.${ext}`,
        { type: optimized.type, lastModified: file.lastModified || Date.now() });
    }

    let quality = config.quality;
    let webp = await canvasToBlob(canvas, "image/webp", quality);
    if (!webp?.size || !OPTIMIZABLE_IMAGE_TYPES.has(webp.type)) {
      if (preset === "evidence-photo") throw new Error("O navegador não conseguiu comprimir a imagem. Tente outra foto ou navegador.");
      return file;
    }

    while (webp.size > config.targetMaxBytes && quality > config.minQuality) {
      quality = Math.max(config.minQuality, Number((quality - 0.04).toFixed(2)));
      const next = await canvasToBlob(canvas, "image/webp", quality);
      if (!next?.size || next.size >= webp.size) break;
      webp = next;
    }

    // Evita substituir um arquivo que já esteja menor que a versão otimizada.
    if (!normalizeExif && !shouldResize && webp.size >= file.size * 0.98) return file;

    return new File(
      [webp],
      `${fileBaseName(file.name)}.${extensionForUploadFile({ type: webp.type, name: file.name } as File)}`,
      { type: webp.type, lastModified: file.lastModified || Date.now() },
    );
  } catch (error) {
    if (preset === "evidence-photo") {
      throw new Error("Não foi possível otimizar a imagem sem comprometer a leitura. Tente novamente com outra foto.");
    }
    console.warn("[MEDIA] Não foi possível otimizar a imagem; enviando o arquivo original.", error);
    return file;
  } finally {
    decoded?.release();
    // Release the potentially multi-megabyte backing buffer immediately.
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;
const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };

/** Vídeo (MP4, WebM ou MOV), inclusive quando o celular envia o MIME vazio. */
export function isVideoUploadFile(file: File) {
  if (file.type.startsWith("video/")) return true;
  if (file.type) return false;
  return Boolean(VIDEO_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""]);
}

const preparedVideos = new WeakMap<File, Promise<File>>();
let videoQueue: Promise<unknown> = Promise.resolve();

/** Otimiza uma única vez, antes do upload. Falhas não descartam a evidência original. */
export async function prepareVideoForUpload(file: File): Promise<File> {
  if (!file.size || file.size > MAX_VIDEO_UPLOAD_BYTES) throw new Error("O vídeo deve ter de 1 byte a 50 MB.");
  const cached = preparedVideos.get(file);
  if (cached) return cached;
  const type = file.type || VIDEO_TYPES[file.name.split(".").pop()?.toLowerCase() ?? ""] || "video/mp4";
  const normalized = file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
  const preparation = videoQueue.then(async () => {
    if (normalized.size < VIDEO_MIN_OPTIMIZE_BYTES || typeof Worker === "undefined" || typeof document === "undefined") return normalized;
    try {
      const { compressVideoInBrowser } = await import("./video-compressor.browser");
      return await compressVideoInBrowser(normalized);
    } catch (error) {
      console.warn("[MEDIA] Não foi possível otimizar o vídeo; preservando o original.", error);
      return normalized;
    }
  });
  videoQueue = preparation.catch(() => undefined);
  preparedVideos.set(file, preparation);
  const prepared = await preparation;
  preparedVideos.set(prepared, Promise.resolve(prepared));
  return prepared;
}

export async function prepareFileForUpload(
  file: File,
  preset: UploadImagePreset = "document-image",
) {
  if (isVideoUploadFile(file)) return prepareVideoForUpload(file);
  // Attachments can be contracts, receipts, scans or originals. Keep their
  // pixels, transparency and bytes intact; only explicit photo flows are lossy.
  if (preset === "document-image" || !file.type.startsWith("image/")) {
    if (file.size > MAX_GENERIC_FILE_BYTES) throw new Error("O arquivo deve ter no máximo 20 MB.");
    return file;
  }
  return prepareImageForUpload(file, preset);
}
