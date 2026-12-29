import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, ImagePlus, X } from "lucide-react";
import { AdminButton, BtnPrimary } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { DeviceCaptureBridge } from "@/features/orders/presentation/DeviceCaptureBridge";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";
import { listRequestImages, uploadRequestImage, validateRequestImage, REQUEST_IMAGE_ACCEPT, type RequestImageDraft } from "../infrastructure/customer-requests.repository";

const MAX_SELECTION = 20;

function ImagePreview({ url, name, file, onRemove }: { url: string; name: string; file?: File; onRemove?: () => void }) {
  const [viewing, setViewing] = useState(false);
  return <div className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-border">
    <button type="button" className="block h-20 w-full cursor-zoom-in" aria-label={`Visualizar ${name}`} onClick={() => setViewing(true)}>
      <img src={url} alt={name} className="h-full w-full object-contain" />
    </button>
    {onRemove && <button type="button" className="absolute right-1 top-1 rounded-md bg-background/90 p-1.5 hover:text-destructive" aria-label={`Remover ${name}`} onClick={onRemove}><X size={14}/></button>}
    {viewing && <OrderImageLightbox image={{ key: url, url, name, file }} description="Imagem do pedido avulso" onClose={() => setViewing(false)} />}
  </div>;
}
function DraftPreview({ draft, onRemove }: { draft: RequestImageDraft; onRemove?: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(draft.file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [draft.file]);
  return url ? <ImagePreview url={url} name={draft.file.name} file={draft.file} onRemove={onRemove}/> : null;
}

export function RequestImagePicker({ files, onChange, disabled }: {
  files: RequestImageDraft[]; onChange: (files: RequestImageDraft[]) => void; disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const latest = useRef(files);
  latest.current = files;
  const busy = useRef(disabled);
  busy.current = disabled;
  const change = (next: RequestImageDraft[]) => { latest.current = next; onChange(next); };
  const add = (next: File[]) => {
    if (busy.current) throw new Error("Aguarde o envio terminar.");
    next.forEach(validateRequestImage);
    if (latest.current.length + next.length > MAX_SELECTION) throw new Error(`Selecione até ${MAX_SELECTION} imagens por envio.`);
    change([...latest.current, ...next.map(file => ({ id: crypto.randomUUID(), file }))]);
  };
  const choose = (list: FileList | null) => {
    try { add(Array.from(list || [])); }
    catch (error) { notifyAdmin(error instanceof Error ? error.message : "Não foi possível selecionar as imagens.", "error"); }
  };
  const remove = (file: File) => {
    if (busy.current) throw new Error("Aguarde o envio terminar.");
    change(latest.current.filter(draft => draft.file !== file));
  };
  const full = disabled || files.length >= MAX_SELECTION;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs font-bold text-foreground">Imagens <span className="font-normal text-muted-foreground">(opcional)</span></span>
      <div className="flex flex-wrap items-center gap-2">
        <AdminButton variant="secondary" size="sm" disabled={full} onClick={() => input.current?.click()}><ImagePlus size={15}/> Anexar</AdminButton>
        <AdminButton variant="secondary" size="sm" className="md:hidden" disabled={full} onClick={() => camera.current?.click()}><Camera size={15}/> Tirar foto</AdminButton>
        <DeviceCaptureBridge context="customer_request" standalonePhotos disabled={full}
          onSerial={() => undefined} onPhoto={file => add([file])}
          onRemoveCapturedPhoto={remove} isCapturedPhotoPresent={file => latest.current.some(draft => draft.file === file)} />
      </div>
      <input ref={input} type="file" multiple accept={REQUEST_IMAGE_ACCEPT} className="hidden" onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
    </div>
    {files.length > 0 && <div className="flex flex-wrap gap-2">{files.map(draft => <DraftPreview key={draft.id} draft={draft} onRemove={disabled ? undefined : () => remove(draft.file)} />)}</div>}
  </div>;
}

export function RequestSavedImages({ organizationId, requestId, canUpload }: { organizationId: string; requestId: string; canUpload: boolean }) {
  const [files, setFiles] = useState<RequestImageDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const query = useQuery({
    queryKey: ["customer-request-images", organizationId, requestId],
    queryFn: () => listRequestImages(organizationId, requestId),
    staleTime: 60_000,
    refetchInterval: 240_000,
  });
  const upload = async () => {
    if (saving || !canUpload || !files.length) return;
    setSaving(true);
    try {
      for (const draft of files) {
        await uploadRequestImage(organizationId, requestId, draft);
        setFiles(previous => previous.filter(item => item.id !== draft.id));
      }
      notifyAdmin("Imagens anexadas ao pedido.", "success");
    } catch {
      notifyAdmin("Não foi possível enviar todas as imagens. Tente novamente com as imagens pendentes.", "error");
    } finally { setSaving(false); void query.refetch(); }
  };
  return <div className="space-y-3 border-t border-border pt-4">
    {query.isPending && <p className="text-sm text-muted-foreground">Carregando imagens...</p>}
    {query.isError && <p role="alert" className="text-sm text-destructive">Não foi possível carregar as imagens. <button type="button" className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
    {query.data?.length ? <div className="flex flex-wrap gap-2">{query.data.map(image => <ImagePreview key={image.path} url={image.url} name={image.name}/>)}</div> : !query.isPending && !query.isError && <p className="text-sm text-muted-foreground">Nenhuma imagem anexada.</p>}
    {canUpload && <><RequestImagePicker files={files} onChange={setFiles} disabled={saving}/>{files.length > 0 && <div className="flex justify-end"><BtnPrimary loading={saving} disabled={saving} onClick={() => void upload()}>Anexar imagens</BtnPrimary></div>}</>}
  </div>;
}
