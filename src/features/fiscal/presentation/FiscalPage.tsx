import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, FilePlus2, Settings, CodeXml } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminCard, AdminCardHeader, AdminDialog, AdminIconButton, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSearchPanel, AdminSearchTextField, AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminSelect, AdminFieldLabel, FInput } from "@/shared/ui/admin/AdminFormControls";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { initialPageSize, DEFAULT_ADMIN_PAGE_SIZE, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { fiscalWorkspaceCall } from "../infrastructure/fiscal-workspace.repository";
import { OrderFiscalPreviewDialog } from "./OrderFiscalPreviewButton";
import { FiscalTenantDashboard, FiscalTenantDrafts, PrepareProductionNfe, type Draft } from "./FiscalTenantWorkspace";
import { FiscalTenantSettings } from "./FiscalTenantSettings";
import { NfeHomologationPanel } from "./NfeHomologationPanel";

const models = [
  ["","Todos os modelos"],["nfe","NF-e"],["nfce","NFC-e"],["nfse","NFS-e"],["cte","CT-e"],["eventonfe","Eventos NF-e"],["eventocte","Eventos CT-e"],
] as const;
type Status = { provider:string; cnpj:string; syncEnabled:boolean; productionEnabled:boolean };
type DocumentRow = { id:string; document_type:string; fiscal_key:string; issued_at_raw:string|null; captured_at:string; issued_date_key:string|null; issuer_name:string|null; document_number:string|null; document_total:number|string|null };
type DocumentPage = { data:DocumentRow[]; pagination:{page:number;limit:number;hasMore:boolean;totalItems:number} };
async function invoke<T>(body:Record<string,unknown>):Promise<T>{
  const result=await supabase.functions.invoke("fiscal-read",{body});
  if(result.error || !result.data) throw new Error("Não foi possível consultar a integração fiscal. Confira a habilitação e o vínculo da empresa.");
  return result.data as T;
}
type PendingDocument={model:"55"|"NFSE";gross:number;discount:number;net:number;state:string;needsReview:boolean};
type PendingOrder={id:string;osNumber:string;sourceType?:"sale";updatedAt?:string;completedAt:string;total:number|null;documents:PendingDocument[];reviewRequired:boolean};
type PendingPage={rows:PendingOrder[];page:number;hasMore:boolean;candidates:number};
const pendingLabels:Record<string,string>={pending:"A preparar",local_draft:"Rascunho local",draft:"Rascunho no Fiscontrole",validated:"Validada · falta emitir",authorized:"Autorizada",validation_rejected:"Validação rejeitada",validation_unknown:"Validação inconclusiva",create_uncertain:"Criação inconclusiva",queued:"Na fila",processing:"Processando",issue_uncertain:"Envio inconclusivo",awaiting_confirmation:"Aguardando confirmação",review:"Conciliação necessária",cancelled:"Cancelada · revisar",rejected:"Rejeitada · revisar"};
function PendingOrders({organizationId,onOpen,onSale,canUseOrders,canUseSales}:{organizationId:string;onOpen:(order:{id:string;os_number:string})=>void;onSale:(draft:Draft)=>void;canUseOrders:boolean;canUseSales:boolean}){
 const [sourceType,setSourceType]=useState<"os"|"sale">(canUseOrders?"os":"sale");
 const [page,setPage]=useState(1);const [search,setSearch]=useState("");
 const q=useQuery({queryKey:["fiscal-workspace",organizationId,"pending-orders",sourceType,page,search],queryFn:()=>fiscalWorkspaceCall<PendingPage>("fiscal_pending_orders",organizationId,{sourceType,page,...(search?{search}:{})}),retry:false,staleTime:10000,refetchInterval:30000,refetchOnWindowFocus:true});
 const brl=(n:number|null)=>n==null?"—":(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
 return <section className="space-y-3">
 <AdminSubsectionTabs value={sourceType} ariaLabel="Origem das emissões pendentes" items={[...(canUseOrders?[{id:"os" as const,label:"Ordens de serviço"}]:[]),...(canUseSales?[{id:"sale" as const,label:"Vendas"}]:[])]} onChange={v=>{setSourceType(v);setSearch("");setPage(1);}}/>
 <AdminSearchPanel title="Buscar emissão pendente" fields={[{value:"os",label:sourceType==="sale"?"Número da venda":"Número da OS",content:<AdminSearchTextField label={sourceType==="sale"?"Número da venda":"Número da OS"} placeholder="Buscar pelo número" value={search} onChange={v=>{setSearch(v.replace(/\D/g,"").slice(0,12));setPage(1);}}/>}]} headerActions={search?<AdminSearchClearButton onClick={()=>{setSearch("");setPage(1);}}/>:undefined}/>
 <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Emissões pendentes</h2><p className="text-xs text-muted-foreground">Operações concluídas com documentos a preparar, validar, transmitir ou conciliar.</p></div><span className="text-xs text-muted-foreground">Atualização automática</span></div>
 <p className="text-xs text-muted-foreground">Confira se a operação já foi faturada fora do CRM, especialmente nas operações antigas. Esta fila não cria nem transmite notas.</p>
 {q.isPending?<AdminWorkspaceSkeleton searchFields={0} rows={5} columns={6} variant="table"/>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:<AdminCard square>{!q.data.rows.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma emissão pendente neste conjunto de OS.</p>:<div className="overflow-x-auto"><TopTableScrollbar/><table className="w-full border-collapse text-left text-xs"><thead><tr className="border-b border-border bg-muted/45 text-muted-foreground"><th className="px-4 py-3">{sourceType==="sale"?"Venda":"OS"}</th><th className="px-4 py-3">Conclusão</th><th className="px-4 py-3 text-right">Valor total</th><th className="px-4 py-3">Documentos fiscais</th><th className="px-4 py-3 text-right">Ações</th></tr></thead><tbody>{q.data.rows.map(o=><tr key={o.id} className="border-b border-border last:border-b-0 hover:bg-muted/45"><td className="px-4 py-3 font-semibold">{o.sourceType==="sale"?o.osNumber:<a href={"/admin/orders/"+encodeURIComponent(o.id)+"?org="+encodeURIComponent(organizationId)} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{o.osNumber}</a>}</td><td className="whitespace-nowrap px-4 py-3">{new Date(o.completedAt).toLocaleDateString("pt-BR")}</td><td className="px-4 py-3 text-right tabular-nums">{brl(o.total)}</td><td className="px-4 py-3">{o.reviewRequired&&<p className="mb-1 text-xs text-destructive">Requer conferência fiscal</p>}{o.documents.map(d=><div key={d.model} className="flex flex-wrap items-center gap-2 py-1"><span className="font-medium">{d.model==="55"?"NF-e":"NFS-e"} · {brl(d.net)}</span><span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{pendingLabels[d.state]||"Consultar situação"}</span></div>)}</td><td className="px-4 py-3 text-right"><AdminButton size="sm" variant="tertiary" disabled={o.reviewRequired} onClick={()=>{if(o.sourceType==="sale"){const d=o.documents[0];if(!d||o.total===null)return;onSale({id:o.id,os_number:o.osNumber,model:"55",state:"review",summary:{modelSubtotal:d.gross,final:d.net,discount:d.discount,mixed:false,discountReview:false},created_at:o.completedAt,updated_at:o.updatedAt??"",source_updated_at:o.updatedAt??""});}else onOpen({id:o.id,os_number:o.osNumber});}}>Conferir emissão</AdminButton></td></tr>)}</tbody></table></div>}<div className="flex items-center justify-between gap-2 border-t border-border p-3"><span className="text-xs text-muted-foreground">Conjunto {q.data.page} · {q.data.rows.length} pendências neste conjunto</span><div className="flex gap-2"><AdminButton size="sm" variant="secondary" disabled={page<=1||q.isFetching} onClick={()=>setPage(p=>p-1)}>Anterior</AdminButton><AdminButton size="sm" variant="secondary" disabled={!q.data.hasMore||q.isFetching} onClick={()=>setPage(p=>p+1)}>Próximo</AdminButton></div></div></AdminCard>}
 </section>;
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
  const hasActiveFilters=Boolean(type||keyInput.trim()||fiscalKey||dateFrom||dateTo||order!=="recent");
  const [busy,setBusy]=useState(false);
  const [pausing,setPausing]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(()=>initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS,ADMIN_PAGE_SIZE_STORAGE_KEY,DEFAULT_ADMIN_PAGE_SIZE));
  const [downloading,setDownloading]=useState<string|null>(null);
  const [tab,setTab]=useState<"dashboard"|"documents"|"pending"|"drafts">("documents");
  const [settingsOpen,setSettingsOpen]=useState(false);const [issueOpen,setIssueOpen]=useState(false);
  const [issueMode,setIssueMode]=useState<"os"|"sale"|"homologation">("os");
  const [orderSearch,setOrderSearch]=useState("");const [saleSearch,setSaleSearch]=useState("");const [selectedSale,setSelectedSale]=useState<Draft|null>(null);const [selectedOrder,setSelectedOrder]=useState<{id:string;os_number:string}|null>(null);
  const canUseOrders=["orders.view","orders.details.view","orders.section.financial","orders.section.customer","orders.section.address","fiscal.drafts.manage"].every(hasPermission);
  const [focusedOperation,setFocusedOperation]=useState<string|null>(null);
  const canUseSales=["sales.view","customers.view","customers.addresses.view","fiscal.drafts.manage","fiscal.homologation.issue"].every(hasPermission);
  const status=useQuery({queryKey:["fiscal-status",organizationId],queryFn:()=>invoke<{data:Status}>({action:"status",organizationId}),retry:false,staleTime:30000});
  const summary=useQuery({queryKey:["fiscal-workspace",organizationId,"summary"],queryFn:()=>fiscalWorkspaceCall<{captured:number;drafts:number|null}>("workspace_summary",organizationId),enabled:status.isSuccess,retry:false,staleTime:30000});
  const tabs=[{id:"dashboard" as const,label:"Visão geral"},{id:"documents" as const,label:"Documentos fiscais",count:summary.data?.captured,countUnavailable:summary.isError},...((canUseOrders||canUseSales)?[{id:"pending" as const,label:"Emissões pendentes"}]:[]),...(hasPermission("fiscal.drafts.manage")?[{id:"drafts" as const,label:"Rascunhos",count:summary.data?.drafts??undefined,countUnavailable:summary.isError}]:[])].map(t=>({...t,disabled:busy}));
  const activeTab=tabs.some(t=>t.id===tab)?tab:"documents";
  const orders=useQuery({queryKey:["fiscal-issue-orders",organizationId,orderSearch],enabled:issueOpen&&issueMode==="os"&&canUseOrders&&/^\d{1,12}$/.test(orderSearch.trim()),retry:false,queryFn:async()=>{
    const r=await supabase.from("service_orders").select("id,os_number,final_total,completed_at").eq("organization_id",organizationId).eq("os_number",orderSearch.trim()).not("completed_at","is",null).limit(10);
    if(r.error)throw Error("Não foi possível localizar a OS concluída.");
    return r.data??[];
  }});
  const sales=useQuery({queryKey:["fiscal-issue-sales",organizationId,saleSearch],enabled:issueOpen&&issueMode==="sale"&&canUseSales&&saleSearch.trim().length>0,retry:false,queryFn:async()=>{
    const r=await supabase.from("sales_orders").select("id,order_number,subtotal,discount_amount,total_amount,status,payment_status,fulfillment_status,updated_at").eq("organization_id",organizationId).eq("order_number",saleSearch.trim()).eq("status","confirmed").eq("payment_status","paid").eq("fulfillment_status","delivered").is("cancelled_at",null).limit(10);
    if(r.error)throw Error("Não foi possível localizar a venda concluída.");
    return r.data??[];
  }});
  const documents=useQuery({
    queryKey:["fiscal-documents",organizationId,type,page,pageSize,fiscalKey,order,dateFrom,dateTo],
    queryFn:()=>invoke<DocumentPage>({action:"list",organizationId,...(type?{type}:{}),...(fiscalKey?{fiscalKey}:{}),order,page,limit:pageSize,...(dateFrom?{dateFrom}:{}),...(dateTo?{dateTo}:{})}),
    enabled:status.isSuccess&&activeTab==="documents"&&!invalidPeriod,retry:false,staleTime:15000,refetchOnWindowFocus:true,
  });
  useEffect(()=>{
    if(!status.isSuccess)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const invalidate=()=>{clearTimeout(timer);timer=setTimeout(()=>{
      void queryClient.invalidateQueries({queryKey:["fiscal-documents",organizationId]});
      void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});
    },250);};
    const channel=supabase.channel("fiscal-document-changes:"+organizationId)
      .on("postgres_changes",{event:"*",schema:"public",table:"fiscal_document_changes",filter:"organization_id=eq."+organizationId},invalidate)
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"service_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});})
      .on("postgres_changes",{event:"UPDATE",schema:"public",table:"sales_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});})
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"sales_orders",filter:"organization_id=eq."+organizationId},()=>{void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"pending-orders"]});})
      .subscribe(state=>{if(state==="SUBSCRIBED")invalidate();});
    return()=>{clearTimeout(timer);void supabase.removeChannel(channel);};
  },[organizationId,status.isSuccess,queryClient]);
  useEffect(()=>{const total=documents.data?.pagination.totalItems;if(total!==undefined&&page>Math.max(1,Math.ceil(total/pageSize)))setPage(Math.max(1,Math.ceil(total/pageSize)));},[documents.data?.pagination.totalItems,page,pageSize]);
  async function sync(){
    const control=syncControl.current;
    if(control.running||!control.mounted)return;
    control.running=true;control.stop=false;
    setBusy(true);setPausing(false);setError("");setNotice("");
    // Round-robin across models. A single request at a time, no automatic
    // retries on provider failure, and all progress is persisted server-side.
    const pending:string[]=type?[type]:models.filter(([key])=>key!=="").map(([key])=>key);
    let total=0, batches=0, completed=0;
    const modelCount=pending.length;
    const started=Date.now();
    let current="";
    const summary=()=>total+" documento(s) importado(s) nesta execução · "+completed+" de "+modelCount+" modelos consultados até o fim.";
    try{
      while(pending.length&&!control.stop&&control.mounted&&batches<60&&Date.now()-started<480000){
        current=pending.shift()!;
        const label=models.find(([key])=>key===current)?.[1]||current;
        setNotice(summary()+" Sincronizando "+label+"…");
        const result=await invoke<{data:{processed:number;hasMore:boolean}}>({action:"sync",organizationId,type:current});
        if(!Number.isSafeInteger(result.data?.processed)||result.data.processed<0||typeof result.data.hasMore!=="boolean"||(result.data.hasMore&&result.data.processed===0))throw new Error("INVALID_SYNC_RESULT");
        total+=result.data.processed;batches++;
        if(result.data.hasMore)pending.push(current);else completed++;
        if(control.mounted)setNotice(summary());
        if(pending.length&&!control.stop&&control.mounted&&batches<60)await new Promise<void>(resolve=>setTimeout(resolve,1500));
      }
      if(control.mounted)setNotice(summary()+(pending.length?" Sincronização pausada. Continue de onde parou quando desejar.":" Consulta concluída para os modelos selecionados."));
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
  async function download(documentId:string,kind:"xml"|"pdf"="xml"){
    if(downloading)return;
    setDownloading(documentId+":"+kind);setError("");
    try{
      if(kind==="pdf"){
        const result=await invoke<{data:{contentBase64:string;filename:string}}>({action:"download",organizationId,documentId,kind});
        const bytes=Uint8Array.from(atob(result.data.contentBase64),c=>c.charCodeAt(0));
        const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
        try{const link=document.createElement("a");link.href=url;link.download=result.data.filename;link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      }else{
        const result=await invoke<{data:{url:string}}>({action:"download",organizationId,documentId,kind});
        const link=document.createElement("a");link.href=result.data.url;link.rel="noopener noreferrer";link.click();
      }
    }catch{setError(kind==="pdf"?"Não foi possível baixar o documento auxiliar. Verifique a disponibilidade no Fiscontrole.":"Não foi possível baixar o XML.");}finally{setDownloading(null);}
  }
  const modelLabel=(key:string)=>models.find(([value])=>value===key)?.[1]||key;
  const fileActions=(doc:DocumentRow)=><><AdminIconButton ariaLabel="Baixar XML" title="Baixar XML" disabled={downloading!==null} loading={downloading===doc.id+":xml"} onClick={()=>void download(doc.id)}><CodeXml size={16}/></AdminIconButton>{["nfe","cte"].includes(doc.document_type)&&/^\d{44}$/.test(doc.fiscal_key)&&<AdminIconButton ariaLabel={doc.document_type==="nfe"?"Baixar DANFE":"Baixar DACTE"} title={doc.document_type==="nfe"?"Baixar DANFE":"Baixar DACTE"} disabled={downloading!==null} loading={downloading===doc.id+":pdf"} onClick={()=>void download(doc.id,"pdf")}><FileText size={16}/></AdminIconButton>}</>;
  return <div className="min-w-0 space-y-4">
    <PageHeader title={<span className="inline-flex items-center gap-2">Fiscal {status.isSuccess&&hasPermission("fiscal.settings.manage")&&<button type="button" aria-label="Configurações fiscais" title="Configurações fiscais" onClick={()=>setSettingsOpen(true)} className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Settings size={20} strokeWidth={2}/></button>}</span>} subtitle="Documentos fiscais e integração da empresa." actions={status.isSuccess&&(hasPermission("fiscal.homologation.issue")||canUseOrders||canUseSales)&&<AdminButton onClick={()=>{setIssueMode(canUseOrders?"os":canUseSales?"sale":"homologation");setOrderSearch("");setSaleSearch("");setFocusedOperation(null);setIssueOpen(true);}}><FilePlus2 size={17}/> Emitir nota</AdminButton>}/>
    {status.isPending?<AdminWorkspaceSkeleton/>:status.isError?<div role="alert" className="rounded-lg border border-border bg-card p-4 text-sm">
      <div className="font-semibold">Integração fiscal indisponível</div>
      <p className="mt-1 text-muted-foreground">O módulo precisa de vínculo ativo, autorização e configuração no Fiscontrole. Consulte a administração da Union World.</p>
    </div>:<>
      <AdminSubsectionTabs value={activeTab} items={tabs} ariaLabel="Área fiscal" onChange={setTab}/>
      {activeTab==="dashboard"&&<FiscalTenantDashboard organizationId={organizationId}/>}
      {activeTab==="pending"&&(canUseOrders||canUseSales)&&<PendingOrders organizationId={organizationId} onOpen={setSelectedOrder} onSale={setSelectedSale} canUseOrders={canUseOrders} canUseSales={canUseSales}/>}
      {activeTab==="drafts"&&hasPermission("fiscal.drafts.manage")&&<FiscalTenantDrafts organizationId={organizationId} onGoToIssue={id=>{setFocusedOperation(id);setIssueMode("homologation");setIssueOpen(true);}}/>}
      {settingsOpen&&hasPermission("fiscal.settings.manage")&&<AdminDialog open title="Configurações fiscais" description="Preparação e vinculação dos perfis fiscais." className="max-w-5xl" minimizable={false} onClose={()=>setSettingsOpen(false)} footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={()=>setSettingsOpen(false)}>Fechar</AdminButton></div>}><FiscalTenantSettings organizationId={organizationId}/></AdminDialog>}
      {issueOpen&&!selectedOrder&&!selectedSale&&<AdminDialog open title="Emitir nota" description="Selecione a origem da operação fiscal. Para NF-e sem OS ou venda, a emissão avulsa está disponível em homologação." className="max-w-3xl" minimizable={false} onClose={()=>setIssueOpen(false)} footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={()=>setIssueOpen(false)}>Fechar</AdminButton></div>}>
        <AdminSubsectionTabs value={issueMode} ariaLabel="Origem da emissão" onChange={setIssueMode} items={[...(canUseOrders?[{id:"os" as const,label:"Ordem de serviço"}]:[]),...(canUseSales?[{id:"sale" as const,label:"Venda"}]:[]),...(hasPermission("fiscal.homologation.issue")?[{id:"homologation" as const,label:"Avulsa · Homologação"}]:[])]}/>
        {issueMode==="os"&&canUseOrders&&<div className="space-y-3 pt-3"><FInput label="Número da OS concluída" value={orderSearch} onChange={e=>setOrderSearch(e.target.value.replace(/\D/g,"").slice(0,12))} inputMode="numeric" placeholder="Ex.: 116"/>{orders.isFetching?<p className="text-sm text-muted-foreground">Buscando OS…</p>:orders.isError?<p role="alert" className="text-destructive text-sm">{orders.error.message}</p>:orderSearch&&orders.data?.length===0?<p className="py-5 text-center text-sm text-muted-foreground">Nenhuma OS concluída encontrada.</p>:orders.data?.map(o=><button type="button" key={o.id} className="w-full border-b border-border py-3 text-left text-sm hover:bg-muted" onClick={()=>setSelectedOrder({id:o.id,os_number:String(o.os_number)})}>OS {o.os_number} · {Number(o.final_total).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})} · Conferir documentos fiscais</button>)}<p className="text-xs text-muted-foreground">A OS fornece cliente, produtos, serviços, descontos e pagamento. A NFC-e pelo PDV depende da preparação fiscal.</p></div>}
        {issueMode==="sale"&&canUseSales&&<div className="space-y-3 pt-3"><FInput label="Número da venda concluída" value={saleSearch} onChange={e=>setSaleSearch(e.target.value.slice(0,40))} placeholder="Informe o número da venda"/>{sales.isFetching?<p className="text-sm text-muted-foreground">Buscando venda…</p>:sales.isError?<p role="alert" className="text-destructive text-sm">{sales.error.message}</p>:saleSearch&&sales.data?.length===0?<p className="py-5 text-center text-sm text-muted-foreground">Nenhuma venda confirmada, paga e entregue encontrada.</p>:sales.data?.map(o=><button type="button" key={o.id} className="w-full border-b border-border py-3 text-left text-sm hover:bg-muted" onClick={()=>setSelectedSale({id:o.id,os_number:String(o.order_number),model:"55",state:"review",summary:{modelSubtotal:Math.round(Number(o.subtotal)*100),final:Math.round(Number(o.total_amount)*100),discount:Math.round(Number(o.discount_amount)*100),mixed:false,discountReview:false},created_at:"",updated_at:o.updated_at,source_updated_at:o.updated_at})}>Venda {o.order_number} · {Number(o.total_amount).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})} · Conferir NF-e</button>)}<p className="text-xs text-muted-foreground">Os dados serão conferidos novamente pelo servidor antes de preparar a nota.</p></div>}
        {issueMode==="homologation"&&hasPermission("fiscal.homologation.issue")&&<NfeHomologationPanel key={focusedOperation||"default"} preferredOperationId={focusedOperation} tenant organizationId={organizationId} canDownload={hasPermission("fiscal.documents.download")} canManageEvents={hasPermission("fiscal.homologation.events")}/>}
      </AdminDialog>}
      {selectedOrder&&<OrderFiscalPreviewDialog organizationId={organizationId} orderId={selectedOrder.id} orderNumber={selectedOrder.os_number} onClose={()=>{setSelectedOrder(null);setIssueOpen(false);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
      {selectedSale&&<PrepareProductionNfe organizationId={organizationId} draft={selectedSale} sourceType="sale" onClose={()=>{setSelectedSale(null);setIssueOpen(false);void queryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}}/>}
      {activeTab==="documents"&&<div className="space-y-4">
        <AdminSearchPanel title="Buscar documentos fiscais" fields={[
          {value:"key",label:"Chave de acesso",content:<AdminSearchTextField label="Chave / identificador" value={keyInput} onChange={setKeyInput} placeholder="Buscar pela chave ou identificador"/>},
          {value:"model",label:"Tipo",content:<div><AdminFieldLabel label="Modelo fiscal"/><AdminSelect ariaLabel="Modelo fiscal" className="h-[42px] min-h-[42px] md:h-9 md:min-h-9 md:py-1.5 md:text-xs" value={type} disabled={busy} onValueChange={v=>{setType(v);setPage(1);}} options={models.map(([value,label])=>({value,label}))}/></div>},
          {value:"period",label:"Período de emissão",content:<div className="min-w-0"><div className="mb-1 flex min-w-0 text-[11px] font-bold uppercase tracking-wider text-[#5a6a82]"><span className="min-w-0 flex-1 pr-2">Data inicial</span><span className="min-w-0 flex-1 pl-2">Data final</span></div><div className="flex h-[42px] md:h-9 w-full min-w-0 items-center overflow-hidden rounded-lg border border-border bg-input-background transition-colors hover:border-primary/30 focus-within:border-primary focus-within:bg-card focus-within:ring-2 focus-within:ring-primary/20"><input type="date" aria-label="Data inicial" value={dateFrom} onChange={e=>{setDateFrom(e.target.value);setPage(1);}} className="h-full w-1/2 min-w-0 flex-1 border-0 bg-transparent px-1.5 text-[11px] text-foreground outline-none focus:bg-primary/5 lg:px-2 xl:text-xs"/><span className="h-6 w-px shrink-0 bg-border" aria-hidden="true"/><input type="date" aria-label="Data final" value={dateTo} onChange={e=>{setDateTo(e.target.value);setPage(1);}} className="h-full w-1/2 min-w-0 flex-1 border-0 bg-transparent px-1.5 text-[11px] text-foreground outline-none focus:bg-primary/5 lg:px-2 xl:text-xs"/></div></div>}
        ]} headerActions={<><AdminSearchSortMenu<"recent"|"oldest"> value={order} onChange={v=>{setOrder(v);setPage(1);}} options={[{value:"recent",label:"Mais recentes"},{value:"oldest",label:"Mais antigos"}]}/>{hasActiveFilters&&<AdminSearchClearButton onClick={()=>{if(busy)return;setType("");setKeyInput("");setFiscalKey("");setDateFrom("");setDateTo("");setOrder("recent");setPage(1);}}/>}</>}/>
        <AdminCard square><AdminCardHeader><h2 className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.12em]"><FileText size={16}/> Documentos fiscais</h2>{hasPermission("fiscal.sync.manage")&&status.data.data.syncEnabled&&(busy?<AdminButton size="sm" variant="secondary" disabled={pausing} onClick={()=>{syncControl.current.stop=true;setPausing(true);}}>{pausing?"Pausando…":"Pausar sincronização"}</AdminButton>:<AdminButton size="sm" variant="secondary" onClick={()=>void sync()}>{type?"Sincronizar modelo":"Sincronizar todos"}</AdminButton>)}</AdminCardHeader></AdminCard>
          {(notice||error)&&<div className="space-y-1">{notice&&<p role="status" className="text-xs">{notice}</p>}{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}</div>}
        {invalidPeriod&&<p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à inicial.</p>}
        <AdminCard square className="[&_th]:md:py-2 [&_td]:md:py-2.5">
        {invalidPeriod?null:documents.isPending?<AdminWorkspaceSkeleton searchFields={0} rows={5} columns={6} variant="table"/>:documents.isError?<p role="alert" className="p-4 text-sm text-destructive">Não foi possível carregar os documentos.</p>:documents.data?.data.length===0?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum documento encontrado.</p>:<>
          <div className="hidden overflow-x-auto md:block"><TopTableScrollbar/>
          <table className="w-full border-collapse text-left text-xs"><thead><tr className="border-b border-border bg-muted/45 text-muted-foreground"><th className="px-4 py-3">Modelo</th><th className="px-4 py-3">Número</th><th className="px-4 py-3">Emissor</th><th className="px-4 py-3 text-right">Valor (R$)</th><th className="px-4 py-3">Emissão</th><th className="px-4 py-3">Origem</th><th className="px-4 py-3">Chave / identificador</th>{hasPermission("fiscal.documents.download")&&<th className="px-4 py-3 text-right">Arquivos</th>}</tr></thead><tbody>
          {documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <tr key={doc.id} className="border-b border-border last:border-b-0 hover:bg-muted/45"><td className="whitespace-nowrap px-4 py-3 font-semibold">{modelLabel(doc.document_type)}</td><td className="px-4 py-3 tabular-nums">{doc.document_number||info.number}</td><td className="min-w-[200px] max-w-[340px] px-4 py-3 break-words">{doc.issuer_name||"—"}</td><td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{doc.document_total==null?"—":Number(doc.document_total).toLocaleString("pt-BR",{minimumFractionDigits:2,maximumFractionDigits:2})}</td><td className="whitespace-nowrap px-4 py-3">{doc.issued_at_raw||"—"}</td><td className="whitespace-nowrap px-4 py-3">{info.origin}</td><td className="max-w-[260px] px-4 py-3"><span className="block truncate font-mono text-xs" title={doc.fiscal_key}>{doc.fiscal_key}</span></td>{hasPermission("fiscal.documents.download")&&<td className="px-4 py-3"><div className="flex justify-end gap-1">{fileActions(doc)}</div></td>}</tr>})}
          </tbody></table></div>
          <div className="divide-y divide-border md:hidden">{documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <div key={doc.id} className="space-y-2 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{modelLabel(doc.document_type)} {info.number!=="—"?"· "+info.number:""}</span>{hasPermission("fiscal.documents.download")&&<div className="flex gap-1">{fileActions(doc)}</div>}</div><p className="text-xs text-muted-foreground">{doc.issued_at_raw||"Data não informada"} · {info.origin}</p>{doc.issuer_name&&<p className="text-xs font-medium">{doc.issuer_name}</p>}{doc.document_total!=null&&<p className="text-xs">{Number(doc.document_total).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</p>}<p className="break-all font-mono text-[11px]">{doc.fiscal_key}</p></div>})}</div>
        </>}
        {documents.data&&<PaginationBar page={page} pageSize={pageSize} totalItems={documents.data.pagination.totalItems??0} onPageChange={setPage} onPageSizeChange={v=>{setPageSize(v);setPage(1);}} showFilteredTotal={hasActiveFilters}/>}
        </AdminCard>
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
