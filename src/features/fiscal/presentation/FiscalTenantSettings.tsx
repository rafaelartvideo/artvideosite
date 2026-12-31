import {useEffect,useRef,useState,type ReactNode} from "react";
import {useAuth} from "@/lib/auth";
import {NfeHomologationPanel} from "./NfeHomologationPanel";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {Check,RefreshCw,LoaderCircle,Trash2,Settings2,BookOpen,SlidersHorizontal,Layers,ClipboardCheck,Link2,FlaskConical,FileText,Search} from "lucide-react";
import {AdminButton,AdminDialog,AdminIconButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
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
const modelTabs=[["55","NF-e · Produto"],["NFSE","NFS-e · Serviço"],["65","NFC-e · Consumidor"]] as const;
const settingsSections=[
 {id:"preparation",label:"Preparação fiscal",icon:Settings2},
 {id:"partner",label:"Perfis e catálogo",icon:BookOpen},
 {id:"preferences",label:"Padrões de emissão",icon:SlidersHorizontal},
 {id:"additional",label:"Informações complementares",icon:FileText},
 {id:"groups",label:"Grupos tributários",icon:Layers},
 {id:"readiness",label:"Conferência de cadastros",icon:ClipboardCheck},
 {id:"links",label:"Vínculos de perfis",icon:Link2},
 {id:"tests",label:"Testes de homologação",icon:FlaskConical},
] as const;
type SettingsSection=typeof settingsSections[number]["id"];
export function FiscalTenantSettings({organizationId,onClose}:{organizationId:string;onClose:()=>void}){
 const {hasPermission}=useAuth();
 const [model,setModel]=useState<Model>("55");
 const [environment,setEnvironment]=useState<Environment>(1);
 const [section,setSection]=useState<SettingsSection>("preparation");
 const [writeBusy,setWriteBusy]=useState(false);
 const [prepEditing,setPrepEditing]=useState(false),[partnerEditing,setPartnerEditing]=useState(false),[groupEditing,setGroupEditing]=useState(false);
 const confirmDiscard=()=>!(prepEditing||partnerEditing||groupEditing||newProfileRequest)||window.confirm("Existem formulários abertos. Sair sem salvar as alterações?");
 const [newProfileRequest,setNewProfileRequest]=useState(0);
 const [profileRevision,setProfileRevision]=useState(0);
 const [wizardFooter,setWizardFooter]=useState<HTMLDivElement|null>(null);
 const profileQueryClient=useQueryClient();
 const closeNewProfile=(saved=false)=>{setNewProfileRequest(0);setPrepEditing(false);if(saved){setProfileRevision(n=>n+1);void profileQueryClient.invalidateQueries({queryKey:["fiscal-workspace",organizationId]});}};
 const [focusedTarget,setFocusedTarget]=useState<Target|null>(null);
 const contentRef=useRef<HTMLDivElement>(null);
 const showTests=environment===2&&model==="55"&&hasPermission("fiscal.homologation.issue");
 const sections=settingsSections.filter(s=>s.id!=="tests"||showTests);
 const active=sections.some(s=>s.id===section)?section:"preparation";
 useEffect(()=>{if(contentRef.current)contentRef.current.scrollTop=0;},[active,model,environment,organizationId,newProfileRequest]);
 const close=()=>{if(!writeBusy&&confirmDiscard())onClose();};
 const scope={organizationId,model,environment,writeBusy,onWriteBusyChange:setWriteBusy};
 const pane=(id:SettingsSection,children:ReactNode)=><div key={id} hidden={active!==id} className={active===id?"min-w-0":"hidden"} aria-label={settingsSections.find(s=>s.id===id)?.label}>{children}</div>;
 return <AdminDialog open title="Configurações fiscais" className="w-[calc(100vw-1.5rem)] max-w-6xl h-[min(760px,calc(100dvh-1.5rem))]" bodyClassName="flex flex-col overflow-hidden p-0" minimizable={false} closable={!writeBusy} onClose={close} headerActions={<AdminSelect ariaLabel="Ambiente fiscal" value={environment} disabled={writeBusy} className="h-9 min-h-9 w-[132px] text-xs sm:w-[150px]" options={[{value:1,label:"Produção"},{value:2,label:"Homologação"}]} onValueChange={v=>{if(writeBusy||(v!=="1"&&v!=="2")||Number(v)===environment||!confirmDiscard())return;setPrepEditing(false);setPartnerEditing(false);setGroupEditing(false);setFocusedTarget(null);setNewProfileRequest(0);setSection("preparation");setEnvironment(Number(v) as Environment);}}/>} footer={<div className="flex w-full flex-col gap-3"><div ref={setWizardFooter} className="empty:hidden border-b border-border pb-3"/><div className="flex w-full items-center justify-end"><AdminButton variant="tertiary" disabled={writeBusy} onClick={close}>Fechar</AdminButton></div></div>}>
 <div className="flex min-h-0 min-w-0 flex-1 flex-col">
  <div className="shrink-0 px-3 sm:px-5">
   <AdminSubsectionTabs ariaLabel="Modelos fiscais" value={model} onChange={value=>{if(writeBusy||value===model||!confirmDiscard())return;setPrepEditing(false);setPartnerEditing(false);setGroupEditing(false);setFocusedTarget(null);setNewProfileRequest(0);setSection("preparation");setModel(value);}} items={modelTabs.map(([id,label])=>({id,label,disabled:writeBusy}))}/>
  </div>
  <div className="flex min-h-0 flex-1 flex-col md:flex-row">
   <div className="shrink-0 border-b border-border p-3 md:hidden">
    <AdminSelect ariaLabel="Seção das configurações fiscais" value={active} disabled={writeBusy||prepEditing||!!newProfileRequest} options={sections.map(s=>({value:s.id,label:s.label}))} onValueChange={v=>{if(!writeBusy&&sections.some(s=>s.id===v))setSection(v as SettingsSection);}}/>
   </div>
   <nav aria-label="Seções das configurações fiscais" className="hidden w-56 shrink-0 flex-col overflow-y-auto border-r border-border bg-muted/20 py-2 md:flex lg:w-60">
    {sections.map(({id,label,icon:Icon})=><button key={id} type="button" aria-current={active===id?"page":undefined} disabled={writeBusy||prepEditing||!!newProfileRequest} onClick={()=>setSection(id)} className={`flex min-h-10 w-full items-center gap-2.5 border-l-[4px] px-4 py-2 text-left text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-50 ${active===id?"border-primary bg-primary/10 text-primary":"border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`}><Icon size={17} className="shrink-0" aria-hidden="true"/><span className="min-w-0 break-words">{label}</span></button>)}
   </nav>
   <div ref={contentRef} className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5" role="region" aria-label={sections.find(s=>s.id===active)?.label}>
    <div key={organizationId+":"+model+":"+environment} className="min-w-0 [&_.admin-card-surface]:shadow-none [&>div>.admin-card-surface]:rounded-none [&>div>.admin-card-surface]:border-0 [&>div>.admin-card-surface>.admin-card-header]:min-h-12 [&>div>.admin-card-surface>.admin-card-header]:flex-wrap [&>div>.admin-card-surface>.admin-card-header]:bg-transparent [&>div>.admin-card-surface>.admin-card-header]:px-0 [&>div>.admin-card-surface>.admin-card-header]:pt-0 [&>div>.admin-card-surface>.admin-card-header_h3]:text-base [&>div>.admin-card-surface>.admin-card-header_h3]:font-semibold [&>div>.admin-card-surface>.admin-card-header_h3]:normal-case [&>div>.admin-card-surface>.admin-card-header_h3]:tracking-normal [&>div>.admin-card-surface>.admin-card-header_button]:!w-auto [&>div>.admin-card-surface>.admin-card-header_button]:!min-w-0 [&>div>.admin-card-surface>.admin-card-header_button]:!px-3 [&>div>.admin-card-surface>.admin-card-header_button]:!text-xs [&>div>.admin-card-surface>div:last-child]:px-0">
     {pane("preparation",<FiscalPreparationPanel tenant organizationId={organizationId} fiscalModel={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy} active={active==="preparation"} onEditingChange={setPrepEditing} actionTarget={active==="preparation"?wizardFooter:null}/>)}
     {pane("partner",<><div hidden={!!newProfileRequest}><FiscalPartnerPanel key={profileRevision} {...scope} active={active==="partner"&&!newProfileRequest} onEditingChange={setPartnerEditing} onNewProfile={model==="55"&&environment===1?()=>{setNewProfileRequest(1);}:undefined}/></div>{!!newProfileRequest&&<FiscalPreparationPanel tenant organizationId={organizationId} fiscalModel={model} environment={environment} writeBusy={writeBusy} onWriteBusyChange={setWriteBusy} active={active==="partner"} newProfileRequest={newProfileRequest} profileOnly onProfileClose={closeNewProfile} onEditingChange={setPrepEditing} actionTarget={active==="partner"?wizardFooter:null}/>}</>)}
     {pane("preferences",<FiscalEmissionPreferencesPanel {...scope}/>)}
     {pane("additional",<FiscalAdditionalDefaultsPanel {...scope}/>)}
     {pane("groups",<FiscalTaxGroupsPanel {...scope} onEditingChange={setGroupEditing}/>)}
     {pane("readiness",<FiscalCatalogReadinessPanel organizationId={organizationId} model={model} environment={environment} writeBusy={writeBusy} active={active==="readiness"} onConfigure={target=>{setFocusedTarget(target);setSection("links");}}/>)}
     {pane("links",<Section title="Vínculos de perfis" contentClassName="space-y-4"><CatalogLinks key={focusedTarget?.id??"manual"} initialTarget={focusedTarget} organizationId={organizationId} model={model} environment={environment} onWriteBusyChange={setWriteBusy} writeBusy={writeBusy}/></Section>)}
     {showTests&&pane("tests",<Section title="Testes de NF-e em homologação" contentClassName="space-y-3"><p className="text-sm text-muted-foreground">Ambiente exclusivo para testes, sem validade fiscal em produção.</p><NfeHomologationPanel tenant organizationId={organizationId} canDownload={hasPermission("fiscal.documents.download")} canManageEvents={hasPermission("fiscal.homologation.events")} onWriteBusyChange={setWriteBusy}/></Section>)}
    </div>
   </div>
  </div>
 </div></AdminDialog>;
}
function CatalogLinks({organizationId,model,environment,onWriteBusyChange,writeBusy,initialTarget}:{organizationId:string;model:Model;environment:Environment;onWriteBusyChange:(busy:boolean)=>void;writeBusy:boolean;initialTarget?:Target|null}){
 const qc=useQueryClient();const prefix=["fiscal-workspace",organizationId];const [search,setSearch]=useState(initialTarget?.name??"");const [submitted,setSubmitted]=useState("");const [targetId,setTargetId]=useState(initialTarget?.id??"");const [profileIndex,setProfileIndex]=useState<string|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 useEffect(()=>{const timer=window.setTimeout(()=>setSubmitted(search.trim()),350);return()=>window.clearTimeout(timer);},[search]);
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
  if(busy||writeBusy||!window.confirm("Remover este vínculo fiscal do ambiente selecionado? O cadastro e o perfil fiscal serão preservados."))return;
  setBusy(true);onWriteBusyChange(true);setNotice("");setError("");
  try{await fiscalWorkspaceCall("catalog_link_remove",organizationId,{model,environment,targetId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix});}catch(e){setError(e instanceof Error?e.message:"Não foi possível remover.");}finally{setBusy(false);onWriteBusyChange(false);}
 }
 return <div className="space-y-3"><form className="flex items-end gap-2" onSubmit={e=>{e.preventDefault();if(writeBusy||search.trim().length<2)return;setTargetId("");setSubmitted(search.trim());if(search.trim()===submitted)void targets.refetch();}}><div className="min-w-0 flex-1"><FInput label={model==="NFSE"?"Buscar serviço":"Buscar produto"} id="fiscal-catalog-search" value={search} maxLength={80} disabled={writeBusy} loading={targets.isFetching} error={targets.isError?targets.error.message:undefined} placeholder={model==="NFSE"?"Nome do serviço":"Nome do produto"} onChange={(e:{target:{value:string}})=>{setSearch(e.target.value);setTargetId("");setProfileIndex("");}}/></div><AdminButton type="submit" size="sm" variant="secondary" disabled={search.trim().length<2||targets.isFetching||writeBusy} className="h-[42px]"><Search size={15}/> Buscar</AdminButton></form>
 <div className="grid gap-3 sm:grid-cols-2"><div><AdminFieldLabel label="Cadastro"/><AdminSelect ariaLabel="Cadastro" value={targetId} disabled={writeBusy} loading={targets.isFetching} onValueChange={v=>{setTargetId(v);setProfileIndex(null);}} options={[{value:"",label:"Selecione um resultado"},...choices.map(t=>({value:t.id,label:t.name}))]}/></div>
 <div><AdminFieldLabel label="Perfil fiscal"/><div className="flex items-center gap-2"><div className="min-w-0 flex-1"><AdminSelect ariaLabel="Perfil fiscal" value={selectedProfileIndex} disabled={writeBusy} loading={profiles.isFetching} onValueChange={setProfileIndex} options={[{value:"",label:"Selecione um perfil"},...available.map(p=>({value:profileKey(p),label:(p.label||p.model)+(p.catalogCode?" · Cód. "+p.catalogCode:"")+" · v"+p.version}))]}/></div><AdminIconButton variant="tertiary" ariaLabel="Atualizar perfis" title="Atualizar perfis" disabled={profiles.isFetching||writeBusy} onClick={()=>{setProfileIndex("");void profiles.refetch();}}><RefreshCw size={16}/></AdminIconButton></div></div></div>
 {suggestedProfile&&!existingProfile&&selectedProfileIndex===profileKey(suggestedProfile)&&<p role="status" className="text-xs text-muted-foreground">Sugestão por descrição coincidente no catálogo fiscal. Confira a classificação e a operação antes de salvar; nenhum vínculo foi aplicado automaticamente.</p>}{suggestion&&profiles.isSuccess&&!suggestedProfile&&<p role="status" className="text-xs text-amber-600 dark:text-amber-400">A sugestão não consta mais no catálogo atual. Selecione um perfil vigente.</p>}
 {profiles.isError&&<p role="alert" className="text-sm text-destructive">{profiles.error.message}</p>}{profiles.isSuccess&&!available.length&&<p className="text-sm text-muted-foreground">Nenhum perfil reconhecido para este modelo.</p>}
 <div className="flex flex-wrap items-center justify-end gap-2"><AdminButton variant="primary" size="sm" disabled={writeBusy||!targetId||!available.some(p=>profileKey(p)===selectedProfileIndex)||profiles.isFetching||targets.isFetching} onClick={()=>void save()}><Check size={15}/> {busy?"Processando…":"Salvar vínculo"}</AdminButton></div>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="text-sm">{notice}</p>}
 <div className="border-t border-border pt-3"><h3 className="mb-2 text-sm font-semibold">Vínculos existentes</h3>{links.isPending?<div className="flex justify-center py-6" role="status" aria-label="Preparando vínculos de perfis" ><LoaderCircle size={20} className="animate-spin text-primary"/><span className="ml-2 text-xs text-primary">Preparando vínculos de perfis...</span></div>:links.isError?<p role="alert" className="text-sm text-destructive">{links.error.message}</p>:!links.data.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum vínculo cadastrado.</p>:<div className="divide-y divide-border rounded-lg border border-border">{links.data.map(l=><div key={l.id} className="flex items-start justify-between gap-3 px-3 py-3"><div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{l.targetName}</p><p className="break-words text-xs text-muted-foreground">{l.profile_label||String(l.profile_id)} · v{l.profile_version}{l.catalog_code?" · Código "+l.catalog_code:""}</p>{!l.sessionCurrent&&<p className="text-xs text-destructive">Sessão alterada: revise o vínculo.</p>}</div><AdminIconButton variant="quaternary" ariaLabel="Remover vínculo" title="Remover vínculo" disabled={writeBusy} onClick={()=>void remove(l.target_id)} className="shrink-0 text-destructive hover:text-destructive"><Trash2 size={16}/></AdminIconButton></div>)}</div>}</div>
 </div>;
}
