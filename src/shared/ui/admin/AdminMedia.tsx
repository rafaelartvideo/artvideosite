import React, { useEffect, useRef, useState } from "react";
import { Camera, Image as ImageIcon, Package, Tag, Trash2, Upload } from "lucide-react";
import { useCrmMediaRotation, rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { salesHomologationImage } from "@/shared/domain/catalog-homologation-image";
import { supabaseErrorMessage, uploadMediaFile, type MediaBucket } from "@/shared/infrastructure/media.repository";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";

export function ImageUpload({ bucket, currentMediaId, onUpload, label = "Imagem", canUpload = true, organizationId, photoActions = false, onRemove, removeIconOnly = false, coverFill = false }: {
  bucket: MediaBucket; currentMediaId?: string | null; onUpload: (mediaId: string) => void; onRemove?: () => void; label?: string; canUpload?: boolean; organizationId?: string | null; photoActions?: boolean; removeIconOnly?: boolean; coverFill?: boolean;
}) {
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const { url: currentUrl } = useMediaUrl(currentMediaId);
  const rotation=useCrmMediaRotation(currentMediaId);

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setPreviewUrl(URL.createObjectURL(file));
    setUploading(true);
    try {
      const mediaId = await uploadMediaFile(bucket, file, organizationId);
      onUpload(mediaId);
      setPreviewUrl(null);
      notifyAdmin("Imagem enviada. Salve o cadastro para confirmar a alteração.", "success");
    } catch (error) {
      console.error("[MEDIA] image upload error:", error);
      setPreviewUrl(null);
      notifyAdmin(`Erro ao enviar imagem: ${supabaseErrorMessage(error)}`, "error");
    } finally {
      setUploading(false);
      input.value = "";
    }
  };

  const displayUrl = previewUrl || (currentMediaId ? currentUrl : null);
  const saveRotation = async (file: File) => {
    if (!canUpload || uploading || !currentMediaId) throw new Error("Imagem não disponível para edição.");
    setUploading(true);
    try {
      const mediaId = await uploadMediaFile(bucket, file, organizationId);
      onUpload(mediaId);
      setViewing(false);
    } finally { setUploading(false); }
  };
  const handleRemove = () => {
    if (uploading || !canUpload || !onRemove || !currentMediaId) return;
    setPreviewUrl(null);
    onRemove();
    notifyAdmin("Imagem desvinculada. Clique em Salvar para confirmar.", "success");
  };
  return <div className={coverFill ? "flex w-full min-w-0 flex-col" : undefined}>
    <label className="block text-[11px] font-bold text-muted-foreground uppercase tracking-wider mb-2">{label}</label>
    {coverFill
      ? <div className="mb-2 flex h-32 max-h-32 w-full min-w-0 flex-none items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/40 p-1.5 sm:h-36 sm:max-h-36">
          {displayUrl
            ? <button type="button" onClick={() => setViewing(true)} className="relative h-full w-full" style={{containerType:"size"}} aria-label="Visualizar imagem"><img src={displayUrl} alt="Foto de capa do produto" style={rotatedThumbnailStyle(previewUrl?0:rotation.degrees)} className="object-contain" /></button>
            : <ImageIcon size={23} aria-label="Sem foto de capa" className="text-muted-foreground/60" />}
        </div>
      : displayUrl && <div className="mb-3 flex h-28 w-full max-w-44 items-center justify-center overflow-hidden rounded-xl border border-border bg-muted p-2"><button type="button" onClick={() => setViewing(true)} className="relative flex h-full w-full items-center justify-center" style={{containerType:"size"}} aria-label="Visualizar imagem"><img src={displayUrl} alt="" style={rotatedThumbnailStyle(previewUrl?0:rotation.degrees)} className="object-contain" /></button></div>}
    <input ref={inputRef} type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={handleFile} className="hidden" />
    <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={handleFile} className="hidden" />
    {canUpload && (removeIconOnly
      ? <div className="flex w-full min-w-0 items-center gap-2">
          <AdminButton
            variant="secondary"
            size="sm"
            onClick={() => inputRef.current?.click()}
            loading={uploading}
            aria-label={displayUrl ? "Trocar imagem" : "Adicionar imagem"}
            title={displayUrl ? "Trocar imagem" : "Adicionar imagem"}
            className="!h-9 min-w-0 flex-1 !px-1.5 border-primary/30 text-primary hover:bg-primary/5"
          ><Upload size={14} /> {displayUrl ? "Trocar" : "Adicionar"}</AdminButton>
          {photoActions && <AdminButton
            variant="secondary"
            size="sm"
            onClick={() => cameraInputRef.current?.click()}
            loading={uploading}
            aria-label="Abrir câmera para foto da capa"
            title="Câmera"
            className="!h-9 min-w-0 flex-1 !px-1.5 border-primary/30 text-primary hover:bg-primary/5"
          ><Camera size={14} /> Câmera</AdminButton>}
          {onRemove && Boolean(currentMediaId) && <AdminButton
            variant="secondary"
            size="sm"
            onClick={handleRemove}
            disabled={uploading}
            aria-label={`Remover ${label.toLowerCase()}`}
            title={`Remover ${label.toLowerCase()}`}
            className="!h-9 !w-9 !min-w-9 shrink-0 !p-0 border-destructive/30 text-destructive hover:bg-destructive/5"
          ><Trash2 size={16} /></AdminButton>}
        </div>
      : <div className="space-y-2">
          {photoActions ? <div className="grid w-full min-w-0 grid-cols-2 gap-2">
            <AdminButton variant="secondary" size="sm" onClick={() => inputRef.current?.click()} loading={uploading} loadingText="Enviando..." aria-label={displayUrl ? "Trocar imagem" : "Adicionar imagem"} title={displayUrl ? "Trocar imagem" : "Adicionar imagem"} className="h-[42px] w-full min-w-0 justify-center gap-1.5 border-primary/30 px-2 py-0 text-primary hover:bg-primary/5 md:px-3"><Upload size={18} className="shrink-0" /><span className="hidden text-xs md:inline">{displayUrl ? "Trocar" : "Adicionar"}</span></AdminButton>
            <AdminButton variant="secondary" size="sm" onClick={() => cameraInputRef.current?.click()} loading={uploading} loadingText="Enviando..." aria-label="Abrir câmera" title="Abrir câmera" className="h-[42px] w-full min-w-0 justify-center gap-1.5 border-primary/30 px-2 py-0 text-primary hover:bg-primary/5 md:px-3"><Camera size={18} className="shrink-0" /><span className="hidden text-xs md:inline">Câmera</span></AdminButton>
          </div> : <AdminButton variant="secondary" size="sm" onClick={() => inputRef.current?.click()} loading={uploading} loadingText="Enviando..." className="border-primary/30 text-primary hover:bg-primary/5"><Upload size={13} /> {displayUrl ? "Trocar imagem" : "Selecionar imagem"}</AdminButton>}
          {onRemove && Boolean(currentMediaId) && <AdminButton
            variant="secondary"
            size="sm"
            onClick={handleRemove}
            disabled={uploading}
            aria-label={`Remover ${label.toLowerCase()}`}
            title={`Remover ${label.toLowerCase()}`}
            className="border-destructive/30 text-destructive hover:bg-destructive/5"
          ><Trash2 size={16} /> Remover imagem</AdminButton>}
        </div>
    )}
    {viewing && displayUrl && <OrderImageLightbox image={{ key: currentMediaId || displayUrl, url: displayUrl, name: label }} initialRotation={previewUrl?0:rotation.degrees} description="Imagem do cadastro." onClose={() => setViewing(false)} onSaveRotation={canUpload && currentMediaId && !uploading ? saveRotation : undefined} />}
    {!coverFill && canUpload && onRemove && !currentMediaId && <p className="mt-2 text-[11px] text-muted-foreground">Sem imagem. Você pode deixar este campo vazio.</p>}
  </div>;
}

export function ProductAdminThumb({ mediaId, name, sku }: { mediaId: string | null; name: string; sku?: string | null }) {
  const { url } = useMediaUrl(mediaId);
  const illustration = salesHomologationImage(sku);
  const rotation=useCrmMediaRotation(mediaId);
  return url || illustration ? <span className="relative block size-10 shrink-0 overflow-hidden rounded-lg border border-border" style={{containerType:"size"}}><img src={url || illustration || ""} alt={name} style={rotatedThumbnailStyle(rotation.degrees)} className="object-contain"/></span> : <div className="w-10 h-10 bg-muted rounded-lg flex-shrink-0 border border-border flex items-center justify-center"><Package size={16} className="text-muted-foreground" /></div>;
}

export function BrandAdminLogo({ mediaId, name }: { mediaId: string | null; name: string }) {
  const { url } = useMediaUrl(mediaId);
  return url ? <img src={url} alt={name} className="h-12 w-auto object-contain max-w-full" /> : <div className="w-12 h-12 bg-muted rounded-lg flex-shrink-0 border border-border flex items-center justify-center"><Tag size={20} className="text-muted-foreground" /></div>;
}
