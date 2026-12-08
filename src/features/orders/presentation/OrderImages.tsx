import { useCallback, useEffect, useRef, useState, type ReactNode, type PointerEvent as ReactPointerEvent, type DragEvent as ReactDragEvent } from "react";
import { createPortal } from "react-dom";
import { Camera, Download, ExternalLink, MoreVertical, PanelTop, RotateCcw, RotateCw, Scan, Upload, X, ZoomIn, ZoomOut } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { getMediaById, resolveMediaStorageUrl } from "@/shared/infrastructure/media.repository";
import { LoadingSpinner, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { generatedFileName } from "@/shared/domain/generated-file-name";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { useCrmMediaRotation, useCrmStorageRotation, readCrmMediaRotations, rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { rotatePhotoFile } from "@/shared/application/upload-file-optimizer";
import type { OrderImage } from "../domain/order-image";
export type { OrderImage } from "../domain/order-image";

export type OrderImageDownloadFormat = "original" | "png" | "jpeg" | "pdf";

export const ORDER_IMAGE_DOWNLOAD_OPTIONS: ReadonlyArray<readonly [OrderImageDownloadFormat, string]> = [
  ["original", "Baixar formato original"],
  ["png", "Baixar em PNG"],
  ["jpeg", "Baixar em JPEG"],
  ["pdf", "Baixar em PDF"],
];

function safeFileBaseName(value: string, fallback: string) {
  const normalized = String(value || "")
    .replace(/\.[a-z0-9]{2,5}$/i, "")
    .replace(/[^a-z0-9-_]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || fallback;
}

function extensionForMimeType(mimeType: string) {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("gif")) return "gif";
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg";
  return "";
}

function extensionFromFileName(fileName: string) {
  const match = String(fileName || "").match(/\.([a-z0-9]{2,5})$/i);
  return match?.[1]?.toLowerCase() || "";
}

async function loadOrderImageBlob(image: OrderImage) {
  if (image.file) {
    return {
      blob: image.file,
      fileName: image.file.name || image.name || "imagem",
    };
  }

  let sourceUrl = image.url || "";
  let fileName = image.name || "imagem";

  if (!sourceUrl && image.mediaId) {
    const media = await getMediaById(image.mediaId);
    if (!media) throw new Error("Imagem não encontrada.");
    const bucket = String(media.bucket_id || media.bucket_name || "");
    const storagePath = String(media.storage_path || "");
    sourceUrl = await resolveMediaStorageUrl(bucket, storagePath);
    fileName = String(media.file_name || image.name || "imagem");
  }

  if (!sourceUrl) throw new Error("Imagem indisponível para download.");

  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error("Não foi possível baixar a imagem.");
  return { blob: await response.blob(), fileName };
}

async function convertImageBlob(blob: Blob, format: Exclude<OrderImageDownloadFormat, "original">) {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a conversão da imagem.");

    if (format === "jpeg") {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0);

    const mimeType = format === "png" ? "image/png" : "image/jpeg";
    const converted = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, mimeType, format === "jpeg" ? 0.92 : undefined),
    );
    if (!converted) throw new Error("Não foi possível converter a imagem.");
    return converted;
  } finally {
    bitmap.close();
  }
}

function triggerImageDownload(blob: Blob, fileName: string) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2_000);
}

type PreparedPdfImage = {
  bytes: Uint8Array;
  width: number;
  height: number;
};

function concatBytes(parts: Uint8Array[]) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

