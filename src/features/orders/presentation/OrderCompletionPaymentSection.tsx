import { confirmationReasons, deliveryPaymentWarnings } from "../domain/delivery-payment.mjs";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { useMediaUrl } from "@/shared/application/useMediaUrl";
import { LoadingSpinner } from "@/shared/ui/admin/AdminLoadingSpinner";
import { listOrderSituationDocuments } from "../infrastructure/order-documents.repository";
import { situationDocumentAttribution, situationDocumentMedia, situationDocumentType, type OrderSituationDocument } from "../domain/order-situation-document";
import { Camera, Check, CheckCircle2, ChevronDown, CircleHelp, FileText, LoaderCircle, Plus, Trash2, Upload, Video, X } from "lucide-react";
import { isVideoUploadFile } from "@/shared/application/upload-file-optimizer";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { OrderImageLightbox } from "./OrderImages";
import { useCrmMediaRotation, rotatedThumbnailStyle } from "@/shared/application/useCrmImageRotation";
import { UnionWhatsAppMediaViewer } from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import { FCurrencyInput, FDecimalInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { cn, formatNumber } from "@/shared/domain/formatters";
import type { useOrderCompletion } from "../application/useOrderCompletion";

type CompletionController = ReturnType<typeof useOrderCompletion>;

const quickCounts = [2, 3, 4, 5, 6];
const moreCounts = [7, 8, 9, 10, 12];


type EvidenceKind = "payment" | "delivery";

function OrderCompletionEvidencePicker({ completion, saving, kind, documents, documentsLoading, documentsError, itemOnly = false, deliveryFile, deliverySaved }: {
  completion: CompletionController; saving: boolean; kind: EvidenceKind;
  documents: OrderSituationDocument[]; documentsLoading: boolean; documentsError: boolean;
  itemOnly?: boolean; deliveryFile?: File; deliverySaved?: OrderSituationDocument;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [viewerHost, setViewerHost] = useState<HTMLElement | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const payment = kind === "payment";
  const title = payment ? "Comprovante de pagamento" : "Evidência de entrega";
  const required = payment ? completion.paymentProofRequired : completion.deliveryEvidenceRequired;
  const file = deliveryFile || null;
  const attached = payment
    ? completion.paymentProofAttached || completion.paymentProofAlreadyOnOrder
    : completion.deliveryEvidenceAttached || completion.deliveryEvidenceAlreadyOnOrder;
  const choose = (next: File | null) => { if(payment) { if(next) completion.choosePaymentProof(next, deliveryFile); else if(deliveryFile) completion.removePaymentProof(deliveryFile); } else if(next) completion.chooseDeliveryEvidence(next, deliveryFile); else if(deliveryFile) completion.removeDeliveryEvidence(deliveryFile); };
  const typeId = payment ? completion.paymentProofAttachmentTypeId : completion.deliveryEvidenceAttachmentTypeId;
  const saved = deliverySaved;
  const savedMedia = saved ? situationDocumentMedia(saved) : null;
  const savedPreview = useMediaUrl(!file ? saved?.media_id : null);
  const displayUrl = file ? previewUrl : savedPreview.url;
  const savedRotation = useCrmMediaRotation(!file ? saved?.media_id : null);
  const displayName = file?.name || savedMedia?.file_name || "Arquivo anexado";
  const isImage = (file?.type || savedMedia?.mime_type || "").startsWith("image/");
  const isVideo = !isImage && (file ? isVideoUploadFile(file) : (savedMedia?.mime_type || "").startsWith("video/"));
  const isPdf = !isImage && !isVideo;

  useEffect(() => {
    setPreviewLoaded(false);
    setViewerHost(null);
    if (!file) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    setPreviewLoaded(false);
    setViewerHost(null);
  }, [displayUrl, saved?.media_id]);

  const select = (files: FileList | null) => {
    const selected = files?.item(0);
    if (selected) choose(selected);
  };

  return <div ref={pickerRef} className={itemOnly ? "min-w-0" : "min-w-0 space-y-3 rounded-xl border border-dashed border-border bg-muted/20 p-3 sm:p-4"}>
    {!itemOnly && <div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-bold text-foreground">{title}</p>
        <span className={`text-[10px] font-semibold ${required ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
          {required ? "(obrigatório)" : "(opcional)"}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {payment
          ? required ? "Anexe o comprovante antes de concluir a OS, mesmo com valores pendentes."
            : "Anexe um comprovante caso o pagamento já tenha sido recebido."
          : required ? "Anexe uma foto ou PDF da entrega. A foto do motorista, quando registrada, já é válida."
            : "Você pode registrar uma foto ou PDF da entrega do equipamento."}
        {" "}O arquivo ficará em Documentos → Anexos da OS.
      </p>
    </div>}
    {!itemOnly && attached && !saved && !file ? <p role="status" className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
      {documentsLoading ? <LoaderCircle size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} {documentsLoading ? "Carregando arquivo..." : documentsError ? "Anexo salvo. Não foi possível carregar a prévia." : `${title} anexado à OS.`}
    </p> : null}
    {!attached && !completion.canAttachPaymentProof ? <p className="text-xs text-muted-foreground">
      Seu perfil não possui permissão para anexar documentos.
    </p> : <>
      {!itemOnly && completion.canAttachPaymentProof && <>
      <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
        className="hidden" aria-label={`Selecionar arquivo de ${title.toLowerCase()}`}
        onChange={event => { select(event.currentTarget.files); event.currentTarget.value = ""; }} />
      <input ref={cameraInputRef} type="file" accept="image/jpeg,image/png,image/webp"
        capture="environment" className="hidden" aria-label={`Fotografar ${title.toLowerCase()}`}
        onChange={event => { select(event.currentTarget.files); event.currentTarget.value = ""; }} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button type="button" disabled={saving} onClick={() => cameraInputRef.current?.click()}
          className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-2 text-xs font-bold text-foreground transition-colors hover:border-primary/40 disabled:opacity-50 md:hidden">
          <Camera size={16} /> Tirar foto
        </button>
        <button type="button" disabled={saving} onClick={() => fileInputRef.current?.click()}
          className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-2 text-xs font-bold text-foreground transition-colors hover:border-primary/40 disabled:opacity-50 md:w-full md:px-4">
          <Upload size={16} /> {file ? "Trocar" : attached ? "Adicionar outro" : "Adicionar"}
        </button>
      </div>
      </>}
      {(file || saved) && <div className="flex min-w-0 items-center gap-3 rounded-lg border border-primary/20 bg-card p-2.5">
        <button type="button" aria-label={`Visualizar ${title.toLowerCase()}`} disabled={!displayUrl} onClick={() => setViewerHost(pickerRef.current?.closest<HTMLElement>('[data-admin-dialog-content="true"]') || document.body)} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default">
        {isImage ? <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-md bg-muted/60" style={{containerType:"size"}}>
          {!previewLoaded && (file || savedPreview.loading || displayUrl) && <span role="status" aria-label={`Carregando prévia de ${title.toLowerCase()}`}
            className="absolute inset-0 flex items-center justify-center">
            <span className="text-muted-foreground"><LoadingSpinner size="sm"/></span>
          </span>}
          {displayUrl ? <img src={displayUrl} alt={`Prévia: ${title}`} onLoad={() => setPreviewLoaded(true)} onError={() => setPreviewLoaded(true)}
            style={rotatedThumbnailStyle(savedRotation.degrees)} className={`object-cover transition-opacity ${previewLoaded ? "opacity-100" : "opacity-0"}`} /> : !savedPreview.loading && !file ? <FileText size={22} className="m-auto h-full text-muted-foreground" /> : null}
        </div> : isVideo ? <Video size={22} className="shrink-0 text-primary" /> : <FileText size={22} className="shrink-0 text-primary" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold text-foreground" title={displayName}>{displayName}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {file ? <>{(file.size / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} MB
            {isImage ? " · Foto otimizada automaticamente" : isVideo ? " · Vídeo preservado" : " · PDF preservado"}</> : savedPreview.error ? "Anexo salvo · prévia indisponível" : savedMedia?.bucket_id === "logistics-evidence" ? "Registrado pelo motorista" : "Anexado à OS"}
          </p>
        </div>
        </button>
        {(file || (saved && completion.canRemoveEvidence && savedMedia?.bucket_id !== "logistics-evidence")) && <AdminIconButton variant="danger" onClick={() => {if(file)choose(null);else if(saved)void completion.removeSavedEvidence(saved.id);}} disabled={saving||Boolean(completion.removingEvidenceId)} loading={Boolean(saved&&!file&&completion.removingEvidenceId===saved.id)} ariaLabel={`Remover arquivo de ${title.toLowerCase()}`} title="Remover arquivo" className="shrink-0"><Trash2 size={16}/></AdminIconButton>}
      </div>}
      {viewerHost && displayUrl && (isImage || isVideo ? <OrderImageLightbox image={{key:file?displayUrl:saved?.media_id||displayUrl,url:displayUrl,mediaId:file?undefined:saved?.media_id,file:file||undefined,name:displayName,mimeType:file?.type||savedMedia?.mime_type,attribution:!file&&saved?situationDocumentAttribution(saved):undefined}} onClose={()=>setViewerHost(null)} description={title} onSaveRotation={file&&!saving?rotated=>choose(rotated):undefined}/> : createPortal(<UnionWhatsAppMediaViewer url={displayUrl} name={displayName} type={isImage ? "image" : isVideo ? "video" : "file"} pdfSource={isPdf ? displayUrl : undefined} placement={viewerHost === document.body ? "viewport" : "drawer"} onClose={() => setViewerHost(null)} />, viewerHost))}
      {payment && file && completion.paymentProofTypeError && <p role="alert" className="text-xs font-semibold text-destructive">{completion.paymentProofTypeError}</p>}
    </>}
  </div>;
}

function CompletionEvidenceGallery({completion,saving,documents,documentsLoading,documentsError,kind}:{completion:CompletionController;saving:boolean;documents:OrderSituationDocument[];documentsLoading:boolean;documentsError:boolean;kind:EvidenceKind}){
  const input=useRef<HTMLInputElement>(null);
  const camera=useRef<HTMLInputElement>(null);
  const videoCamera=useRef<HTMLInputElement>(null);
  const payment=kind==="payment";
  const title=payment?"Comprovante de pagamento":"Evidência de entrega";
  const required=payment?completion.paymentProofRequired:completion.deliveryEvidenceRequired;
  const attached=payment?(completion.paymentProofAttached||completion.paymentProofAlreadyOnOrder):(completion.deliveryEvidenceAttached||completion.deliveryEvidenceAlreadyOnOrder);
  const typeId=payment?completion.paymentProofAttachmentTypeId:completion.deliveryEvidenceAttachmentTypeId;
  const names=payment?["comprovante de pagamento"]:["evidência de entrega","evidencia de entrega"];
  const saved=documents.filter(item=>!item.situation_id&&(item.attachment_type_id === typeId||names.includes(situationDocumentType(item)?.name.trim().toLowerCase()||"")));
  const files=payment?completion.paymentProofFiles:completion.deliveryEvidenceFiles;
  const add=(list:FileList|null)=>{for(const file of Array.from(list||[]))payment?completion.choosePaymentProof(file):completion.chooseDeliveryEvidence(file);};
  const props={completion,saving,documents,documentsLoading,documentsError};
  return <div className="min-w-0 space-y-3 rounded-xl border border-dashed border-border bg-muted/20 p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-2"><p className="text-sm font-bold text-foreground">{title}</p><span className={required?"text-[10px] font-semibold text-red-600 dark:text-red-400":"text-[10px] font-semibold text-muted-foreground"}>{required?"(obrigatório)":!payment&&completion.deliveryFromLogistics?"(dispensado nesta OS)":"(opcional)"}</span><span className="ml-auto text-xs tabular-nums text-muted-foreground">{files.length+saved.length} arquivo(s)</span></div>
    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{payment?"Anexe fotos ou PDFs do pagamento. Os comprovantes do motorista e da assistência ficam juntos.":required?"Anexe uma foto, vídeo ou PDF da entrega. A evidência do motorista, quando registrada, já é válida.":"Você pode registrar uma foto, vídeo (até 50 MB) ou PDF da entrega do equipamento."} O arquivo ficará em Documentos → Anexos da OS.</p>
    {completion.canAttachPaymentProof?<><input ref={input} type="file" multiple aria-label={`Selecionar arquivo de ${title.toLowerCase()}`} accept={payment?"image/jpeg,image/png,image/webp,application/pdf,.pdf":"image/jpeg,image/png,image/webp,application/pdf,.pdf,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"} className="hidden" onChange={e=>{add(e.currentTarget.files);e.currentTarget.value="";}}/><input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={e=>{add(e.currentTarget.files);e.currentTarget.value="";}}/><input ref={videoCamera} type="file" accept="video/mp4,video/webm,video/quicktime" capture="environment" className="hidden" aria-label="Gravar vídeo da entrega" onChange={e=>{add(e.currentTarget.files);e.currentTarget.value="";}}/>
    <div className="flex min-w-0 flex-wrap items-center gap-2"><button type="button" disabled={saving} onClick={()=>camera.current?.click()} className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-2 text-xs font-bold text-foreground transition-colors hover:border-primary/40 disabled:opacity-50 md:hidden"><Camera size={16}/> Tirar foto</button>{!payment&&<button type="button" disabled={saving} onClick={()=>videoCamera.current?.click()} className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-2 text-xs font-bold text-foreground transition-colors hover:border-primary/40 disabled:opacity-50 md:hidden"><Video size={16}/> Gravar vídeo</button>}<button type="button" disabled={saving} onClick={()=>input.current?.click()} className="inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-card px-2 text-xs font-bold text-foreground transition-colors hover:border-primary/40 disabled:opacity-50 md:w-full md:px-4"><Upload size={16}/> {files.length+saved.length>0?"Adicionar outro":"Adicionar"}</button></div></>:<p className="text-xs text-muted-foreground">Seu perfil não possui permissão para anexar documentos.</p>}
    {files.map((file,index)=><OrderCompletionEvidencePicker key={file.name+file.lastModified+file.size+":"+index} {...props} kind={kind} itemOnly deliveryFile={file}/>)}
    {saved.map(item=><OrderCompletionEvidencePicker key={item.id} {...props} kind={kind} itemOnly deliverySaved={item}/>)}
    {!saved.length&&attached&&<p role="status" className="text-xs text-muted-foreground">{documentsLoading?"Carregando evidências...":`${title} anexado à OS.`}</p>}
  </div>;
}

export function OrderCompletionEvidenceSection({ completion, saving }: {
  completion: CompletionController; saving: boolean;
}) {
  const orderId = completion.paymentProofOrderId;
  const organizationId = completion.paymentProofOrganizationId;
  const hasAttached = completion.paymentProofAttached || completion.paymentProofAlreadyOnOrder || completion.deliveryEvidenceAttached || completion.deliveryEvidenceAlreadyOnOrder;
  const documents = useQuery({
    queryKey: ["orders", organizationId || "none", orderId || "", "situation-documents"],
    enabled: Boolean(completion.open && organizationId && orderId && hasAttached && completion.canAttachPaymentProof),
    queryFn: async () => {
      const { data, error } = await listOrderSituationDocuments(orderId!, organizationId!);
      if (error) throw error;
      return data || [];
    },
    staleTime: 0,
  });
  const savedProps = { documents: completion.canAttachPaymentProof ? documents.data || [] : [], documentsLoading: documents.isPending && documents.isFetching, documentsError: documents.isError };
  if (completion.paymentProofRequirementLoading) return <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><LoadingSpinner size="sm"/> Consultando requisitos de conclusão...</div>;
  if (!completion.paymentProofEnabled && !completion.deliveryEvidenceEnabled) return null;
  return <div className="space-y-3">
    {(documents.isPending && documents.isFetching && hasAttached) ? <div role="status" className="flex min-h-24 items-center justify-center gap-2 text-xs text-muted-foreground"><LoadingSpinner size="sm"/> Consultando evidências...</div> : <div className="grid min-w-0 gap-3 md:grid-cols-2">
      {completion.paymentProofEnabled && !completion.coverageFree && <CompletionEvidenceGallery completion={completion} saving={saving} {...savedProps} kind="payment" />}
      {completion.deliveryEvidenceEnabled && <CompletionEvidenceGallery completion={completion} saving={saving} {...savedProps} kind="delivery" />}
    </div>}
  </div>;
}

export function OrderCompletionPaymentActions({completion,saving}:{completion:CompletionController;saving:boolean}) {
  const [moreOpen,setMoreOpen]=useState(false);
  const currentCount=completion.installments.length;
  if(!completion.financeEnabled || completion.financeOptionsLoading || completion.financeOptionsError)return null;
  return <div className="flex min-w-0 flex-wrap items-center justify-end gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">

            {quickCounts.map(count => (
              <button
                key={count}
                type="button"
                disabled={saving || completion.finalTotal <= 0}
                onClick={() => {
                  completion.applyInstallmentCount(count);
                  setMoreOpen(false);
                }}
                className={cn(
                  "h-9 min-w-9 rounded-lg border px-2.5 text-xs font-bold transition-colors disabled:opacity-50",
                  currentCount === count
                    ? "border-border bg-primary-soft text-primary"
                    : "border-border bg-card text-foreground hover:bg-muted hover:text-primary",
                )}
              >
                {count}x
              </button>
            ))}

            <div className="relative">
              <button
                type="button"
                disabled={saving || completion.finalTotal <= 0}
                onClick={() => setMoreOpen(value => !value)} aria-expanded={moreOpen}
                className={cn(
                  "inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs font-bold transition-colors disabled:opacity-50",
                  moreCounts.includes(currentCount)
                    ? "border-border bg-primary-soft text-primary"
                    : "border-border bg-card text-foreground hover:bg-muted hover:text-primary",
                )}
              >
                Mais <ChevronDown size={13} />
              </button>
              {moreOpen && (
                <div className="absolute right-0 top-[calc(100%+6px)] z-[60] grid min-w-28 gap-1 rounded-lg border border-border bg-card p-1.5 shadow-xl">
                  {moreCounts.map(count => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => {
                        completion.applyInstallmentCount(count);
                        setMoreOpen(false);
                      }}
                      className="rounded-md px-3 py-2 text-left text-xs font-bold text-foreground hover:bg-muted"
                    >
                      {count}x
                    </button>
                  ))}
                </div>
              )}
            </div>

            <AdminButton
              type="button"
              size="sm"
              onClick={completion.addInstallment}
              disabled={saving || completion.finalTotal <= 0}
              className="h-9"
            >
              <Plus size={14} /> Parcela
            </AdminButton>
          </div>
        </div>;
}

export function OrderCompletionPaymentSection({
  completion,
  saving,
  formatCurrency,
}: {
  completion: CompletionController;
  saving: boolean;
  formatCurrency: (value: number) => string;
}) {
  const methods = completion.financeOptions.payment_methods;
  const differenceOk = Math.abs(completion.installmentDifference) <= 0.009;
  const missingMethod = (id: string) => completion.completionAttempted && completion.financeEnabled && completion.finalTotal > 0 && !completion.financeOptionsLoading && !completion.financeOptionsError && !methods.some(method => method.id === id);

  const delivery = completion.deliveryPayment;

  return <div className="min-w-0 space-y-5">
    {completion.deliveryPaymentError && <p role="alert" className="text-xs font-semibold text-destructive">Não foi possível consultar o pagamento informado na entrega: {completion.deliveryPaymentError}</p>}
    {delivery && <section aria-label="Pagamento informado na entrega" className="min-w-0 space-y-1 text-xs">
      <p className="break-words text-foreground">{delivery.confirmation_pending ? "Pagamento informado (pendente de confirmação):" : "Recebido na entrega:"} <strong>{formatCurrency(Number(delivery.amount))}</strong> · {delivery.method_name} · {delivery.installments}x · {delivery.condition === "cash" ? "valor à vista" : "valor normal"}</p>
      <p className="break-words text-muted-foreground">{delivery.driver_name || "Motorista"} · {new Date(delivery.paid_at).toLocaleString("pt-BR")}</p>
      {delivery.confirmation_pending && <p className="text-muted-foreground">{confirmationReasons[delivery.confirmation_reason || ""] || "Justificativa"}{delivery.confirmation_detail ? " · "+delivery.confirmation_detail : ""}</p>}
      {deliveryPaymentWarnings(delivery, completion.finalTotal).map(warning => <p key={warning} role="alert" className="text-muted-foreground">{warning}</p>)}
      {completion.financeEnabled && <button type="button" disabled={saving} className="font-semibold text-primary underline-offset-2 hover:underline" onClick={completion.reviewDeliveryPayment}>Revisar pagamento</button>}
    </section>}
    {!completion.financeOptionsLoading && !completion.financeOptionsError && !completion.financeEnabled ? (
      <div className="border-y border-border py-4 text-sm text-muted-foreground">
        O módulo Financeiro está desativado para esta empresa. A OS será concluída sem gerar contas a receber.
      </div>
    ) : (
      <div className="min-w-0 space-y-3">


        {completion.financeOptionsError && (
          <div className="border-y border-red-200 py-4 text-sm font-semibold text-red-700">
            Não foi possível carregar as opções financeiras: {completion.financeOptionsError}
          </div>
        )}

        {!completion.financeOptionsLoading && completion.financeEnabled && completion.installments.length === 0 && completion.finalTotal > 0 && (
          <div className="border-y border-dashed border-border py-5 text-center text-sm text-muted-foreground">
            Adicione uma parcela ou escolha uma quantidade acima.
          </div>
        )}

        {completion.installments.length > 0 && (
          <div className="overflow-hidden rounded-xl border border-border">
            <div className="divide-y divide-border">
              {completion.installments.map((installment, index) => {
                const cash=methods.some(method=>method.id===installment.payment_method_id && method.method_type==="cash");
                const tendered=installment.cash_tendered?.trim()?Number(installment.cash_tendered):Number(installment.amount||0);
                const cashDifference=Math.round((tendered-Number(installment.amount||0))*100)/100;
                const changeDue=Math.max(0,cashDifference);
                return (
                <div key={installment.id} className="min-w-0 bg-card px-3 py-3 sm:px-4">
                  <div className={cn("grid min-w-0 items-start gap-3",cash?"xl:grid-cols-[minmax(110px,0.75fr)_minmax(125px,0.85fr)_minmax(180px,1.15fr)_88px_42px]":"xl:grid-cols-[minmax(140px,0.9fr)_minmax(200px,1.5fr)_88px_42px]")}>
                    <FCurrencyInput
                      label={`Valor${completion.installments.length > 1 ? ` · ${index + 1}ª` : ""}`}
                      value={installment.amount}
                      disabled={saving}
                      onChange={(event: any) => completion.updateInstallment(installment.id, { amount: event.target.value })}
                    />

                    {cash ? <FCurrencyInput label="Dinheiro entregue" value={installment.cash_tendered??installment.amount}
                      disabled={saving} onChange={(event:any)=>completion.updateInstallment(installment.id,{cash_tendered:event.target.value})}
                      error={installment.received && cashDifference<0?"Valor insuficiente.":undefined}/> : null}

                    <FSelect
                      label="Forma de pagamento"
                      required
                      className={missingMethod(installment.payment_method_id) ? "border-red-500 focus:ring-red-500/40" : undefined}
                      value={installment.payment_method_id}
                      disabled={saving} loading={completion.financeOptionsLoading}
                      options={[{ value: "", label: "Selecione" }, ...methods.map(item => ({ value: item.id, label: item.name }))]}
                      onChange={(event: any) => completion.updateInstallment(installment.id, { payment_method_id: event.target.value })}
                    />

                    <div className="min-w-0">
                      <div className="mb-1.5 flex h-4 items-center gap-1 text-xs font-bold text-foreground">
                        <span>Recebido</span>
                        <Popover>
                          <PopoverTrigger asChild><button type="button" aria-label="Entenda o recebimento" className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:text-primary"><CircleHelp size={14} /></button></PopoverTrigger>
                          <PopoverContent className="z-[350] w-72 max-w-[85vw] text-sm leading-relaxed" align="end" side="top" sideOffset={8}>
                            <p className="mb-1 font-bold">Pagamento do cliente</p>
                            <p>Marque apenas quando o cliente tiver pago. No cartão, marque quando a transação for aprovada, mesmo que o repasse da operadora ocorra depois. Em parcelas futuras ainda não pagas, deixe desmarcado. O horário será registrado automaticamente na conclusão da OS. A baixa será conferida no Financeiro; esta marcação não movimenta o caixa.</p>
                          </PopoverContent>
                        </Popover>
                      </div>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={installment.received}
                        aria-label={`Parcela ${index + 1} recebida`}
                        disabled={saving}
                        onClick={() => completion.updateInstallment(installment.id, { received: !installment.received })}
                        className={cn(
                          "flex h-[42px] w-full items-center justify-center rounded-lg border transition-colors disabled:opacity-50",
                          installment.received
                            ? "border-border bg-muted/30 text-emerald-700 dark:text-emerald-300"
                            : "border-border bg-muted/30 text-muted-foreground hover:bg-muted",
                        )}
                      >
                        <span className={cn(
                          "flex h-6 w-6 items-center justify-center rounded-md border",
                          installment.received ? "border-emerald-500 bg-emerald-500 text-white" : "border-border bg-card",
                        )}>
                          {installment.received && <Check size={16} strokeWidth={3} />}
                        </span>
                      </button>
                    </div>

                    <div className="flex justify-end xl:pt-[22px]">
                      <AdminIconButton
                        ariaLabel="Remover parcela"
                        title="Remover parcela"
                        variant="danger"
                        className="!h-[42px] !w-[42px] shrink-0"
                        disabled={saving || completion.installments.length <= 1}
                        onClick={() => completion.removeInstallment(installment.id)}
                      >
                        <Trash2 size={14} />
                      </AdminIconButton>
                    </div>
                  </div>
                  {cash && installment.received && <div className="mt-2 flex justify-end gap-2 text-sm font-semibold" aria-live="polite"><span className="text-muted-foreground">Troco para dar</span><span className="text-emerald-700 dark:text-emerald-300">{formatCurrency(changeDue)}</span></div>}
                  {missingMethod(installment.payment_method_id) && <p role="alert" className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">Selecione a forma de pagamento.</p>}
                </div>
              );})}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 border-t border-border bg-muted/30 px-4 py-3 text-sm font-semibold tabular-nums">
              {!differenceOk && <span role="alert" className="text-destructive">
                {completion.installmentDifference > 0 ? "Falta distribuir" : "Excesso nas parcelas"}: <strong>{formatCurrency(Math.abs(completion.installmentDifference))}</strong>
              </span>}
              <span className="text-emerald-700 dark:text-emerald-300">
                Recebido: <strong>{formatCurrency(completion.totalPaidNow)}</strong>
              </span>
              <span className="text-amber-700 dark:text-amber-300">
                A receber: <strong>{formatCurrency(completion.openAmount)}</strong>
              </span>
            </div>

          </div>
        )}

        {completion.financeEnabled && methods.length === 0 && !completion.financeOptionsLoading && !completion.financeOptionsError && (
          <p className="text-xs font-semibold text-amber-700">
            Nenhuma forma de pagamento ativa está disponível no Financeiro.
          </p>
        )}

        {completion.completionAttempted && completion.financeValidationMessage && !completion.financeValidationMessage.startsWith("Selecione a forma de pagamento") && (
          <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{completion.financeValidationMessage}</p>
        )}
      </div>
    )}

    <div className="grid min-w-0 gap-4 border-t border-border pt-4 lg:grid-cols-[minmax(0,1fr)_minmax(240px,0.7fr)] lg:items-start">
      <div className="min-w-0">
        <p className="mb-2 text-xs font-black uppercase tracking-[0.1em] text-foreground">Desconto</p>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start">
          <div className="flex h-10 shrink-0 rounded-lg border border-border bg-muted/35 p-0.5 sm:mt-[22px]">
            <button
              type="button"
              disabled={saving}
              onClick={() => completion.setDiscountMode("percentage")}
              className={cn(
                "h-full min-w-11 rounded-md px-3 text-xs font-black transition-colors disabled:opacity-50",
                completion.discountMode === "percentage"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-card hover:text-foreground",
              )}
            >
              %
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => completion.setDiscountMode("amount")}
              className={cn(
                "h-full min-w-11 rounded-md px-3 text-xs font-black transition-colors disabled:opacity-50",
                completion.discountMode === "amount"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-card hover:text-foreground",
              )}
            >
              R$
            </button>
          </div>

          <div className="min-w-0 flex-1 sm:max-w-xs">
            {completion.discountMode === "percentage" ? (
              <FDecimalInput
                label="Valor do desconto"
                value={completion.discount}
                decimalPlaces={2}
                disabled={saving}
                onChange={(event: any) => completion.setDiscount(event.target.value)}
                error={completion.discountExceedsMax ? "Desconto acima do permitido." : completion.discountExceedsServicePrice ? "Desconto maior que a base da OS." : undefined}
              />
            ) : (
              <FCurrencyInput
                label="Valor do desconto"
                value={completion.discount}
                disabled={saving}
                onChange={(event: any) => completion.setDiscount(event.target.value)}
                error={completion.discountExceedsMax ? "Desconto acima do permitido." : completion.discountExceedsServicePrice ? "Desconto maior que a base da OS." : undefined}
              />
            )}
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {completion.commercialPricing
            ? completion.discountMode === "percentage"
              ? "Aplicado sobre o subtotal da OS."
              : `Máximo: ${formatCurrency(completion.subtotal)}`
            : completion.discountMode === "percentage"
              ? `Máximo permitido: ${formatNumber(completion.maxDiscountPercentage, { maximumFractionDigits: 2 })}%`
              : `Máximo permitido: ${formatCurrency(completion.maxDiscountAmount)}`}
        </p>
      </div>
      <dl className="space-y-2 text-sm tabular-nums">
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Subtotal</dt><dd className="font-semibold">{formatCurrency(completion.subtotal)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Desconto</dt><dd className="font-semibold text-red-600 dark:text-red-400">- {formatCurrency(completion.discountAmount)}</dd></div>
        <div className="flex items-center justify-between gap-3 border-t border-border pt-2"><dt className="font-bold">Total a pagar</dt><dd className="text-xl font-black text-emerald-700 dark:text-emerald-300">{formatCurrency(completion.finalTotal)}</dd></div>
      </dl>
    </div>

  </div>;
}
