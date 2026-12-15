import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { createPortal } from "react-dom";
import { AlertCircle, ArrowRight, CheckCircle2, History, MoreVertical, RotateCcw, XCircle } from "lucide-react";
import { BtnPrimary, BtnSecondary, Section, AdminButton, AdminDialog, AdminCard, AdminCardHeader } from "@/shared/ui/admin/AdminLayout";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { FTextarea, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { formatCurrency } from "@/shared/domain/formatters";
import { LoadingSpinner, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { OrderQuoteSkeleton } from "./OrdersSkeletons";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  changeOrderQuote, emptyOrderQuoteDraft, readOrderPricingAfterApproval,
  readOrderQuote, reopenApprovedOrderQuote, rejectQuoteAndStartReturn, rejectQuoteAndStartDisposal,
  type OrderQuoteDraft,type OrderQuoteProposal,
} from "../infrastructure/order-quote.repository";
import { OrderQuoteCommercialEditor } from "./OrderQuoteCommercialEditor";
import { OrderQuoteComments } from "./OrderQuoteComments";
import { addOrderQuotePhoto, removeOrderQuotePhoto, listOrderQuotePhotos } from "../infrastructure/order-quote-photos.repository";
import { OrderProductsServicesSection } from "./OrderProductsServicesSection";
import { listOrderCommercialItems, type OrderCommercialItem } from "../infrastructure/order-commercial-items.repository";
import { capitalizeSentenceStarts } from "../domain/capitalize-sentence-starts";
import { isAwaitingDisposal, isAwaitingUnrepairedReturn, type UnrepairedReturnAttempt } from "../infrastructure/order-terminal-exit.repository";
import { UnionQuoteAiActions, UnionQuoteAiUsage } from "./UnionQuoteAiActions";

type QuoteAction = "submit" | "approve" | "reject" | "renegotiate" | "reopen";
type ModalFeedback = { type: "success" | "error"; message: string };
const MAX_TECHNICAL_CHARS = 400;
const ACTION_TITLES: Record<QuoteAction,string> = {
  submit: "Enviar orçamento para aprovação",
  approve: "Aprovar orçamento",
  reject: "Rejeitar orçamento",
  renegotiate: "Renegociar",
  reopen: "Reabrir orçamento",
};
const ACTION_BUTTON_LABELS: Record<QuoteAction,string> = {
  submit: "Confirmar",
  approve: "Confirmar",
  reject: "Confirmar rejeição",
  renegotiate: "Confirmar renegociação",
  reopen: "Confirmar",
};
const ACTION_SUCCESS: Record<QuoteAction,string> = {
  submit: "Orçamento enviado para aprovação. A proposta permanece aguardando uma decisão.",
  approve: "Orçamento aprovado. Os serviços existentes foram preservados e vinculados à proposta, sem duplicação.",
  reject: "Orçamento rejeitado e registrado em Financeiro > Perdas. Renegocie ou inicie a devolução do equipamento.",
  renegotiate: "Negociação reaberta. Uma nova versão da proposta está pronta para edição.",
  reopen: "Orçamento reaberto com justificativa no histórico. Atualize os itens e envie novamente para aprovação.",
};

function snapshot(d:OrderQuoteProposal):OrderQuoteDraft {
  return {
    diagnosis:d.diagnosis||"",proposed_solution:d.proposed_solution||"",
    commercial_conditions:d.commercial_conditions||"",valid_until:d.valid_until||null,
    items:Array.isArray(d.items)?d.items.map(item=>item.item_type!=="product"&&!item.quote_item_id?{...item,quote_item_id:crypto.randomUUID()}:item):[],
    discount_type:d.discount_type==="percentage"?"percentage":"amount",
    discount_value:Number(d.discount_value||0),
  };
}
function versionPricing(version: Record<string,any>) {
  const items: any[] = Array.isArray(version.items) ? version.items : [];
  const subtotal = items.reduce((sum,item) => sum+Number(item.quantity||0)*Number(item.unit_price||0)+Number(item.additional_cost||0),0);
  const discount = version.discount_type==="percentage"
    ? subtotal*Number(version.discount_value||0)/100
    : Number(version.discount_value||0);
  return { subtotal, discount, total: Math.max(0,subtotal-discount) };
}
import { canReuseQuoteExecution, compatibleExecutionItems, resolveQuoteExecutionMapping } from "../domain/quote-execution-matching.mjs";

export function OrderQuoteWorkspace({order,canEdit,canManagePhotos,canRemovePhotos,onPricingChange,onOverviewChange,footerHostId,actionsHostId,onStatusChange,canStartReturn=false,onReturnStarted,onDisposalStarted}:{
  order:any;canEdit:boolean;canManagePhotos:boolean;canRemovePhotos:boolean;onPricingChange:(pricing:any)=>void;
  onOverviewChange?: (overview:{total:number;pending:number;inProgress:number;completed:number})=>void;
  footerHostId:string;
  actionsHostId?:string;
  onStatusChange?:(status:OrderQuoteProposal["status"])=>void;
  canStartReturn?:boolean;
  onReturnStarted?:(attempt:UnrepairedReturnAttempt)=>void;
  onDisposalStarted?:(attempt:UnrepairedReturnAttempt)=>void;
}) {
  const queryClient = useQueryClient();
  const org=String(order?.organization_id||"");
  const orderId=String(order?.id||"");
  const quoteKey = ["orders", "quote", org, orderId] as const;
  const [proposal,setProposal]=useState<OrderQuoteProposal|null>(() =>
    queryClient.getQueryData<OrderQuoteProposal | null>(quoteKey) || null);
  const [draft,setDraft]=useState<OrderQuoteDraft>(() => {
    const cached = queryClient.getQueryData<OrderQuoteProposal | null>(quoteKey);
    return cached ? snapshot(cached) : emptyOrderQuoteDraft();
  });
  const draftRef=useRef(draft);draftRef.current=draft;
  const proposalRef=useRef(proposal);proposalRef.current=proposal;
  const photoOperationRef=useRef(false);
  const [photoBusy,setPhotoBusy]=useState(false);
  const [reason,setReason]=useState("");
  const [startReturnOnReject,setStartReturnOnReject]=useState(false);
  const [startDisposalOnReject,setStartDisposalOnReject]=useState(false);
  const [loading,setLoading]=useState(() =>
    !queryClient.getQueryState(["orders", "quote", org, orderId])?.dataUpdatedAt);
  const [busy,setBusy]=useState(false);
  const [footerHost,setFooterHost]=useState<HTMLElement|null>(null);
  const [actionsHost,setActionsHost]=useState<HTMLElement|null>(null);
  const [confirmationAction,setConfirmationAction]=useState<QuoteAction|null>(null);
  const [modalFeedback,setModalFeedback]=useState<ModalFeedback|null>(null);
  const [manualExecutionMapping,setManualExecutionMapping]=useState<Record<number,string>>({});
  const submissionLocked=useRef(false);
  const [selectedVersion,setSelectedVersion]=useState<Record<string,any>|null>(null);
  // A autoria pertence à versão enviada, não ao usuário que abriu ou renegociou a OS.
  const selectedSenderId=typeof selectedVersion?.submitted_by==="string" ? selectedVersion.submitted_by : "";
  const versionSender=useQuery({
    queryKey:["orders","quote-version-sender",org,selectedSenderId],
    enabled:Boolean(org && selectedSenderId && selectedVersion),
    staleTime:5*60_000,
    retry:false,
    queryFn:async()=>{
      const [employee,profile]=await Promise.all([
        supabase.from("employees").select("full_name").eq("organization_id",org).eq("profile_id",selectedSenderId).order("updated_at",{ascending:false}).limit(1),
        supabase.from("profiles").select("full_name").eq("id",selectedSenderId).maybeSingle(),
      ]);
      const name=employee.data?.[0]?.full_name?.trim() || profile.data?.full_name?.trim();
      if(!name && employee.error && profile.error)throw employee.error;
      return name || null;
    },
  });
  const selectedVersionPricing=selectedVersion ? versionPricing(selectedVersion) : null;

  useEffect(()=>{
    setFooterHost(document.getElementById(footerHostId));
  },[footerHostId,orderId]);
  useEffect(()=>{
    setActionsHost(actionsHostId ? document.getElementById(actionsHostId) : null);
  },[actionsHostId,orderId]);

  useEffect(()=>{
    setConfirmationAction(null);
    setSelectedVersion(null);
    setModalFeedback(null);
    setManualExecutionMapping({});
    submissionLocked.current=false;
  },[org,orderId]);

  useEffect(()=>{
    if(!org||!orderId)return;
    let active=true;
    const cached = queryClient.getQueryData<OrderQuoteProposal | null>(quoteKey);
    const hasCached = Boolean(queryClient.getQueryState(quoteKey)?.dataUpdatedAt);
    if (hasCached) {
      setProposal(cached || null);
      setDraft(cached ? snapshot(cached) : emptyOrderQuoteDraft());
    }
    setLoading(!hasCached);
    // A situação do orçamento e a aba compartilham exatamente a mesma
    // requisição: não há segundo GET ao navegar para Produtos e Serviços.
    void queryClient.fetchQuery({
      queryKey: quoteKey,
      staleTime: 120_000,
      queryFn: () => readOrderQuote(org, orderId),
    }).then(next=>{
      if(!active)return;
      setProposal(next);
      setDraft(next?snapshot(next):emptyOrderQuoteDraft());
    }).catch(err=>{if(active)notifyAdmin(systemErrorMessage(err),"error");})
      .finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[org,orderId,queryClient]);

  const renegotiations = (proposal?.versions||[])
    .filter(version=>Number(version.version)<Number(proposal?.version||1))
    .sort((a,b)=>Number(b.version)-Number(a.version));
  const executionQuery = useQuery({
    queryKey: ["orders","commercial-items",org,orderId],
    enabled: Boolean(org && orderId && canEdit && proposal?.status==="awaiting_approval" && !order.completed_at && !order.cancelled_at),
    queryFn: async () => (await listOrderCommercialItems(orderId)).filter(item=>item.organization_id===org),
    staleTime: 30_000,
    retry: false,
  });
  const executionItems: OrderCommercialItem[] = executionQuery.data ?? [];
  const executionItemsLoading = !executionQuery.data && executionQuery.isFetching;
  const executionItemsError = !executionQuery.data && executionQuery.error ? systemErrorMessage(executionQuery.error,"Não foi possível consultar os itens existentes.") : "";
  const canReuseExecution = canReuseQuoteExecution(executionItems, proposal?.items || []);
  const manualMapping = resolveQuoteExecutionMapping(executionItems, proposal?.items || [], manualExecutionMapping);
  const canConfirmReuse = canReuseExecution || Boolean(manualMapping);
  const revisingApprovedQuote = Boolean(proposal?.applied_at);
  const awaitingReturn=isAwaitingUnrepairedReturn(order)||isAwaitingDisposal(order);
  const editable=canEdit&&!awaitingReturn&&!order.completed_at&&!order.cancelled_at&&
    (!proposal||proposal.status==="draft"||proposal.status==="renegotiation");
  const persistServicePhotoTargets=async(ids:string[])=>{
    if(!editable||!canManagePhotos||submissionLocked.current)throw Error("O orçamento não está disponível para editar fotos.");
    const current=draftRef.current;
    if(ids.some(id=>!current.items.some(item=>item.item_type!=="product"&&item.quote_item_id===id)))throw Error("O serviço foi removido do orçamento.");
    const stored=proposalRef.current;
    if(stored&&ids.every(id=>stored.items.some(item=>item.item_type!=="product"&&item.quote_item_id===id)))return;
    const saved=await changeOrderQuote(org,orderId,"save",current as unknown as Record<string,unknown>);
    proposalRef.current=saved;setProposal(saved);queryClient.setQueryData(quoteKey,saved);
  };
  const withPhotoOperation=async<T,>(operation:()=>Promise<T>):Promise<T>=>{
    if(photoOperationRef.current||submissionLocked.current)throw Error("Aguarde o envio em andamento.");
    photoOperationRef.current=true;setPhotoBusy(true);
    try{return await operation();}finally{photoOperationRef.current=false;setPhotoBusy(false);}
  };
  const preparePhotoCapture=(ids:string[])=>withPhotoOperation(()=>persistServicePhotoTargets(ids));
  const uploadServicePhoto=(file:File,itemId:string,captureEventId?:number)=>withPhotoOperation(async()=>{
    await persistServicePhotoTargets([itemId]);
    await addOrderQuotePhoto(org,orderId,file,itemId,captureEventId);
    await queryClient.invalidateQueries({queryKey:["orders","quote-photos",org,orderId]});
  });
  const removeCapturedPhoto=(photoId:string,itemId:string)=>withPhotoOperation(async()=>{
    if(!editable||!canRemovePhotos)throw Error("Sem permissão para remover a foto neste orçamento.");
    const photos=await queryClient.fetchQuery({queryKey:["orders","quote-photos",org,orderId],queryFn:()=>listOrderQuotePhotos(org,orderId),staleTime:0});
    if(!photos.some(photo=>photo.id===photoId&&photo.quoteItemId===itemId))return;
    await removeOrderQuotePhoto(photoId);
    await queryClient.invalidateQueries({queryKey:["orders","quote-photos",org,orderId]});
  });
  const openAction = (action: QuoteAction) => {
    if(photoOperationRef.current){notifyAdmin("Aguarde o envio das fotos do serviço.","error");return;}
    if(busy || submissionLocked.current || awaitingReturn)return;
    setModalFeedback(null);
    setConfirmationAction(action);
    if(action==="reject"){setReason("");setStartReturnOnReject(false);setStartDisposalOnReject(false);}
    if(action==="approve") setManualExecutionMapping({});
  };
  const closeAction = () => {
    if(busy || submissionLocked.current)return;
    setConfirmationAction(null);
    setModalFeedback(null);
  };
  const act=async(action:QuoteAction)=>{
    if(photoOperationRef.current){setModalFeedback({type:"error",message:"Aguarde o envio das fotos do serviço."});return;}
    if(busy || submissionLocked.current || !canEdit || awaitingReturn || confirmationAction!==action ||
      modalFeedback?.type==="success")return;
    if(action==="submit"){
      const missing: string[] = [];
      if(!draft.diagnosis.trim()) missing.push("preencha o diagnóstico");
      if(!draft.proposed_solution.trim()) missing.push("preencha a solução");
      if(!draft.items.length) missing.push("adicione pelo menos um item");
      if(missing.length){
        const instructions=missing.join(", ").replace(/, ([^,]*)$/, " e $1");
        setModalFeedback({type:"error",message:"Para encaminhar o orçamento, "+instructions+"."});
        return;
      }
    }
    if(action==="submit" && (draft.diagnosis.length>MAX_TECHNICAL_CHARS ||
      draft.proposed_solution.length>MAX_TECHNICAL_CHARS)){
      setModalFeedback({type:"error",message:"Diagnóstico e solução proposta devem ter no máximo 400 caracteres cada."});
      return;
    }
    if(action==="approve" && (executionItemsLoading || !executionQuery.data || executionItemsError || (executionItems.length>0 && !revisingApprovedQuote && !canConfirmReuse))){
      setModalFeedback({type:"error",message:executionItemsError||"Confirme a correspondência dos itens antes da aprovação."});return;
    }
    if(action==="reopen" && reason.trim().length<5){
      setModalFeedback({type:"error",message:"Informe uma justificativa com pelo menos 5 caracteres para reabrir o orçamento."});
      return;
    }
    if(action==="reject" && !reason.trim()){
      setModalFeedback({type:"error",message:"Informe o motivo da rejeição antes de confirmar."});
      return;
    }
    submissionLocked.current=true;
    setBusy(true);
    setModalFeedback(null);
    try {
      let result:OrderQuoteProposal;
      let startedReturn:UnrepairedReturnAttempt|null=null;
      let startedDisposal:UnrepairedReturnAttempt|null=null;
      if(action==="submit"){
        await changeOrderQuote(org,orderId,"save",draft as unknown as Record<string,unknown>);
        result=await changeOrderQuote(org,orderId,"submit");
      }else if(action==="reopen"){
        result=await reopenApprovedOrderQuote(org,orderId,reason);
      }else if(action==="reject" && startReturnOnReject && canStartReturn){
        if(!proposal?.version)throw new Error("Atualize o orçamento antes de confirmar.");
        const combined=await rejectQuoteAndStartReturn(org,orderId,proposal.version,reason);
        result=combined.quote;startedReturn=combined.attempt;
      }else if(action==="reject" && startDisposalOnReject && canStartReturn && onDisposalStarted){
        if(!proposal?.version)throw new Error("Atualize o orçamento antes de confirmar.");
        const combined=await rejectQuoteAndStartDisposal(org,orderId,proposal.version,reason);
        result=combined.quote;startedDisposal=combined.attempt;
      }else result=await changeOrderQuote(org,orderId,action,
        action==="reject"?{reason}:
        action==="approve"?{confirmation:"CONFIRMAR_APROVACAO",version:proposal?.version,
          ...(executionItems.length?{reconcile_mode:revisingApprovedQuote?"replace":"reuse", ...(!revisingApprovedQuote && !canReuseExecution && manualMapping ? {execution_item_ids:manualMapping} : {})}:{})}: {});
      queryClient.setQueryData(quoteKey, result);
      setProposal(result);
      setDraft(snapshot(result));
      onStatusChange?.(result.status);
      void queryClient.invalidateQueries({queryKey:["orders","list"]});
      if(action==="approve") {
        void queryClient.invalidateQueries({queryKey:["orders","commercial-items",org,orderId]});
        try {
          const pricing=await readOrderPricingAfterApproval(org,orderId);
          onPricingChange(pricing);
        } catch (pricingError) {
          console.warn("[ORDERS] Orçamento aprovado; o resumo financeiro será atualizado na próxima leitura.",pricingError);
        }
      }
      if(action==="reject" || action==="reopen")setReason("");
      if(startedReturn){
        setConfirmationAction(null);
        setModalFeedback(null);
        setStartReturnOnReject(false);
        onReturnStarted?.(startedReturn);
        return;
      }
      if(startedDisposal){
        setConfirmationAction(null);
        setModalFeedback(null);
        setStartDisposalOnReject(false);
        onDisposalStarted?.(startedDisposal);
        return;
      }
      setModalFeedback({type:"success",message:action==="approve" && executionItems.length===0 ? "Orçamento aprovado. Os itens foram adicionados à execução da OS." : action==="approve" && revisingApprovedQuote ? "Nova versão aprovada. Os itens anteriores foram substituídos e o histórico preservado." : ACTION_SUCCESS[action]});
    }catch(err){
      setModalFeedback({type:"error",message:systemErrorMessage(err)});
    }finally{
      submissionLocked.current=false;
      setBusy(false);
    }
  };
  if(loading)return <OrderQuoteSkeleton />;
  return <>
    <div className="space-y-4">
    <Section title="Diagnóstico e solução proposta">
      <div className="space-y-3">
        <FTextarea rows={4} label="Descrição do problema"
          value={capitalizeSentenceStarts(String(order.customer_notes || ""))}
          readOnly aria-readonly="true" placeholder="Não informada na OS" />
        <div className="space-y-1">
          <FTextarea rows={4} label="Diagnóstico" required autoCapitalize="sentences"
            maxLength={MAX_TECHNICAL_CHARS} value={draft.diagnosis} disabled={!editable}
            onChange={(e:any)=>{ const value=capitalizeSentenceStarts(String(e?.target?.value??"")).slice(0,MAX_TECHNICAL_CHARS); setDraft(current=>({...current,diagnosis:value})); }}/>
          <p className="text-right text-[11px] tabular-nums text-muted-foreground" aria-live="off">
            {draft.diagnosis.length}/{MAX_TECHNICAL_CHARS} caracteres
          </p>
          {editable && <UnionQuoteAiActions organizationId={org} orderId={orderId} field="diagnosis"
            currentText={draft.diagnosis} diagnosisText={draft.diagnosis}
            onApply={text=>setDraft(current=>({...current,diagnosis:text}))}/>}
        </div>
        <div className="space-y-1">
          <FTextarea rows={4} label="Solução proposta" required autoCapitalize="sentences"
            maxLength={MAX_TECHNICAL_CHARS} value={draft.proposed_solution} disabled={!editable}
            onChange={(e:any)=>{ const value=capitalizeSentenceStarts(String(e?.target?.value??"")).slice(0,MAX_TECHNICAL_CHARS); setDraft(current=>({...current,proposed_solution:value})); }}/>
          <p className="text-right text-[11px] tabular-nums text-muted-foreground" aria-live="off">
            {draft.proposed_solution.length}/{MAX_TECHNICAL_CHARS} caracteres
          </p>
          {editable && <UnionQuoteAiActions organizationId={org} orderId={orderId} field="proposed_solution"
            currentText={draft.proposed_solution} diagnosisText={draft.diagnosis}
            onApply={text=>setDraft(current=>({...current,proposed_solution:text}))}/>}
        </div>
      </div>
    </Section>
    {editable && <UnionQuoteAiUsage organizationId={org}/>}
    {proposal?.status==="approved" && <OrderProductsServicesSection
          order={order} canEdit={canEdit} commercialLocked formatCurrency={formatCurrency}
          onPricingChange={onPricingChange} onOverviewChange={onOverviewChange}
        />}
    <OrderQuoteCommercialEditor key={orderId} organizationId={org} orderId={orderId} draft={draft} onChange={setDraft}
      disabled={!editable} photosOnly={proposal?.status==="approved"} canUploadPhotos={editable&&canManagePhotos&&!busy}
      canRemovePhotos={editable&&canRemovePhotos&&!busy} photoBusy={photoBusy}
      onPrepareCapture={preparePhotoCapture} onUploadPhoto={uploadServicePhoto} onRemoveCapturedPhoto={removeCapturedPhoto}/>
    {!!renegotiations.length&&<div className="space-y-4" aria-labelledby="quote-renegotiation-history">
      <AdminCard square>
        <AdminCardHeader>
          <h3 id="quote-renegotiation-history" className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.12em] text-foreground"><History size={15} aria-hidden="true"/> Histórico de renegociações</h3>
        </AdminCardHeader>
      </AdminCard>
      <AdminCard square className="[&_th]:md:py-2 [&_td]:md:py-2.5">
      <div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
        <table className="w-full border-collapse text-left text-xs">
          <thead><tr className="border-b border-border bg-muted/45 text-muted-foreground">
            <th scope="col" className="px-4 py-3">Proposta anterior</th>
            <th scope="col" className="px-4 py-3">Enviada em</th>
            <th scope="col" className="px-4 py-3">Itens</th>
            <th scope="col" className="px-4 py-3 text-right">Valor anterior</th>
          </tr></thead>
          <tbody>{renegotiations.map((version,index)=><tr
            key={String(version.version)+"-"+index}
            onClick={()=>setSelectedVersion(version)}
            className="cursor-pointer border-b border-border transition-colors last:border-b-0 hover:bg-muted/45 focus-within:bg-muted/45">
            <td className="p-0 font-semibold"><button type="button" onClick={event=>{event.stopPropagation();setSelectedVersion(version);}}
              aria-label={"Abrir detalhes da renegociação, versão "+version.version}
              className="block w-full px-4 py-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">Versão {version.version}</button></td>
            <td className="px-4 py-4 tabular-nums">{version.submitted_at?new Date(version.submitted_at).toLocaleString("pt-BR"):"—"}</td>
            <td className="px-4 py-4 tabular-nums">{Array.isArray(version.items)?version.items.length:0}</td>
            <td className="px-4 py-4 text-right font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{formatCurrency(versionPricing(version).total)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="divide-y divide-border md:hidden">{renegotiations.map((version,index)=>
        <button type="button" key={String(version.version)+"-"+index}
          onClick={()=>setSelectedVersion(version)}
          className="block w-full p-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
          <span className="flex items-center justify-between gap-2 text-sm font-bold">
            <span>Versão {version.version}</span>
            <span className="text-emerald-700 dark:text-emerald-300">{formatCurrency(versionPricing(version).total)}</span>
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">
            {version.submitted_at?new Date(version.submitted_at).toLocaleString("pt-BR"):"—"}
            {" · "}{Array.isArray(version.items)?version.items.length:0} itens
          </span>
        </button>)}</div>
      </AdminCard>
    </div>}
    <OrderQuoteComments organizationId={org} orderId={orderId} canComment={canEdit && !busy} />
    </div>
    {actionsHost && proposal?.status==="approved" && canEdit && !order.completed_at && !order.cancelled_at && !order.is_solved && createPortal(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label="Ações do orçamento" title="Ações do orçamento" disabled={busy}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50">
            <MoreVertical size={18} aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem disabled={busy} onSelect={()=>openAction("reopen")} className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
            <RotateCcw size={15} aria-hidden="true" /> Reabrir orçamento
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,actionsHost)}
    {footerHost && !awaitingReturn && proposal?.status!=="approved" && createPortal(<>
      {editable && <BtnPrimary disabled={busy} className="w-auto min-w-0 shrink-0 whitespace-nowrap !px-3 text-xs md:!px-4 md:text-sm"
        onClick={() => openAction("submit")}>Encaminhar <ArrowRight size={15} className="ml-1 inline-block shrink-0 align-middle"/></BtnPrimary>}
      {proposal?.status==="awaiting_approval" && canEdit && !order.completed_at && !order.cancelled_at && <>
        <AdminButton variant="quaternary" disabled={busy} onClick={()=>openAction("reject")} className="min-w-0 flex-1 basis-0 !px-1 text-[11px] sm:text-xs md:flex-none md:!px-4 md:text-sm">
          <XCircle size={15} className="hidden shrink-0 sm:block"/> Rejeitar</AdminButton>
        <BtnPrimary disabled={busy} onClick={()=>openAction("approve")} className="min-w-0 flex-1 basis-0 !px-1 text-[11px] sm:text-xs md:flex-none md:!px-4 md:text-sm">
          Aprovar <CheckCircle2 size={15} className="hidden shrink-0 sm:block"/></BtnPrimary>
      </>}
      {proposal?.status==="rejected" && !order.completed_at && !order.cancelled_at && <>
        {canEdit && <BtnSecondary disabled={busy} onClick={()=>openAction("renegotiate")}
          className="min-w-0 flex-1 text-xs md:flex-none md:text-sm">
          <RotateCcw size={15} className="hidden shrink-0 sm:block" /> Renegociar
        </BtnSecondary>}

      </>}

    </>,footerHost)}
    <AdminDialog
      open={Boolean(selectedVersion)}
      onClose={()=>setSelectedVersion(null)}
      title={selectedVersion?"Renegociação · Versão "+selectedVersion.version:"Renegociação"}
      className="max-w-3xl"
      footer={<div className="flex w-full justify-end"><BtnSecondary onClick={()=>setSelectedVersion(null)}>Fechar</BtnSecondary></div>}
    >
      {selectedVersion&&selectedVersionPricing&&<div className="space-y-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">Enviado por</dt>
            <dd className="mt-1 break-words font-semibold">{!selectedSenderId?"Não registrado":versionSender.isLoading?"Consultando...":versionSender.data||"Não identificado"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Enviado em</dt>
            <dd className="mt-1 font-semibold tabular-nums">{selectedVersion.submitted_at?new Date(selectedVersion.submitted_at).toLocaleString("pt-BR"):"—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Validade</dt>
            <dd className="mt-1 font-semibold tabular-nums">{selectedVersion.valid_until?new Date(String(selectedVersion.valid_until)+"T12:00:00").toLocaleDateString("pt-BR"):"—"}</dd>
          </div>
        </dl>
        <div className="space-y-4 border-t border-border pt-4">
          <div>
            <h4 className="text-xs font-semibold text-muted-foreground">Diagnóstico</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{selectedVersion.diagnosis||"—"}</p>
          </div>
          <div>
            <h4 className="text-xs font-semibold text-muted-foreground">Solução proposta</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{selectedVersion.proposed_solution||"—"}</p>
          </div>
          {selectedVersion.commercial_conditions&&<div>
            <h4 className="text-xs font-semibold text-muted-foreground">Condições comerciais</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{selectedVersion.commercial_conditions}</p>
          </div>}
        </div>
        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-foreground">Produtos e serviços</h4>
          <div className="overflow-x-auto border border-border"><TopTableScrollbar />
            <table className="w-full min-w-[620px] border-collapse text-left text-xs">
              <thead className="bg-muted/45 text-muted-foreground"><tr>
                <th scope="col" className="px-3 py-3">Produto / Serviço</th>
                <th scope="col" className="px-3 py-3 text-right">Qtd.</th>
                <th scope="col" className="whitespace-nowrap px-3 py-3 text-right">Preço unitário</th>
                <th scope="col" className="px-3 py-3 text-right">Subtotal</th>
              </tr></thead>
              <tbody>{(Array.isArray(selectedVersion.items)?selectedVersion.items:[]).map((item:any,index:number)=>
                <tr key={index} className="border-t border-border">
                  <td className="px-3 py-3 font-medium">{item.title_snapshot}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{item.quantity}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatCurrency(Number(item.unit_price||0))}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{formatCurrency(Number(item.additional_cost||0))}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">
                    {formatCurrency(Number(item.quantity||0)*Number(item.unit_price||0)+Number(item.additional_cost||0))}
                  </td>
                </tr>)}</tbody>
            </table>
          </div>
        </div>
        <dl className="ml-auto max-w-sm space-y-2 text-sm tabular-nums">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Subtotal</dt><dd className="font-semibold text-emerald-700 dark:text-emerald-300">{formatCurrency(selectedVersionPricing.subtotal)}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Desconto</dt><dd className="font-semibold text-red-600 dark:text-red-400">- {formatCurrency(selectedVersionPricing.discount)}</dd></div>
          <div className="flex items-center justify-between gap-3 border-t border-border pt-3 font-bold">
            <dt>Valor negociado</dt><dd className="text-lg text-emerald-700 dark:text-emerald-300">{formatCurrency(selectedVersionPricing.total)}</dd>
          </div>
        </dl>
      </div>}
    </AdminDialog>
    <AdminDialog
      open={Boolean(confirmationAction)}
      disableAnimation
      onClose={closeAction}
      title={confirmationAction ? ACTION_TITLES[confirmationAction] : "Confirmar ação"}
      description={confirmationAction==="submit"
        ? "Confira a proposta antes de encaminhá-la para aprovação."
        : confirmationAction==="approve"
          ? revisingApprovedQuote
            ? "Esta versão substituirá os itens da aprovação anterior. A execução precisa estar intacta e sem agendamentos."
            : "Confirme a aprovação. Se já houver serviços equivalentes, a execução técnica será preservada."
          : confirmationAction==="reject"
            ? "A proposta ficará rejeitada e poderá ser renegociada posteriormente."
            : confirmationAction==="reopen"
              ? "Informe o motivo da reabertura. A proposta volta à edição e precisará de nova aprovação."
              : "Será iniciada uma nova versão, preservando o histórico anterior."}
      footer={<div className="flex w-full flex-wrap justify-end gap-2">
        {modalFeedback?.type==="success"
          ? <BtnPrimary onClick={closeAction}>Concluir</BtnPrimary>
          : <>
            <BtnSecondary disabled={busy} onClick={closeAction}>Voltar</BtnSecondary>
            {!modalFeedback && <BtnPrimary
              disabled={busy || !confirmationAction || (confirmationAction==="reject" && !reason.trim()) || (confirmationAction==="reopen" && reason.trim().length<5) || (confirmationAction==="approve" && (executionItemsLoading || !executionQuery.data || Boolean(executionItemsError) || (executionItems.length>0 && !revisingApprovedQuote && !canConfirmReuse)))}
              loading={busy}
              loadingText="Processando..."
              onClick={()=>{if(confirmationAction)void act(confirmationAction);}}>
              {confirmationAction==="reject" && (startReturnOnReject || startDisposalOnReject) && canStartReturn ? "Confirmar" : confirmationAction ? ACTION_BUTTON_LABELS[confirmationAction] : "Confirmar"}
            </BtnPrimary>}
          </>}
      </div>}>
      <div className="min-h-[126px] space-y-4">
          {busy
            ? <div key="processing"
                className="flex min-h-28 flex-col items-center justify-center gap-3 text-center">
                <div className="flex items-center justify-center text-primary" role="status" aria-label="Processando solicitação">
                  <LoadingSpinner size="md" />
                </div>
                {busy && <p className="text-sm font-medium text-muted-foreground">Processando orçamento...</p>}
              </div>
            : modalFeedback
              ? <div
                  key={modalFeedback.type}
                  role={modalFeedback.type==="error"?"alert":"status"}
                  className="flex min-h-32 flex-col items-center justify-center gap-3 text-center">
                  <div
                    className={`flex h-14 w-14 items-center justify-center rounded-full border ${modalFeedback.type==="success"
                      ?"border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      :"border-red-500/25 bg-red-500/10 text-red-700 dark:text-red-300"}`}>
                    {modalFeedback.type==="success"?<CheckCircle2 size={29}/>:<AlertCircle size={29}/>}
                  </div>
                  <strong className="text-base font-bold text-foreground">
                    {modalFeedback.type==="success"?"Operação realizada com sucesso":"Não foi possível concluir"}
                  </strong>
                  <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{modalFeedback.message}</p>
                </div>
              : <div key="confirm"
                  className="space-y-3">
                  <p className="text-sm text-foreground">
                    {confirmationAction==="submit" ? "Deseja enviar este orçamento para aprovação?"
                      : confirmationAction==="approve" ? "Deseja realmente aprovar esta proposta?"
                      : confirmationAction==="reject" ? "Deseja rejeitar este orçamento?"
                      : confirmationAction==="reopen" ? "Deseja reabrir o orçamento aprovado e enviá-lo novamente para aprovação?"
                      : "Deseja reabrir a negociação e elaborar uma nova versão?"}
                  </p>
                  {confirmationAction==="approve" && executionItemsLoading && <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><LoadingSpinner size="sm"/> Conferindo serviços da execução...</div>}
                  {confirmationAction==="approve" && !executionItemsLoading && (executionItemsError || executionItems.length>0) && <div className="space-y-3">
                    {executionItemsError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{executionItemsError} <button type="button" className="ml-1 font-semibold underline" onClick={()=>void executionQuery.refetch()}>Tentar novamente</button></div>}
                    {!executionItemsLoading && !executionItemsError && executionItems.length>0 && <>
                      <div className="rounded-lg border border-border p-3">
                        <strong className="text-xs text-foreground">Itens já existentes na execução</strong>
                        <div className="mt-2 max-h-36 space-y-2 overflow-y-auto">
                          {executionItems.map(item=><div key={item.id} className="flex justify-between gap-3 text-xs">
                            <span className="min-w-0 break-words text-muted-foreground">{item.title_snapshot} · Qtd. {item.quantity}</span>
                            <strong className="shrink-0">{formatCurrency(Number(item.subtotal||0))}</strong>
                          </div>)}
                        </div>
                      </div>
                      {revisingApprovedQuote ? <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs leading-5 text-foreground">
                        Os itens aprovados anteriormente serão substituídos ao confirmar. Caso haja execução técnica ou faturamento, a operação será bloqueada para preservar os registros.
                      </div> : canReuseExecution ? <div className="flex items-start gap-3 rounded-lg border border-primary bg-primary/10 p-3">
                        <CheckCircle2 size={19} className="mt-0.5 shrink-0 text-primary" aria-hidden="true"/>
                        <span className="min-w-0">
                          <strong className="block text-sm text-foreground">Reutilizar serviços existentes</strong>
                          <span className="mt-1 block text-xs leading-5 text-muted-foreground">Única opção disponível: associa o orçamento aos itens já cadastrados, preservando atividades técnicas, relatórios, fotos e valores. Nenhum item será duplicado ou excluído.</span>
                        </span>
                      </div> : <div className="space-y-3 rounded-lg border border-border p-3">
                        <strong className="text-sm">Vincular serviços existentes</strong>
                        <p className="text-xs leading-5 text-muted-foreground">Selecione qual item da execução corresponde a cada item do orçamento. Apenas itens compatíveis em tipo, quantidade e valores podem ser vinculados. Os registros técnicos serão preservados.</p>
                        {executionItems.length !== proposal?.items.length && <p role="alert" className="text-xs text-destructive">A quantidade de itens da execução difere do orçamento. Revise a proposta.</p>}
                        {(proposal?.items || []).map((item,index)=>{
                          const candidates = compatibleExecutionItems(executionItems,item);
                          const selected = manualExecutionMapping[index] || "";
                          return <div key={index} className="space-y-1 border-t border-border pt-3">
                            <p className="text-xs font-semibold">{item.title_snapshot} · {formatCurrency(Number(item.unit_price)*Number(item.quantity)+Number(item.additional_cost||0))}</p>
                            <FSelect label="Serviço na execução" value={selected} disabled={busy || !candidates.length} options={[{value:"",label:"Selecione o item correspondente"},...candidates.map(previous=>({value:previous.id,label:previous.title_snapshot+" · "+formatCurrency(Number(previous.subtotal||0)),disabled:Object.entries(manualExecutionMapping).some(([key,id])=>Number(key)!==index&&id===previous.id)}))]} onChange={(event:any)=>setManualExecutionMapping(current=>({...current,[index]:event.target.value}))}/>
                            {!candidates.length && <p className="text-xs text-destructive">Nenhum item compatível. Revise quantidade, valor, tipo ou vínculo da proposta.</p>}
                          </div>;
                        })}
                      </div>}
                    </>}
                  </div>}
                  {confirmationAction==="reopen" && <FTextarea label="Justificativa para reabrir o orçamento" required rows={4} maxLength={2000} value={reason} disabled={busy}
                    onChange={(e:any)=>setReason(e.target.value)} placeholder="Descreva por que os itens ou valores precisam de nova aprovação."/>}
                  {confirmationAction==="reject" && <>
                    <FTextarea label="Motivo da rejeição" required rows={3} maxLength={2000} value={reason} disabled={busy}
                      onChange={(e:any)=>setReason(e.target.value)} placeholder="Informe o motivo da rejeição"/>
                    {canStartReturn && <div className="space-y-3 border-y border-border py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <label htmlFor="reject-start-return" className="text-sm font-semibold text-foreground">Iniciar devolução sem reparo</label>
                          <p className="mt-1 text-xs text-muted-foreground">Coloca o equipamento em aguardando retirada.</p>
                        </div>
                        <button id="reject-start-return" type="button" role="switch" aria-checked={startReturnOnReject} aria-label="Iniciar devolução sem reparo" disabled={busy}
                          onClick={()=>{setStartReturnOnReject(value=>!value);setStartDisposalOnReject(false);}}
                          className={`relative h-6 w-11 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${startReturnOnReject?"bg-primary":"bg-muted-foreground/35"}`}>
                          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm ${startReturnOnReject?"translate-x-5":"translate-x-0"}`}/>
                        </button>
                      </div>
                      {onDisposalStarted && <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
                        <div className="min-w-0">
                          <label htmlFor="reject-start-disposal" className="text-sm font-semibold text-foreground">Iniciar descarte</label>
                          <p className="mt-1 text-xs text-muted-foreground">Coloca o equipamento em aguardando descarte.</p>
                        </div>
                        <button id="reject-start-disposal" type="button" role="switch" aria-checked={startDisposalOnReject} aria-label="Iniciar descarte" disabled={busy}
                          onClick={()=>{setStartDisposalOnReject(value=>!value);setStartReturnOnReject(false);}}
                          className={`relative h-6 w-11 shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${startDisposalOnReject?"bg-primary":"bg-muted-foreground/35"}`}>
                          <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm ${startDisposalOnReject?"translate-x-5":"translate-x-0"}`}/>
                        </button>
                      </div>}
                      {startReturnOnReject&&<div className="space-y-1 rounded-lg bg-muted/40 p-3">
                        <p className="text-xs text-muted-foreground">Motivo da devolução</p>
                        <p className="text-sm font-semibold">Orçamento reprovado</p>
                        <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{reason.trim()||"As observações serão preenchidas com o motivo da rejeição."}</p>
                      </div>}
                    </div>}
                  </>}
                  <section aria-label="Resumo da proposta" className="overflow-hidden rounded-xl border border-border bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-muted/40 px-4 py-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-foreground">Proposta</h3>
                          <span className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Versão {proposal?.version||1}</span>
                        </div>
                        <p className="text-xs text-muted-foreground">{draft.items.length} {draft.items.length===1?"item":"itens"} no orçamento</p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-muted-foreground">Valor total</p>
                        <strong className="text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{formatCurrency(versionPricing(draft as Record<string,any>).total)}</strong>
                      </div>
                    </div>
                    {(confirmationAction==="submit" || confirmationAction==="approve") && <div className="divide-y divide-border px-4">
                      <div className="space-y-1.5 py-3">
                        <h4 className="text-xs font-semibold text-muted-foreground">Diagnóstico</h4>
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{draft.diagnosis.trim()||"Não informado"}</p>
                      </div>
                      <div className="space-y-1.5 py-3">
                        <h4 className="text-xs font-semibold text-muted-foreground">Solução proposta</h4>
                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{draft.proposed_solution.trim()||"Não informada"}</p>
                      </div>
                    </div>}
                  </section>
                  {confirmationAction!=="submit" && <p className="text-xs text-muted-foreground">
                    {confirmationAction==="approve"
                      ? "Após a confirmação, os itens serão aplicados à mesma OS."
                      : confirmationAction==="reject"
                        ? (startReturnOnReject&&canStartReturn?"A OS continuará aberta até a entrega do equipamento.":startDisposalOnReject&&canStartReturn?"A OS ficará aberta aguardando a destinação do equipamento.":"O motivo da rejeição ficará registrado.")
                        : confirmationAction==="reopen"
                          ? "A justificativa ficará no histórico e a nova versão deverá ser encaminhada para aprovação."
                          : "A proposta anterior será preservada no histórico de renegociações."}
                  </p>}
                </div>}
      </div>
    </AdminDialog>
  </>;
}