async function preparePdfImage(image: OrderImage): Promise<PreparedPdfImage> {
  const source = await loadOrderImageBlob(image);
  const bitmap = await createImageBitmap(source.blob);
  try {
    const maxDimension = 2400;
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d");
    if (!context) throw new Error("Não foi possível preparar a imagem para PDF.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    const jpegBlob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, "image/jpeg", 0.94),
    );
    if (!jpegBlob) throw new Error("Não foi possível converter a imagem para PDF.");

    return {
      bytes: new Uint8Array(await jpegBlob.arrayBuffer()),
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

async function createImagesPdfBlob(images: OrderImage[]) {
  if (!images.length) throw new Error("Nenhuma imagem disponível para gerar o PDF.");

  const prepared: PreparedPdfImage[] = [];
  for (const image of images) prepared.push(await preparePdfImage(image));

  const encoder = new TextEncoder();
  const textBytes = (value: string) => encoder.encode(value);
  const objectCount = 2 + prepared.length * 3;
  const objects: Uint8Array[] = new Array(objectCount + 1);

  objects[1] = textBytes("<< /Type /Catalog /Pages 2 0 R >>");

  const pageRefs: string[] = [];
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 36;

  prepared.forEach((image, index) => {
    const pageObject = 3 + index * 3;
    const contentObject = pageObject + 1;
    const imageObject = pageObject + 2;
    const imageName = `Im${index + 1}`;
    pageRefs.push(`${pageObject} 0 R`);

    const fitScale = Math.min(
      (pageWidth - margin * 2) / image.width,
      (pageHeight - margin * 2) / image.height,
    );
    const renderWidth = image.width * fitScale;
    const renderHeight = image.height * fitScale;
    const x = (pageWidth - renderWidth) / 2;
    const y = (pageHeight - renderHeight) / 2;
    const content = [
      "q",
      `${renderWidth.toFixed(3)} 0 0 ${renderHeight.toFixed(3)} ${x.toFixed(3)} ${y.toFixed(3)} cm`,
      `/${imageName} Do`,
      "Q",
      "",
    ].join("\n");
    const contentBytes = textBytes(content);

    objects[pageObject] = textBytes(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /${imageName} ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>`,
    );
    objects[contentObject] = concatBytes([
      textBytes(`<< /Length ${contentBytes.length} >>\nstream\n`),
      contentBytes,
      textBytes("endstream"),
    ]);
    objects[imageObject] = concatBytes([
      textBytes(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`),
      image.bytes,
      textBytes("\nendstream"),
    ]);
  });

  objects[2] = textBytes(
    `<< /Type /Pages /Count ${prepared.length} /Kids [${pageRefs.join(" ")}] >>`,
  );

  const chunks: Uint8Array[] = [textBytes("%PDF-1.4\n")];
  const offsets = new Array<number>(objectCount + 1).fill(0);
  let byteOffset = chunks[0].length;

  for (let objectNumber = 1; objectNumber <= objectCount; objectNumber += 1) {
    offsets[objectNumber] = byteOffset;
    const objectChunk = concatBytes([
      textBytes(`${objectNumber} 0 obj\n`),
      objects[objectNumber],
      textBytes("\nendobj\n"),
    ]);
    chunks.push(objectChunk);
    byteOffset += objectChunk.length;
  }

  const xrefOffset = byteOffset;
  const xrefLines = [
    "xref",
    `0 ${objectCount + 1}`,
    "0000000000 65535 f ",
    ...offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objectCount + 1} /Root 1 0 R >>`,
    "startxref",
    String(xrefOffset),
    "%%EOF",
    "",
  ].join("\n");
  chunks.push(textBytes(xrefLines));

  const pdfBytes = concatBytes(chunks);
  if (pdfBytes.length < 100) throw new Error("Não foi possível gerar o PDF.");
  return new Blob([pdfBytes], { type: "application/pdf" });
}

async function buildImagesPdf(images: OrderImage[], fileName: string) {
  const pdfBlob = await createImagesPdfBlob(images);
  triggerImageDownload(pdfBlob, fileName);
}
export async function downloadOrderImage(image: OrderImage, format: OrderImageDownloadFormat, index: number, degrees = 0) {
  if (degrees) {
    const source = await loadOrderImageBlob(image);
    const file = await rotatePhotoFile(new File([source.blob], source.fileName, { type: source.blob.type }), degrees);
    return downloadOrderImage({ ...image, file }, format, index);
  }
  if (format === "pdf") {
    await buildImagesPdf([image], generatedFileName(image.name || `Imagem ${index + 1}`));
    return;
  }

  const source = await loadOrderImageBlob(image);
  const baseName = safeFileBaseName(source.fileName || image.name, `imagem-${index + 1}`);

  if (format === "original") {
    const originalExtension = extensionFromFileName(source.fileName)
      || extensionForMimeType(source.blob.type)
      || "jpg";
    triggerImageDownload(source.blob, `${baseName}.${originalExtension}`);
    return;
  }

  const converted = await convertImageBlob(source.blob, format);
  triggerImageDownload(converted, generatedFileName(source.fileName || image.name || `Imagem ${index + 1}`, null, format === "png" ? "png" : "jpeg"));
}

export function OrderImageDownloadMenu({
  images,
  label,
}: {
  images: OrderImage[];
  label: string;
}) {
  const {activeOrganizationId}=useAuth();
  const [busyFormat, setBusyFormat] = useState<OrderImageDownloadFormat | null>(null);
  const [error, setError] = useState("");

  if (!images.length) return null;

  const downloadAll = async (format: OrderImageDownloadFormat) => {
    if (busyFormat) return;
    setBusyFormat(format);
    setError("");

    try {
      const rotations=await readCrmMediaRotations(activeOrganizationId||"",images.flatMap(image=>image.mediaId?[image.mediaId]:[]));
      if (format === "pdf") {
        const corrected=await Promise.all(images.map(async image=>{
          const degrees=rotations[image.mediaId||""]||0;
          if(!degrees)return image;
          const source=await loadOrderImageBlob(image);
          return {...image,file:await rotatePhotoFile(new File([source.blob],source.fileName,{type:source.blob.type}),degrees)};
        }));
        await buildImagesPdf(corrected, generatedFileName(label || "Imagens"));
        return;
      }

      let failed = 0;
      for (let index = 0; index < images.length; index += 1) {
        try {
          await downloadOrderImage(images[index], format, index, rotations[images[index].mediaId||""]||0);
        } catch (downloadError) {
          console.error("[ORDER_IMAGES] download failed", downloadError);
          failed += 1;
        }
      }

      if (failed > 0) {
        setError(failed === images.length
          ? "Não foi possível baixar as imagens."
          : `${failed} imagem(ns) não puderam ser baixadas.`);
      }
    } catch (downloadError) {
      console.error("[ORDER_IMAGES] batch download failed", downloadError);
      setError("Não foi possível baixar as imagens.");
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div className="flex items-center gap-2">
      {error && <span className="hidden text-[10px] font-semibold text-red-600 sm:inline">{error}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={Boolean(busyFormat)}
            aria-label={`Opções de download de ${label}`}
            title={busyFormat ? "Baixando imagens..." : "Opções de download"}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#0d1b2e]/12 bg-white text-[#5a6a82] transition-colors hover:bg-[#f5f7fa] hover:text-[#0d1b2e] disabled:cursor-wait disabled:opacity-60 dark:border-white/10 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <MoreVertical size={15} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem
            disabled={Boolean(busyFormat)}
            onSelect={() => void downloadAll("original")}
            className="cursor-pointer gap-2"
          >
            <Download size={14} />
            Baixar todas no original
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={Boolean(busyFormat)}
            onSelect={() => void downloadAll("png")}
            className="cursor-pointer gap-2"
          >
            <Download size={14} />
            Baixar todas em PNG
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={Boolean(busyFormat)}
            onSelect={() => void downloadAll("jpeg")}
            className="cursor-pointer gap-2"
          >
            <Download size={14} />
            Baixar todas em JPEG
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={Boolean(busyFormat)}
            onSelect={() => void downloadAll("pdf")}
            className="cursor-pointer gap-2"
          >
            <Download size={14} />
            Baixar todas em PDF
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function OrderImageThumb({ image, onRemove, onView }: { image: OrderImage; onRemove?: () => void; onView?: () => void }) {
  const { url: mediaUrl, loading, error } = useMediaUrl(image.url ? null : image.mediaId, image.media);
  const url = image.url || mediaUrl;
  const savedRotation = useCrmMediaRotation(image.mediaId);
  const storageRotation = useCrmStorageRotation(image.storageImage);

  return (
    <div className="relative group w-24 h-20 rounded-lg overflow-hidden border border-[#0d1b2e]/12 bg-[#f5f7fa]">
      {loading ? (
        <div className="flex h-full w-full items-center justify-center"><LoadingSpinner size="sm" /></div>
      ) : url ? (
        <button type="button" className="relative w-full h-full overflow-hidden" style={{containerType:"size"}} onClick={onView}><img src={url} alt={image.name} style={rotatedThumbnailStyle(image.storageImage ? storageRotation.degrees : savedRotation.degrees)} className="object-cover" /></button>
      ) : (
        <div className="w-full h-full flex items-center justify-center text-[10px] text-[#5a6a82] bg-[#f5f7fa]">{error ? "Imagem indisponível" : "Sem imagem"}</div>
      )}
      {onRemove && <button type="button" onClick={onRemove} aria-label={`Remover ${image.name}`} className="absolute top-1 right-1 p-1 rounded-full bg-[#0d1b2e]/75 text-white opacity-0 group-hover:opacity-100 transition-opacity"><X size={12} /></button>}
    </div>
  );
}

type OrderImagesFieldProps = {
  images: OrderImage[];
  onAdd: (files: FileList | null) => void;
  onRemove: (key: string) => void;
  onView?: (image: OrderImage) => void;
  canEdit?: boolean;
  canAdd?: boolean;
  canRemove?: boolean | ((image: OrderImage) => boolean);
  embedded?: boolean;
  equipmentLayout?: boolean;
  totalCount?: number;
  maxImages?: number;
};

export function OrderImagesField({
  images,
  onAdd,
  onRemove,
  onView,
  canEdit = true,
  canAdd,
  canRemove,
  embedded = false,
  equipmentLayout = false,
  totalCount,
  maxImages = 5,
}: OrderImagesFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const allowAdd = canAdd ?? canEdit;
  const count = totalCount ?? images.length;
  const canRemoveImage = (image: OrderImage) => typeof canRemove === "function" ? canRemove(image) : (canRemove ?? canEdit);

  const content = (
    <>
      <div className="mb-3 flex min-w-0 flex-col gap-2">
        <p className="min-w-0 text-xs text-[#5a6a82]">{count}/{maxImages} imagens</p>
        {allowAdd && (
          <div className={`grid w-full min-w-0 grid-cols-2 gap-2 ${equipmentLayout ? "lg:grid-cols-1" : ""}`}>
            <AdminButton
              variant="secondary"
              size="sm"
              disabled={count >= maxImages}
              onClick={() => inputRef.current?.click()}
              aria-label="Adicionar imagens"
              title="Adicionar imagens"
              className={`h-[42px] w-full min-w-0 justify-center gap-1.5 border-[#0057e7]/30 px-2 py-0 text-[#0057e7] hover:bg-[#0057e7]/5 md:px-3 ${equipmentLayout ? "lg:!border-dashed lg:!border-border" : ""}`}
            >
              <Upload size={18} className="shrink-0" />
              <span className="hidden text-xs md:inline">Adicionar</span>
            </AdminButton>
            <AdminButton
              variant="secondary"
              size="sm"
              disabled={count >= maxImages}
              onClick={() => cameraInputRef.current?.click()}
              aria-label="Abrir câmera"
              title="Abrir câmera"
              className={`h-[42px] w-full min-w-0 justify-center gap-1.5 border-[#0057e7]/30 px-2 py-0 text-[#0057e7] hover:bg-[#0057e7]/5 md:px-3 ${equipmentLayout ? "lg:!hidden" : ""}`}
            >
              <Camera size={18} className="shrink-0" />
              <span className="hidden text-xs md:inline">Câmera</span>
            </AdminButton>
          </div>
        )}
      </div>
      <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple className="hidden" onChange={event => { onAdd(event.target.files); event.currentTarget.value = ""; }} />
      <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { onAdd(event.target.files); event.currentTarget.value = ""; }} />
      {images.length > 0 && <div className="flex flex-wrap gap-3">{images.map(image => <OrderImageThumb key={image.key} image={image} onRemove={canRemoveImage(image) ? () => onRemove(image.key) : undefined} onView={() => onView?.(image)} />)}</div>}
    </>
  );

  return embedded ? content : <Section title="Imagens da OS">{content}</Section>;
}

