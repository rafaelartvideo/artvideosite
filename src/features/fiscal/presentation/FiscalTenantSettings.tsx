import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Search,ExternalLink} from "lucide-react";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {FiscalPreparationTabs} from "./FiscalIntegrationPanel";
type Profile={id:string|number;version:string|number;model:"55"|"65"|"NFSE";catalogCode:string|null;label?:string;description?:string};
type Target={id:string;name:string};
type CatalogLink={id:string;target_id:string;targetName:string;profile_label:string;profile_id:string|number;profile_version:string|number;catalog_code:string|null;sessionCurrent:boolean};
const inputClass="h-9 min-w-0 w-full rounded-lg border border-border bg-background px-3 text-sm";
export function FiscalTenantSettings({organizationId}:{organizationId:string}){
 const [model,setModel]=useState<"55"|"65"|"NFSE">("55");
 const [environment,setEnvironment]=useState<1|2>(1);
 return <section className="space-y-4"><FiscalPreparationTabs tenant organizationId={organizationId}/><div className="space-y-3 rounded-lg border border-border bg-card p-4"><div><h2 className="text-sm font-semibold">Vinculação de perfis aos cadastros</h2><p className="text-xs text-muted-foreground">Vincule os cadastros aos perfis do ambiente fiscal selecionado. Criação e edição de produtos e perfis fiscais são feitas no portal do Fiscontrole; depois atualize o catálogo aqui.</p><a href="https://www.fiscontrole.com.br/app/" target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"><ExternalLink size={14}/> Abrir Fiscontrole</a></div><div className="flex gap-2">{(["55","65","NFSE"] as const).map(m=><AdminButton key={m} size="sm" variant={model===m?undefined:"secondary"} onClick={()=>setModel(m)}>{m==="55"?"Nota de produto":m==="65"?"Nota de consumidor":"Nota de serviço"}</AdminButton>)}</div><div className="flex gap-2">{([1,2] as const).map(env=><AdminButton key={env} size="sm" variant={environment===env?undefined:"secondary"} onClick={()=>setEnvironment(env)}>{env===1?"Produção":"Homologação"}</AdminButton>)}</div><CatalogLinks key={model+":"+environment} organizationId={organizationId} model={model} environment={environment}/></div></section>;
}
function CatalogLinks({organizationId,model,environment}:{organizationId:string;model:"55"|"65"|"NFSE";environment:1|2}){
 const qc=useQueryClient();const prefix=["fiscal-workspace",organizationId];const [search,setSearch]=useState("");const [submitted,setSubmitted]=useState("");const [targetId,setTargetId]=useState("");const [profileIndex,setProfileIndex]=useState("");const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const links=useQuery({queryKey:[...prefix,"links",model,environment],queryFn:()=>fiscalWorkspaceCall<CatalogLink[]>("catalog_links",organizationId,{model,environment}),retry:false,staleTime:0});
 const targets=useQuery({queryKey:[...prefix,"catalog",model,submitted],queryFn:()=>fiscalWorkspaceCall<Target[]>("catalog_search",organizationId,{model,search:submitted}),enabled:submitted.length>=2,retry:false,staleTime:15000});
 const profiles=useQuery({queryKey:[...prefix,"profiles",environment],queryFn:()=>fiscalWorkspaceCall<{profiles:Profile[]}>("fiscal_profile_catalog",organizationId,{environment}),enabled:false,retry:false});
 const available=(profiles.data?.profiles||[]).filter(p=>p.model===model);
 async function save(){
  const p=profileIndex===""?undefined:available[Number(profileIndex)];if(busy||!targetId||!p||!targets.data?.some(t=>t.id===targetId))return;
  if(!window.confirm("Vincular este perfil ao cadastro neste ambiente? Confira se corresponde à operação e ao item."))return;
  setBusy(true);setError("");setNotice("");
  try{await fiscalWorkspaceCall("catalog_link_save",organizationId,{model,environment,targetId,profileId:p.id,profileVersion:p.version,catalogCode:p.catalogCode,confirm:true});setNotice("Vínculo salvo. A seleção não autoriza emissão e deve ser revisada quando o perfil mudar.");setTargetId("");setProfileIndex("");await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:"Não foi possível vincular.");}finally{setBusy(false);}
 }
 async function remove(id:string){
  if(busy||!window.confirm("Remover este vínculo fiscal do ambiente selecionado? O cadastro e o perfil no Fiscontrole serão preservados."))return;
  setBusy(true);setNotice("");setError("");
  try{await fiscalWorkspaceCall("catalog_link_remove",organizationId,{model,environment,targetId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:"Não foi possível remover.");}finally{setBusy(false);}
 }
 return <div className="space-y-3"><form className="flex gap-2" onSubmit={e=>{e.preventDefault();setTargetId("");setSubmitted(search.trim());if(search.trim()===submitted)void targets.refetch();}}><input aria-label="Buscar cadastro" className={inputClass} value={search} minLength={2} maxLength={80} placeholder={model!=="NFSE"?"Buscar produto pelo nome":"Buscar serviço pelo nome"} onChange={e=>setSearch(e.target.value)}/><AdminButton type="submit" size="sm" variant="secondary" disabled={search.trim().length<2||targets.isFetching||busy}><Search size={15}/> Buscar</AdminButton></form>
 {targets.isError&&<p role="alert" className="text-sm text-destructive">{targets.error.message}</p>}
 <label className="block text-sm">Cadastro<select className={inputClass+" mt-1"} value={targetId} disabled={busy||targets.isFetching} onChange={e=>setTargetId(e.target.value)}><option value="">Selecione um resultado</option>{(targets.data||[]).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
 <div className="flex justify-between gap-2"><label className="text-sm font-medium">Perfil fiscal no Fiscontrole</label><AdminButton size="sm" variant="secondary" disabled={profiles.isFetching||busy} onClick={()=>{setProfileIndex("");void profiles.refetch();}}>{profiles.isFetching?"Consultando…":"Atualizar perfis"}</AdminButton></div>
 <select aria-label="Perfil fiscal" className={inputClass} disabled={busy||profiles.isFetching} value={profileIndex} onChange={e=>setProfileIndex(e.target.value)}><option value="">Selecione um perfil</option>{available.map((p,i)=><option key={String(p.id)+":"+p.version+":"+p.catalogCode} value={i}>{p.label||p.model} · {p.description||""}{p.catalogCode?" · Cód. "+p.catalogCode:""} · v{p.version}</option>)}</select>
 {profiles.isError&&<p role="alert" className="text-sm text-destructive">{profiles.error.message}</p>}{profiles.isSuccess&&!available.length&&<p className="text-sm text-muted-foreground">Nenhum perfil reconhecido para este modelo.</p>}
 <AdminButton size="sm" disabled={busy||!targetId||profileIndex===""||profiles.isFetching||targets.isFetching} onClick={()=>void save()}>{busy?"Processando…":"Salvar vínculo"}</AdminButton>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
 <div className="border-t border-border pt-3"><h3 className="mb-2 text-sm font-semibold">Vínculos existentes</h3>{links.isPending?<p className="text-sm text-muted-foreground">Carregando…</p>:links.isError?<p role="alert" className="text-sm text-destructive">{links.error.message}</p>:!links.data.length?<p className="text-sm text-muted-foreground">Nenhum vínculo cadastrado.</p>:<div className="divide-y divide-border rounded-lg border border-border">{links.data.map(l=><div key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><div className="min-w-0"><p className="break-words text-sm font-medium">{l.targetName}</p><p className="break-words text-xs text-muted-foreground">{l.profile_label||String(l.profile_id)} · v{l.profile_version}{l.catalog_code?" · Código "+l.catalog_code:""}</p>{!l.sessionCurrent&&<p className="text-xs text-destructive">Sessão alterada: revise o vínculo.</p>}</div><AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void remove(l.target_id)}>Remover</AdminButton></div>)}</div>}</div>
 <p className="text-xs text-muted-foreground">A classificação fiscal deve ser revisada pelo contador. O vínculo não altera preço, estoque ou tributação do fornecedor.</p></div>;
}
