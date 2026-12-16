import { isFinanceReversalReason } from "./FinanceCancellationReasonField";
import { useEffect, useRef, useState } from "react";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { getFinancialEntryDetail } from "../infrastructure/finance-entries.repository";
import { FinanceEntryDetail } from "./FinanceEntryDetail";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatCurrency } from "@/shared/domain/formatters";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { FinanceTableRow } from "./FinanceTableRow";
import { FinanceServiceOrderLink } from "./FinanceServiceOrderLink";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSearchPanel, AdminSearchTextField, AdminSearchClearButton } from "@/shared/ui/admin/AdminSearchPanel";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { EmptyState } from "@/shared/ui/admin/AdminFeedback";
import { RotateCcw } from "lucide-react";
import { FinancePasswordInput } from "./FinancePasswordInput";

export function FinanceCancellationPasswordDialog({organizationId,onClose}:{organizationId:string;onClose:()=>void}){
 const [password,setPassword]=useState("");
 const [confirm,setConfirm]=useState("");
 const [previous,setPrevious]=useState("");
 const [resetWithoutPrevious,setResetWithoutPrevious]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const status=useQuery({queryKey:["finance","cancellation-password-status",organizationId],queryFn:async()=>{
  const {data,error}=await (supabase as any).rpc("financial_cancellation_password_status_v1",{p_organization_id:organizationId});
  if(error)throw error;return {configured:Boolean(data?.configured),canReset:Boolean(data?.can_reset_without_previous)};
 }});
 const configured=status.data?.configured===true;
 const bypass=configured&&status.data?.canReset===true&&resetWithoutPrevious;
 const save=async()=>{
  if(saving||!status.isSuccess)return;
  if(!/^[0-9]{6,72}$/.test(password)){setError("Use uma senha de 6 a 72 dígitos.");return;}
  if(password!==confirm){setError("As senhas não coincidem.");return;}
  if(configured&&!bypass&&!previous){setError("Informe a senha anterior.");return;}
  setSaving(true);setError("");
  try{
   const {data,error}=await (supabase as any).rpc("set_financial_cancellation_password_v2",{p_organization_id:organizationId,p_password:password,p_previous_password:configured&&!bypass?previous:null,p_reset_without_previous:bypass});
   if(error)throw error;
   if(!data?.success)throw new Error(data?.error||"Não foi possível salvar a senha.");
   await status.refetch();setPassword("");setConfirm("");setPrevious("");
   notifyAdmin(configured?"Senha de cancelamento redefinida.":"Senha de cancelamento salva.","success");onClose();
  }catch(e){setError(systemErrorMessage(e));}
  finally{setSaving(false);}
 };
 return <AdminDialog open onClose={()=>{if(!saving)onClose();}} title={configured?"Redefinir senha de cancelamento":"Senha de cancelamento"} className="max-w-lg" minimizable={!saving}
  preparing={status.isPending} preparingError={status.error?systemErrorMessage(status.error):null} onRetryPreparing={()=>void status.refetch()}
  footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Fechar</AdminButton><AdminButton disabled={status.isPending||status.isError} loading={saving} onClick={()=>void save()}>{configured?"Redefinir senha":"Salvar senha"}</AdminButton></div>}>
  <div className="space-y-3"><p className="text-sm text-muted-foreground">Use uma senha de 6 a 72 dígitos para autorizar o cancelamento das baixas desta empresa.</p>
  {configured&&status.data?.canReset&&<div className="flex justify-end"><button type="button" disabled={saving} className="text-xs font-semibold text-primary hover:underline disabled:opacity-50" onClick={()=>{setResetWithoutPrevious(v=>!v);setPrevious("");setError("");}}>{bypass?"Usar senha anterior":"Redefinir sem a senha anterior"}</button></div>}
  {configured&&!bypass&&<FinancePasswordInput label="Senha anterior" autoComplete="current-password" value={previous} disabled={saving} onChange={v=>{setPrevious(v);setError("");}}/>}
  {bypass&&<p className="text-xs text-muted-foreground">Redefinição autorizada pela sua permissão de gestor.</p>}
  <FinancePasswordInput label="Nova senha" numeric autoComplete="new-password" disabled={saving} value={password} onChange={v=>{setPassword(v);setError("");}}/>
  <FinancePasswordInput label="Confirmar senha" numeric autoComplete="new-password" disabled={saving} value={confirm} onChange={v=>{setConfirm(v);setError("");}}/>
  {error&&<p role="alert" className="text-xs font-semibold text-red-600">{error}</p>}</div>
 </AdminDialog>;
}

