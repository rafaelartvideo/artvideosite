import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera, ImagePlus, Trash2 } from "lucide-react";
import { AdminButton, AdminSectionEmpty, Section } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { DeviceCaptureBridge } from "@/features/orders/presentation/DeviceCaptureBridge";
import { OrderImageLightbox } from "@/features/orders/presentation/OrderImages";
import { deleteRequestImage, listRequestImages, uploadRequestImage, validateRequestImage, REQUEST_IMAGE_ACCEPT, type RequestImageDraft } from "../infrastructure/customer-requests.repository";

const MAX_SELECTION = 20;

function ImagePreview({ url, name, file, onRemove }: { url: string; name: string; file?: File; onRemove?: () => void }) {
  const [viewing, setViewing] = useState(false);
  return <div className="relative w-24 shrink-0 overflow-hidden rounded-lg border border-border">
    <button type="button" className="block h-20 w-full cursor-zoom-in" aria-label={`Visualizar ${name}`} onClick={() => setViewing(true)}>
      <img src={url} alt={name} className="h-full w-full object-contain" />
    </button>
    {onRemove && <button type="button" className="absolute right-1 top-1 rounded-md bg-background/90 p-1.5 hover:text-destructive" title="Remover imagem" aria-label={`Remover ${name}`} onClick={onRemove}><Trash2 size={14}/></button>}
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
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const captured = useRef(new Map<File, string>());
  const captureDrafts = useRef(new Map<number, RequestImageDraft>());
  const [failed, setFailed] = useState<RequestImageDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const queryKey = ["customer-request-images", organizationId, requestId];
  const query = useQuery({
    queryKey,
    queryFn: () => listRequestImages(organizationId, requestId),
    staleTime: 60_000,
    refetchInterval: 240_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const run = async (action: () => Promise<void>) => {
    if (!canUpload || busy.current) throw new Error("Aguarde a operação anterior terminar.");
    busy.current = true;
    setSaving(true);
    try { await action(); }
    finally { busy.current = false; setSaving(false); void refresh(); }
  };
  const saveLocal = async (drafts: RequestImageDraft[]) => {
    if (!drafts.length) return;
    try {
      await run(async () => {
        const errors: RequestImageDraft[] = [];
        for (const draft of drafts) {
          try { await uploadRequestImage(organizationId, requestId, draft); }
          catch { errors.push(draft); }
        }
        setFailed(previous => [...previous.filter(item => !drafts.some(draft => draft.id === item.id)), ...errors]);
        if (errors.length) notifyAdmin("Algumas imagens não foram enviadas. Tente novamente.", "error");
        else notifyAdmin("Imagens anexadas ao pedido.", "success");
      });
    } catch (error) { notifyAdmin(error instanceof Error ? error.message : "Não foi possível enviar as imagens.", "error"); }
  };
  const choose = (list: FileList | null) => {
    try {
      const files = Array.from(list || []);
      files.forEach(validateRequestImage);
      if (files.length > MAX_SELECTION) throw new Error(`Selecione até ${MAX_SELECTION} imagens por envio.`);
      void saveLocal(files.map(file => ({ id: crypto.randomUUID(), file })));
    } catch (error) { notifyAdmin(error instanceof Error ? error.message : "Não foi possível selecionar as imagens.", "error"); }
  };
  const saveCapture = async (file: File, eventId?: number) => {
    validateRequestImage(file);
    const draft = (eventId === undefined ? undefined : captureDrafts.current.get(eventId)) || { id: crypto.randomUUID(), file };
    if (eventId !== undefined) captureDrafts.current.set(eventId, draft);
    await run(async () => {
      const path = await uploadRequestImage(organizationId, requestId, draft);
      captured.current.set(file, path);
      if (eventId !== undefined) captureDrafts.current.delete(eventId);
    });
  };
  const removeSaved = async (path: string) => {
    await run(async () => {
      await deleteRequestImage(organizationId, requestId, path);
      for (const [file, savedPath] of captured.current) {
        if (savedPath === path) captured.current.delete(file);
      }
      queryClient.setQueryData<Awaited<ReturnType<typeof listRequestImages>>>(queryKey, previous => previous?.filter(image => image.path !== path));
    });
  };
  const confirmRemove = async () => {
    if (!confirmPath) return;
    try {
      await removeSaved(confirmPath);
      setConfirmPath(null);
      notifyAdmin("Imagem removida.", "success");
    } catch (error) { notifyAdmin(error instanceof Error ? error.message : "Não foi possível remover a imagem.", "error"); }
  };
  return <Section title="Imagens" actions={canUpload && <>
    <AdminButton variant="secondary" size="sm" aria-label="Anexar" disabled={saving} onClick={() => input.current?.click()}><ImagePlus size={15}/> Anexar</AdminButton>
    <AdminButton variant="secondary" size="sm" className="md:hidden" aria-label="Tirar foto" disabled={saving} onClick={() => camera.current?.click()}><Camera size={15}/> Tirar foto</AdminButton>
    <DeviceCaptureBridge context="customer_request" standalonePhotos disabled={saving}
      onSerial={() => undefined} onPhoto={(file, _kind, _quoteItemId, eventId) => saveCapture(file, eventId)}
      onRemoveCapturedPhoto={async file => { const path = captured.current.get(file); if (path) await removeSaved(path); }}
      isCapturedPhotoPresent={file => captured.current.has(file)} />
    <input ref={input} type="file" multiple accept={REQUEST_IMAGE_ACCEPT} className="hidden" onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
    <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={event => { choose(event.target.files); event.currentTarget.value = ""; }} />
  </>}>
    <div className="min-w-0 space-y-3">
      {query.isPending && <AdminSectionEmpty>Carregando imagens...</AdminSectionEmpty>}
      {query.isError && <p role="alert" className="text-center text-sm text-destructive">Não foi possível carregar as imagens. <button type="button" className="underline" onClick={() => void query.refetch()}>Tentar novamente</button></p>}
      {query.data?.length ? <div className="flex flex-wrap gap-2">{query.data.map(image => <ImagePreview key={image.path} url={image.url} name={image.name} onRemove={canUpload && !saving ? () => setConfirmPath(image.path) : undefined}/>)}</div> : !query.isPending && !query.isError && !saving && !failed.length && <AdminSectionEmpty>Nenhuma imagem anexada.</AdminSectionEmpty>}
      {saving && <p role="status" className="text-center text-sm text-muted-foreground">Salvando alterações...</p>}
      {confirmPath && <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-sm text-foreground">Remover esta imagem?</p>
        <AdminButton variant="secondary" size="sm" disabled={saving} onClick={() => setConfirmPath(null)}>Cancelar</AdminButton>
        <AdminButton variant="secondary" size="sm" disabled={saving} onClick={() => void confirmRemove()}><Trash2 size={15}/> Remover</AdminButton>
      </div>}
      {failed.length > 0 && <div className="space-y-2">
        <p role="alert" className="text-sm text-destructive">Imagens não enviadas</p>
        <div className="flex flex-wrap gap-2">{failed.map(draft => <DraftPreview key={draft.id} draft={draft} onRemove={saving ? undefined : () => setFailed(previous => previous.filter(item => item.id !== draft.id))}/>)}</div>
        <AdminButton variant="secondary" size="sm" disabled={saving || !canUpload} onClick={() => void saveLocal(failed)}>Tentar novamente</AdminButton>
      </div>}
    </div>
  </Section>;
}
