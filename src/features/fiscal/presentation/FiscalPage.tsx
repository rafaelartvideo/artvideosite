import {printPdfDirect} from "@/features/print-center/application/document-print-direct";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressivePageQuery } from "@/shared/application/useProgressivePageQuery";
import { FiscalManifestationDialog, ManifestationBadge, ManifestationMenu, canManifestKind, type ManifestationKind, type ManifestationRecord, type ManifestationTarget } from "./FiscalManifestationDialog";
import {FiscalRemoteDraftEditor} from "./FiscalRemoteDraftEditor";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, FilePlus2, Settings, CodeXml, Eye, ExternalLink, ClipboardList, Loader2, FilePenLine, Trash2, Ban, History, AlertCircle, Printer } from "lucide-react";
import { Popover, PopoverTrigger, PopoverContent } from "@/shared/ui/primitives/popover";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminCard, AdminCardHeader, AdminDialog, AdminIconButton, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSearchPanel, AdminSearchTextField, AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { useFiscalClientSearch } from "./FiscalClientSearch";
import { AdminSelect, AdminFieldLabel, FInput } from "@/shared/ui/admin/AdminFormControls";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { initialPageSize, DEFAULT_ADMIN_PAGE_SIZE, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { fiscalWorkspaceCall } from "../infrastructure/fiscal-workspace.repository";
import { OrderFiscalPreviewDialog } from "./OrderFiscalPreviewButton";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";
import { FiscalTenantDashboard, PrepareProductionNfe, PrepareLinkedNfse, type Draft } from "./FiscalTenantWorkspace";
import { FiscalTenantSettings } from "./FiscalTenantSettings";
import { SalesOrderDetailDialog } from "@/features/sales/presentation/SalesOrderDetailDialog";
import { StandaloneFiscalWizard, type StandaloneDraft } from "./StandaloneFiscalWizard";
import { FiscalDocumentEventsDialog } from "./FiscalDocumentEventsDialog";
import { FiscalDirectArea } from "./direct/FiscalDirectArea";

const models = [
  ["","Todos os modelos"],["nfe","Nota de produto"],["nfce","Nota de consumidor"],["nfse","Nota de serviço"],["cte","CT-e"],["eventonfe","Eventos de nota de produto"],["eventocte","Eventos CT-e"],
] as const;
const modelLabel=(key:string)=>models.find(([value])=>value===key)?.[1]||key;
// Match the CRM search input height and width for selects and individual dates.
const fiscalSearchControlClass="h-[42px] min-h-[42px] w-full min-w-0 md:h-9 md:min-h-9 md:py-1.5 md:text-xs";
function FiscalSearchDate({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void}){
  return <FInput label={label} aria-label={label} type="date" value={value} onChange={e=>onChange(e.target.value)} className={fiscalSearchControlClass}/>;
}
type CaptureHealth = {model:string;lastAttempt:string|null;lastSuccess:string|null;nextAttempt:string|null;status:string;lastImported:string|null};
type Status = { provider:string; cnpj:string; syncEnabled:boolean; productionEnabled:boolean;captureHealth?:CaptureHealth[]|null };
type DocumentRow = { id:string; document_type:string; fiscal_key:string; issued_at_raw:string|null; captured_at:string; issued_date_key:string|null; issuer_name:string|null; recipient_name:string|null; fiscal_direction:string; manifestationHistory?:ManifestationRecord[]|null; document_number:string|null; document_total:number|string|null; operation_id?:string|null; crm_state?:string|null; crm_only?:boolean; crm_source?:string|null; portal_id?:string|null; portal_state?:string|null; portal_only?:boolean };
type DocumentPage = { data:DocumentRow[]; manifestationConfigured?:boolean; manifestationAvailable?:boolean; pagination:{page:number;limit:number;hasMore:boolean;totalItems:number} };
async function invoke<T>(body:Record<string,unknown>):Promise<T>{
  const result=await supabase.functions.invoke("fiscal-read",{body});
  if(result.error || !result.data) throw new Error("Não foi possível consultar a integração fiscal. Confira a habilitação e o vínculo da empresa.");
  return result.data as T;
}
type PendingDocument={model:"55"|"NFSE"|null;gross?:number;discount?:number;net:number|null;state:string;needsReview:boolean;localDraft?:Draft|null;operationId?:string|null;remoteRevision?:number|null;canChangeRemote?:boolean};
type PendingRow={id:string;osNumber:string;sourceType:"os"|"sale"|"standalone";customerName:string|null;updatedAt?:string;completedAt:string;total:number|null;document:PendingDocument;group:string;reviewRequired:boolean};
type PendingPage={rows:PendingRow[];total:number;page:number;limit:number};
const pendingLabels:Record<string,string>={pending:"A preparar",local_draft:"Rascunho",prepared:"Rascunho",draft:"Rascunho",validated:"Validada",authorized:"Emitida",validation_rejected:"Validação rejeitada",validation_unknown:"Validação inconclusiva",create_uncertain:"Criação inconclusiva",queued:"Na fila",processing:"Processando",creating:"Criando",validating:"Validando",issuing:"Transmitindo",checking:"Consultando",issue_uncertain:"Envio inconclusivo",awaiting_confirmation:"Aguardando confirmação",review:"Em revisão",cancelled:"Cancelada",deleted:"Excluído",discarded:"Descartado",deleting:"Excluindo",delete_uncertain:"Exclusão inconclusiva",editing:"Salvando",edit_uncertain:"Edição inconclusiva",rejected:"Rejeitada"};
const pendingStatusOptions=[{value:"open",label:"Pendentes"},{value:"all",label:"Todos"},{value:"pending",label:"A preparar"},{value:"draft",label:"Rascunho"},{value:"validated",label:"Validada"},{value:"processing",label:"Em processamento"},{value:"review",label:"Em revisão"},{value:"authorized",label:"Emitida"},{value:"cancelled",label:"Cancelada"},{value:"deleted",label:"Excluído / descartado"}];
// Reuse the CRM palette, including dark theme, rather than defining fiscal colors.
const fiscalStatusTones:Record<string,StatusTone>={
 pending:"pending",local_draft:"neutral",prepared:"neutral",draft:"neutral",
 validated:"progress",authorized:"success",queued:"waiting",awaiting_confirmation:"waiting",
 processing:"waiting",creating:"progress",validating:"progress",issuing:"progress",checking:"progress",editing:"progress",deleting:"progress",
 review:"review",validation_unknown:"review",create_uncertain:"review",issue_uncertain:"review",edit_uncertain:"review",delete_uncertain:"review",
 validation_rejected:"danger",rejected:"danger",cancelled:"danger",deleted:"neutral",discarded:"neutral"
};
function PendingStatus({row}:{row:PendingRow}){
 const tone=fiscalStatusTones[row.document.state]??"review";
 return <span className={`inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${STATUS_TONE_CLASSES[tone].badge}`}>{pendingLabels[row.document.state]||"Em revisão"}</span>;
}
function PendingOrders({organizationId,onSale,canUseOrders,canUseSales,canStandalone}:{organizationId:string;onSale:(draft:Draft)=>void;canUseOrders:boolean;canUseSales:boolean;canStandalone:boolean}){
 const qc=useQueryClient();const {hasPermission}=useAuth();const [standaloneAction,setStandaloneAction]=useState<"view"|"edit"|"discard">("view");
 const [standalone,setStandalone]=useState<StandaloneDraft|null>(null);const [rowError,setRowError]=useState("");const [openingStandalone,setOpeningStandalone]=useState<PendingRow|null>(null);
 const [source,setSource]=useState("all");const [status,setStatus]=useState("open");
 const [page,setPage]=useState(1);const [search,setSearch]=useState("");const client=useFiscalClientSearch(()=>setPage(1));
 const [dateFrom,setDateFrom]=useState("");const [dateTo,setDateTo]=useState("");
 const [pageSize,setPageSize]=useState(()=>Math.max(30,initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS,ADMIN_PAGE_SIZE_STORAGE_KEY,DEFAULT_ADMIN_PAGE_SIZE)));
 const [localDraft,setLocalDraft]=useState<Draft|null>(null);const [openingRow,setOpeningRow]=useState<PendingRow|null>(null);const [openingError,setOpeningError]=useState("");const openingLock=useRef(false);const [review,setReview]=useState<PendingRow|null>(null);const [saleDetails,setSaleDetails]=useState<string|null>(null);
 const [remoteEdit,setRemoteEdit]=useState<string|null>(null);const [eventTarget,setEventTarget]=useState<string|null>(null);const [eventTargetModel,setEventTargetModel]=useState<"55"|"NFSE"|undefined>(undefined);const [discardTarget,setDiscardTarget]=useState<PendingRow|null>(null);const [discardBusy,setDiscardBusy]=useState(false);const [discardError,setDiscardError]=useState("");const discardLock=useRef(false);
 const invalidPeriod=!!dateFrom&&!!dateTo&&dateFrom>dateTo;
 const active=!!(search||client.active||dateFrom||dateTo||source!=="all"||status!=="open");
 const q=useProgressivePageQuery<PendingPage,PendingRow>({pageSize,pageIndex:4,queryKey:["fiscal-workspace",organizationId,"pending-orders","unified",page,pageSize,search,source,status,dateFrom,dateTo,client.term],queryFn:(page)=>fiscalWorkspaceCall<PendingPage>("fiscal_pending_queue",organizationId,{page,limit:pageSize,filters:{source,status,...(client.term?{customer:client.term}:{})},...(search?{search}:{}),...(dateFrom?{dateFrom}:{}),...(dateTo?{dateTo}:{})}),enabled:!invalidPeriod,retry:false,staleTime:15000,refetchOnWindowFocus:true,placeholderData:(previous,previousQuery)=>previousQuery?.queryKey[1]===organizationId?previous:undefined},{rows:data=>data.rows,total:data=>data.total,rowKey:row=>row.sourceType+":"+row.id+":"+row.document.model,merge:(first,rows)=>({...first,rows})});
 useEffect(()=>{if(q.data&&page>Math.max(1,Math.ceil(q.data.total/pageSize)))setPage(Math.max(1,Math.ceil(q.data.total/pageSize)));},[q.data,page,pageSize]);
 const brl=(n:number|null)=>n==null?"—":(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
 const close=()=>{setLocalDraft(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});};
 const originUrl=(o:PendingRow)=>"/admin/orders/"+encodeURIComponent(o.id)+"?org="+encodeURIComponent(organizationId);
 const typeLabel=(o:PendingRow)=>o.sourceType==="standalone"?"Avulsa":o.sourceType==="sale"?"Venda":"OS";
 const openOrigin=(o:PendingRow)=>{if(o.sourceType==="standalone")return;if(o.sourceType==="sale")setSaleDetails(o.id);else window.open(originUrl(o),"_blank","noopener,noreferrer");};
 const openRow=async(o:PendingRow,action:"view"|"edit"|"discard"="view")=>{
   if(openingLock.current)return;
   const d=o.document;setRowError("");
   if(action==="edit"&&d.canChangeRemote&&d.operationId){setRemoteEdit(d.operationId);return;}
   if(action==="discard"){setDiscardError("");setDiscardTarget(o);return;}
   if(d.state==="authorized"||d.state==="cancelled"){if(d.operationId&&hasPermission("fiscal.homologation.events")){setEventTargetModel(d.model??undefined);setEventTarget(d.operationId);}else setReview(o);return;}
   if(["deleted","discarded","deleting","delete_uncertain"].includes(d.state)){setReview(o);return;}
   if(o.sourceType==="standalone"){
     openingLock.current=true;setOpeningStandalone(o);
     try{setStandaloneAction(action);setStandalone(await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:o.id}));}catch(e){setRowError(e instanceof Error?e.message:"Não foi possível abrir o rascunho avulso.");}finally{openingLock.current=false;setOpeningStandalone(null);}return;
   }
   if(o.reviewRequired||!d.model){setReview(o);return;}
   if(o.sourceType==="sale"){if(d.gross==null||d.discount==null||d.net==null){setReview(o);return;}onSale({id:o.id,os_number:o.osNumber,model:"55",state:"review",summary:{modelSubtotal:d.gross,final:d.net,discount:d.discount,mixed:false,discountReview:false},created_at:o.completedAt,updated_at:o.updatedAt??"",source_updated_at:o.updatedAt??""});return;}
   if(d.localDraft&&d.state==="local_draft"){setLocalDraft(d.localDraft);return;}
   if(!d.localDraft&&(o.group==="authorized"||o.group==="cancelled")){setReview(o);return;}
   openingLock.current=true;setOpeningRow(o);setOpeningError("");
   try{const saved=await fiscalWorkspaceCall<Draft>("draft_save",organizationId,{orderId:o.id,model:d.model});setLocalDraft(saved);setOpeningRow(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}
   catch(e){setOpeningError(e instanceof Error?e.message:"Não foi possível abrir a preparação fiscal.");}
   finally{openingLock.current=false;}
 };
 const canEdit=(o:PendingRow)=>hasPermission("fiscal.drafts.edit")&&!o.reviewRequired&&(o.document.state==="local_draft"||o.document.canChangeRemote===true);
 const canDiscard=(o:PendingRow)=>hasPermission("fiscal.drafts.discard")&&!o.reviewRequired&&(o.document.state==="local_draft"||o.document.canChangeRemote===true);
 const rowActions=(o:PendingRow)=><>{canEdit(o)&&<AdminIconButton ariaLabel="Editar rascunho" title="Editar rascunho" onClick={()=>void openRow(o,"edit")}><FilePenLine size={16}/></AdminIconButton>}{canDiscard(o)&&<AdminIconButton variant="quaternary" ariaLabel="Descartar rascunho" title="Descartar rascunho" onClick={()=>void openRow(o,"discard")}><Trash2 size={16}/></AdminIconButton>}{o.document.state==="authorized"&&o.document.operationId&&hasPermission("fiscal.events.cancel")&&hasPermission("fiscal.homologation.events")&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar nota fiscal" title="Cancelar nota fiscal" onClick={()=>{setEventTargetModel(o.document.model??undefined);setEventTarget(o.document.operationId!);}}><Ban size={16}/></AdminIconButton>}{o.sourceType!=="standalone"&&<AdminIconButton ariaLabel={o.sourceType==="sale"?"Abrir venda":"Abrir OS"} title={o.sourceType==="sale"?"Abrir venda":"Abrir OS em nova aba"} onClick={()=>openOrigin(o)}>{o.sourceType==="sale"?<ClipboardList size={16}/>:<ExternalLink size={16}/>}</AdminIconButton>}</>;
 async function discard(){if(!discardTarget||discardLock.current||!canDiscard(discardTarget))return;discardLock.current=true;setDiscardBusy(true);setDiscardError("");const o=discardTarget,d=o.document;try{
 if(d.canChangeRemote&&d.operationId){const r=await fiscalWorkspaceCall<{state:string}>("remote_draft_delete",organizationId,{operationId:d.operationId,expectedVersion:d.remoteRevision,confirm:true});if(r.state!=="deleted"){setDiscardError("A exclusão não foi confirmada. Não repita antes de consultar a situação.");setDiscardTarget(null);setRowError("Exclusão fiscal inconclusiva. Consulte a situação do documento original.");return;}}
 else if(o.sourceType==="standalone"){const draft=await fiscalWorkspaceCall<StandaloneDraft>("avulsa_get",organizationId,{draftId:o.id});if(draft.operation||!Number.isSafeInteger(draft.localRevision))throw Error("A situação do rascunho mudou.");await fiscalWorkspaceCall("avulsa_local_discard",organizationId,{draftId:o.id,expectedVersion:draft.localRevision,confirm:true});}
 else if(o.sourceType==="os"&&d.localDraft){await fiscalWorkspaceCall("draft_discard",organizationId,{draftId:d.localDraft.id,confirm:true});}
 else throw Error("Não existe rascunho local disponível para descarte.");
 setDiscardTarget(null);
 }catch(e){setDiscardError(e instanceof Error?e.message:"Não foi possível descartar.");}finally{await qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});discardLock.current=false;setDiscardBusy(false);}}
 return <section className="min-w-0 space-y-3">
 <AdminSearchPanel title="Buscar emissão pendente" fieldColumns={5} fields={[
 client.field,
 {value:"number",label:"Número da OS / venda",content:<AdminSearchTextField label="Número da OS / venda" placeholder="Número exato" inputMode="numeric" value={search} onChange={v=>{setSearch(v.replace(/\D/g,"").slice(0,12));setPage(1);}}/>},
 {value:"source",label:"Tipo de operação",content:<div><AdminFieldLabel label="Tipo de operação"/><AdminSelect className={fiscalSearchControlClass} ariaLabel="Tipo de operação" value={source} options={[{value:"all",label:"Todos"},...(canUseOrders?[{value:"os",label:"Ordem de serviço"}]:[]),...(canUseSales?[{value:"sale",label:"Venda"}]:[]),...(canStandalone?[{value:"standalone",label:"Avulsa"}]:[])]} onValueChange={v=>{setSource(v);setPage(1);}}/></div>},
 {value:"status",label:"Status",content:<div><AdminFieldLabel label="Status"/><AdminSelect className={fiscalSearchControlClass} ariaLabel="Status fiscal" value={status} options={pendingStatusOptions} onValueChange={v=>{setStatus(v);setPage(1);}}/></div>},
 {value:"dateFrom",label:"Data inicial",content:<FiscalSearchDate label="Data inicial" value={dateFrom} onChange={v=>{setDateFrom(v);setPage(1);}}/>},
 {value:"dateTo",label:"Data final",content:<FiscalSearchDate label="Data final" value={dateTo} onChange={v=>{setDateTo(v);setPage(1);}}/>}
 ]} headerActions={active?<AdminSearchClearButton onClick={()=>{setSearch("");client.clear();setDateFrom("");setDateTo("");setSource("all");setStatus("open");setPage(1);}}/>:undefined}/>
 {rowError&&<p role="alert" className="text-sm text-destructive">{rowError}</p>}

 {invalidPeriod?<p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à inicial.</p>:q.isPending?<AdminWorkspaceSkeleton searchFields={0} rows={5} columns={8} variant="table"/>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:<AdminProgressiveTable square {...q.progressive} countLabel="documentos" hasActiveFilters={active}>
 {!q.data.rows.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum documento encontrado.</p>:<><div className="hidden overflow-x-auto md:block"><TopTableScrollbar/><table className="w-full text-left"><thead><tr>{["Tipo","Número","Cliente","Modelo","Data","Valor previsto","Status","Ações"].map(h=><th key={h} className={"whitespace-nowrap "+(["Ações","Valor previsto"].includes(h)?"text-right":"")}>{h}</th>)}</tr></thead><tbody className="divide-y divide-border">{q.data.rows.map(o=><tr key={o.sourceType+o.id+o.document.model} role="button" tabIndex={0} aria-label={"Conferir "+o.osNumber+" "+(o.document.model==="55"?"Nota de produto":o.document.model==="NFSE"?"Nota de serviço":"")} onClick={()=>openRow(o)} onKeyDown={e=>{if(e.target===e.currentTarget&&(e.key==="Enter"||e.key===" ")){e.preventDefault();openRow(o);}}} className="cursor-pointer outline-none transition-colors hover:bg-muted/25 focus-visible:bg-primary/10">
 <td><span className="inline-flex rounded-full border border-border bg-muted/35 px-2 py-1 text-[10px] font-semibold">{typeLabel(o)}</span></td>
 <td className="text-xs font-semibold">{o.sourceType==="os"?<a href={originUrl(o)} onClick={e=>e.stopPropagation()} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{o.osNumber}</a>:o.osNumber}</td>
 <td className="min-w-[160px] max-w-[300px] break-words text-xs font-semibold">{o.customerName||"Não informado"}</td>
 <td className="whitespace-nowrap text-xs">{o.document.model==="55"?"Nota de produto":o.document.model==="NFSE"?"Nota de serviço":"—"}</td>
 <td className="whitespace-nowrap text-xs text-muted-foreground">{new Date(o.completedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})}</td>
 <td className="!whitespace-nowrap text-right text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{brl(o.document.net)}</td>
 <td><PendingStatus row={o}/></td>
 <td><div className="flex justify-end gap-1" onClick={e=>e.stopPropagation()}>{rowActions(o)}</div></td></tr>)}</tbody></table></div>
 <div className="divide-y divide-border md:hidden">{q.data.rows.map(o=><div key={o.sourceType+o.id+o.document.model} className="space-y-2 p-3"><button type="button" className="w-full text-left" onClick={()=>openRow(o)}><div className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{typeLabel(o)} {o.osNumber} · {o.document.model==="55"?"Nota de produto":o.document.model==="NFSE"?"Nota de serviço":"—"}</span><PendingStatus row={o}/></div><p className="mt-1 text-xs">{o.customerName||"Não informado"}</p><p className="text-xs text-muted-foreground">{new Date(o.completedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})} · <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{brl(o.document.net)}</span></p></button><div className="flex justify-end gap-1">{rowActions(o)}</div></div>)}</div></>}
 </AdminProgressiveTable>}
 {remoteEdit&&<FiscalRemoteDraftEditor key={remoteEdit} organizationId={organizationId} operationId={remoteEdit} onClose={()=>{setRemoteEdit(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
 {eventTarget&&<FiscalDocumentEventsDialog key={eventTarget} organizationId={organizationId} operationId={eventTarget} modelHint={eventTargetModel} onClose={()=>{setEventTarget(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
 {discardTarget&&<AdminDialog open title="Descartar rascunho fiscal" description={typeLabel(discardTarget)+" "+discardTarget.osNumber} className="max-w-md" minimizable={false} closable={!discardBusy} onClose={()=>{if(!discardBusy)setDiscardTarget(null);}} footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={discardBusy} onClick={()=>setDiscardTarget(null)}>Voltar</AdminButton><AdminButton variant="danger" disabled={discardBusy} loading={discardBusy} onClick={()=>void discard()}>Confirmar descarte</AdminButton></div>}><p className="text-sm">{discardTarget.document.canChangeRemote?"O rascunho remoto será excluído somente se a Fiscontrole confirmar que não foi numerado nem transmitido.":"O rascunho local sairá das emissões pendentes."} A OS, venda, financeiro e histórico serão preservados.</p>{discardError&&<p role="alert" className="mt-3 text-sm text-destructive">{discardError}</p>}</AdminDialog>}
 {openingStandalone&&!standalone&&<AdminDialog open title="Preparando nota" description={openingStandalone.document.model==="NFSE"?"Nota de serviço":"Nota de produto"} className="max-w-sm" minimizable={false} closable={false} disableAnimation onClose={()=>{}}><div role="status" className="flex min-h-28 items-center justify-center"><Loader2 size={24} className="animate-spin text-primary"/><span className="sr-only">Preparando nota</span></div></AdminDialog>}
 {standalone&&<StandaloneFiscalWizard key={standalone.id} organizationId={organizationId} initial={standalone} initialAction={standaloneAction} onClose={()=>{setStandalone(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
 {openingRow&&!localDraft&&<AdminDialog open title="Preparando nota" description={"OS "+openingRow.osNumber+" · "+(openingRow.document.model==="55"?"Nota de produto":"Nota de serviço")} className="max-w-sm" minimizable={false} disableAnimation closable={!!openingError} onClose={()=>{if(openingError){setOpeningRow(null);setOpeningError("");}}} footer={openingError?<div className="flex justify-end gap-2"><AdminButton variant="secondary" onClick={()=>{setOpeningRow(null);setOpeningError("");}}>Fechar</AdminButton><AdminButton onClick={()=>void openRow(openingRow)}>Tentar novamente</AdminButton></div>:undefined}><div className="flex min-h-28 flex-col items-center justify-center gap-3 text-center">{openingError?<p role="alert" className="text-sm text-destructive">{openingError}</p>:<div role="status"><Loader2 size={24} className="animate-spin text-primary"/><span className="sr-only">Preparando nota</span></div>}</div></AdminDialog>}
 {localDraft&&localDraft.model==="55"&&<PrepareProductionNfe organizationId={organizationId} draft={localDraft} onClose={close}/>}
 {localDraft&&localDraft.model==="NFSE"&&<PrepareLinkedNfse organizationId={organizationId} draft={localDraft} onClose={close}/>}
 {review&&<AdminDialog open title="Conferência fiscal" description={(review.sourceType==="sale"?"Venda ":"OS ")+review.osNumber} className="max-w-lg" minimizable={false} onClose={()=>setReview(null)} footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" onClick={()=>setReview(null)}>Fechar</AdminButton><AdminButton onClick={()=>{const o=review;setReview(null);openOrigin(o);}}>Abrir origem</AdminButton></div>}><div className="space-y-3 text-sm"><p>Cliente: {review.customerName||"Não informado"}</p><PendingStatus row={review}/><p className="text-muted-foreground">{review.reviewRequired?"A operação exige conciliação dos dados fiscais. Não prepare outro documento antes de conferir o histórico e eventual emissão no Fiscontrole.":"Consulte o histórico fiscal da operação antes de qualquer nova emissão."}</p></div></AdminDialog>}
 {saleDetails&&<SalesOrderDetailDialog organizationId={organizationId} orderId={saleDetails} onClose={()=>{setSaleDetails(null);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
 </section>;
}
function FiscalSyncHealthPopover({rows,model}:{rows:CaptureHealth[]|null|undefined;model:string}){
  const visible=(rows||[]).filter(row=>model?row.model===model:["nfe","nfse","nfce"].includes(row.model));
  const failed=visible.some(row=>row.status==="error");
  const format=(value:string|null,fallback:string)=>value?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):fallback;
  return <Popover>
    <PopoverTrigger asChild><button type="button" aria-label={failed?"Histórico de sincronização — falha na última tentativa":"Histórico de sincronização"} title="Histórico de sincronização" className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground hover:bg-muted hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <History size={16} aria-hidden="true"/>{failed&&<span aria-hidden="true" className="absolute right-1 top-1 h-2 w-2 rounded-full bg-destructive ring-2 ring-card"/>}
    </button></PopoverTrigger>
    <PopoverContent align="end" side="bottom" className="w-[340px] max-w-[calc(100vw-2rem)] p-3 text-xs">
      <h3 className="text-sm font-semibold">Histórico de sincronização</h3>
      <p className="mt-1 text-muted-foreground">Sincronização automática habilitada.</p>
      {visible.length?<div className="mt-2 divide-y divide-border">{visible.map(row=><div key={row.model} className="space-y-1 py-2 last:pb-0">
        <p className="font-semibold">{modelLabel(row.model)}</p>
        {row.status==="error"&&<p className="flex items-center gap-1 text-destructive"><AlertCircle size={13}/> Falha na última tentativa</p>}
        <dl className="space-y-1"><div className="flex flex-wrap justify-between gap-x-2"><dt className="text-muted-foreground">Última consulta</dt><dd className="tabular-nums">{format(row.lastSuccess,"Ainda não confirmada")}</dd></div>
          <div className="flex flex-wrap justify-between gap-x-2"><dt className="text-muted-foreground">Última importação</dt><dd className="tabular-nums">{format(row.lastImported,"Nenhuma")}</dd></div></dl>
      </div>)}</div>:<p className="mt-3 text-muted-foreground">Histórico indisponível para os modelos selecionados.</p>}
    </PopoverContent>
  </Popover>;
}

export function FiscalPage(){
  const {activeOrganizationId,hasPermission,hasModule}=useAuth();
  if(!activeOrganizationId || !hasModule("fiscal") || !hasPermission("fiscal.documents.view")) return null;
  return <FiscalWorkspace key={activeOrganizationId} organizationId={activeOrganizationId}/>;
}
function FiscalWorkspace({organizationId}:{organizationId:string}){
  const {hasPermission}=useAuth();
  const queryClient=useQueryClient();
  const syncControl=useRef({running:false,stop:false,mounted:true});
  useEffect(()=>{syncControl.current.mounted=true;return()=>{syncControl.current.mounted=false;syncControl.current.stop=true;};},[]);
  const [type,setType]=useState("");
  const [dateFrom,setDateFrom]=useState("");const [dateTo,setDateTo]=useState("");
  const invalidPeriod=!!dateFrom&&!!dateTo&&dateFrom>dateTo;
  const [keyInput,setKeyInput]=useState("");
  const [fiscalKey,setFiscalKey]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>{const key=keyInput.trim().replace(/\s+/g,"");if(!key||/^[A-Za-z0-9-]{1,100}$/.test(key)){setFiscalKey(key);setPage(1);}},350);return()=>window.clearTimeout(timer);},[keyInput]);
  const [order,setOrder]=useState<"recent"|"oldest">("recent");
  const client=useFiscalClientSearch(()=>setPage(1));
  const hasActiveFilters=Boolean(client.active||type||keyInput.trim()||fiscalKey||dateFrom||dateTo||order!=="recent");
  const [busy,setBusy]=useState(false);
  const [pausing,setPausing]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(()=>Math.max(30,initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS,ADMIN_PAGE_SIZE_STORAGE_KEY,DEFAULT_ADMIN_PAGE_SIZE)));
  const [downloading,setDownloading]=useState<string|null>(null);
  const [eventOperation,setEventOperation]=useState<string|null>(null);
  const [eventHint,setEventHint]=useState<{model:"55"|"NFSE";number:string|null}|undefined>(undefined);
  const [eventMode,setEventMode]=useState<"events"|"cancel">("events");
  const [ownNotesOpen,setOwnNotesOpen]=useState(false);const [ownNotesPage,setOwnNotesPage]=useState(1);
  const ownClient=useFiscalClientSearch(()=>setOwnNotesPage(1));
  const [manifestationSelection,setManifestationSelection]=useState<string[]>([]);
  const [manifestationDialog,setManifestationDialog]=useState<{targets:ManifestationTarget[];kind:ManifestationKind|null}|null>(null);
  const canManifest=hasPermission("fiscal.documents.view")&&hasPermission("fiscal.homologation.events")&&hasPermission("fiscal.settings.manage");
  const canEvents=hasPermission("fiscal.documents.view")&&hasPermission("fiscal.drafts.manage")&&hasPermission("fiscal.homologation.issue")&&hasPermission("fiscal.homologation.events");
  const ownNotes=useQuery({queryKey:["fiscal-workspace",organizationId,"issued-notes",ownNotesPage,ownClient.term],queryFn:()=>fiscalWorkspaceCall<{rows:{operationId:string;model:"55"|"NFSE";state:string;number:string;cancelState:string|null;sourceType:string;updatedAt:string}[];hasMore:boolean}>("document_event_list",organizationId,{page:ownNotesPage,limit:20,...(ownClient.term?{client:ownClient.term}:{})}),enabled:canEvents&&ownNotesOpen,retry:false,staleTime:0});
  const [tab,setTab]=useState<"dashboard"|"issued"|"received"|"other"|"pending"|"nfce"|"cte">("issued");
  const canDirect=hasPermission("fiscal.drafts.manage")||hasPermission("fiscal.settings.manage");
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [standaloneOpen,setStandaloneOpen]=useState(false);
  const canStandalone=hasPermission("fiscal.drafts.manage")&&hasPermission("fiscal.homologation.issue");
  const [selectedSale,setSelectedSale]=useState<Draft|null>(null);
  const canUseOrders=["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address","fiscal.drafts.manage"].every(hasPermission);
  const canUseSales=["sales.view","customers.view","customers.addresses.view","fiscal.drafts.manage","fiscal.homologation.issue"].every(hasPermission);
  const status=useQuery({queryKey:["fiscal-status",organizationId],queryFn:()=>invoke<{data:Status}>({action:"status",organizationId}),retry:false,staleTime:30000,refetchInterval:60000});
  const summary=useQuery({queryKey:["fiscal-workspace",organizationId,"summary"],queryFn:()=>fiscalWorkspaceCall<{captured:number;drafts:number|null}>("workspace_summary",organizationId),enabled:status.isSuccess,retry:false,staleTime:30000});
  const tabs=[{id:"dashboard" as const,label:"Visão geral"},{id:"issued" as const,label:"Notas emitidas"},{id:"received" as const,label:"Notas recebidas"},{id:"other" as const,label:"Outros documentos"},...((canUseOrders||canUseSales||canStandalone)?[{id:"pending" as const,label:"Emissões pendentes"}]:[]),...(canDirect?[{id:"nfce" as const,label:"NFC-e"},{id:"cte" as const,label:"CT-e"}]:[])].map(t=>({...t,disabled:busy}));
  const activeTab=tabs.some(t=>t.id===tab)?tab:"issued";
  const isDocuments=activeTab==="issued"||activeTab==="received"||activeTab==="other";
  const documentTitle=activeTab==="issued"?"Notas emitidas":activeTab==="received"?"Notas recebidas":"Outros documentos";
  const documents=useProgressivePageQuery<DocumentPage,DocumentRow>({
    pageSize,pageIndex:4,
    queryKey:["fiscal-documents",organizationId,activeTab,type,page,pageSize,fiscalKey,order,dateFrom,dateTo,client.term],
    queryFn:(page)=>invoke<DocumentPage>({action:"list",organizationId,direction:activeTab,...(type?{type}:{}),...(fiscalKey?{fiscalKey}:{}),...(client.term?{client:client.term}:{}),order,page,limit:pageSize,...(dateFrom?{dateFrom}:{}),...(dateTo?{dateTo}:{})}),
    enabled:status.isSuccess&&isDocuments&&!invalidPeriod,retry:false,staleTime:15000,refetchOnWindowFocus:true,
    placeholderData:(previous,previousQuery)=>previousQuery?.queryKey[1]===organizationId&&previousQuery?.queryKey[2]===activeTab?previous:undefined,
  },{rows:data=>data.data,total:data=>data.pagination.totalItems,rowKey:row=>row.id,merge:(first,data,pages)=>({...first,data,manifestationAvailable:pages.every(p=>p.manifestationAvailable===true)})});
  useEffect(()=>{
    if(!status.isSuccess)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const invalidate=()=>{clearTimeout(timer);timer=setTimeout(()=>{
      void queryClient.invalidateQueries({queryKey:["fiscal-documents",organizationId]});
      void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});
    },250);};
    const channel=supabase.channel("fiscal-document-changes:"+organizationId)
      .on("postgres_changes",{event:"*",schema:"public",table:"fiscal_document_changes",filter:"organization_id=eq."+organizationId},invalidate)
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"service_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-dashboard"]});})
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"sales_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-dashboard"]});})
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"sales_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-dashboard"]});})
      .subscribe(state=>{if(state==="SUBSCRIBED")invalidate();});
    return()=>{clearTimeout(timer);void supabase.removeChannel(channel);};
  },[organizationId,status.isSuccess,queryClient]);
  useEffect(()=>{setManifestationSelection([]);},[activeTab,type,page,pageSize,fiscalKey,order,dateFrom,dateTo,client.term]);
  const showManifestation=activeTab==="received"&&canManifest;
  const manifestationConfigured=documents.data?.manifestationConfigured===true;
  const manifestationTarget=(doc:DocumentRow):ManifestationTarget=>({id:doc.id,number:doc.document_number||doc.fiscal_key.slice(25,34),issuer:doc.issuer_name||"Fornecedor não informado",key:doc.fiscal_key,history:doc.manifestationHistory??null});
  const isManifestable=(doc:DocumentRow)=>showManifestation&&doc.document_type==="nfe"&&["received","both"].includes(doc.fiscal_direction);
  const selectable=(doc:DocumentRow)=>!documents.isPlaceholderData&&isManifestable(doc)&&manifestationConfigured&&documents.data?.manifestationAvailable===true&&([210210,210200,210220,210240] as const).some(k=>canManifestKind(doc.manifestationHistory??null,k));
  const selectedManifestations=(documents.data?.data??[]).filter(doc=>manifestationSelection.includes(doc.id)&&selectable(doc));
  const availableManifestations=(documents.data?.data??[]).filter(selectable);
  const showManifestationSelection=showManifestation&&manifestationConfigured&&documents.data?.manifestationAvailable===true&&availableManifestations.length>0;
  const toggleManifestation=(id:string)=>setManifestationSelection(prev=>prev.includes(id)?prev.filter(x=>x!==id):prev.length<10?[...prev,id]:prev);
  const selectedCheck=(doc:DocumentRow)=>showManifestationSelection&&selectable(doc)?<input type="checkbox" aria-label={"Selecionar NF-e "+(doc.document_number||doc.id)} className="h-4 w-4 accent-primary" checked={selectedManifestations.some(x=>x.id===doc.id)} disabled={!selectable(doc)||(!manifestationSelection.includes(doc.id)&&manifestationSelection.length>=10)} onChange={()=>toggleManifestation(doc.id)}/>:null;
  const manifestationAction=(doc:DocumentRow)=>!documents.isPlaceholderData&&isManifestable(doc)?<ManifestationMenu target={manifestationTarget(doc)} configured={manifestationConfigured} onOpen={kind=>setManifestationDialog({targets:[manifestationTarget(doc)],kind})}/>:null;
  useEffect(()=>{const total=documents.data?.pagination.totalItems;if(total!==undefined&&page>Math.max(1,Math.ceil(total/pageSize)))setPage(Math.max(1,Math.ceil(total/pageSize)));},[documents.data?.pagination.totalItems,page,pageSize]);
  async function sync(){
    const control=syncControl.current;
    if(control.running||!control.mounted)return;
    control.running=true;control.stop=false;
    setBusy(true);setPausing(false);setError("");setNotice("Iniciando sincronização…");
    // Round-robin across models. A single request at a time, no automatic
    // retries on provider failure, and all progress is persisted server-side.
    const pending:string[]=type?[type]:models.filter(([key])=>key!=="").map(([key])=>key);
    let total=0, batches=0, completed=0, deferred=false;
    const modelCount=pending.length;
    const started=Date.now();
    let current="";
    const summary=()=>total+" documento(s) importado(s) nesta execução · "+completed+" de "+modelCount+" modelos consultados até o fim.";
    try{
      while(pending.length&&!control.stop&&control.mounted&&batches<60&&Date.now()-started<480000){
        current=pending.shift()!;
        const label=models.find(([key])=>key===current)?.[1]||current;
        setNotice(summary()+" Sincronizando "+label+"…");
        const result=await invoke<{data:{processed:number;hasMore:boolean;deferred?:boolean}}>({action:"sync",organizationId,type:current});
        if(result.data?.deferred){deferred=true;pending.push(current);setNotice("Sincronização automática em andamento. A importação continuará pelo servidor.");break;}
        if(!Number.isSafeInteger(result.data?.processed)||result.data.processed<0||typeof result.data.hasMore!=="boolean"||(result.data.hasMore&&result.data.processed===0))throw new Error("INVALID_SYNC_RESULT");
        total+=result.data.processed;batches++;
        if(result.data.hasMore)pending.push(current);else completed++;
        if(control.mounted)setNotice(summary());
        if(pending.length&&!control.stop&&control.mounted&&batches<60)await new Promise<void>(resolve=>setTimeout(resolve,1500));
      }
      if(control.mounted&&!deferred)setNotice(summary()+(pending.length?" Sincronização pausada. Continue de onde parou quando desejar.":" Consulta concluída para os modelos selecionados."));
    }catch{
      if(control.mounted){
        const label=models.find(([key])=>key===current)?.[1]||current;
        setNotice(summary());
        setError("Não foi possível sincronizar "+label+". Os lotes concluídos foram preservados. Tente novamente mais tarde.");
      }
    }finally{
      control.running=false;
      if(control.mounted){setBusy(false);setPausing(false);setPage(1);}
      void queryClient.invalidateQueries({queryKey:["fiscal-documents",organizationId]});
      void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});
    }
  }
  async function download(documentId:string,kind:"xml"|"pdf"="xml",operationId?:string|null,portalId?:string|null,print=false){
    if(downloading)return;
    setDownloading(documentId+":"+(print?"print":kind));setError("");
    try{
      if(operationId||portalId){
        const file=await fiscalWorkspaceCall<{contentBase64:string;filename:string;mime:string}>(operationId?"issued_crm_download":"portal_issued_download",organizationId,{...(operationId?{operationId}:{portalId}),kind:kind==="xml"?"authorized":"pdf"});
        const blob=new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:file.mime});
        if(print){await printPdfDirect({org:organizationId,name:file.filename,blob});notifyAdmin("Documento fiscal enviado à fila de impressão.","success");return;}
        const url=URL.createObjectURL(blob);
        try{const link=document.createElement("a");link.href=url;link.download=file.filename;link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      }else if(kind==="pdf"){
        const result=await invoke<{data:{contentBase64:string;filename:string}}>({action:"download",organizationId,documentId,kind});
        const bytes=Uint8Array.from(atob(result.data.contentBase64),c=>c.charCodeAt(0));
        const blob=new Blob([bytes],{type:"application/pdf"});
        if(print){await printPdfDirect({org:organizationId,name:result.data.filename,blob});notifyAdmin("Documento fiscal enviado à fila de impressão.","success");return;}
        const url=URL.createObjectURL(blob);
        try{const link=document.createElement("a");link.href=url;link.download=result.data.filename;link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      }else{
        const result=await invoke<{data:{url:string}}>({action:"download",organizationId,documentId,kind});
        const link=document.createElement("a");link.href=result.data.url;link.rel="noopener noreferrer";link.click();
      }
    }catch(error){setError(print?systemErrorMessage(error,"Não foi possível imprimir o documento fiscal."):kind==="pdf"?"Não foi possível baixar o documento auxiliar. Verifique a disponibilidade no Fiscontrole.":"Não foi possível baixar o XML.");}finally{setDownloading(null);}
  }

  const eventAction=(doc:DocumentRow)=>activeTab==="issued"&&canEvents&&doc.operation_id&&<>{doc.crm_state!=="cancelled"&&hasPermission("fiscal.events.cancel")&&<AdminIconButton variant="quaternary" ariaLabel="Cancelar nota fiscal" title="Cancelar nota fiscal" onClick={()=>{setEventHint({model:doc.document_type==="nfse"?"NFSE":"55",number:doc.document_number});setEventMode("cancel");setEventOperation(doc.operation_id!);}}><Ban size={16}/></AdminIconButton>}{(doc.document_type==="nfe"||doc.crm_state==="cancelled")&&<AdminIconButton ariaLabel="Eventos fiscais" title="Consultar eventos fiscais" onClick={()=>{setEventHint({model:doc.document_type==="nfse"?"NFSE":"55",number:doc.document_number});setEventMode("events");setEventOperation(doc.operation_id!);}}><FilePenLine size={16}/></AdminIconButton>}</>;
  const originLabel=(doc:DocumentRow)=>doc.operation_id?"CRM · "+(doc.crm_state==="cancelled"?"Cancelada":"Emitida"):doc.portal_id?"Fiscontrole · "+(doc.portal_state==="cancelled"?"Cancelada":"Emitida"):doc.fiscal_direction==="both"?"Emitente e destinatário":doc.fiscal_direction==="issued"?"Própria":doc.fiscal_direction==="received"?"Recebida":doc.fiscal_direction==="other"?"Outro papel":"A classificar";
  const dateLabel=(doc:DocumentRow)=>doc.crm_only?(doc.issued_at_raw||"—")+" (solicitação)":doc.issued_at_raw||"—";
  const fileActions=(doc:DocumentRow)=>{
    if(doc.crm_only&&doc.crm_state!=="authorized"||doc.portal_only&&doc.portal_state!=="authorized")return null;
    const operationId=doc.crm_only?doc.operation_id:undefined;
    const pdfOperationId=doc.crm_state==="authorized"?doc.operation_id:undefined;
    const portalId=doc.portal_state==="authorized"?doc.portal_id:undefined;
    const pdfAvailable=!!pdfOperationId||!!portalId||["nfe","cte"].includes(doc.document_type)&&/^\d{44}$/.test(doc.fiscal_key);
    return <><AdminIconButton ariaLabel="Baixar XML" title="Baixar XML" disabled={downloading!==null} loading={downloading===doc.id+":xml"} onClick={()=>void download(doc.id,"xml",operationId,doc.portal_only?portalId:undefined)}><CodeXml size={16}/></AdminIconButton>{pdfAvailable&&<AdminIconButton ariaLabel="Baixar PDF" title="Baixar PDF" disabled={downloading!==null} loading={downloading===doc.id+":pdf"} onClick={()=>void download(doc.id,"pdf",pdfOperationId,portalId)}><FileText size={16}/></AdminIconButton>}{pdfAvailable&&<AdminIconButton ariaLabel="Imprimir PDF" title="Imprimir PDF" disabled={downloading!==null} loading={downloading===doc.id+":print"} onClick={()=>void download(doc.id,"pdf",pdfOperationId,portalId,true)}><Printer size={16}/></AdminIconButton>}</>;
  };
  return <div className="min-w-0 space-y-4">
    <PageHeader title={<span className="inline-flex items-center gap-2">Fiscal {status.isSuccess&&hasPermission("fiscal.settings.manage")&&<button type="button" aria-label="Configurações fiscais" title="Configurações fiscais" onClick={()=>setSettingsOpen(true)} className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Settings size={20} strokeWidth={2}/></button>}</span>} subtitle="Documentos fiscais e integração da empresa." actions={status.isSuccess&&canStandalone&&<AdminButton onClick={()=>setStandaloneOpen(true)}><FilePlus2 size={17}/> Emitir nota</AdminButton>}/>
    {status.isPending?<AdminWorkspaceSkeleton/>:status.isError?<div role="alert" className="rounded-lg border border-border bg-card p-4 text-sm">
      <div className="font-semibold">Integração fiscal indisponível</div>
      <p className="mt-1 text-muted-foreground">O módulo precisa de vínculo ativo, autorização e configuração no Fiscontrole. Consulte a administração da Union World.</p>
    </div>:<>
      <AdminSubsectionTabs value={activeTab} items={tabs} ariaLabel="Área fiscal" onChange={v=>{setTab(v);setPage(1);}}/>
      {activeTab==="dashboard"&&<FiscalTenantDashboard organizationId={organizationId} canPending={canUseOrders||canUseSales||canStandalone} canManifest={canManifest} onNavigate={(next,model)=>{client.clear();setType(model||"");setKeyInput("");setFiscalKey("");setDateFrom("");setDateTo("");setOrder("recent");setPage(1);setTab(next);}}/>}
      {(activeTab==="nfce"||activeTab==="cte")&&<FiscalDirectArea key={activeTab} organizationId={organizationId} model={activeTab==="nfce"?"65":"57"}/>}
      {activeTab==="pending"&&(canUseOrders||canUseSales||canStandalone)&&<PendingOrders organizationId={organizationId} onSale={setSelectedSale} canUseOrders={canUseOrders} canUseSales={canUseSales} canStandalone={canStandalone}/>}
      {settingsOpen&&hasPermission("fiscal.settings.manage")&&<FiscalTenantSettings key={organizationId} organizationId={organizationId} onClose={()=>setSettingsOpen(false)}/>}
      {standaloneOpen&&canStandalone&&<StandaloneFiscalWizard organizationId={organizationId} onClose={()=>{setStandaloneOpen(false);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
      {ownNotesOpen&&!eventOperation&&<AdminDialog open title="Notas emitidas pelo CRM" description="Documentos autorizados ou cancelados, mesmo antes da sincronização." className="max-w-3xl" minimizable={false} onClose={()=>setOwnNotesOpen(false)} footer={<div className="flex items-center justify-end gap-2"><AdminButton variant="secondary" disabled={ownNotesPage===1||ownNotes.isFetching} onClick={()=>setOwnNotesPage(p=>p-1)}>Anterior</AdminButton><span className="text-xs text-muted-foreground">Página {ownNotesPage}</span><AdminButton variant="secondary" disabled={!ownNotes.data?.hasMore||ownNotes.isFetching} onClick={()=>setOwnNotesPage(p=>p+1)}>Próximo</AdminButton><AdminButton onClick={()=>setOwnNotesOpen(false)}>Fechar</AdminButton></div>}><div className="mb-3">{ownClient.field.content}</div>{ownNotes.isPending?<div className="flex justify-center py-12"><Loader2 size={22} className="animate-spin text-primary"/></div>:ownNotes.isError?<p role="alert" className="py-4 text-sm text-destructive">{ownNotes.error.message}</p>:ownNotes.data?.rows.length===0?<p className="py-10 text-center text-sm text-muted-foreground">Nenhuma nota emitida encontrada.</p>:<div className="divide-y divide-border">{ownNotes.data?.rows.map(note=><button key={note.operationId} type="button" className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm hover:bg-muted/40" onClick={()=>{setEventHint({model:note.model,number:note.number});setEventMode(note.model==="NFSE"?"cancel":"events");setEventOperation(note.operationId);}}><div><strong>{note.model==="55"?"Nota de produto":"Nota de serviço"} · {note.number}</strong><p className="text-xs text-muted-foreground">{note.sourceType==="os"?"OS":note.sourceType==="sale"?"Venda":"Avulsa"}</p></div><span className={STATUS_TONE_CLASSES[note.state==="cancelled"?"danger":note.cancelState?"waiting":"success"].badge+" rounded-full border px-2 py-0.5 text-xs"}>{note.state==="cancelled"?"Cancelada":note.cancelState?"Evento registrado":"Emitida"}</span><FilePenLine size={16}/></button>)}</div>}</AdminDialog>}
      {eventOperation&&<FiscalDocumentEventsDialog key={eventOperation+eventMode} organizationId={organizationId} operationId={eventOperation} mode={eventMode} modelHint={eventHint?.model} numberHint={eventHint?.number} onClose={()=>{setEventOperation(null);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
      {selectedSale&&<PrepareProductionNfe organizationId={organizationId} draft={selectedSale} sourceType="sale" onClose={()=>{setSelectedSale(null);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
      {manifestationDialog&&<FiscalManifestationDialog organizationId={organizationId} targets={manifestationDialog.targets} initialKind={manifestationDialog.kind} configured={manifestationConfigured} onClose={()=>{setManifestationDialog(null);setManifestationSelection([]);}} onChanged={()=>{void queryClient.invalidateQueries({queryKey:["fiscal-documents",organizationId]});void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"dashboard-overview"]});}}/>}
      {isDocuments&&<div className="space-y-4">
        <AdminSearchPanel title={"Buscar "+documentTitle.toLowerCase()} fieldColumns={5} fields={[
          client.field,
          {value:"key",label:"Chave de acesso",content:<AdminSearchTextField label="Chave / identificador" value={keyInput} onChange={setKeyInput} placeholder="Buscar pela chave ou identificador"/>},
          {value:"model",label:"Tipo",content:<div><AdminFieldLabel label="Modelo fiscal"/><AdminSelect ariaLabel="Modelo fiscal" className={fiscalSearchControlClass} value={type} disabled={busy} onValueChange={v=>{setType(v);setPage(1);}} options={models.map(([value,label])=>({value,label}))}/></div>},
          {value:"dateFrom",label:"Data inicial",content:<FiscalSearchDate label="Data inicial" value={dateFrom} onChange={v=>{setDateFrom(v);setPage(1);}}/>},
          {value:"dateTo",label:"Data final",content:<FiscalSearchDate label="Data final" value={dateTo} onChange={v=>{setDateTo(v);setPage(1);}}/>}
        ]} headerActions={<><AdminSearchSortMenu<"recent"|"oldest"> value={order} onChange={v=>{setOrder(v);setPage(1);}} options={[{value:"recent",label:"Mais recentes"},{value:"oldest",label:"Mais antigos"}]}/>{hasActiveFilters&&<AdminSearchClearButton onClick={()=>{if(busy)return;client.clear();setType("");setKeyInput("");setFiscalKey("");setDateFrom("");setDateTo("");setOrder("recent");setPage(1);}}/>}</>}/>
        <AdminCard square><AdminCardHeader className="flex-wrap"><div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1"><h2 className="flex shrink-0 items-center gap-2 text-xs font-black uppercase tracking-[0.12em]"><FileText size={16}/> {documentTitle}{typeof documents.data?.pagination.totalItems==="number"?<span aria-label={documents.data.pagination.totalItems.toLocaleString("pt-BR")+" documentos fiscais no total"} title="Total de documentos fiscais" className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums tracking-normal text-primary">{documents.data.pagination.totalItems.toLocaleString("pt-BR")}</span>:summary.isError?<span aria-label="Contagem indisponível" title="Não foi possível carregar o total" className="inline-flex min-w-5 items-center justify-center rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold tracking-normal text-muted-foreground">—</span>:null}</h2>{notice&&<div role="status" aria-live="polite" className="flex min-w-0 items-center gap-2 text-xs font-normal normal-case tracking-normal text-muted-foreground">{busy&&<Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true"/>}<span className="min-w-0 break-words">{notice}</span></div>}</div>{showManifestationSelection&&selectedManifestations.length>0&&<AdminButton size="sm" disabled={busy} onClick={()=>setManifestationDialog({targets:selectedManifestations.map(manifestationTarget),kind:null})}>Manifestar selecionadas ({selectedManifestations.length})</AdminButton>}{activeTab==="issued"&&canEvents&&<AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>{ownClient.clear();setOwnNotesPage(1);setOwnNotesOpen(true);}}>Emissões do CRM</AdminButton>}{status.data.data.syncEnabled&&<FiscalSyncHealthPopover rows={status.data.data.captureHealth} model={type}/>}{hasPermission("fiscal.sync.manage")&&status.data.data.syncEnabled&&(busy?<AdminButton size="sm" variant="secondary" disabled={pausing} onClick={()=>{syncControl.current.stop=true;setPausing(true);}}>{pausing?"Pausando…":"Pausar sincronização"}</AdminButton>:<AdminButton size="sm" variant="secondary" onClick={()=>void sync()}>{type?"Sincronizar modelo":"Sincronizar todos"}</AdminButton>)}</AdminCardHeader></AdminCard>
          {showManifestation&&documents.isSuccess&&!manifestationConfigured&&<p className="text-xs text-muted-foreground">Envio de manifestações indisponível: configure as credenciais de serviço da Fiscontrole em Administração &gt; Integrações. O histórico pode ser consultado.</p>}
          {showManifestation&&documents.isSuccess&&documents.data.manifestationAvailable===false&&<p className="text-xs text-muted-foreground">A situação das manifestações não pôde ser confirmada. Consulte o histórico antes de enviar.</p>}
          {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
        {invalidPeriod&&<p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à inicial.</p>}
        <AdminProgressiveTable square {...documents.progressive} countLabel="documentos" hasActiveFilters={hasActiveFilters}>
        {invalidPeriod?null:documents.isPending?<AdminWorkspaceSkeleton searchFields={0} rows={5} columns={6} variant="table"/>:documents.isError?<p role="alert" className="p-4 text-sm text-destructive">Não foi possível carregar os documentos.</p>:documents.data?.data.length===0?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum documento encontrado.</p>:<>
          <div className="hidden overflow-x-auto md:block"><TopTableScrollbar/>
          <table className="w-full text-left"><thead><tr>{showManifestationSelection&&<th><input type="checkbox" title="Selecionar até 10 NF-e para manifestação em lote" aria-label="Selecionar até 10 NF-e desta página" className="h-4 w-4 accent-primary" disabled={!availableManifestations.length} checked={selectedManifestations.length>0&&selectedManifestations.length===Math.min(10,availableManifestations.length)} onChange={()=>setManifestationSelection(selectedManifestations.length===Math.min(10,availableManifestations.length)?[]:availableManifestations.slice(0,10).map(x=>x.id))}/></th>}<th>Modelo</th><th>Número</th><th>{activeTab==="issued"?"Cliente":activeTab==="received"?"Fornecedor / prestador":"Emissor"}</th><th className="text-right">Valor (R$)</th><th>Emissão</th><th>Origem</th>{showManifestation&&<th>Manifestação</th>}<th>Chave / identificador</th>{(hasPermission("fiscal.documents.download")||canEvents||showManifestation)&&<th className="text-right">Ações</th>}</tr></thead><tbody>
          {documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <tr key={doc.id} className="border-b border-border last:border-b-0 hover:bg-muted/45">{showManifestationSelection&&<td>{selectedCheck(doc)}</td>}<td className="whitespace-nowrap text-xs font-semibold">{modelLabel(doc.document_type)}</td><td className="!whitespace-nowrap text-xs tabular-nums">{doc.document_number||info.number}</td><td className="min-w-[200px] max-w-[340px] break-words text-xs font-semibold">{(activeTab==="issued"?doc.recipient_name:doc.issuer_name)||"—"}</td><td className="!whitespace-nowrap text-right text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{doc.document_total==null?"—":Number(doc.document_total).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td className="!whitespace-nowrap text-xs">{dateLabel(doc)}</td><td className="whitespace-nowrap text-xs">{originLabel(doc)}</td>{showManifestation&&<td>{isManifestable(doc)?<ManifestationBadge history={doc.manifestationHistory}/>:"—"}</td>}<td className="max-w-[260px]"><span className="block truncate font-mono text-[11px] text-muted-foreground" title={doc.fiscal_key}>{doc.fiscal_key}</span></td>{(hasPermission("fiscal.documents.download")||canEvents||showManifestation)&&<td><div className="flex justify-end gap-1">{eventAction(doc)}{manifestationAction(doc)}{hasPermission("fiscal.documents.download")&&fileActions(doc)}</div></td>}</tr>})}
          </tbody></table></div>
          <div className="divide-y divide-border md:hidden">{documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <div key={doc.id} className="space-y-2 p-3"><div className="flex items-center justify-between gap-2">{selectedCheck(doc)}<span className="text-sm font-bold">{modelLabel(doc.document_type)} {(doc.document_number||info.number)!=="—"?"· "+(doc.document_number||info.number):""}</span>{(hasPermission("fiscal.documents.download")||canEvents||showManifestation)&&<div className="flex gap-1">{eventAction(doc)}{manifestationAction(doc)}{hasPermission("fiscal.documents.download")&&fileActions(doc)}</div>}</div><p className="text-xs text-muted-foreground">{dateLabel(doc)} · {originLabel(doc)}</p>{(activeTab==="issued"?doc.recipient_name:doc.issuer_name)&&<p className="text-xs font-medium">{activeTab==="issued"?doc.recipient_name:doc.issuer_name}</p>}{doc.document_total!=null&&<p className="text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{Number(doc.document_total).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>}{isManifestable(doc)&&<ManifestationBadge history={doc.manifestationHistory}/>}<p className="break-all font-mono text-[11px]">{doc.fiscal_key}</p></div>})}</div>
        </>}
        </AdminProgressiveTable>
      </div>}
    </>}
  </div>;
}

function documentKeyInfo(doc:DocumentRow,cnpj:string){
  const expected:Record<string,string>={nfe:"55",nfce:"65",cte:"57"};
  const key=doc.fiscal_key;
  if(!expected[doc.document_type]||!/^\d{44}$/.test(key)||key.slice(20,22)!==expected[doc.document_type])return {number:"—",series:"—",origin:"—"};
  return {number:String(Number(key.slice(25,34))),series:String(Number(key.slice(22,25))),origin:key.slice(6,20)===cnpj?"Própria":"Terceiro"};
}
