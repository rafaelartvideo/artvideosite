import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {FileText,FileClock,Link2,ShieldCheck,RefreshCw} from "lucide-react";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
export type FiscalWorkspaceTab="dashboard"|"documents"|"issue"|"drafts"|"settings";
type Summary={captured:number;authorizedTests:number;drafts:number|null;links:number|null};
type Draft={id:string;os_number:string;model:"55"|"NFSE";state:"review"|"discarded";summary:{modelSubtotal:number;final:number;discount:number;mixed:boolean;discountReview:boolean};created_at:string;updated_at:string;source_updated_at:string};
const fmt=(n:number)=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const prefix=(org:string)=>["fiscal-workspace",org];
export function FiscalTenantDashboard({organizationId}:{organizationId:string}){
 const q=useQuery({queryKey:[...prefix(organizationId),"summary"],queryFn:()=>fiscalWorkspaceCall<Summary>("workspace_summary",organizationId),retry:false,staleTime:30000});
 return <section className="space-y-3"><div><h2 className="text-sm font-semibold">Visão geral</h2><p className="text-xs text-muted-foreground">Indicadores da empresa vinculada. A captura não garante a totalidade das emissões.</p></div>
 {q.isPending?<p className="text-sm text-muted-foreground">Carregando indicadores…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Documentos capturados",value:q.data.captured,Icon:FileText},{label:"NF-e autorizadas em teste",value:q.data.authorizedTests,Icon:ShieldCheck},{label:"Rascunhos em revisão",value:q.data.drafts,Icon:FileClock},{label:"Vínculos fiscais",value:q.data.links,Icon:Link2}].filter(c=>c.value!==null).map(({label,value,Icon})=><div key={label} className="rounded-lg border border-border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon size={16}/>{label}</div><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>)}</div>}
 <div className="rounded-lg border border-border bg-card p-4"><h3 className="text-sm font-semibold">Ambiente de emissão</h3><p className="mt-1 text-sm text-muted-foreground">NF-e em homologação já testada. NFS-e e NFC-e dependem da disponibilidade e da validação do fornecedor. A emissão em produção permanece desabilitada.</p></div></section>;
}
export function FiscalTenantDrafts({organizationId}:{organizationId:string}){
 const qc=useQueryClient();const [busy,setBusy]=useState<string|null>(null);const [error,setError]=useState("");const [showDiscarded,setShowDiscarded]=useState(false);
 const q=useQuery({queryKey:[...prefix(organizationId),"drafts"],queryFn:()=>fiscalWorkspaceCall<Draft[]>("draft_list",organizationId),retry:false,staleTime:0});
 async function discard(id:string){
  if(busy||!window.confirm("Descartar esta preparação local? Nenhuma nota fiscal será cancelada."))return;
  setBusy(id);setError("");
  try{await fiscalWorkspaceCall("draft_discard",organizationId,{draftId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix(organizationId)});}catch(e){setError(e instanceof Error?e.message:"Não foi possível descartar.");}finally{setBusy(null);}
 }
 const rows=(q.data||[]).filter(d=>showDiscarded||d.state==="review");
 return <section className="space-y-3 rounded-lg border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Rascunhos de ordens de serviço</h2><p className="text-xs text-muted-foreground">Preparações comerciais locais · Homologação · Até 100 registros recentes.</p></div><AdminButton variant="secondary" size="sm" disabled={q.isFetching||!!busy} onClick={()=>void q.refetch()}><RefreshCw size={15}/> Atualizar</AdminButton></div>
 <label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={showDiscarded} onChange={e=>setShowDiscarded(e.target.checked)}/> Mostrar descartados</label>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 {q.isPending?<p className="text-sm text-muted-foreground">Consultando rascunhos…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:rows.length===0?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum rascunho. Abra uma OS concluída e utilize Fiscal para preparar uma nota.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-border text-xs text-muted-foreground"><tr><th className="p-2">OS</th><th className="p-2">Modelo</th><th className="p-2">Subtotal do modelo</th><th className="p-2">Situação</th><th className="p-2">Preparado em</th><th className="p-2">Ações</th></tr></thead><tbody className="divide-y divide-border">{rows.map(d=><tr key={d.id}><td className="p-2 font-medium">{d.os_number}</td><td className="p-2">{d.model==="55"?"NF-e":"NFS-e"}</td><td className="p-2">{fmt(d.summary.modelSubtotal)}{d.summary.discountReview&&<p className="text-xs text-muted-foreground">Rateio pendente</p>}</td><td className="p-2">{d.state==="review"?"Em revisão":"Descartado"}</td><td className="whitespace-nowrap p-2">{new Date(d.created_at).toLocaleString("pt-BR")}</td><td className="p-2">{d.state==="review"&&<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>void discard(d.id)}>{busy===d.id?"Descartando…":"Descartar"}</AdminButton>}</td></tr>)}</tbody></table></div>}
 <p className="text-xs text-muted-foreground">Não são notas fiscais nem rascunhos transmitidos ao provedor. Confira novamente a OS, o perfil e os valores antes de emitir.</p></section>;
}