type DetachedOrderImageWindow = { popup: Window; host: HTMLDivElement };

function syncImageWindowTheme(target: Document) {
  target.documentElement.className = document.documentElement.className;
  target.documentElement.style.cssText = document.documentElement.style.cssText;
  target.documentElement.lang = document.documentElement.lang || "pt-BR";
  const shell = document.querySelector<HTMLElement>("[data-admin-shell]");
  const theme = shell?.dataset.theme || (document.documentElement.classList.contains("dark") ? "dark" : "light");
  target.body.className = document.body.className;
  target.body.classList.add("admin-crm");
  target.body.classList.toggle("dark", theme === "dark");
  target.body.dataset.theme = theme;
}

function openOrderImageWindow(): DetachedOrderImageWindow | null {
  const popup = window.open("", "_blank", "popup=yes,width=1120,height=850,resizable=yes,scrollbars=yes");
  if (!popup) return null;
  try {
    const target = popup.document;
    popup.opener = null;
    // Mount the existing React viewer, not a new authenticated app or a public media URL.
    target.title = "Imagem da OS • Union World";
    for (const source of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
      const link = target.createElement("link");
      link.rel = "stylesheet";
      link.href = source.href;
      if (source.crossOrigin !== null) link.crossOrigin = source.crossOrigin;
      if (source.integrity) link.integrity = source.integrity;
      if (source.media) link.media = source.media;
      target.head.appendChild(link);
    }
    for (const source of document.querySelectorAll<HTMLStyleElement>("style")) {
      const style = target.createElement("style");
      if (source.nonce) style.nonce = source.nonce;
      style.textContent = source.textContent;
      target.head.appendChild(style);
    }
    syncImageWindowTheme(target);
    target.body.style.margin = "0";
    const host = target.createElement("div");
    host.id = "union-detached-order-image";
    target.body.replaceChildren(host);
    return { popup, host };
  } catch (error) {
    popup.close();
    console.error("[ORDER_IMAGES] detached window failed", error);
    return null;
  }
}