const PAGE_SIZE=20;
type EntryType="receivable"|"payable";
type CancelledRow={
 id:string;cancellation_kind?:"settlement"|"reported_receipt"|"unpaid_entry";financial_entry_id:string;entry_type:EntryType;occurred_at:string;reversed_at:string|null;reversed_by:string|null;reversal_reason:string|null;gross_amount:number;payment_method_name_snapshot:string|null;financial_account_name_snapshot:string|null;
 entry:{id:string;description:string;origin_type:string;origin_reference:string|null;source_details:Record<string,unknown>|null;counterpart_name_snapshot:string|null};actor?:string|null;
};
async function loadCancelled(organizationId:string,page:number,types:EntryType[],search:string,field:string,kind:string,from:string,to:string){
 // The composite FK and both RLS policies scope the embedded title to the same organization.
 let request=(supabase as any).from("financial_cancellation_history")
  .select("id,financial_entry_id,entry_type,occurred_at,reversed_at,reversed_by,reversal_reason,gross_amount,payment_method_name_snapshot,financial_account_name_snapshot,entry,cancellation_kind",{count:"exact"})
  .eq("organization_id",organizationId).eq("settlement_status","reversed").in("entry_type",types);
 if(kind!=="all")request=request.eq("entry_type",kind);
 if(from)request=request.gte("reversed_at",new Date(from+"T00:00:00").toISOString());
 if(to){const end=new Date(to+"T00:00:00");end.setDate(end.getDate()+1);request=request.lt("reversed_at",end.toISOString());}
 if(search){
  if(field==="reason")request=request.ilike("reversal_reason","%"+search+"%");
  else if(field==="payment")request=request.ilike("payment_method_name_snapshot","%"+search+"%");
  else request=request.or("description.ilike.%"+search+"%,counterpart_name_snapshot.ilike.%"+search+"%,origin_reference.ilike.%"+search+"%,os_number.ilike.%"+search+"%");
 }
 const {data,error,count}=await request.order("reversed_at",{ascending:false}).order("id",{ascending:false}).range((page-1)*PAGE_SIZE,page*PAGE_SIZE-1);
 if(error)throw error;
 const rows=(data||[]) as CancelledRow[];
 const actorIds=[...new Set(rows.map(r=>r.reversed_by).filter((id):id is string=>Boolean(id)))];
 const names=new Map<string,string>();
 if(actorIds.length){
  const [actors,employees]=await Promise.all([
   supabase.from("profiles").select("id,full_name").in("id",actorIds),
   supabase.from("employees").select("profile_id,full_name").eq("organization_id",organizationId).in("profile_id",actorIds).order("updated_at",{ascending:false}),
  ]);
  for(const a of actors.data||[])if(a.full_name)names.set(a.id,a.full_name);
  const seen=new Set<string>();
  for(const a of employees.data||[])if(a.profile_id&&a.full_name&&!seen.has(a.profile_id)){names.set(a.profile_id,a.full_name);seen.add(a.profile_id);}
 }
 return {total:count||0,items:rows.map(row=>({...row,actor:row.reversed_by?names.get(row.reversed_by):null}))};
}
function date(value:string|null){return value?new Date(value).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}):"—";}
function CancelledBadge(){return <span className={"inline-flex rounded-full border px-2 py-1 text-[10px] font-bold uppercase "+STATUS_TONE_CLASSES.danger.badge}>Cancelada</span>;}
function Origin({row}:{row:CancelledRow}){
 const e=row.entry;
 return <>{e.origin_type==="service_order"&&e.origin_reference?<FinanceServiceOrderLink orderId={e.origin_reference} number={String(e.source_details?.os_number||"")}/>:<span className="font-semibold">{e.origin_type==="pdv_sale"?"PDV":e.origin_type==="sales_order"?"Venda":e.description||"Lançamento financeiro"}</span>}<p className="mt-1 text-[11px] text-muted-foreground">{e.description}</p></>;
}
export function FinanceCancelledAccountDialog({organizationId,row,onClose}:{organizationId:string;row:CancelledRow;onClose:()=>void}){
 const scrollRef=useRef<HTMLDivElement|null>(null);
 const detail=useQuery({queryKey:queryKeys.finance.entry(organizationId,row.financial_entry_id),queryFn:()=>getFinancialEntryDetail(organizationId,row.financial_entry_id)});
 const noop=()=>{};
 const noopAsync=async()=>{};
 const closed=Boolean(detail.data&&["cancelled","reversed"].includes(detail.data.approval_status));
 return <AdminDialog open onClose={onClose}
  title={detail.data&&!closed?"Detalhes do cancelamento":"Conta cancelada"} description={row.entry.description}
  className="h-[calc(100dvh-1.5rem)] max-w-5xl sm:h-[min(820px,calc(100dvh-2rem))]"
  bodyRef={scrollRef} bodyClassName="overscroll-contain"
  preparing={detail.isPending} preparingKey={row.id} preparingText="Preparando conta cancelada..."
  preparingError={detail.isError?systemErrorMessage(detail.error,"Não foi possível carregar a conta cancelada."):null} onRetryPreparing={()=>void detail.refetch()}
  footerClassName="!justify-start" footer={<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>}>
  {detail.data&&<FinanceEntryDetail key={row.id} detail={detail.data} accounts={[]} paymentMethods={[]} scrollContainerRef={scrollRef}
   canEdit={false} canApprove={false} canSettle={false} canReverseSettlement={false} currentUserId={null}
   decisionPending={false} settlementPending={false} reverseSettlementPending={false}
   onBack={onClose} onEdit={noop} onApprove={noopAsync} onReject={noopAsync}
   onRegisterSettlement={noopAsync} onReverseSettlement={noopAsync} onRequestReverse={noop}
   cancellation={{amount:row.gross_amount,reason:row.reversal_reason,date:date(row.reversed_at),actor:row.actor||"Não identificado",kind:isFinanceReversalReason(row.reversal_reason||"")?"Estorno":"Cancelamento",paymentMethod:row.payment_method_name_snapshot,account:row.financial_account_name_snapshot}}/>}
 </AdminDialog>;
}
export function FinanceCancelledSettlementsSection({organizationId,canViewReceivable,canViewPayable,onInitialReady}:{organizationId:string;canViewReceivable:boolean;canViewPayable:boolean;onInitialReady?:()=>void}){
 const [selectedCancellation,setSelectedCancellation]=useState<CancelledRow|null>(null);
 const [search,setSearch]=useState("");
 const [debouncedSearch,setDebouncedSearch]=useState("");
 const [field,setField]=useState("entry");
 const [kind,setKind]=useState("all");
 const [from,setFrom]=useState("");
 const [to,setTo]=useState("");
 useEffect(()=>{const t=setTimeout(()=>setDebouncedSearch(search),300);return()=>clearTimeout(t);},[search]);
 const cleaned=debouncedSearch.trim().replace(/[^\p{L}\p{N}\s-]/gu,"").slice(0,80);
 const types:EntryType[]=[...(canViewReceivable?["receivable" as const]:[]),...(canViewPayable?["payable" as const]:[])];
 const query=useProgressiveItemsQuery({queryKey:["finance","cancelled-settlements",organizationId,types.join(","),cleaned,field,kind,from,to,1],pageSize:PAGE_SIZE,enabled:Boolean(organizationId&&types.length),staleTime:30_000,queryFn:page=>loadCancelled(organizationId,page,types,cleaned,field,kind,from,to)});
 useEffect(()=>{if(!query.isPending)onInitialReady?.();},[query.isPending,onInitialReady]);
 const rows=query.data?.items||[];
 const hasFilters=Boolean(search||field!=="entry"||kind!=="all"||from||to);
 const clear=()=>{setSearch("");setDebouncedSearch("");setField("entry");setKind("all");setFrom("");setTo("");};
 const open=(row:CancelledRow)=>setSelectedCancellation(row);
 return <div className="min-w-0 space-y-4">
  <AdminSearchPanel title="Buscar baixas canceladas" fieldColumns={4} fields={[
   {value:"field",label:"Buscar por",content:<FSelect label="Buscar por" value={field} onChange={(e:any)=>{setField(e.target.value);setSearch("");setDebouncedSearch("");}} options={[{value:"entry",label:"Cliente, OS ou venda"},{value:"reason",label:"Motivo"},{value:"payment",label:"Forma de pagamento"}]}/>},
   {value:"search",label:"Buscar",content:<AdminSearchTextField label="Buscar" value={search} onChange={setSearch} placeholder={field==="reason"?"Motivo":field==="payment"?"Forma de pagamento":"Cliente, OS ou venda"}/>},
   {value:"kind",label:"Tipo",content:<FSelect label="Tipo" value={kind} onChange={(e:any)=>setKind(e.target.value)} options={[{value:"all",label:"Todas"},...(canViewReceivable?[{value:"receivable",label:"Recebimentos"}]:[]),...(canViewPayable?[{value:"payable",label:"Pagamentos"}]:[])]}/>},
   {value:"period",label:"Período",content:<div className="min-w-0">
    <div className="mb-1 flex min-w-0 text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]"><span className="min-w-0 flex-1 pr-2">Data inicial</span><span className="min-w-0 flex-1 pl-2">Data final</span></div>
    <div className="admin-search-composite flex h-9 w-full min-w-0 items-center overflow-hidden rounded-lg border border-border bg-input-background transition-colors focus-within:bg-card">
      <input type="date" aria-label="Data inicial" value={from} onChange={e=>{setFrom(e.target.value);if(to&&e.target.value>to)setTo(e.target.value);}} className="h-full w-1/2 min-w-0 flex-1 border-0 bg-transparent px-1.5 text-[11px] text-foreground outline-none focus:bg-transparent lg:px-2 xl:text-xs"/>
      <span className="h-6 w-px shrink-0 bg-border" aria-hidden="true"/>
      <input type="date" aria-label="Data final" value={to} onChange={e=>{setTo(e.target.value);if(from&&e.target.value<from)setFrom(e.target.value);}} className="h-full w-1/2 min-w-0 flex-1 border-0 bg-transparent px-1.5 text-[11px] text-foreground outline-none focus:bg-transparent lg:px-2 xl:text-xs"/>
    </div>
   </div>}
  ]} headerActions={hasFilters?<AdminSearchClearButton onClick={clear}/>:undefined}/>
  <AdminProgressiveTable square className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...query.progressive} countLabel="baixas canceladas" hasActiveFilters={hasFilters}>
   {query.isPending?<AdminWorkspaceSkeleton columns={7} rows={10}/>:query.isError?<div role="alert" className="p-5 text-sm text-destructive">{systemErrorMessage(query.error,"Não foi possível consultar as baixas canceladas.")}</div>:rows.length===0?<div className="p-5"><EmptyState icon={RotateCcw} title="Nenhuma baixa cancelada encontrada" description="Os cancelamentos de baixas aparecerão aqui."/></div>:<>
    <div className="divide-y divide-border md:hidden">{rows.map(row=><button type="button" key={row.id} onClick={()=>open(row)} className="block w-full space-y-2 p-4 text-left text-xs hover:bg-muted/40"><span className="flex justify-between gap-2"><strong>{row.entry.description}</strong><strong className="tabular-nums text-destructive">{formatCurrency(row.gross_amount)}</strong></span><span className="block">{row.entry.counterpart_name_snapshot||"—"}</span><span className="block">{row.reversal_reason||"—"}</span><span className="flex justify-between gap-2"><span>{date(row.reversed_at)} · {row.actor||"Não identificado"}</span><CancelledBadge/></span></button>)}</div>
    <FinanceTableSurface className="hidden md:block" embedded><table className="w-full min-w-[900px]"><thead><tr>{["Origem","Cliente / parceiro / fornecedor","Baixa original","Cancelamento","Motivo","Valor","Situação"].map((label,i)=><th key={label} className={i===5?"text-right":"text-left"}>{label}</th>)}</tr></thead><tbody>
     {rows.map(row=><FinanceTableRow key={row.id} label={"Abrir conta cancelada "+row.entry.description} onOpen={()=>open(row)}><td className="max-w-48 text-xs"><Origin row={row}/></td><td className="max-w-48 text-xs font-semibold">{row.entry.counterpart_name_snapshot||"—"}</td><td className="text-xs">{row.cancellation_kind==="unpaid_entry"?"Sem baixa":row.cancellation_kind==="reported_receipt"?"Recebimento informado":date(row.occurred_at)}<p className="text-muted-foreground">{row.payment_method_name_snapshot||"—"} · {row.financial_account_name_snapshot||"—"}</p></td><td className="text-xs">{date(row.reversed_at)}<p className="font-semibold">{row.actor||"Responsável não identificado"}</p></td><td className="max-w-56 text-xs"><p className="line-clamp-2" title={row.reversal_reason||undefined}>{row.reversal_reason||"—"}</p><span className="text-[11px] font-semibold text-muted-foreground">{isFinanceReversalReason(row.reversal_reason||"")?"Estorno":"Cancelamento"}</span></td><td className="text-right text-xs font-bold tabular-nums text-destructive">{formatCurrency(row.gross_amount)}</td><td><CancelledBadge/></td></FinanceTableRow>)}
    </tbody></table></FinanceTableSurface>
   </>}
  </AdminProgressiveTable>
  {selectedCancellation&&<FinanceCancelledAccountDialog key={selectedCancellation.id} organizationId={organizationId} row={selectedCancellation} onClose={()=>setSelectedCancellation(null)}/>}
 </div>;
}
