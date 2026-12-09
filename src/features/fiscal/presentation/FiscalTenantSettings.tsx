import {useState} from "react";
import {useAuth} from "@/lib/auth";
import {NfeHomologationPanel} from "./NfeHomologationPanel";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Search,ExternalLink,RefreshCw,LoaderCircle,Trash2} from "lucide-react";
import {AdminButton,AdminDialog,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect,FInput} from "@/shared/ui/admin/AdminFormControls";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {FiscalPreparationPanel} from "./FiscalIntegrationPanel";
import {FiscalPartnerPanel} from "./FiscalPartnerPanel";
import {FiscalTaxGroupsPanel} from "./FiscalTaxGroupsPanel";
import {FiscalCatalogReadinessPanel} from "./FiscalCatalogReadinessPanel";
import {FiscalAdditionalDefaultsPanel} from "./FiscalAdditionalDefaultsPanel";
import {FiscalEmissionPreferencesPanel} from "./FiscalEmissionPreferencesPanel";
type Profile={id:string|number;version:string|number;model:"55"|"65"|"NFSE";catalogCode:string|null;label?:string;description?:string};
type Target={id:string;name:string;suggestedProfile?:{id:string|number;version:string|number;catalogCode:string|null;label:string|null;description:string|null}|null};
type CatalogLink={id:string;target_id:string;targetName:string;profile_label:string;profile_id:string|number;profile_version:string|number;catalog_code:string|null;sessionCurrent:boolean};
type Model="55"|"65"|"NFSE";
type Environment=1|2;
const modelTabs=[["55","Nota de produto"],["NFSE","Nota de serviço"],["65","Nota de consumidor"]] as const;
export function FiscalTenantSettings({organizationId,onClose}:{organizationId:string;onClose:()=>void}){
 const {hasPermission}=useAuth();
 const [model,setModel]=useState<Model>("55");
 const [environment,setEnvironment]=useState<Environment>(1);
 const [writeBusy,setWriteBusy]=useState(false);
 const [focusedTarget,setFocusedTarget]=useState<Target|null>(null);
 const close=()=>{if(!writeBusy)onClose();};
 return <AdminDialog open title="Configurações fiscais" className="max-w-4xl h-[min(760px,calc(100dvh-1.5rem))]" minimizable={false} closable={!writeBusy} onClose={close} headerActions={<AdminSelect ariaLabel="Ambiente fiscal" value={environment} disabled={writeBusy} className="h-9 min-h-9 w-[132px] text-xs sm:w-[150px]" options={[{value:1,label:"Produção"},{value:2,label:"Homologação"}]} onValueChange={v=>{if(!writeBusy&&(v==="1"||v==="2"))setFocusedTarget(null);setEnvironment(Number(v) as Environment);}}/>} footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" disabled={writeBusy} onClick={close}>Fechar</AdminButton></div>}>
 <div className="space-y-4">
 <div role="tablist" aria-label="Modelos fiscais" className="grid grid-cols-3 gap-1 rounded-lg bg-muted/40 p-1">{modelTabs.map(([value,label])=><button key={value} type="button" role="tab" aria-selected={model===value} disabled={writeBusy} onClick={()=>{setFocusedTarget(null);setModel(value);}} className={"min-w-0 rounded-md px-2 py-2 text-xs font-medium sm:text-sm "+(model===value?"bg-background text-foreground shadow-sm":"text-muted-foreground hover:text-foreground")}>{label}</button>)}</div>
 <div key={organizationId+":"+model+":"+environment} className="space-y-4" role="tabpanel" aria-label={modelTabs.find(t=>t[0]===model)?.[1]}>
 <FiscalPreparationPanel tenant organizationId={organizationId} fiscalModel={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy}/>
 <FiscalPartnerPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy}/>
 <FiscalEmissionPreferencesPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy}/>
 <FiscalAdditionalDefaultsPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy}/>
 <FiscalTaxGroupsPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy}/>
 <FiscalCatalogReadinessPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} onConfigure={target=>setFocusedTarget(target)}/>
 <Section title="Vinculação de perfis" contentClassName="space-y-3"><CatalogLinks key={focusedTarget?.id??"manual"} initialTarget={focusedTarget} organizationId={organizationId} model={model} environment={environment} onWriteBusyChange={setWriteBusy} writeBusy={writeBusy}/></Section>
 {environment===2&&model==="55"&&hasPermission("fiscal.homologation.issue")&&<Section title="Testes de NF-e em homologação" contentClassName="space-y-3"><p className="text-xs text-muted-foreground">Ambiente exclusivo para testes, sem validade fiscal em produção.</p><NfeHomologationPanel tenant organizationId={organizationId} canDownload={hasPermission("fiscal.documents.download")} canManageEvents={hasPermission("fiscal.homologation.events")} onWriteBusyChange={setWriteBusy}/></Section>}
 </div></div></AdminDialog>;
}
function CatalogLinks({organizationId,model,environment,onWriteBusyChange,writeBusy,initialTarget}:{organizationId:string;model:Model;environment:Environment;onWriteBusyChange:(busy:boolean)=>void;writeBusy:boolean;initialTarget?:Target|null}){
 const qc=useQueryClient();const prefix=["fiscal-workspace",organizationId];const [search,setSearch]=useState(initialTarget?.name??"");const [submitted,setSubmitted]=useState("");const [targetId,setTargetId]=useState(initialTarget?.id??"");const [profileIndex,setProfileIndex]=useState<string|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const links=useQuery({queryKey:[...prefix,"links",model,environment],queryFn:()=>fiscalWorkspaceCall<CatalogLink[]>("catalog_links",organizationId,{model,environment}),retry:false,staleTime:0});
 const targets=useQuery({queryKey:[...prefix,"catalog",model,submitted],queryFn:()=>fiscalWorkspaceCall<Target[]>("catalog_search",organizationId,{model,search:submitted}),enabled:submitted.length>=2,retry:false,staleTime:15000});
 const profiles=useQuery({queryKey:[...prefix,"profiles",environment],queryFn:()=>fiscalWorkspaceCall<{profiles:Profile[]}>("fiscal_profile_catalog",organizationId,{environment}),retry:false,staleTime:30000,refetchOnWindowFocus:false});
 const available=(profiles.data?.profiles||[]).filter(p=>p.model===model);
 const choices=[...new Map([...(initialTarget?[initialTarget]:[]),...(targets.data??[])].map(t=>[t.id,t])).values()];
 const profileKey=(p:Profile)=>JSON.stringify([p.id,p.version,p.catalogCode]);
 const existingLink=links.data?.find(l=>l.target_id===targetId&&l.sessionCurrent);
 const existingProfile=existingLink?available.find(p=>p.id===existingLink.profile_id&&p.version===existingLink.profile_version&&p.catalogCode===existingLink.catalog_code):undefined;
 const suggestion=targetId===initialTarget?.id?initialTarget?.suggestedProfile:null;
 const suggestedProfile=suggestion?available.find(p=>p.id===suggestion.id&&p.version===suggestion.version&&p.catalogCode===suggestion.catalogCode):undefined;
 const selectedProfileIndex=profileIndex??(existingProfile?profileKey(existingProfile):suggestedProfile?profileKey(suggestedProfile):model==="NFSE"&&available.length===1?profileKey(available[0]):"");
 async function save(){
  const p=available.find(p=>profileKey(p)===selectedProfileIndex);if(busy||writeBusy||profiles.isFetching||!targetId||!p||!choices.some(t=>t.id===targetId))return;
  if(!window.confirm("Vincular este perfil ao cadastro neste ambiente? Confira se corresponde à operação e ao item."))return;
  setBusy(true);onWriteBusyChange(true);setError("");setNotice("");
  try{await fiscalWorkspaceCall("catalog_link_save",organizationId,{model,environment,targetId,profileId:p.id,profileVersion:p.version,catalogCode:p.catalogCode,confirm:true});setNotice("Vínculo salvo. A seleção não autoriza emissão e deve ser revisada quando o perfil mudar.");setTargetId("");setProfileIndex("");await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:"Não foi possível vincular.");}finally{setBusy(false);onWriteBusyChange(false);}
 }
 async function remove(id:string){
  if(busy||writeBusy||!window.confirm("Remover este vínculo fiscal do ambiente selecionado? O cadastro e o perfil no Fiscontrole serão preservados."))return;
  setBusy(true);onWriteBusyChange(true);setNotice("");setError("");
  try{await fiscalWorkspaceCall("catalog_link_remove",organizationId,{model,environment,targetId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:"Não foi possível remover.");}finally{setBusy(false);onWriteBusyChange(false);}
 }
 return <div className="space-y-3"><form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();if(writeBusy||search.trim().length<2)return;setTargetId("");setSubmitted(search.trim());if(search.trim()===submitted)void targets.refetch();}}><div className="min-w-0 flex-1"><FInput label={model==="NFSE"?"Buscar serviço":"Buscar produto"} id="fiscal-catalog-search" value={search} maxLength={80} disabled={writeBusy} loading={targets.isFetching} placeholder={model==="NFSE"?"Nome do serviço":"Nome do produto"} onChange={(e:{target:{value:string}})=>{setSearch(e.target.value);setTargetId("");setProfileIndex("");}}/></div><AdminButton type="submit" size="sm" variant="secondary" disabled={search.trim().length<2||targets.isFetching||writeBusy} className="h-[42px]"><Search size={15}/> Buscar</AdminButton></form>
 {targets.isError&&<p role="alert" className="text-sm text-destructive">{targets.error.message}</p>}
 <div className="grid gap-3 sm:grid-cols-2"><div><AdminFieldLabel label="Cadastro"/><AdminSelect ariaLabel="Cadastro" value={targetId} disabled={writeBusy} loading={targets.isFetching} onValueChange={v=>{setTargetId(v);setProfileIndex(null);}} options={[{value:"",label:"Selecione um resultado"},...choices.map(t=>({value:t.id,label:t.name}))]}/></div>
 <div><AdminFieldLabel label="Perfil fiscal"/><div className="flex items-center gap-2"><div className="min-w-0 flex-1"><AdminSelect ariaLabel="Perfil fiscal" value={selectedProfileIndex} disabled={writeBusy} loading={profiles.isFetching} onValueChange={setProfileIndex} options={[{value:"",label:"Selecione um perfil"},...available.map(p=>({value:profileKey(p),label:(p.label||p.model)+(p.catalogCode?" · Cód. "+p.catalogCode:"")+" · v"+p.version}))]}/></div><AdminIconButton ariaLabel="Atualizar perfis" title="Atualizar perfis" disabled={profiles.isFetching||writeBusy} onClick={()=>{setProfileIndex("");void profiles.refetch();}}><RefreshCw size={16}/></AdminIconButton></div></div></div>
 {suggestedProfile&&!existingProfile&&selectedProfileIndex===profileKey(suggestedProfile)&&<p role="status" className="text-xs text-muted-foreground">Sugestão por descrição coincidente no catálogo fiscal. Confira a classificação e a operação antes de salvar; nenhum vínculo foi aplicado automaticamente.</p>}{suggestion&&profiles.isSuccess&&!suggestedProfile&&<p role="status" className="text-xs text-amber-600 dark:text-amber-400">A sugestão não consta mais no catálogo atual. Selecione um perfil vigente.</p>}
 {profiles.isError&&<p role="alert" className="text-sm text-destructive">{profiles.error.message}</p>}{profiles.isSuccess&&!available.length&&<p className="text-sm text-muted-foreground">Nenhum perfil reconhecido para este modelo.</p>}
 <div className="flex flex-wrap items-center justify-between gap-2"><a href="https://www.fiscontrole.com.br/app/" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"><ExternalLink size={14}/> Gerenciar perfis no Fiscontrole</a><AdminButton size="sm" disabled={writeBusy||!targetId||!available.some(p=>profileKey(p)===selectedProfileIndex)||profiles.isFetching||targets.isFetching} onClick={()=>void save()}>{busy?"Processando…":"Salvar vínculo"}</AdminButton></div>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
 <div className="border-t border-border pt-3"><h3 className="mb-2 text-sm font-semibold">Vínculos existentes</h3>{links.isPending?<div className="flex justify-center py-6" role="status" aria-label="Consultando vínculos"><LoaderCircle size={20} className="animate-spin text-primary"/></div>:links.isError?<p role="alert" className="text-sm text-destructive">{links.error.message}</p>:!links.data.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum vínculo cadastrado.</p>:<div className="divide-y divide-border rounded-lg border border-border">{links.data.map(l=><div key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3"><div className="min-w-0"><p className="break-words text-sm font-medium">{l.targetName}</p><p className="break-words text-xs text-muted-foreground">{l.profile_label||String(l.profile_id)} · v{l.profile_version}{l.catalog_code?" · Código "+l.catalog_code:""}</p>{!l.sessionCurrent&&<p className="text-xs text-destructive">Sessão alterada: revise o vínculo.</p>}</div><AdminIconButton ariaLabel="Remover vínculo" title="Remover vínculo" disabled={writeBusy} onClick={()=>void remove(l.target_id)} className="text-destructive hover:text-destructive"><Trash2 size={16}/></AdminIconButton></div>)}</div>}</div>
 </div>;
}
