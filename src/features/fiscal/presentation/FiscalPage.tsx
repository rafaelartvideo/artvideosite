import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Download, CodeXml } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminCard, AdminCardHeader, AdminIconButton, PageHeader } from "@/shared/ui/admin/AdminLayout";
import { AdminSearchPanel, AdminSearchTextField, AdminSearchClearButton, AdminSearchSortMenu } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminSelect, AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { initialPageSize, DEFAULT_ADMIN_PAGE_SIZE, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { FiscalTenantDashboard, FiscalTenantDrafts, type FiscalWorkspaceTab } from "./FiscalTenantWorkspace";
import { FiscalTenantSettings } from "./FiscalTenantSettings";
import { NfeHomologationPanel } from "./NfeHomologationPanel";

const models = [
  ["","Todos os modelos"],["nfe","NF-e"],["nfce","NFC-e"],["nfse","NFS-e"],["cte","CT-e"],["eventonfe","Eventos NF-e"],["eventocte","Eventos CT-e"],
] as const;
type Status = { provider:string; cnpj:string; syncEnabled:boolean; productionEnabled:boolean };
type DocumentRow = { id:string; document_type:string; fiscal_key:string; issued_at_raw:string|null; captured_at:string };
type DocumentPage = { data:DocumentRow[]; pagination:{page:number;limit:number;hasMore:boolean;totalItems:number} };
async function invoke<T>(body:Record<string,unknown>):Promise<T>{
  const result=await supabase.functions.invoke("fiscal-read",{body});
  if(result.error || !result.data) throw new Error("Não foi possível consultar a integração fiscal. Confira a habilitação e o vínculo da empresa.");
  return result.data as T;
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
  const [keyInput,setKeyInput]=useState("");
  const [fiscalKey,setFiscalKey]=useState("");
  useEffect(()=>{const timer=window.setTimeout(()=>{const key=keyInput.trim().replace(/\s+/g,"");if(!key||/^[A-Za-z0-9-]{1,100}$/.test(key)){setFiscalKey(key);setPage(1);}},350);return()=>window.clearTimeout(timer);},[keyInput]);
  const [order,setOrder]=useState<"recent"|"oldest">("recent");
  const [busy,setBusy]=useState(false);
  const [pausing,setPausing]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [page,setPage]=useState(1);
  const [pageSize,setPageSize]=useState(()=>initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS,ADMIN_PAGE_SIZE_STORAGE_KEY,DEFAULT_ADMIN_PAGE_SIZE));
  const [downloading,setDownloading]=useState<string|null>(null);
  const [tab,setTab]=useState<FiscalWorkspaceTab>("dashboard");
  const [focusedOperation,setFocusedOperation]=useState<string|null>(null);
  const tabs:{key:FiscalWorkspaceTab;label:string}[]=[{key:"dashboard",label:"Visão geral"},{key:"documents",label:"Documentos capturados"},...(hasPermission("fiscal.homologation.issue")?[{key:"issue" as const,label:"Emitir nota"}]:[]),...(hasPermission("fiscal.drafts.manage")?[{key:"drafts" as const,label:"Rascunhos"}]:[]),...(hasPermission("fiscal.settings.manage")?[{key:"settings" as const,label:"Configurações"}]:[])];
  const activeTab=tabs.some(t=>t.key===tab)?tab:"dashboard";
  const status=useQuery({queryKey:["fiscal-status",organizationId],queryFn:()=>invoke<{data:Status}>({action:"status",organizationId}),retry:false,staleTime:30000});
  const documents=useQuery({
    queryKey:["fiscal-documents",organizationId,type,page,pageSize,fiscalKey,order],
    queryFn:()=>invoke<DocumentPage>({action:"list",organizationId,...(type?{type}:{}),...(fiscalKey?{fiscalKey}:{}),order,page,limit:pageSize}),
    enabled:status.isSuccess&&activeTab==="documents",retry:false,staleTime:15000,refetchOnWindowFocus:true,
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
  const fileActions=(doc:DocumentRow)=><><AdminIconButton ariaLabel="Baixar XML" title="Baixar XML" disabled={downloading!==null} loading={downloading===doc.id+":xml"} onClick={()=>void download(doc.id)}><CodeXml size={16}/></AdminIconButton>{["nfe","cte"].includes(doc.document_type)&&/^\d{44}$/.test(doc.fiscal_key)&&<AdminIconButton ariaLabel={doc.document_type==="nfe"?"Baixar DANFE":"Baixar DACTE"} title={doc.document_type==="nfe"?"Baixar DANFE":"Baixar DACTE"} disabled={downloading!==null} loading={downloading===doc.id+":pdf"} onClick={()=>void download(doc.id,"pdf")}><Download size={16}/></AdminIconButton>}</>;
  return <div className="min-w-0 space-y-4">
    <PageHeader title="Fiscal" subtitle="Documentos fiscais e integração da empresa."/>
    {status.isPending?<AdminWorkspaceSkeleton/>:status.isError?<div role="alert" className="rounded-lg border border-border bg-card p-4 text-sm">
      <div className="font-semibold">Integração fiscal indisponível</div>
      <p className="mt-1 text-muted-foreground">O módulo precisa de vínculo ativo, autorização e configuração no Fiscontrole. Consulte a administração da Union World.</p>
    </div>:<>
      <nav role="tablist" aria-label="Área fiscal" className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted/25 p-1">
        {tabs.map(t=><button key={t.key} type="button" role="tab" aria-selected={activeTab===t.key} disabled={busy} onClick={()=>{setFocusedOperation(null);setTab(t.key);}} className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${activeTab===t.key?"bg-background text-foreground shadow-sm":"text-muted-foreground hover:text-foreground"}`}>{t.label}</button>)}
      </nav>
      {activeTab==="dashboard"&&<FiscalTenantDashboard organizationId={organizationId}/>}
      {activeTab==="issue"&&hasPermission("fiscal.homologation.issue")&&<section className="space-y-3 rounded-lg border border-border bg-card p-4"><div><h2 className="text-sm font-semibold">Emissão de notas</h2><p className="text-xs text-muted-foreground">NF-e em homologação. Para NFS-e em produção, prepare a OS e acesse Rascunhos. Apenas documentos liberados no piloto podem ser transmitidos.</p></div><NfeHomologationPanel key={focusedOperation||"default"} preferredOperationId={focusedOperation} tenant organizationId={organizationId} canDownload={hasPermission("fiscal.documents.download")} canManageEvents={hasPermission("fiscal.homologation.events")}/></section>}
      {activeTab==="drafts"&&hasPermission("fiscal.drafts.manage")&&<FiscalTenantDrafts organizationId={organizationId} onGoToIssue={id=>{setFocusedOperation(id);setTab("issue");}}/>}
      {activeTab==="settings"&&hasPermission("fiscal.settings.manage")&&<FiscalTenantSettings organizationId={organizationId}/>}
      {activeTab==="documents"&&<div className="space-y-4">
        <AdminSearchPanel title="Buscar documentos fiscais" fields={[
          {value:"key",label:"Chave de acesso",content:<AdminSearchTextField label="Chave / identificador" value={keyInput} onChange={setKeyInput} placeholder="Buscar pela chave ou identificador"/>},
          {value:"model",label:"Modelo",content:<div><AdminFieldLabel label="Modelo fiscal"/><AdminSelect ariaLabel="Modelo fiscal" value={type} disabled={busy} onValueChange={v=>{setType(v);setPage(1);}} options={models.map(([value,label])=>({value,label}))}/></div>}
        ]} headerActions={<><AdminSearchSortMenu<"recent"|"oldest"> value={order} onChange={v=>{setOrder(v);setPage(1);}} options={[{value:"recent",label:"Mais recentes"},{value:"oldest",label:"Mais antigos"}]}/><AdminSearchClearButton onClick={()=>{if(busy)return;setType("");setKeyInput("");setFiscalKey("");setOrder("recent");setPage(1);}}/></>}/>
        <AdminCard square><AdminCardHeader><h2 className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.12em]"><FileText size={16}/> Documentos fiscais</h2>{hasPermission("fiscal.sync.manage")&&status.data.data.syncEnabled&&(busy?<AdminButton size="sm" variant="secondary" disabled={pausing} onClick={()=>{syncControl.current.stop=true;setPausing(true);}}>{pausing?"Pausando…":"Pausar sincronização"}</AdminButton>:<AdminButton size="sm" variant="secondary" onClick={()=>void sync()}>{type?"Sincronizar modelo":"Sincronizar todos"}</AdminButton>)}</AdminCardHeader>
          {(notice||error)&&<div className="space-y-1 px-4 py-3">{notice&&<p role="status" className="text-xs">{notice}</p>}{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}</div>}
        </AdminCard>
        <AdminCard square className="[&_th]:md:py-2 [&_td]:md:py-2.5">
        {documents.isPending?<AdminWorkspaceSkeleton searchFields={0} rows={5} columns={6} variant="table"/>:documents.isError?<p role="alert" className="p-4 text-sm text-destructive">Não foi possível carregar os documentos.</p>:documents.data?.data.length===0?<p className="py-8 text-center text-sm text-muted-foreground">Nenhum documento encontrado.</p>:<>
          <div className="hidden overflow-x-auto md:block"><TopTableScrollbar/>
          <table className="w-full border-collapse text-left text-xs"><thead><tr className="border-b border-border bg-muted/45 text-muted-foreground"><th className="px-4 py-3">Modelo</th><th className="px-4 py-3">Número</th><th className="px-4 py-3">Série</th><th className="px-4 py-3">Emissão</th><th className="px-4 py-3">Origem</th><th className="px-4 py-3">Chave / identificador</th>{hasPermission("fiscal.documents.download")&&<th className="px-4 py-3 text-right">Arquivos</th>}</tr></thead><tbody>
          {documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <tr key={doc.id} className="border-b border-border last:border-b-0 hover:bg-muted/45"><td className="whitespace-nowrap px-4 py-3 font-semibold">{modelLabel(doc.document_type)}</td><td className="px-4 py-3 tabular-nums">{info.number}</td><td className="px-4 py-3 tabular-nums">{info.series}</td><td className="whitespace-nowrap px-4 py-3">{doc.issued_at_raw||"—"}</td><td className="whitespace-nowrap px-4 py-3">{info.origin}</td><td className="max-w-[260px] px-4 py-3"><span className="block truncate font-mono text-xs" title={doc.fiscal_key}>{doc.fiscal_key}</span></td>{hasPermission("fiscal.documents.download")&&<td className="px-4 py-3"><div className="flex justify-end gap-1">{fileActions(doc)}</div></td>}</tr>})}
          </tbody></table></div>
          <div className="divide-y divide-border md:hidden">{documents.data?.data.map(doc=>{const info=documentKeyInfo(doc,status.data.data.cnpj);return <div key={doc.id} className="space-y-2 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{modelLabel(doc.document_type)} {info.number!=="—"?"· "+info.number:""}</span>{hasPermission("fiscal.documents.download")&&<div className="flex gap-1">{fileActions(doc)}</div>}</div><p className="text-xs text-muted-foreground">{doc.issued_at_raw||"Data não informada"} · {info.origin}</p><p className="break-all font-mono text-[11px]">{doc.fiscal_key}</p></div>})}</div>
        </>}
        {documents.data&&<PaginationBar page={page} pageSize={pageSize} totalItems={documents.data.pagination.totalItems??0} onPageChange={setPage} onPageSizeChange={v=>{setPageSize(v);setPage(1);}} showFilteredTotal/>}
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
