import { useEffect, useState } from "react";
import { Camera, FileText, ImagePlus, Trash2, Video } from "lucide-react";
import { LoadingSpinner } from "@/shared/ui/admin/AdminLoadingSpinner";
import { createPortal } from "react-dom";
import { UnionWhatsAppMediaViewer } from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import { removeMobileOrderEvidence, uploadMobileOrderDocument, type MobileOrderChecklistData } from "../infrastructure/order-mobile-checklist.gateway";

type Documents = NonNullable<MobileOrderChecklistData["documents"]>;
type Pairing = { id: string; token: string };
type Section = "attachments" | "situations";
type Notice = { type: "success" | "error"; text: string };

function UploadAction({
  title, camera = false, video = false, disabled, loading, accept, onFiles,
}: {
  title: string;
  camera?: boolean;
  video?: boolean;
  disabled: boolean;
  loading: boolean;
  accept: string;
  onFiles: (files: File[]) => void;
}) {
  return (
    <label aria-disabled={disabled} className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-xs font-black transition-colors ${disabled ? "cursor-not-allowed border-[#e0e5ec] bg-[#f4f6f9] text-[#9aa7b6]" : "border-[#0057e7]/25 bg-white text-[#0057e7] hover:bg-[#eef5ff]"}`}>
      {loading ? <LoadingSpinner size="sm"/> : video ? <Video size={16} /> : camera ? <Camera size={16} /> : <ImagePlus size={16} />}
      {loading ? "Enviando" : title}
      <input
        className="sr-only"
        type="file"
        accept={accept}
        capture={camera ? "environment" : undefined}
        multiple={!camera}
        disabled={disabled}
        onChange={event => {
          const files = Array.from(event.currentTarget.files || []);
          event.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </label>
  );
}

export function MobileOrderDocumentsSection({
  documents, pairing, section, onRefresh, onNotice, onUnconfirmedFiles, paymentProofOnly = false,
}: {
  documents: Documents;
  paymentProofOnly?: boolean;
  pairing: Pairing;
  section: Section;
  onRefresh: () => Promise<void>;
  onNotice: (notice: Notice) => void;
  onUnconfirmedFiles?: (files:File[])=>void;
}) {
  const [attachmentTypeId, setAttachmentTypeId] = useState("");
  const [uploadingTarget, setUploadingTarget] = useState<string | null>(null);
  const [removingId,setRemovingId]=useState<string|null>(null);
  const busy = uploadingTarget !== null || removingId !== null;
  const [viewerTypeId, setViewerTypeId] = useState<string | null>(null);
  const [openingPreview, setOpeningPreview] = useState(false);
  const [previewReceivedAt, setPreviewReceivedAt] = useState(Date.now());
  useEffect(() => { setPreviewReceivedAt(Date.now()); }, [documents.completion_previews]);
  useEffect(() => { setViewerTypeId(null); }, [pairing.id]);
  const openPreview = async (typeId: string) => {
    if (openingPreview) return;
    // Renew a near-expiry signed URL only on demand; no polling is necessary.
    if (Date.now() - previewReceivedAt > 240_000) {
      setOpeningPreview(true);
      try { await onRefresh(); }
      catch { onNotice({ type: "error", text: "Não foi possível atualizar a prévia. Verifique a conexão." }); return; }
      finally { setOpeningPreview(false); }
    }
    setViewerTypeId(typeId);
  };
  const viewer = documents.completion_previews?.find(item => item.media_id === viewerTypeId);
  const evidenceTypes = documents.attachment_types.filter(type => {
    const normalized = type.name.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
    if(documents.terminal_evidence)return normalized===documents.terminal_evidence;
    return (normalized === "comprovante de pagamento" && documents.completion_evidence?.payment_enabled !== false)
      || (normalized === "evidencia de entrega" && documents.completion_evidence?.delivery_enabled === true);
  });
  const effectiveTypeId = attachmentTypeId;
  const removeEvidence=async(linkId:string)=>{
    if(busy||!documents.can_remove_evidence)return;
    setRemovingId(linkId);
    try{await removeMobileOrderEvidence(pairing.id,pairing.token,linkId);setViewerTypeId(null);await onRefresh();onNotice({type:"success",text:"Evidência removida da OS."});}
    catch(error){onNotice({type:"error",text:error instanceof Error?error.message:"Não foi possível remover a evidência."});}
    finally{setRemovingId(null);}
  };

  const upload = async (kind: "attachment" | "situation", targetId: string, files: File[]) => {
    if (busy || !targetId || !files.length) return;
    const target = kind + ":" + targetId;
    setUploadingTarget(target);
    let count = 0;
    try {
      for (const file of files) {
        await uploadMobileOrderDocument(pairing.id, pairing.token, kind, targetId, file);
        count += 1;
      }
      await onRefresh();
      onNotice({
        type: "success",
        text: count === 1 ? "Arquivo adicionado à OS." : count + " arquivos adicionados à OS.",
      });
    } catch (error) {
      if (count < files.length) onUnconfirmedFiles?.(files.slice(count));
      if (count) await onRefresh().catch(() => undefined);
      onNotice({
        type: "error",
        text: error instanceof Error ? error.message : "Não foi possível enviar o arquivo.",
      });
    } finally {
      setUploadingTarget(null);
    }
  };

  if (section === "attachments" && paymentProofOnly) return (
    <div className="space-y-4">
      {evidenceTypes.length ? evidenceTypes.map(type => {
        const previews = (documents.completion_previews||[]).filter(item => item.attachment_type_id === type.id);
        const multipleDelivery = !documents.terminal_evidence && type.name.trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase("pt-BR")==="evidencia de entrega";
        return (
        <section key={type.id} className="space-y-3 rounded-2xl border border-[#d9e1ec] bg-white p-4 shadow-sm">
          <h3 className="text-sm font-black text-[#0d1b2e]">{type.name}</h3>
          <p className="text-xs text-[#64748b]">O anexo ficará disponível em Documentos → Anexos da OS.</p>
          <div className="grid grid-cols-2 gap-2">
            <UploadAction title={previews.length ? "Adicionar outro" : "Adicionar"} accept={multipleDelivery ? ".jpg,.jpeg,.png,.webp,.pdf,.mp4,.webm,.mov,video/mp4,video/webm,video/quicktime" : ".jpg,.jpeg,.png,.webp,.pdf"}
              disabled={busy} loading={false}
              onFiles={files => void upload("attachment", type.id, multipleDelivery ? files : files.slice(0, 1))} />
            <UploadAction title="Tirar foto" camera accept="image/*"
              disabled={busy} loading={false}
              onFiles={files => void upload("attachment", type.id, files.slice(0, 1))} />
            {multipleDelivery && <div className="col-span-2"><UploadAction title="Gravar vídeo (até 50 MB)" camera video accept="video/mp4,video/quicktime,video/webm"
              disabled={busy} loading={false}
              onFiles={files => void upload("attachment", type.id, files.slice(0, 1))} /></div>}
          </div>
          {uploadingTarget==="attachment:"+type.id&&<div role="status" className="flex items-center justify-center gap-2 text-xs font-semibold text-[#0057e7]"><LoadingSpinner size="sm"/> Enviando evidência...</div>}
          {previews.map(preview=><div key={preview.link_id||preview.media_id} className="flex min-w-0 items-center gap-2 rounded-lg border border-[#d9e1ec] bg-white p-2"><button type="button" disabled={busy||!preview.url||openingPreview} onClick={() => void openPreview(preview.media_id)} className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:cursor-default">
            {preview.url && preview.mime_type.startsWith("image/") ? <img src={preview.url} alt={`Prévia: ${type.name}`} className="h-14 w-14 shrink-0 rounded-md object-cover" /> : preview.mime_type.startsWith("video/") ? <Video size={24} className="shrink-0 text-[#0057e7]" /> : <FileText size={24} className="shrink-0 text-[#0057e7]" />}
            <span className="min-w-0 flex-1"><span className="block truncate text-xs font-bold text-[#0d1b2e]">{preview.file_name}</span><span className="mt-0.5 block text-[11px] text-[#64748b]">{preview.url ? "Anexado à OS" : "Anexo salvo · prévia indisponível"}</span></span>
          </button>{documents.can_remove_evidence&&preview.link_id&&<button type="button" aria-label="Remover evidência" title="Remover evidência" disabled={busy} onClick={()=>void removeEvidence(preview.link_id)} className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-red-50 text-red-600 disabled:opacity-50">{removingId===preview.link_id?<LoadingSpinner size="sm"/>:<Trash2 size={16}/>}</button>}</div>)}
        </section>
      ); }) : <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-xs font-semibold text-amber-700">
        Nenhuma evidência habilitada para este tipo de atendimento.
      </p>}
      {viewer?.url && createPortal(<UnionWhatsAppMediaViewer url={viewer.url} name={viewer.file_name} type={viewer.mime_type.startsWith("image/") ? "image" : viewer.mime_type.startsWith("video/") ? "video" : "file"} onClose={() => setViewerTypeId(null)} />, document.body)}
    </div>
  );

  if (section === "attachments") return (
    <section className="space-y-4 rounded-2xl border border-[#d9e1ec] bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-[#0d1b2e]">Anexos</h2>
          <p className="mt-1 text-xs leading-5 text-[#64748b]">Envie fotos ou documentos diretamente à OS.</p>
        </div>
        <span className="rounded-lg bg-[#edf3ff] px-2.5 py-1.5 text-xs font-black text-[#0057e7]">{documents.attachment_count}</span>
      </div>
      {documents.attachment_types.length ? <>
        <label className="block">
          <span className="mb-1.5 block text-xs font-black text-[#334155]">Tipo de anexo</span>
          <select value={attachmentTypeId} onChange={event => setAttachmentTypeId(event.target.value)}
            disabled={busy}
            className="h-12 w-full rounded-xl border border-[#cbd5e1] bg-white px-3 text-sm font-semibold text-[#0d1b2e] outline-none focus:border-[#0057e7]">
            <option value="">Selecione o tipo de anexo</option>
            {documents.attachment_types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
          </select>
        </label>
        <div className="grid grid-cols-2 gap-2">
          <UploadAction title="Adicionar arquivo" accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.txt,.zip"
            disabled={!effectiveTypeId || busy} loading={uploadingTarget === "attachment:" + effectiveTypeId}
            onFiles={files => void upload("attachment", effectiveTypeId, files)} />
          <UploadAction title="Tirar foto" camera accept="image/*"
            disabled={!effectiveTypeId || busy} loading={uploadingTarget === "attachment:" + effectiveTypeId}
            onFiles={files => void upload("attachment", effectiveTypeId, files)} />
        </div>
        <p className="text-xs text-[#64748b]">Imagens, PDF e documentos de até 20 MB por arquivo.</p>
      </> : <div className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] px-4 py-5 text-center text-xs font-semibold text-[#64748b]">
        Nenhum tipo de anexo ativo. Cadastre um tipo no CRM para enviar arquivos.
      </div>}
    </section>
  );

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-[#d9e1ec] bg-white p-4">
        <h2 className="text-base font-black text-[#0d1b2e]">Fotos das situações</h2>
        <p className="mt-1 text-xs leading-5 text-[#64748b]">As fotos serão adicionadas à situação selecionada na OS.</p>
      </div>
      {documents.situations.length ? documents.situations.map(situation => (
        <section key={situation.id} className="rounded-2xl border border-[#d9e1ec] bg-white p-4 shadow-sm">
          <div className="flex items-start gap-2">
            <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: situation.color || "#0057e7" }} />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-black text-[#0d1b2e]">{situation.name}</h3>
              <p className="mt-1 text-xs text-[#64748b]">{situation.count} {situation.count === 1 ? "imagem registrada" : "imagens registradas"}</p>
            </div>
          </div>
          {situation.can_upload ? (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <UploadAction
                title="Adicionar"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                loading={uploadingTarget === "situation:" + situation.id}
                onFiles={files => void upload("situation", situation.id, files)}
              />
              <UploadAction
                title="Tirar foto"
                accept="image/*"
                camera
                disabled={busy}
                loading={uploadingTarget === "situation:" + situation.id}
                onFiles={files => void upload("situation", situation.id, files)}
              />
            </div>
          ) : <p className="mt-3 rounded-lg bg-[#f4f6f9] px-3 py-2 text-xs text-[#64748b]">Sem permissão para adicionar imagens nesta situação.</p>}
        </section>
      )) : (
        <div className="rounded-2xl border border-[#d9e1ec] bg-white px-4 py-8 text-center text-xs font-semibold text-[#64748b]">
          Nenhuma situação configurada para este atendimento.
        </div>
      )}
    </div>
  );
}
