import { findAccessKeysInText } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";

/**
 * Lê uma nota fiscal a partir de UMA FOTO (sem câmera ao vivo): primeiro QR Code/código de barras e,
 * se nada servir, o número da chave de acesso impresso (OCR no próprio aparelho; a foto não sai dele).
 */
type NativeDetector = { detect: (source: ImageBitmap) => Promise<Array<{ rawValue?: string }>> };
type NativeDetectorConstructor = { new (options?: { formats?: string[] }): NativeDetector; getSupportedFormats?: () => Promise<string[]> };

const BARCODE_FORMATS = ["qr_code", "code_128", "itf", "code_39"];
const MAX_SIDE = 2200;

async function loadBitmap(file: File) {
  if (typeof createImageBitmap !== "function") return null;
  try { return await createImageBitmap(file); } catch { return null; }
}

function drawScaled(bitmap: ImageBitmap, options: { enhance: boolean; rotate?: boolean }) {
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = options.rotate ? height : width;
  canvas.height = options.rotate ? width : height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  if (options.rotate) { context.translate(canvas.width, 0); context.rotate(Math.PI / 2); }
  if (options.enhance) context.filter = "grayscale(1) contrast(1.5)";
  context.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

async function nativeBarcodes(bitmap: ImageBitmap): Promise<string[]> {
  const Detector = (globalThis as typeof globalThis & { BarcodeDetector?: NativeDetectorConstructor }).BarcodeDetector;
  if (!Detector) return [];
  try {
    let formats: string[] | undefined;
    if (typeof Detector.getSupportedFormats === "function") {
      const supported = new Set(await Detector.getSupportedFormats());
      formats = BARCODE_FORMATS.filter(format => supported.has(format));
    }
    const detector = formats?.length ? new Detector({ formats }) : new Detector();
    return (await detector.detect(bitmap)).map(item => item.rawValue?.trim() || "").filter(Boolean);
  } catch { return []; }
}

async function zxingBarcodes(source: Blob | HTMLCanvasElement): Promise<string[]> {
  let url = "";
  try {
    const { BrowserMultiFormatReader } = await import("@zxing/browser");
    if (source instanceof Blob) url = URL.createObjectURL(source);
    else url = await new Promise<string>((resolve, reject) => source.toBlob(blob => blob ? resolve(URL.createObjectURL(blob)) : reject(new Error("canvas")), "image/png"));
    const result = await new BrowserMultiFormatReader().decodeFromImageUrl(url);
    const text = result.getText().trim();
    return text ? [text] : [];
  } catch { return []; }
  finally { if (url) URL.revokeObjectURL(url); }
}

/** QR Code e códigos de barras presentes na foto (sem repetição). */
export async function readCodesFromPhoto(file: File): Promise<string[]> {
  const found = new Set<string>();
  const bitmap = await loadBitmap(file);
  try {
    if (bitmap) for (const text of await nativeBarcodes(bitmap)) found.add(text);
    if (!found.size) for (const text of await zxingBarcodes(file)) found.add(text);
    if (!found.size && bitmap) {
      for (const rotate of [false, true]) {
        const canvas = drawScaled(bitmap, { enhance: true, rotate });
        if (canvas) for (const text of await zxingBarcodes(canvas)) found.add(text);
        if (found.size) break;
      }
    }
  } finally { bitmap?.close(); }
  return [...found];
}

/** Chaves de acesso válidas (dígito verificador conferido) lidas do texto impresso na foto. */
export async function readAccessKeysByOcr(file: File): Promise<string[]> {
  const bitmap = await loadBitmap(file);
  if (!bitmap) return [];
  try {
    const { createWorker } = await import("tesseract.js");
    const worker = await createWorker("eng");
    try {
      await worker.setParameters({ tessedit_char_whitelist: "0123456789 ", preserve_interword_spaces: "1" });
      const keys = new Set<string>();
      for (const rotate of [false, true]) {
        const canvas = drawScaled(bitmap, { enhance: true, rotate });
        if (!canvas) continue;
        const { data } = await worker.recognize(canvas);
        for (const key of findAccessKeysInText(data.text)) keys.add(key);
        if (keys.size) break;
      }
      return [...keys];
    } finally { await worker.terminate(); }
  } catch { return []; }
  finally { bitmap.close(); }
}
