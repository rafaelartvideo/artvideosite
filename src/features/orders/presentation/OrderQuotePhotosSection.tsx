import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, Play, Trash2, X } from "lucide-react";
import { AdminButton, AdminDialog, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { OrderImageLightbox } from "./OrderImages";
import { isOrderVideoFile, MAX_ORDER_VIDEOS, ORDER_VIDEO_ACCEPT } from "../domain/order-image";
import { useCrmMediaRotation,rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { OrderPhotosSkeleton } from "./OrdersSkeletons";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  addOrderQuotePhoto, listOrderQuotePhotos, removeOrderQuotePhoto,
  validateOrderQuotePhoto, type OrderQuotePhoto,
} from "../infrastructure/order-quote-photos.repository";

const MAX_PHOTOS = 20;

function PendingPhotoPreview({ file,onReplace }: { file: File;onReplace?:(file:File)=>void }) {
  const [viewing,setViewing]=useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  if (isOrderVideoFile(file)) return <div className="flex h-20 w-24 items-center justify-center bg-slate-900 text-white" aria-label={`Vídeo ${file.name}`}><Play size={22} fill="currentColor"/></div>;
  return url ? <><button type="button" className="block w-full cursor-zoom-in" onClick={()=>setViewing(true)}><img src={url} alt={file.name} className="h-20 w-24 object-contain"/></button>{viewing&&<OrderImageLightbox image={{key:url,url,file,name:file.name}} onClose={()=>setViewing(false)} onSaveRotation={onReplace?rotated=>{onReplace(rotated);setViewing(false);}:undefined}/>}</> : <div className="h-20 w-24 bg-muted"/>;
}

function QuotePhotoThumb({photo,index}:{photo:OrderQuotePhoto;index:number}){
 const rotation=useCrmMediaRotation(photo.mediaId);
 if(photo.isVideo)return <div className="relative flex h-20 w-24 items-center justify-center overflow-hidden bg-slate-900 text-white"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/60 ring-1 ring-white/25"><Play size={16} fill="currentColor" className="ml-0.5"/></span></div>;
 return <div className="relative h-20 w-24 overflow-hidden" style={{containerType:"size"}}><img src={photo.url} alt={`Foto ${index+1} do orçamento`} style={rotatedThumbnailStyle(rotation.degrees)} className="object-contain" loading="lazy"/></div>;
}

export function OrderQuotePhotosSection({
  organizationId, orderId, canUpload, canRemove, quoteItemId, onUpload, inline = false,
}: {
  organizationId: string;
  orderId: string;
  canUpload: boolean;
  canRemove: boolean;
  quoteItemId?: string | null;
  onUpload?: (file:File, itemId:string)=>Promise<void>;
  inline?: boolean;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["orders", "quote-photos", organizationId, orderId] as const;
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [viewing, setViewing] = useState<OrderQuotePhoto | null>(null);
  const [removeTarget, setRemoveTarget] = useState<OrderQuotePhoto | null>(null);

  useEffect(() => {
    setSelected([]);
    setViewing(null);
    setRemoveTarget(null);
  }, [organizationId, orderId]);

  const { data: allPhotos = [], isLoading, error } = useQuery({
    queryKey,
    queryFn: () => listOrderQuotePhotos(organizationId, orderId),
    enabled: Boolean(organizationId && orderId),
    staleTime: 120_000,
    refetchOnWindowFocus: false,
  });

  const photos=quoteItemId===undefined ? allPhotos : allPhotos.filter(photo=>photo.quoteItemId===quoteItemId);
  const choose = (files: FileList | null) => {
    const next = Array.from(files || []);
    if (!next.length) return;
    try {
      next.forEach(validateOrderQuotePhoto);
      const videosNow = photos.filter(photo => photo.isVideo).length + selected.filter(isOrderVideoFile).length;
      const photosNow = photos.length + selected.length - videosNow;
      const videosNext = next.filter(isOrderVideoFile).length;
      if (photosNow + next.length - videosNext > MAX_PHOTOS) {
        throw new Error(`São permitidas até ${MAX_PHOTOS} fotos por serviço.`);
      }
      if (videosNow + videosNext > MAX_ORDER_VIDEOS) {
        throw new Error(`São permitidos até ${MAX_ORDER_VIDEOS} vídeos por serviço.`);
      }
      setSelected(previous => [...previous, ...next]);
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível selecionar as fotos."), "error");
    }
  };

  const upload = async () => {
    if (!canUpload || uploading || !selected.length) return;
    setUploading(true);
    let sent = 0;
    try {
      for (const file of selected) {
        if(quoteItemId && onUpload) await onUpload(file,quoteItemId);
        else await addOrderQuotePhoto(organizationId, orderId, file,quoteItemId||undefined);
        sent++;
      }
      setSelected([]);
      notifyAdmin(`${sent} ${sent === 1 ? "foto adicionada" : "fotos adicionadas"} ao orçamento.`, "success");
    } catch (error) {
      // Preserve only the files that were not sent.
      setSelected(previous => previous.slice(sent));
      notifyAdmin(systemErrorMessage(error, "Não foi possível enviar todas as fotos."), "error");
    } finally {
      setUploading(false);
      if (sent) await queryClient.invalidateQueries({ queryKey });
    }
  };

  const remove = async () => {
    if (!removeTarget || removing || !canRemove) return;
    setRemoving(true);
    try {
      await removeOrderQuotePhoto(removeTarget.id);
      setRemoveTarget(null);
      if (viewing?.id === removeTarget.id) setViewing(null);
      await queryClient.invalidateQueries({ queryKey });
      notifyAdmin("Foto removida do orçamento.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível remover a foto."), "error");
    } finally {
      setRemoving(false);
    }
  };

  return <>
    <div className={inline?"space-y-2 border-t border-border/60 pt-3":"space-y-3"}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
        {inline && <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Fotos do serviço no orçamento</p>}
        {canUpload && <div className="flex shrink-0 items-center gap-1">
          <input ref={fileRef} className="hidden" type="file" multiple
            accept={"image/jpeg,image/png,image/webp,image/heic,image/heif," + ORDER_VIDEO_ACCEPT}
            onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
          <input ref={cameraRef} className="hidden" type="file" accept="image/*,video/*" capture="environment"
            onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
          <AdminButton variant="tertiary" size="sm" className="!gap-1 !px-2" disabled={uploading || photos.length + selected.length >= MAX_PHOTOS}
            aria-label="Selecionar fotos do serviço" title="Selecionar fotos" onClick={() => fileRef.current?.click()}><ImagePlus size={15} className="shrink-0"/><span className="hidden md:inline">Selecionar</span></AdminButton>
          <AdminButton variant="tertiary" size="sm" className="md:hidden !px-2" disabled={uploading || photos.length + selected.length >= MAX_PHOTOS} aria-label="Fotografar serviço" title="Usar câmera"
            onClick={() => cameraRef.current?.click()}><Camera size={15} className="shrink-0"/></AdminButton>
        </div>}
        </div>
        {selected.length > 0 && <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
          <p className="text-xs font-semibold">Prévia antes de enviar ({selected.length})</p>
          <div className="flex flex-wrap gap-2">
            {selected.map((file, index) => <div key={file.name + "-" + file.lastModified + "-" + index} className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-border bg-card">
              <PendingPhotoPreview file={file} onReplace={!uploading&&canUpload?rotated=>setSelected(old=>old.map((item,i)=>i===index?rotated:item)):undefined}/>
              <p className="truncate px-2 py-1.5 text-[11px] text-muted-foreground" title={file.name}>{file.name}</p>
              <button type="button" disabled={uploading} aria-label={`Retirar ${file.name} da seleção`}
                onClick={() => setSelected(files => files.filter((_, i) => i !== index))}
                className="absolute right-1 top-1 rounded-md bg-background/90 p-1.5 text-foreground shadow-sm hover:text-destructive disabled:opacity-50">
                <X size={13}/>
              </button>
            </div>)}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <BtnSecondary disabled={uploading} onClick={() => setSelected([])}>Cancelar</BtnSecondary>
            <BtnPrimary disabled={uploading} loading={uploading} onClick={() => void upload()}>
              {uploading ? "Enviando fotos" : `Enviar ${selected.length} ${selected.length === 1 ? "foto" : "fotos"}`}
            </BtnPrimary>
          </div>
        </div>}
        {isLoading && <OrderPhotosSkeleton />}
        {error && <p role="alert" className="text-xs text-destructive">
          {systemErrorMessage(error, "Não foi possível carregar as fotos do orçamento.")}
        </p>}
        {!isLoading && !error && !photos.length && !selected.length &&
          <p className="py-2 text-center text-xs text-muted-foreground">Nenhuma foto neste serviço.</p>}
        {photos.length > 0 && <div className="flex flex-wrap gap-2">
          {photos.map((photo, index) => <div key={photo.id} className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-border bg-card">
            <button type="button" onClick={() => setViewing(photo)} className="block w-full"
              aria-label={`Visualizar foto ${index + 1} do orçamento`}>
              <QuotePhotoThumb photo={photo} index={index}/>
            </button>
            <div className="flex items-center justify-between gap-1 px-1.5 py-1">
              <span className="truncate text-[11px] text-muted-foreground" title={photo.fileName}>Foto {index + 1}</span>
              {canRemove && <button type="button" className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label={`Remover foto ${index + 1}`} onClick={() => setRemoveTarget(photo)}>
                <Trash2 size={14}/>
              </button>}
            </div>
          </div>)}
        </div>}
      </div>
    </div>
    {viewing&&<OrderImageLightbox image={{key:viewing.id,mediaId:viewing.mediaId,url:viewing.url,name:viewing.fileName,media:viewing.isVideo?{mime_type:"video/mp4",file_name:viewing.fileName}:undefined} as any} description={viewing.isVideo?"Vídeo do orçamento":"Foto do orçamento"} onClose={()=>setViewing(null)}/>}
    <AdminDialog open={Boolean(removeTarget)} onClose={() => { if (!removing) setRemoveTarget(null); }}
      title="Remover foto" description="A foto será retirada deste orçamento."
      footer={<div className="flex justify-end gap-2">
        <BtnSecondary disabled={removing} onClick={() => setRemoveTarget(null)}>Cancelar</BtnSecondary>
        <BtnPrimary disabled={removing} loading={removing} onClick={() => void remove()}>Remover foto</BtnPrimary>
      </div>}>
      <p className="text-sm text-muted-foreground">Confirma a exclusão desta foto do orçamento?</p>
    </AdminDialog>
  </>;
}
