import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleHelp, RefreshCcw, TrendingDown } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/shared/domain/formatters";
import { AdminButton, AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSearchPanel, AdminSearchTextField, AdminSearchClearButton } from "@/shared/ui/admin/AdminSearchPanel";
import { FinanceTableRow } from "./FinanceTableRow";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { STATUS_TONE_CLASSES, type StatusTone } from "@/shared/domain/status-tone";

import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { EmptyState } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { FinanceServiceOrderLink } from "./FinanceServiceOrderLink";
import { getSignedSignatureDocument } from "@/features/documents/infrastructure/document-signatures.repository";

type LossStatus = "pending_return" | "confirmed" | "renegotiated" | "superseded" | "recovered";
type Loss = {
  id: string; organization_id: string; service_order_id: string; quote_version: number;
  os_number: string; customer_name: string; amount: number; reason: string;
  items_snapshot: Array<Record<string, unknown>>; status: LossStatus; occurred_at: string;
  confirmed_at: string | null;
  source_type: string;
  signature_request_id: string | null;
  evidence_media_id: string | null;
  quote_items_snapshot?: Array<Record<string,unknown>>;
  quote_reason?:string|null;
  rejected_at?:string|null;
  quote_loss_id?:string|null;
};
type LossSummary = {
  events: number; potential: number; confirmed: number; recovered: number;
  pending_count: number; confirmed_count: number;
};
type TerminalSummary = { disposal_count:number; unrepaired_return_count:number; stock_returned_quantity:number };
const isTerminalLoss=(item:Loss)=>item.source_type==="disposal_confirmed"||item.source_type==="returned_unrepaired";
const terminalLabel=(item:Loss)=>item.source_type==="disposal_confirmed"?"Descarte confirmado":"Devolução sem reparo";
const STATUS: Record<LossStatus, { label: string; className: string }> = {
  pending_return: { label: "Aguardando encerramento", className: "text-amber-700 dark:text-amber-400" },
  confirmed: { label: "Perda confirmada", className: "text-red-700 dark:text-red-400" },
  renegotiated: { label: "Em renegociação", className: "text-blue-700 dark:text-blue-400" },
  superseded: { label: "Substituída por nova reprovação", className: "text-muted-foreground" },
  recovered: { label: "Recuperada", className: "text-emerald-700 dark:text-emerald-400" },
};
const STATUS_OPTIONS = [
  { value: "all", label: "Todas as situações" },
  { value: "pending_return", label: "Aguardando encerramento" },
  { value: "confirmed", label: "Perda confirmada" },
  { value: "renegotiated", label: "Em renegociação" },
  { value: "superseded", label: "Substituída" },
  { value: "recovered", label: "Recuperada" },
];
const LOSS_TONES:Record<LossStatus,StatusTone>={pending_return:"waiting",confirmed:"danger",renegotiated:"progress",superseded:"neutral",recovered:"success"};
function lossStatusLabel(item:Loss){return isTerminalLoss(item)?(item.source_type==="disposal_confirmed"?"Descarte confirmado":"Devolução confirmada"):STATUS[item.status]?.label||item.status;}
function LossBadge({item}:{item:Loss}){return <span className={`inline-flex items-center rounded-full border px-2 py-1 text-[10px] font-semibold leading-none ${STATUS_TONE_CLASSES[LOSS_TONES[item.status]||"neutral"].badge}`}>{lossStatusLabel(item)}</span>}
function dateBoundary(value: string, nextDay = false) {
  if (!value) return "";
  const [y,m,d] = value.split("-").map(Number);
  return new Date(y,m-1,d+(nextDay ? 1 : 0)).toISOString();
}
function formatDate(value: string) {
  return new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function FinanceLossesSection({ onInitialReady }: { onInitialReady?: () => void } = {}) {
  const { activeOrganizationId } = useAuth();
  const queryClient = useQueryClient();
  const organizationId = activeOrganizationId || "";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [metricFilter,setMetricFilter]=useState("all");
  const [debouncedSearch,setDebouncedSearch]=useState("");
  useEffect(()=>{const timer=setTimeout(()=>setDebouncedSearch(search),300);return()=>clearTimeout(timer);},[search]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(30);
  const [selected, setSelected] = useState<Loss | null>(null);
  useEffect(()=>{setSelected(null);setMetricFilter("all");},[organizationId]);
  const quoteDetails = useQuery({
    queryKey:[...["finance","losses",organizationId],"quote-details",selected?.id],
    enabled:Boolean(selected && selected.organization_id===organizationId && (selected.quote_loss_id || !isTerminalLoss(selected))),
    staleTime:60_000,retry:false,
    queryFn:async()=>{
      if(!selected || selected.organization_id!==organizationId)return null;
      const {data:quote,error}=await (supabase as any).from("service_order_quote_proposals")
        .select("version,status,versions,approved_at,approved_by,updated_at,updated_by,items,discount_type,discount_value")
        .eq("organization_id",organizationId).eq("service_order_id",selected.service_order_id).maybeSingle();
      if(error)throw error;
      if(!quote)return null;
      const version=(Array.isArray(quote.versions)?quote.versions:[]).find((v:any)=>Number(v.version)===Number(selected.quote_version));
      const senderId=version?.submitted_by;
      const rejectedAt=selected.rejected_at||selected.occurred_at;
      const rejectId=quote.status==="rejected" && Number(quote.version)===Number(selected.quote_version)
        && Date.parse(quote.updated_at)===Date.parse(rejectedAt) ? quote.updated_by : null;
      const approverId=quote.status==="approved" && (Number(quote.version)===Number(selected.quote_version) || selected.status==="recovered") ? quote.approved_by:null;
      const ids=[...new Set([senderId,rejectId,approverId].filter((id):id is string=>typeof id==="string" && Boolean(id)))];
      const names:Record<string,string>={};
      if(ids.length){
        const [employees,profiles]=await Promise.all([
          supabase.from("employees").select("profile_id,full_name").eq("organization_id",organizationId).in("profile_id",ids).order("updated_at",{ascending:false}),
          supabase.from("profiles").select("id,full_name").in("id",ids),
        ]);
        for(const profile of profiles.data||[])if(profile.full_name)names[profile.id]=profile.full_name;
        const seen=new Set<string>();
        for(const employee of employees.data||[])if(employee.profile_id && employee.full_name && !seen.has(employee.profile_id)){names[employee.profile_id]=employee.full_name;seen.add(employee.profile_id);}
      }
      const subtotal=(Array.isArray(quote.items)?quote.items:[]).reduce((sum:number,item:any)=>sum+Number(item.quantity||0)*Number(item.unit_price||0)+Number(item.additional_cost||0),0);
      const discount=quote.discount_type==="percentage"?subtotal*Number(quote.discount_value||0)/100:Number(quote.discount_value||0);
      return {sentAt:version?.submitted_at||null,sender:names[senderId]||null,rejecter:names[rejectId]||null,
        approver:names[approverId]||null,approvedAt:approverId||quote.status==="approved"&&selected.status==="recovered"?quote.approved_at:null,
        approvedVersion:quote.version,approvedAmount:quote.status==="approved"&&selected.status==="recovered"?Math.max(0,subtotal-discount):null};
    },
  });
  const [signedDocumentUrl,setSignedDocumentUrl]=useState("");
  const [signedDocumentError,setSignedDocumentError]=useState("");
  const [signedDocumentLoading,setSignedDocumentLoading]=useState(false);
  useEffect(()=>{setSignedDocumentUrl("");setSignedDocumentError("");},[organizationId,selected?.id]);
  const openSignedTerm=async(item:Loss)=>{
    if(!item.signature_request_id||signedDocumentLoading)return;
    setSignedDocumentLoading(true);setSignedDocumentError("");
    try{
      const result=await getSignedSignatureDocument(organizationId,item.signature_request_id);
      setSignedDocumentUrl(result.download_url);
    }catch(e){setSignedDocumentError(systemErrorMessage(e,"Não foi possível consultar o termo assinado."));}
    finally{setSignedDocumentLoading(false)}
  };
  const start = dateBoundary(from);
  const end = dateBoundary(to,true);
  const cleanedSearch = debouncedSearch.trim().replace(/[^\p{L}\p{N}\s-]/gu,"").slice(0,70);
  const key = ["finance","losses",organizationId] as const;
  const summaryQuery = useQuery({
    queryKey: [...key,"summary",start,end],
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === organizationId ? previous : undefined,
    enabled: Boolean(organizationId),
    staleTime: 60_000,
    queryFn: async (): Promise<LossSummary> => {
      const { data, error } = await (supabase as any).rpc("get_financial_losses_summary_v1", {
        p_organization_id: organizationId, p_from: start || null, p_until: end || null,
      });
      if (error) throw error;
      return data as LossSummary;
    },
  });
  const terminalSummaryQuery=useQuery({
    queryKey:[...key,"terminal-summary",start,end],
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === organizationId ? previous : undefined,
    enabled:Boolean(organizationId),
    staleTime:60_000,
    queryFn:async():Promise<TerminalSummary>=>{
      const {data,error}=await (supabase as any).rpc("get_financial_terminal_outcomes_summary_v1",{
        p_organization_id:organizationId,p_from:start||null,p_until:end||null,
      });
      if(error)throw error;
      return data as TerminalSummary;
    },
  });
  const listQuery = useProgressiveItemsQuery({pageSize,pageIndex:9,
    queryKey: [...key,"page",start,end,status,cleanedSearch,metricFilter,page,pageSize],
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === organizationId ? previous : undefined,
    enabled: Boolean(organizationId),
    staleTime: 30_000,
    queryFn: async (page) => {
      let request = (supabase as any).from("finance_losses_unified_v1")
        .select("id,organization_id,service_order_id,quote_version,os_number,customer_name,amount,reason,items_snapshot,status,occurred_at,confirmed_at,source_type,signature_request_id,evidence_media_id,quote_items_snapshot,quote_reason,rejected_at,quote_loss_id",{ count:"exact" })
        .eq("organization_id",organizationId);
      if (start) request=request.gte("occurred_at",start);
      if (end) request=request.lt("occurred_at",end);
      if (status!=="all") request=request.eq("status",status);
      if(metricFilter==="terminal")request=request.in("source_type",["disposal_confirmed","returned_unrepaired"]);
      if(metricFilter==="quote")request=request.not("quote_loss_id","is",null);
      if(metricFilter==="confirmed")request=request.eq("status","confirmed").not("quote_loss_id","is",null);
      if(metricFilter==="pending_return"||metricFilter==="recovered")request=request.eq("status",metricFilter);
      if (cleanedSearch) request=request.or(
        `os_number.ilike.%${cleanedSearch}%,customer_name.ilike.%${cleanedSearch}%,reason.ilike.%${cleanedSearch}%,quote_reason.ilike.%${cleanedSearch}%`);
      const { data, count, error } = await request.order("occurred_at",{ascending:false}).order("id",{ascending:false})
        .range((page-1)*pageSize,page*pageSize-1);
      if (error) throw error;
      return { items:(data || []) as Loss[], total:count || 0 };
    },
  });
  useEffect(() => {
    if (!summaryQuery.isPending && !listQuery.isPending && !terminalSummaryQuery.isPending) onInitialReady?.();
  }, [summaryQuery.isPending, listQuery.isPending, terminalSummaryQuery.isPending, onInitialReady]);
  useEffect(() => { setPage(1); }, [from,to,status,cleanedSearch,metricFilter,pageSize]);
  const summary = summaryQuery.data;
  const items = listQuery.data?.items || [];
  const hasFilters=Boolean(from||to||status!=="all"||search||metricFilter!=="all");
  const clearFilters=()=>{setFrom("");setTo("");setStatus("all");setSearch("");setDebouncedSearch("");setMetricFilter("all");setPage(1);};
  const selectMetric=(id:string)=>{setStatus("all");setMetricFilter(current=>current===id?"all":id);setPage(1);};
  const closeDetail=()=>{setSelected(null);setSignedDocumentUrl("");setSignedDocumentError("");};
  const busy = summaryQuery.isPending || listQuery.isPending || listQuery.isPlaceholderData || terminalSummaryQuery.isPending;
  const error = listQuery.error || summaryQuery.error || terminalSummaryQuery.error;

  return <div className="min-w-0 space-y-4">
    <div>
      <h2 className="text-lg font-black text-foreground">Perdas</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Reprovações de orçamento, descartes e devoluções sem reparo. A perda comercial
        não é movimentação financeira, e o equipamento do cliente não é contabilizado como prejuízo da empresa.
      </p>
    </div>
    {summary && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[
        { id:"terminal",label:"Descarte e devolução", value:String(Number(terminalSummaryQuery.data?.disposal_count||0)+Number(terminalSummaryQuery.data?.unrepaired_return_count||0)), detail:`${terminalSummaryQuery.data?.disposal_count||0} descartes · ${terminalSummaryQuery.data?.unrepaired_return_count||0} devoluções` },
        { id:"confirmed",label:"Perda confirmada", value:formatCurrency(Number(summary.confirmed || 0)), detail:`${summary.confirmed_count || 0} perdas confirmadas` },
        { id:"pending_return",label:"Aguardando encerramento", value:formatCurrency(Number(summary.potential || 0)), detail:`${summary.pending_count || 0} orçamentos reprovados` },
        { id:"recovered",label:"Orçamentos recuperados", value:formatCurrency(Number(summary.recovered || 0)), detail:"Valor original das propostas reprovadas" },
        { id:"quote",label:"Eventos de reprovação", value:String(summary.events || 0), detail:"Inclui versões e renegociações" },
      ].map(metric => <button type="button" key={metric.id} aria-pressed={metricFilter===metric.id} onClick={()=>selectMetric(metric.id)} className={`relative rounded-lg border bg-card p-3 text-left transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-primary/40 sm:p-4 ${metricFilter===metric.id?"border-primary ring-1 ring-primary":"border-border"}`}>
        {(summaryQuery.isFetching||terminalSummaryQuery.isFetching||metricFilter===metric.id&&listQuery.isFetching)&&<RefreshCcw size={14} className="absolute right-3 top-3 animate-spin text-muted-foreground" aria-label="Atualizando"/>}
        <p className="text-xs font-bold text-muted-foreground">{metric.label}</p>
        <p className={`mt-1 text-lg font-black tabular-nums ${metric.id==="confirmed"?"text-red-700 dark:text-red-300":metric.id==="recovered"?"text-emerald-700 dark:text-emerald-300":"text-foreground"} sm:text-xl`}>{metric.value}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">{metric.detail}</p>
      </button>)}
    </div>}
    <AdminSearchPanel title="Buscar perdas" fieldColumns={4} fields={[
      {value:"search",label:"OS, cliente ou motivo",content:<AdminSearchTextField label="Buscar" value={search} onChange={setSearch} placeholder="OS, cliente ou motivo"/>},
      {value:"status",label:"Situação",content:<FSelect label="Situação" value={status} onChange={(e:any)=>{setStatus(e.target.value);setMetricFilter("all");}} options={STATUS_OPTIONS}/>},
      {value:"from",label:"Data inicial",content:<FInput label="De" type="date" value={from} onChange={(e:any)=>{setFrom(e.target.value);if(to&&e.target.value>to)setTo(e.target.value);}}/>},
      {value:"to",label:"Data final",content:<FInput label="Até" type="date" value={to} onChange={(e:any)=>{setTo(e.target.value);if(from&&e.target.value<from)setFrom(e.target.value);}}/>}
    ]} headerActions={<div className="flex items-center gap-2">{hasFilters&&<AdminSearchClearButton onClick={clearFilters}/>}<AdminButton variant="secondary" size="sm" loading={listQuery.isFetching} onClick={()=>queryClient.invalidateQueries({queryKey:key})}><RefreshCcw size={15}/> Atualizar</AdminButton></div>}/>
    <AdminProgressiveTable square className="[&_th]:md:py-2 [&_td]:md:py-2.5" {...listQuery.progressive} countLabel="registros" hasActiveFilters={hasFilters}>
      {busy ? <AdminWorkspaceSkeleton columns={6} rows={Math.min(pageSize,10)} />
      : error ? <div role="alert" className="p-5 text-sm text-destructive">
        {systemErrorMessage(error,"Não foi possível consultar as perdas.")}
      </div>
      : items.length===0 ? <div className="p-5">
        <EmptyState icon={TrendingDown} title="Nenhum registro encontrado" description="Reprovações, descartes e devoluções sem reparo aparecerão automaticamente aqui." />
      </div> : <>
        <div className="divide-y divide-border md:hidden">{items.map(item=><div role="button" tabIndex={0} key={item.id} aria-label={"Abrir perda da OS "+item.os_number} onClick={event=>{if(!(event.target instanceof Element&&event.target.closest("a,button")))setSelected(item);}} onKeyDown={event=>{if(event.target===event.currentTarget&&(event.key==="Enter"||event.key===" ")){event.preventDefault();setSelected(item);}}} className="cursor-pointer space-y-2 p-4 text-xs hover:bg-muted/40">
          <div className="flex items-start justify-between gap-2"><FinanceServiceOrderLink orderId={item.service_order_id} number={item.os_number}/><span className="font-semibold tabular-nums text-red-700 dark:text-red-300">{Number(item.amount)>0?formatCurrency(Number(item.amount)):"—"}</span></div>
          <p className="font-semibold">{item.customer_name||"Cliente não informado"}</p><p>{item.reason}</p>
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-muted-foreground">{formatDate(item.occurred_at)}</span><LossBadge item={item}/></div>
        </div>)}</div>
        <FinanceTableSurface className="hidden md:block" embedded>
          <table className="min-w-[880px] w-full">
            <thead><tr>
              <th className="text-left">OS</th><th className="text-left">Cliente</th><th className="text-left">Motivo</th>
              <th className="text-left">Data</th><th className="text-right">Valor</th><th className="text-left">Situação</th>
            </tr></thead>
            <tbody>{items.map(item=><FinanceTableRow key={item.id} label={"Abrir perda da OS "+item.os_number} onOpen={()=>setSelected(item)}>
              <td><FinanceServiceOrderLink orderId={item.service_order_id} number={item.os_number}/>
                <p className="mt-1 text-[11px] text-muted-foreground">{isTerminalLoss(item)?terminalLabel(item):`Orçamento v${item.quote_version}`}</p></td>
              <td className="max-w-56"><p className="truncate text-xs font-semibold" title={item.customer_name}>{item.customer_name||"Cliente não informado"}</p></td>
              <td className="max-w-64"><p className="line-clamp-2 text-xs" title={item.reason}>{item.reason}</p></td>
              <td className="whitespace-nowrap text-xs">{formatDate(item.occurred_at)}</td>
              <td className="whitespace-nowrap text-right text-xs font-semibold tabular-nums text-red-700 dark:text-red-300">{Number(item.amount)>0?formatCurrency(Number(item.amount)):"—"}</td>
              <td><LossBadge item={item}/></td>
            </FinanceTableRow>)}</tbody>
          </table>
        </FinanceTableSurface>
        
      </>}
    </AdminProgressiveTable>
    {selected && <AdminDialog open onClose={closeDetail} title={<span className="inline-flex flex-wrap items-center gap-1.5">{isTerminalLoss(selected)?terminalLabel(selected):"Orçamento reprovado"} · <FinanceServiceOrderLink orderId={selected.service_order_id} number={selected.os_number}/></span>}
      minimizedTitle={`${isTerminalLoss(selected)?terminalLabel(selected):"Orçamento reprovado"} · OS ${selected.os_number}`}
      titleAccessory={isTerminalLoss(selected)?<Popover>
        <PopoverTrigger asChild><button type="button" aria-label="Entenda este encerramento" className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:text-primary"><CircleHelp size={16}/></button></PopoverTrigger>
        <PopoverContent className="z-[350] w-80 max-w-[85vw] text-sm leading-relaxed" align="start">
          Este encerramento não gerou conta a receber, pagamento ou movimentação de caixa. O valor indicado é a perda comercial do orçamento, não uma baixa financeira. Quantidades de peças só foram reintegradas ao estoque após conferência.
        </PopoverContent>
      </Popover>:undefined}
      description={isTerminalLoss(selected)?`Encerrado em ${formatDate(selected.occurred_at)}`:`Registrado em ${formatDate(selected.occurred_at)}`}
      className="max-w-2xl"
      footer={<div className="flex justify-end"><BtnSecondary onClick={closeDetail}>Fechar</BtnSecondary></div>}>
      <div className="space-y-3 text-sm">
        <p><strong>Cliente:</strong> {selected.customer_name || "Não informado"}</p>
        <p><strong>Motivo:</strong> {selected.reason}</p>
        <p><strong>Situação:</strong> <LossBadge item={selected}/></p>
        {(selected.quote_loss_id || !isTerminalLoss(selected)) && <section className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Proposta comercial</h3>
            <span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold">Versão {selected.quote_version}</span>
          </div>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div><dt className="text-xs text-muted-foreground">Enviado por</dt><dd className="font-semibold">{quoteDetails.isPending?"Consultando...":quoteDetails.data?.sender||"Não registrado"}</dd><dd className="text-xs text-muted-foreground">{quoteDetails.data?.sentAt?formatDate(quoteDetails.data.sentAt):"—"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Reprovado por</dt><dd className="font-semibold">{quoteDetails.isPending?"Consultando...":quoteDetails.data?.rejecter||"Não registrado"}</dd><dd className="text-xs text-muted-foreground">{formatDate(selected.rejected_at||selected.occurred_at)}</dd></div>
            {quoteDetails.data?.approvedAt&&<div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">Aprovado por · Versão {quoteDetails.data.approvedVersion}</dt><dd className="font-semibold">{quoteDetails.data.approver||"Não registrado"}</dd><dd className="text-xs text-muted-foreground">{formatDate(quoteDetails.data.approvedAt)}</dd></div>}
          </dl>
          {quoteDetails.isError&&<p className="text-xs text-muted-foreground">Não foi possível consultar os responsáveis pela proposta.</p>}
          {selected.quote_reason&&selected.quote_reason!==selected.reason&&<p className="text-xs"><strong>Motivo da reprovação:</strong> {selected.quote_reason}</p>}
          {((selected.quote_items_snapshot||(!isTerminalLoss(selected)?selected.items_snapshot:[]))||[]).map((item,index)=><div key={index} className="flex items-start justify-between gap-3 border-t border-border pt-2 text-xs"><span className="min-w-0 break-words">{String(item.title_snapshot||"Item")} · Qtd. {String(item.quantity||1)}</span><strong className="shrink-0">{formatCurrency(Number(item.quantity||0)*Number(item.unit_price||0)+Number(item.additional_cost||0))}</strong></div>)}
          <div className="flex justify-between gap-3 border-t border-border pt-3 font-bold"><span>Valor não aprovado</span><span className="text-red-700 dark:text-red-300">{formatCurrency(Number(selected.amount||0))}</span></div>
          {quoteDetails.data?.approvedAmount!=null&&<div className="flex justify-between gap-3 font-bold"><span>Valor aprovado na renegociação</span><span className="text-emerald-700 dark:text-emerald-300">{formatCurrency(quoteDetails.data.approvedAmount)}</span></div>}
        </section>}
        {isTerminalLoss(selected) ? <>
          <div className="border-t border-border pt-3">
            {(Array.isArray(selected.items_snapshot)?selected.items_snapshot:[]).length===0
              ?<p className="py-3 text-center text-xs text-muted-foreground">Nenhuma peça com saída rastreada nesta OS.</p>
              :(Array.isArray(selected.items_snapshot)?selected.items_snapshot:[]).map((item,index)=>
                <div key={index} className="flex items-center justify-between gap-2 border-b border-border py-3 text-xs last:border-0">
                  <span className="break-words">{String(item.name||item.inventory_item_id||"Peça")}</span>
                  <strong>Estoque: {String(item.quantity_restored||0)} de {String(item.quantity_outstanding||0)} retornadas</strong>
                </div>)}
          </div>
          {selected.signature_request_id&&<div className="space-y-2">
            <AdminButton variant="secondary" size="sm" onClick={()=>void openSignedTerm(selected)}
              disabled={signedDocumentLoading}>
              {signedDocumentLoading?"Consultando termo...":"Consultar termo assinado"}
            </AdminButton>
            {signedDocumentUrl&&<a href={signedDocumentUrl} target="_blank" rel="noopener noreferrer"
              className="block text-xs font-semibold text-primary underline">Abrir PDF assinado</a>}
            {signedDocumentError&&<p role="alert" className="text-xs text-destructive">{signedDocumentError}</p>}
          </div>}
        </> : null}
      </div>
    </AdminDialog>}
  </div>;
}