export function OrderImageLightbox({ image, onClose, onSaveRotation, onSaveOrientation, initialRotation, navigation, description = "Imagem vinculada à ordem de serviço." }: {
  image: OrderImage; onClose: () => void; onSaveRotation?: (file: File) => Promise<void> | void; onSaveOrientation?: (degrees: number) => Promise<void>; initialRotation?: number; navigation?: ReactNode; description?: string;
}) {
  const { url: mediaUrl } = useMediaUrl(image.url ? null : image.mediaId, image.media);
  const url = image.url || mediaUrl;
  const [busyFormat, setBusyFormat] = useState<OrderImageDownloadFormat | null>(null);
  const [downloadError, setDownloadError] = useState("");
  const [downloadMenuOpen, setDownloadMenuOpen] = useState(false);
  const [detached, setDetached] = useState<DetachedOrderImageWindow | null>(null);
  const [orientation, setOrientation] = useState({ key: image.key, degrees: 0 });
  const stored = useCrmMediaRotation(onSaveOrientation ? null : image.mediaId);
  const storageRotation=useCrmStorageRotation(image.storageImage);
  const baseRotation = initialRotation ?? (image.storageImage ? storageRotation.degrees : stored.degrees);
  const deltaRotation = orientation.key === image.key ? orientation.degrees : 0;
  const rotation = (baseRotation + deltaRotation + 360) % 360;
  const saveOrientation = onSaveOrientation || (!onSaveRotation ? (image.storageImage ? (storageRotation.canSave ? storageRotation.save : undefined) : (stored.canSave ? stored.save : undefined)) : undefined);
  const [savingRotation, setSavingRotation] = useState(false);
  const saveRotation = async () => {
    if ((!onSaveRotation && !saveOrientation) || !deltaRotation || savingRotation) return;
    setSavingRotation(true);
    setDownloadError("");
    try {
      if (saveOrientation) await saveOrientation(rotation);
      else if (onSaveRotation) {
        const source = await loadOrderImageBlob(image);
        const file = image.file || new File([source.blob], source.fileName, { type: source.blob.type });
        await onSaveRotation(await rotatePhotoFile(file, rotation));
      }
      setOrientation({ key: image.key, degrees: 0 });
      notifyAdmin("Rotação salva.", "success");
    } catch (error) {
      console.error("[PHOTO] rotation save failed", error);
      setDownloadError("Não foi possível salvar a rotação. A foto original foi mantida.");
    } finally { setSavingRotation(false); }
  };
  const sideways = rotation === 90 || rotation === 270;
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const zoomRef = useRef(1);
  const viewportRef = useRef<HTMLDivElement>(null);
  const photoRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ id: number; x: number; y: number; pan: { x: number; y: number } } | null>(null);
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);

  const clampPan = useCallback((x: number, y: number, level: number) => {
    const viewport = viewportRef.current;
    const photo = photoRef.current;
    if (!viewport || !photo?.naturalWidth || !photo.naturalHeight || level <= 1) return { x: 0, y: 0 };
    const width = sideways ? photo.naturalHeight : photo.naturalWidth;
    const height = sideways ? photo.naturalWidth : photo.naturalHeight;
    const fit = Math.min(viewport.clientWidth / width, viewport.clientHeight / height);
    const maxX = Math.max(0, (width * fit * level - viewport.clientWidth) / 2);
    const maxY = Math.max(0, (height * fit * level - viewport.clientHeight) / 2);
    return { x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) };
  }, [sideways]);

  const changeZoom = useCallback((value: number) => {
    const next = Math.max(1, Math.min(5, value));
    zoomRef.current = next;
    setZoom(next);
    setPan(current => clampPan(current.x, current.y, next));
  }, [clampPan]);

  const resetZoom = useCallback(() => {
    zoomRef.current = 1;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    pointers.current.clear();
    drag.current = null;
    pinch.current = null;
  }, []);

  useEffect(() => { resetZoom(); }, [image.key, resetZoom]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!url || !viewport) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      changeZoom(zoomRef.current * (event.deltaY < 0 ? 1.2 : 1 / 1.2));
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      setPan(current => clampPan(current.x, current.y, zoomRef.current));
    }) : null;
    observer?.observe(viewport);
    return () => {
      viewport.removeEventListener("wheel", onWheel);
      observer?.disconnect();
    };
  }, [url, detached, changeZoom, clampPan]);

  const pointerDistance = () => {
    const [a, b] = Array.from(pointers.current.values());
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (pointers.current.size >= 2) return;
    // A foto recebe o gesto diretamente, como no visualizador de Atendimentos.
    // Não iniciar o drag nativo de imagem nem selecionar conteúdo do modal.
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      drag.current = null;
      pinch.current = { distance: pointerDistance(), zoom: zoomRef.current };
    } else {
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pan };
    }
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLImageElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    event.preventDefault();
    event.stopPropagation();
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && pointers.current.size === 2 && pinch.current.distance > 0) {
      changeZoom(pinch.current.zoom * pointerDistance() / pinch.current.distance);
      return;
    }
    const start = drag.current;
    if (start?.id === event.pointerId && zoomRef.current > 1) {
      setPan(clampPan(start.pan.x + event.clientX - start.x, start.pan.y + event.clientY - start.y, zoomRef.current));
    }
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLImageElement>) => {
    const wasTracked = pointers.current.delete(event.pointerId);
    if (drag.current?.id === event.pointerId) drag.current = null;
    if (pointers.current.size < 2) pinch.current = null;
    // Continue moving with the remaining finger after a pinch.
    if (wasTracked && pointers.current.size === 1 && !drag.current && zoomRef.current > 1) {
      const [id, point] = Array.from(pointers.current.entries())[0];
      drag.current = { id, x: point.x, y: point.y, pan };
    }
    if (event.type !== "lostpointercapture" && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };
  const viewportProps = {
    ref: viewportRef,
    onDragStartCapture: (event: ReactDragEvent<HTMLDivElement>) => event.preventDefault(),
    "data-no-dialog-drag": true,
    "data-wheel-zoom": true,
    style: { containerType: "size" as const, touchAction: "none", userSelect: "none" as const },
    "aria-label": "Foto — use a roda do mouse, dois dedos ou os controles de zoom",
  };

  const rotatePhoto = (delta: number) => {
    setOrientation(current => ({
      key: image.key,
      degrees: ((current.key === image.key ? current.degrees : 0) + delta + 360) % 360,
    }));
    setPan({ x: 0, y: 0 });
    drag.current = null;
    pinch.current = null;
  };
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!detached) return;
    const { popup, host } = detached;
    const target = host.ownerDocument;
    const observer = new MutationObserver(() => {
      if (!popup.closed) syncImageWindowTheme(target);
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "lang"] });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    const shell = document.querySelector("[data-admin-shell]");
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ["class", "data-theme"] });
    const closePopup = () => { if (!popup.closed) popup.close(); };
    window.addEventListener("pagehide", closePopup);
    // Detect the browser's own close button without making network requests.
    const timer = window.setInterval(() => {
      let unavailable = popup.closed;
      if (!unavailable) {
        try { unavailable = popup.document !== target; } catch { unavailable = true; }
      }
      if (unavailable) {
        window.clearInterval(timer);
        setDetached(null);
        onCloseRef.current();
      }
    }, 500);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("pagehide", closePopup);
      closePopup();
    };
  }, [detached]);

  useEffect(() => {
    if (detached && !detached.popup.closed) {
      detached.host.ownerDocument.title = `${image.name || "Imagem da OS"} • Union World`;
      detached.popup.focus();
    }
    setDownloadMenuOpen(false);
    setDownloadError("");
  }, [image.key, image.name, detached]);

  const detachImage = () => {
    if (!url || detached) return;
    const next = openOrderImageWindow();
    if (!next) {
      notifyAdmin("O navegador bloqueou a janela. Permita pop-ups da Union World e tente novamente.", "error");
      return;
    }
    setDownloadMenuOpen(false);
    setDetached(next);
    next.popup.focus();
  };

  const reintegrateImage = () => {
    setDownloadMenuOpen(false);
    setDetached(null);
    window.focus();
  };

  const download = async (format: OrderImageDownloadFormat) => {
    if (busyFormat) return;
    setBusyFormat(format);
    setDownloadError("");
    try {
      if (baseRotation !== 0) {
        const source = await loadOrderImageBlob(image);
        const corrected = await rotatePhotoFile(new File([source.blob], source.fileName, {type:source.blob.type}), baseRotation);
        await downloadOrderImage({...image,file:corrected}, format, 0);
      } else await downloadOrderImage(image, format, 0);
    } catch (error) {
      console.error("[ORDER_IMAGES] individual download failed", error);
      setDownloadError("Não foi possível baixar esta imagem.");
    } finally {
      setBusyFormat(null);
    }
  };

  const rotationActions = url ? <>
    <button type="button" aria-label="Girar foto à esquerda" title="Girar foto à esquerda"
      disabled={savingRotation} onClick={() => rotatePhoto(-90)}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-primary">
      <RotateCcw size={16}/>
    </button>
    <button type="button" aria-label="Girar foto à direita" title="Girar foto à direita"
      disabled={savingRotation} onClick={() => rotatePhoto(90)}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-primary">
      <RotateCw size={16}/>
    </button>
  </> : null;

  // Reserve a separate footer slot so rotating never shifts the header controls.
  const saveRotationAction = url && (onSaveRotation || saveOrientation) ? <div className="flex shrink-0 items-center justify-end">
    <AdminButton variant="primary" size="sm" loading={savingRotation}
      disabled={deltaRotation === 0 || savingRotation}
      className={deltaRotation === 0 && !savingRotation ? "invisible" : undefined}
      onClick={() => void saveRotation()} aria-label="Salvar rotação" title="Salvar rotação">
      Salvar rotação
    </AdminButton>
  </div> : null;

  const zoomActions = url ? <div role="group" aria-label="Controles de zoom" className="flex shrink-0 items-center justify-center gap-1 pt-2 text-white">
    <button type="button" aria-label="Reduzir zoom" title="Reduzir zoom" disabled={zoom <= 1}
      onClick={() => changeZoom(zoomRef.current / 1.25)}
      className="rounded-md p-2 hover:bg-white/15 disabled:opacity-35"><ZoomOut size={18}/></button>
    <span className="min-w-12 text-center text-xs font-semibold tabular-nums" aria-live="polite">{Math.round(zoom * 100)}%</span>
    <button type="button" aria-label="Ampliar zoom" title="Ampliar zoom" disabled={zoom >= 5}
      onClick={() => changeZoom(zoomRef.current * 1.25)}
      className="rounded-md p-2 hover:bg-white/15 disabled:opacity-35"><ZoomIn size={18}/></button>
    <button type="button" aria-label="Restaurar zoom" title="Restaurar zoom" disabled={zoom <= 1}
      onClick={resetZoom}
      className="rounded-md border-l border-white/20 p-2 hover:bg-white/15 disabled:opacity-35"><Scan size={17}/></button>
  </div> : null;

  // Swap the available axes before rotating a quarter turn, so wide and tall
  // photos remain fully visible in both the modal and the detached window.
  const rotatedPhoto = url ? <img
    ref={photoRef} src={url} alt={image.name} draggable={false}
    onDragStart={event => event.preventDefault()}
    onPointerDown={onPointerDown} onPointerMove={onPointerMove}
    onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={onPointerEnd}
    onDoubleClick={() => zoomRef.current > 1 ? resetZoom() : changeZoom(2)}
    className="absolute left-1/2 top-1/2 max-h-none max-w-none select-none object-contain active:cursor-grabbing [-webkit-user-drag:none]"
    style={{
      pointerEvents: "auto",
      touchAction: "none",
      userSelect: "none",
      cursor: zoom > 1 ? "grab" : "zoom-in",
      width: sideways ? "100cqh" : "100cqw",
      height: sideways ? "100cqw" : "100cqh",
      transform: `translate3d(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px), 0) rotate(${rotation}deg) scale(${zoom})`,
    }}
  /> : <LoadingSpinner size="sm" />;

  const downloadActions = (
      <div
        className="relative"
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDownloadMenuOpen(false);
          }
        }}
      >
        <button
          type="button"
          disabled={Boolean(busyFormat)}
          aria-label="Baixar imagem"
          aria-haspopup="menu"
          aria-expanded={downloadMenuOpen}
          title={busyFormat ? "Preparando download..." : "Baixar imagem"}
          onClick={() => setDownloadMenuOpen(open => !open)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:cursor-wait disabled:opacity-60"
        >
          <Download size={15} />
        </button>
        {downloadMenuOpen && (
          <div
            role="menu"
            className="absolute right-0 top-[calc(100%+0.35rem)] z-[230] w-52 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl"
          >
            {ORDER_IMAGE_DOWNLOAD_OPTIONS.map(([format, label]) => (
              <button
                key={format}
                type="button"
                role="menuitem"
                disabled={Boolean(busyFormat)}
                onClick={() => {
                  setDownloadMenuOpen(false);
                  void download(format);
                }}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-primary-soft hover:text-primary focus:bg-primary-soft focus:text-primary disabled:pointer-events-none disabled:opacity-50"
              >
                <Download size={14} className="shrink-0" />
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
  );

  if (detached) return createPortal(
    <section data-order-image-detached="true" className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold">{image.name || "Visualizar imagem"}</h1>
          <p className="text-xs text-muted-foreground">Janela destacada</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <AdminButton variant="secondary" size="sm" onClick={reintegrateImage} title="Reintegrar a imagem ao modal da OS">
            <PanelTop size={15}/> Reintegrar ao CRM
          </AdminButton>
          {navigation}
          {rotationActions}
          {downloadActions}
          <button type="button" aria-label="Fechar janela destacada" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"><X size={17}/></button>
        </div>
      </header>
      {downloadError && <div className="m-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{downloadError}</div>}
      <main className="flex min-h-0 flex-1 flex-col bg-[#0d1b2e] p-2">
        <div {...viewportProps} className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden">
          {rotatedPhoto}
        </div>
        {zoomActions}
      </main>
      {saveRotationAction && <footer className="shrink-0 border-t border-border px-4 py-2">{saveRotationAction}</footer>}
    </section>, detached.host,
  );

  return url ? <AdminDialog
    open
    onClose={onClose}
    title={image.name || "Visualizar imagem"}
    description={description}
    minimizedDescription={image.name || "Imagem da OS"}
    className="max-w-6xl"
    footer={saveRotationAction}
    footerClassName="!py-2"
    headerActions={<>
      {(image.kind === "equipment" || image.kind === "label") && <AdminButton
        variant="secondary" size="sm" aria-label="Destacar janela" title="Abrir a foto em uma janela independente"
        className="hidden md:inline-flex" onClick={detachImage}>
        <ExternalLink size={15}/> <span>Destacar janela</span>
      </AdminButton>}
      {navigation}
      {rotationActions}
      {downloadActions}
    </>}
  >
    {downloadError && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">{downloadError}</div>}
    <div className="rounded-xl bg-[#0d1b2e] p-2">
      <div {...viewportProps} className="relative h-[min(66dvh,700px)] w-full overflow-hidden">
        {rotatedPhoto}
      </div>
      {zoomActions}
    </div>
  </AdminDialog> : null;
}
