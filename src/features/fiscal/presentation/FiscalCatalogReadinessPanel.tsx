import {useEffect,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {RefreshCw} from "lucide-react";
import {AdminButton,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {FInput} from "@/shared/ui/admin/AdminFormControls";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
type SuggestedProfile={id:string|number;version:string|number;catalogCode:string|null;label:string|null;description:string|null};
type Row={id:string;name:string;status:"linked"|"missing"|"review_required"|"unverified";profileLabel:string|null;catalogCode:string|null;suggestedProfile?:SuggestedProfile|null};
type Page={rows:Row[];total:number;providerVerified:boolean;page:number;limit:number};
const labels={linked:"Vínculo vigente",missing:"Sem vínculo",review_required:"Revisar vínculo",unverified:"API não confirmada"};
const colors={linked:"text-emerald-600 dark:text-emerald-400",missing:"text-amber-600 dark:text-amber-400",review_required:"text-destructive",unverified:"text-muted-foreground"};
export function FiscalCatalogReadinessPanel({organizationId,model,environment,onConfigure,writeBusy,active=true}:{organizationId:string;model:"55"|"65"|"NFSE";environment:1|2;onConfigure:(target:{id:string;name:string;suggestedProfile?:SuggestedProfile|null})=>void;writeBusy:boolean;active?:boolean}){
 const [search,setSearch]=useState(""),[term,setTerm]=useState(""),[page,setPage]=useState(1);
 const q=useQuery({queryKey:["fiscal-workspace",organizationId,"catalog-readiness",model,environment,page,term],queryFn:()=>fiscalWorkspaceCall<Page>("catalog_readiness",organizationId,{model,environment,page,limit:25,search:term}),enabled:active,retry:false,staleTime:30000,refetchOnWindowFocus:false});
 useEffect(()=>{const timer=window.setTimeout(()=>{setPage(1);setTerm(search.trim());},350);return()=>window.clearTimeout(timer);},[search]);
 const rows=q.data?.rows??[],total=q.data?.total??0;
 return <Section title="Conferência fiscal dos cadastros"  contentClassName="space-y-3">
 <p className="text-xs text-muted-foreground">Confira os vínculos de {model==="NFSE"?"serviços":"produtos"} deste modelo com a versão vigente dos perfis retornados pela API. Quando a descrição coincidir com um único perfil, revise a sugestão antes de salvar.</p>
 <><form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();if(writeBusy)return;setPage(1);setTerm(search.trim());if(page===1&&term===search.trim())void q.refetch();}}><div className="min-w-0 flex-1"><FInput label="Buscar cadastro" value={search} maxLength={80} disabled={writeBusy} loading={q.isFetching} onChange={e=>setSearch(e.target.value)}/></div><AdminIconButton ariaLabel="Atualizar conferência fiscal" title="Atualizar" disabled={writeBusy||q.isFetching} loading={q.isFetching} onClick={()=>void q.refetch()}><RefreshCw size={15}/></AdminIconButton></form>
 {q.isError?<p role="alert" className="text-xs text-destructive">{q.error.message}</p>:q.isPending?<p className="py-4 text-center text-xs text-muted-foreground">Preparando conferência de cadastros...</p>:<>
 {!q.data.providerVerified&&rows.length>0&&<p role="status" className="text-xs text-amber-600 dark:text-amber-400">A API não confirmou os perfis. Nenhum vínculo foi marcado como vigente sem validação.</p>}
 <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"><span>{total} cadastros encontrados</span><span>{rows.filter(r=>r.status==="linked").length} vigentes nesta página</span><span>{rows.filter(r=>r.status==="missing"||r.status==="review_required").length} pendências nesta página</span></div>
 <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[440px] text-left text-xs"><thead className="bg-muted/40"><tr><th className="p-2">Cadastro</th><th className="p-2">Vínculo fiscal</th><th className="p-2">Situação</th><th className="p-2"/></tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t border-border"><td className="p-2 font-medium">{r.name}</td><td className="p-2">{r.profileLabel||"—"}{r.catalogCode&&<p className="text-muted-foreground">{r.catalogCode}</p>}{r.suggestedProfile&&<p className="mt-1 text-xs text-muted-foreground">Sugestão: {r.suggestedProfile.label||r.suggestedProfile.description||String(r.suggestedProfile.id)}{r.suggestedProfile.catalogCode?" · "+r.suggestedProfile.catalogCode:""}</p>}</td><td className={"p-2 "+colors[r.status]}>{labels[r.status]}</td><td className="p-2 text-right"><AdminButton size="sm" variant="tertiary" disabled={writeBusy||r.status==="unverified"} onClick={()=>onConfigure({id:r.id,name:r.name,suggestedProfile:r.suggestedProfile})}>{r.status==="linked"?"Editar":r.suggestedProfile?"Revisar sugestão":"Configurar"}</AdminButton></td></tr>)}</tbody></table>{!rows.length&&<p className="p-4 text-center text-xs text-muted-foreground">Nenhum cadastro encontrado.</p>}</div>
 <div className="flex items-center justify-end gap-2"><span className="text-xs text-muted-foreground">Página {page} de {Math.max(1,Math.ceil(total/25))}</span><AdminButton size="sm" variant="tertiary" disabled={page<=1||q.isFetching||writeBusy} onClick={()=>setPage(p=>p-1)}>Anterior</AdminButton><AdminButton size="sm" variant="tertiary" disabled={page*25>=total||q.isFetching||writeBusy} onClick={()=>setPage(p=>p+1)}>Próxima</AdminButton></div>
 </>}</>
 </Section>;
}
