import {useState,useEffect,useRef} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {FileText,FileClock,Link2,ShieldCheck,RefreshCw} from "lucide-react";
import {AdminButton,AdminDialog,Section} from "@/shared/ui/admin/AdminLayout";
import {FInput} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
export type FiscalWorkspaceTab="dashboard"|"documents"|"issue"|"drafts"|"settings";
type Summary={captured:number;authorizedTests:number;drafts:number|null;links:number|null};
export type Draft={id:string;os_number:string;model:"55"|"NFSE";state:"review"|"discarded";summary:{modelSubtotal:number;final:number;discount:number;mixed:boolean;discountReview:boolean};created_at:string;updated_at:string;source_updated_at:string;operation?:{id:string;state:string}|null;nfseOperation?:NfseOperation|null};
const fmt=(n:number)=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const prefix=(org:string)=>["fiscal-workspace",org];
export function FiscalTenantDashboard({organizationId}:{organizationId:string}){
 const q=useQuery({queryKey:[...prefix(organizationId),"summary"],queryFn:()=>fiscalWorkspaceCall<Summary>("workspace_summary",organizationId),retry:false,staleTime:30000});
 return <section className="space-y-3"><div><h2 className="text-sm font-semibold">Visão geral</h2><p className="text-xs text-muted-foreground">Indicadores da empresa vinculada. A captura não garante a totalidade das emissões.</p></div>
 {q.isPending?<p className="text-sm text-muted-foreground">Carregando indicadores…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Documentos capturados",value:q.data.captured,Icon:FileText},{label:"NF-e autorizadas em teste",value:q.data.authorizedTests,Icon:ShieldCheck},{label:"Rascunhos em revisão",value:q.data.drafts,Icon:FileClock},{label:"Vínculos fiscais",value:q.data.links,Icon:Link2}].filter(c=>c.value!==null).map(({label,value,Icon})=><div key={label} className="rounded-lg border border-border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon size={16}/>{label}</div><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>)}</div>}
 <div className="rounded-lg border border-border bg-card p-4"><h3 className="text-sm font-semibold">Ambiente de emissão</h3><p className="mt-1 text-sm text-muted-foreground">NF-e em homologação. NFS-e em produção: emissão definitiva disponível apenas para rascunhos liberados no piloto. NFC-e depende da preparação fiscal.</p></div></section>;
}
export function FiscalTenantDrafts({organizationId,onGoToIssue}:{organizationId:string;onGoToIssue:(id:string)=>void}){
 const {hasPermission}=useAuth();
 const [selected,setSelected]=useState<Draft|null>(null);
 const qc=useQueryClient();const [busy,setBusy]=useState<string|null>(null);const [error,setError]=useState("");const [showDiscarded,setShowDiscarded]=useState(false);
 const q=useQuery({queryKey:[...prefix(organizationId),"drafts"],queryFn:()=>fiscalWorkspaceCall<Draft[]>("draft_list",organizationId),retry:false,staleTime:0});
 async function discard(id:string){
  if(busy||!window.confirm("Descartar esta preparação local? Nenhuma nota fiscal será cancelada."))return;
  setBusy(id);setError("");
  try{await fiscalWorkspaceCall("draft_discard",organizationId,{draftId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix(organizationId)});}catch(e){setError(e instanceof Error?e.message:"Não foi possível descartar.");}finally{setBusy(null);}
 }
 const rows=(q.data||[]).filter(d=>showDiscarded||d.state==="review");
 return <section className="space-y-3 rounded-lg border border-border bg-card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Rascunhos de ordens de serviço</h2><p className="text-xs text-muted-foreground">Preparações comerciais locais · NFS-e em produção e NF-e em homologação.</p></div><AdminButton variant="secondary" size="sm" disabled={q.isFetching||!!busy} onClick={()=>void q.refetch()}><RefreshCw size={15}/> Atualizar</AdminButton></div>
 <label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={showDiscarded} onChange={e=>setShowDiscarded(e.target.checked)}/> Mostrar descartados</label>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 {q.isPending?<p className="text-sm text-muted-foreground">Consultando rascunhos…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:rows.length===0?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum rascunho. Abra uma OS concluída e utilize Fiscal para preparar uma nota.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b border-border text-xs text-muted-foreground"><tr><th className="p-2">OS</th><th className="p-2">Modelo</th><th className="p-2">Subtotal do modelo</th><th className="p-2">Situação</th><th className="p-2">Preparado em</th><th className="p-2">Ações</th></tr></thead><tbody className="divide-y divide-border">{rows.map(d=><tr key={d.id}><td className="p-2 font-medium">{d.os_number}</td><td className="p-2">{d.model==="55"?"NF-e":"NFS-e"}</td><td className="p-2">{fmt(d.summary.modelSubtotal)}{d.summary.discountReview&&<p className="text-xs text-muted-foreground">Rateio pendente</p>}</td><td className="p-2">{d.nfseOperation?nfseState(d.nfseOperation.state):d.operation?d.operation.state==="authorized"?"Autorizada em teste":d.operation.state==="rejected"?"Rejeitada em teste":"Vinculada à emissão":d.state==="review"?"Em revisão":"Descartado"}</td><td className="whitespace-nowrap p-2">{new Date(d.created_at).toLocaleString("pt-BR")}</td><td className="p-2">{d.state==="review"&&<div className="flex flex-wrap gap-1">{d.nfseOperation?<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>setSelected(d)}>Ver NFS-e</AdminButton>:d.operation?hasPermission("fiscal.homologation.issue")&&<AdminButton size="sm" variant="secondary" onClick={()=>onGoToIssue(d.operation!.id)}>Ver emissão</AdminButton>:<>{d.model==="55"&&hasPermission("fiscal.homologation.issue")&&<AdminButton size="sm" disabled={!!busy} onClick={()=>setSelected(d)}>Preparar emissão</AdminButton>}{d.model==="NFSE"&&hasPermission("fiscal.settings.manage")&&<AdminButton size="sm" disabled={!!busy} onClick={()=>setSelected(d)}>Preparar NFS-e</AdminButton>}<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>void discard(d.id)}>{busy===d.id?"Descartando…":"Descartar"}</AdminButton></>}</div>}</td></tr>)}</tbody></table></div>}
 <p className="text-xs text-muted-foreground">Rascunhos locais ainda não vinculados não foram transmitidos. Confira novamente a OS, o perfil e os valores antes de emitir.</p>{selected&&selected.model==="NFSE"&&<PrepareLinkedNfse key={selected.id} organizationId={organizationId} draft={selected} onClose={()=>{setSelected(null);void qc.invalidateQueries({queryKey:prefix(organizationId)});}}/>}{selected&&selected.model==="55"&&<PrepareLinkedNfe key={selected.id} organizationId={organizationId} draft={selected} onClose={()=>setSelected(null)} onPrepared={id=>{setSelected(null);void qc.invalidateQueries({queryKey:prefix(organizationId)});onGoToIssue(id);}}/>}</section>;
}

function PrepareLinkedNfe({organizationId,draft,onClose,onPrepared}:{organizationId:string;draft:Draft;onClose:()=>void;onPrepared:(id:string)=>void}){
 const [series,setSeries]=useState("");const [municipality,setMunicipality]=useState("");const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const q=useQuery({queryKey:[...prefix(organizationId),"draft-issue-options",draft.id],queryFn:()=>fiscalWorkspaceCall<{ready:boolean;series:string[]}>("nfe_status",organizationId),retry:false,staleTime:0});
 async function prepare(){
  if(busy||!confirm||!/^28\d{5}$/.test(municipality)||!q.data?.ready||!q.data.series.includes(series))return;
  setBusy(true);setError("");
  try{const result=await fiscalWorkspaceCall<{id:string}>("draft_prepare_nfe",organizationId,{draftId:draft.id,series,municipality,confirm:true});if(!result.id)throw Error("Operação não confirmada.");onPrepared(result.id);}catch(e){setError(e instanceof Error?e.message:"Não foi possível preparar a operação.");}finally{setBusy(false);}
 }
 return <AdminDialog open title="Preparar NF-e da OS" description={"OS "+draft.os_number+" · Homologação sem validade fiscal"} onClose={busy?()=>{}:onClose} closable={!busy} minimizable={false} className="max-w-lg" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton><AdminButton disabled={busy||!confirm||!/^28\d{5}$/.test(municipality)||!q.data?.ready||!q.data.series.includes(series)} onClick={()=>void prepare()}>{busy?"Preparando…":"Preparar operação"}</AdminButton></div>}>
 <div className="space-y-3 text-sm"><p className="text-muted-foreground">O piloto aceita somente uma mercadoria, quantidade 1, sem serviço associado, cliente PF não contribuinte de Sergipe e pagamento à vista em dinheiro registrado na OS. O perfil do produto será recuperado do vínculo fiscal.</p>
 <p className="font-medium">Subtotal registrado: {fmt(draft.summary.modelSubtotal)}</p>
 {q.isPending?<p className="text-muted-foreground">Consultando séries…</p>:q.isError?<p role="alert" className="text-destructive">{q.error.message}</p>:!q.data.ready?<p role="alert" className="text-destructive">NF-e não está disponível em homologação.</p>:<label className="block">Série de homologação <span className="text-destructive">*</span><select className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" disabled={busy} value={series} onChange={e=>setSeries(e.target.value)}><option value="">Selecione</option>{q.data.series.map(s=><option key={s}>{s}</option>)}</select></label>}
 <label className="block">Código IBGE do município do destinatário <span className="text-destructive">*</span><input className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" inputMode="numeric" maxLength={7} disabled={busy} value={municipality} onChange={e=>setMunicipality(e.target.value.replace(/\D/g,"").slice(0,7))}/></label>
 <label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/><span>Confirmei o município e que o destinatário é não contribuinte. Autorizo somente preparar a operação de teste, sem transmitir.</span></label>
 {error&&<p role="alert" className="text-destructive">{error}</p>}
 </div></AdminDialog>;
}

const nfseState=(state:string)=>({creating:"Criando rascunho",draft:"Rascunho no Fiscontrole",create_uncertain:"Criação inconclusiva",validating:"Validando",validated:"Validada localmente",validation_rejected:"Validação rejeitada",validation_unknown:"Validação inconclusiva",issuing:"Solicitando emissão",queued:"Na fila de transmissão",processing:"Transmitindo",awaiting_confirmation:"Aguardando autorização",issue_uncertain:"Emissão inconclusiva",authorized:"Autorizada",rejected:"Rejeitada pela prefeitura",cancelled:"Cancelada"} as Record<string,string>)[state]||state;
type NfsePreview={payload:{model:string;series:string;commercial:{items:{description:string;quantity:string;unit_price:string;discount:string}[];customer:{name:string;tax_id:string;address:Record<string,string>};competence:string;service_location:string;service_selection:{nbs:string;national_code:string}}};profileLabel:string;profileVersion:number|string;fingerprint:string};
type NfseOperation={id:string;state:string;error_code:string|null;issue_enabled?:boolean;official_number?:string|null;protocol?:string|null;access_key?:string|null;rps_number?:string|null;cancel_state?:string|null;cancelOptions?:{code:string;label:string}[];diagnostic?:{retryAllowed?:boolean;detail?:{retryAllowed?:boolean};validationMessage?:string;remoteState?:string;retryUnsent?:boolean;protocolPresent?:boolean;identityMatched?:boolean}};
export function PrepareLinkedNfse({organizationId,draft,onClose}:{organizationId:string;draft:Draft;onClose:()=>void}){
 const [municipalityOverride,setMunicipality]=useState<string|null>(null);const [competenceOverride,setCompetence]=useState<string|null>(null);const [preview,setPreview]=useState<NfsePreview|null>(null);const [op,setOp]=useState<NfseOperation|null>(draft.nfseOperation??null);const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const {hasPermission}=useAuth();const [issueConfirm,setIssueConfirm]=useState(false);const pollCount=useRef(0);const autoPreviewKey=useRef("");
 const [cancelOpen,setCancelOpen]=useState(false);const [cancelText,setCancelText]=useState("");const [cancelCode,setCancelCode]=useState("");const [cancelAttest,setCancelAttest]=useState(false);
 const defaults=useQuery({queryKey:[...prefix(organizationId),"nfse-defaults",draft.id],enabled:!op,queryFn:()=>fiscalWorkspaceCall<{city:string|null;uf:string|null;competence:string|null}>("nfse_draft_defaults",organizationId,{draftId:draft.id}),retry:false,staleTime:0});
 const uf=defaults.data?.uf?.trim().toUpperCase()||"";
 const normalizeCity=(v:string)=>v.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().replace(/\s+/g," ").toLowerCase();
 const cities=useQuery({queryKey:["ibge","fiscal-cities",uf],enabled:!op&&uf==="SE"&&!!defaults.data?.city,queryFn:async()=>{
  const response=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/SE/municipios",{signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error("Consulta IBGE indisponível");
  const rows:unknown=await response.json();
  if(!Array.isArray(rows))throw Error("Consulta IBGE inválida");
  return rows as {id:number;nome:string}[];
 },retry:false,staleTime:86400000});
 const matchingCities=(cities.data??[]).filter(c=>typeof c.nome==="string"&&normalizeCity(c.nome)===normalizeCity(defaults.data?.city??"")&&/^28\d{5}$/.test(String(c.id)));
 const municipality=municipalityOverride??(matchingCities.length===1?String(matchingCities[0].id):"");
 const competence=competenceOverride??defaults.data?.competence??"";
 const defaultsLoading=!op&&(defaults.isLoading||cities.isLoading);
 const canValidate=op?.state==="draft"||(op?.state==="validation_unknown"&&(op.diagnostic?.retryAllowed===true||op.diagnostic?.detail?.retryAllowed===true));
 async function run(action:"nfse_draft_preview"|"nfse_draft_create"|"nfse_draft_validate"|"nfse_draft_check"|"nfse_draft_issue"|"nfse_draft_process"){
  if(busy)return;
  setBusy(true);setError("");
  try{
   const args={draftId:draft.id,municipality,competence,confirm:["nfse_draft_issue","nfse_draft_process"].includes(action)?issueConfirm:confirm,requestKey:preview?.fingerprint};
   if(action==="nfse_draft_preview"){setPreview(await fiscalWorkspaceCall<NfsePreview>(action,organizationId,args));setConfirm(false);}
   else{setOp(await fiscalWorkspaceCall<NfseOperation>(action,organizationId,args));setConfirm(false);setIssueConfirm(false);}
  }catch(e){setError(e instanceof Error?e.message:"Resultado inconclusivo. Feche e consulte o rascunho antes de repetir.");if(action!=="nfse_draft_preview")setPreview(null);}
  finally{setBusy(false);}
 }
 useEffect(()=>{
  if(op||preview||busy||defaultsLoading||!/^28\d{5}$/.test(municipality)||!competence)return;
  const key=municipality+"|"+competence;
  if(autoPreviewKey.current===key)return;
  const timer=window.setTimeout(()=>{autoPreviewKey.current=key;void run("nfse_draft_preview");},250);
  return ()=>window.clearTimeout(timer);
 },[op,preview,busy,defaultsLoading,municipality,competence]);
 const canFastIssue=hasPermission("fiscal.homologation.issue")&&!!preview&&!op&&preview.payload.commercial.items.length===1&&preview.payload.commercial.items[0].quantity==="1";
 const canIssue=op?.issue_enabled===true&&op.state==="validated"&&hasPermission("fiscal.homologation.issue");
 const canProcess=op?.issue_enabled===true&&op.state==="queued"&&hasPermission("fiscal.homologation.issue");
 async function fastIssue(){
   if(busy||!preview||!confirm||!canFastIssue)return;setBusy(true);setError("");
   try{
    const args={draftId:draft.id,municipality,competence,confirm:true,requestKey:preview.fingerprint};
    let next=await fiscalWorkspaceCall<NfseOperation>("nfse_draft_create",organizationId,args);setOp(next);setPreview(null);
    if(next.state==="draft"){next=await fiscalWorkspaceCall<NfseOperation>("nfse_draft_validate",organizationId,{draftId:draft.id,confirm:true});setOp(next);}
    if(next.state==="validated"&&next.issue_enabled){next=await fiscalWorkspaceCall<NfseOperation>("nfse_draft_issue",organizationId,{draftId:draft.id,confirm:true});setOp(next);}
   }catch(e){setError(e instanceof Error?e.message:"Operação interrompida. Consulte a situação antes de continuar.");setPreview(null);}
   finally{setBusy(false);setConfirm(false);setIssueConfirm(false);}
 }
 const pending=!!op&&["issuing","processing","awaiting_confirmation","issue_uncertain","queued"].includes(op.state);
 useEffect(()=>{if(!pending||busy||pollCount.current>=12)return;const timer=window.setTimeout(()=>{pollCount.current++;void run("nfse_draft_check");},10000);return ()=>window.clearTimeout(timer);},[pending,busy,op]);
 async function cancel(action:"nfse_cancel_status"|"nfse_cancel_send"|"nfse_cancel_process"){
   if(busy)return;
   setBusy(true);setError("");setCancelOpen(true);
   try{const next=await fiscalWorkspaceCall<NfseOperation>(action,organizationId,{draftId:draft.id,eventText:cancelText,reasonCode:cancelCode,attest:cancelAttest,confirm:action!=="nfse_cancel_status"&&cancelAttest});setOp(next);setCancelAttest(false);}
   catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar o cancelamento.");}finally{setBusy(false);}
 }
 async function download(kind:"authorized"|"pdf"){
   if(busy)return;setBusy(true);setError("");
   try{const f=await fiscalWorkspaceCall<{contentBase64:string;mime:string;filename:string}>("nfse_draft_download",organizationId,{draftId:draft.id,kind});
   const bytes=Uint8Array.from(atob(f.contentBase64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:f.mime}));const a=document.createElement("a");a.href=url;a.download=f.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
   catch(e){setError(e instanceof Error?e.message:"Arquivo ainda indisponível.");}finally{setBusy(false);}
 }
 return <AdminDialog open title="NFS-e em produção" description={"OS "+draft.os_number+" · Emissão fiscal"} onClose={busy?()=>{}:onClose} closable={!busy} minimizable={false} className="max-w-xl" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>{op?"Fechar":"Cancelar"}</AdminButton>{!op&&!preview&&<AdminButton disabled={busy||defaultsLoading||!/^28\d{5}$/.test(municipality)||!competence} onClick={()=>void run("nfse_draft_preview")}>Conferir rascunho</AdminButton>}{!op&&preview&&<AdminButton disabled={busy||!confirm} onClick={()=>void (canFastIssue?fastIssue():run("nfse_draft_create"))}>{canFastIssue?"Emitir NFS-e":"Salvar rascunho"}</AdminButton>}{canValidate&&<AdminButton disabled={busy||!confirm} onClick={()=>void run("nfse_draft_validate")}>{op?.state==="draft"?"Validar NFS-e":"Tentar validar novamente"}</AdminButton>}{(canIssue||canProcess)&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run(canIssue?"nfse_draft_issue":"nfse_draft_process")}>{canIssue?"Emitir NFS-e":"Processar transmissão"}</AdminButton>}{op&&["validation_unknown","validation_rejected","validated","draft","issuing","queued","processing","awaiting_confirmation","issue_uncertain","authorized","rejected","cancelled"].includes(op.state)&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("nfse_draft_check")}>Consultar situação</AdminButton>}</div>}>
 <div className="space-y-4 text-sm">
 <Section title="Resumo financeiro">
   <div className="grid grid-cols-3 gap-3 tabular-nums">
     <div><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Serviço</p><p className="mt-1 font-medium">{fmt(draft.summary.modelSubtotal)}</p></div>
     <div className="border-l border-border pl-3"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Desconto</p><p className={"mt-1 font-medium "+(draft.summary.discount>0?"text-destructive":"")}>{fmt(draft.summary.discount)}</p></div>
     <div className="border-l border-border pl-3"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Valor líquido</p><p className="mt-1 font-semibold text-emerald-700 dark:text-emerald-400">{fmt(draft.summary.final)}</p></div>
   </div>
 </Section>
 {!op&&<Section title="Dados da prestação">
   <div className="grid gap-3 sm:grid-cols-2">
     <FInput id="nfse-municipality" label="Município IBGE do tomador" required inputMode="numeric" maxLength={7} value={municipality} disabled={busy} onChange={(e:{target:{value:string}})=>{setMunicipality(e.target.value.replace(/\D/g,"").slice(0,7));setPreview(null);setConfirm(false);setError("");}} placeholder="Código de 7 dígitos" hint={defaultsLoading?"Buscando município cadastrado…":defaults.data?.city?[defaults.data.city,uf].filter(Boolean).join(" · "):"Confira o código IBGE do endereço."}/>
     <FInput id="nfse-competence" label="Competência do serviço" required type="date" value={competence} disabled={busy} onChange={(e:{target:{value:string}})=>{setCompetence(e.target.value);setPreview(null);setConfirm(false);setError("");}} hint="Data sugerida pela conclusão da OS."/>
   </div>
 </Section>}
 {!op&&preview&&<Section title="Conferência fiscal" contentClassName="space-y-2"><p className="font-medium">Perfil: {preview.profileLabel} · versão {preview.profileVersion} · Série {preview.payload.series}</p><p>Tomador: {preview.payload.commercial.customer.name}</p><p className="text-xs text-muted-foreground">CPF/CNPJ: {preview.payload.commercial.customer.tax_id}</p><p className="text-xs text-muted-foreground">{[preview.payload.commercial.customer.address.street,preview.payload.commercial.customer.address.number,preview.payload.commercial.customer.address.complement,preview.payload.commercial.customer.address.district,preview.payload.commercial.customer.address.uf,preview.payload.commercial.customer.address.postal_code].filter(Boolean).join(", ")}</p><p>Serviços: {preview.payload.commercial.items.map(i=>i.description).join("; ")}</p><p>Competência: {preview.payload.commercial.competence} · Local: {preview.payload.commercial.service_location}</p><p>Município IBGE: {preview.payload.commercial.customer.address.municipality}</p><label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/><span>Conferi o tomador, município, competência, valores e perfil, e confirmei que a OS ainda não foi faturada. {canFastIssue?"Autorizo a emissão definitiva em produção.":"Autorizo somente a criação do rascunho."}</span></label></Section>}
 {op&&<Section title="Situação da NFS-e" contentClassName="space-y-2"><p className="font-medium">{nfseState(op.state)}</p>{op.error_code&&<p className="text-destructive">{op.error_code==="VALIDATION_RESPONSE_UNRECOGNIZED"?"O retorno da validação ainda não foi confirmado. Consulte a situação do mesmo rascunho.":op.error_code}</p>}{op.state!=="authorized"&&op.state!=="validated"&&op.diagnostic!=null&&<details><summary className="cursor-pointer text-xs text-muted-foreground">Diagnóstico técnico</summary><pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(op.diagnostic,null,2)}</pre></details>}{op.diagnostic?.validationMessage&&<p className="text-xs text-destructive">{op.diagnostic.validationMessage}</p>}{canValidate&&<label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/><span>Autorizo a validação local do mesmo rascunho, sem transmissão.</span></label>}{op.state==="validated"&&<p>{op.issue_enabled?"Validação fiscal concluída.":"Validação concluída. A transmissão deste rascunho ainda não está liberada."}</p>}{(canIssue||canProcess)&&<label className="flex items-start gap-2"><input type="checkbox" checked={issueConfirm} disabled={busy} onChange={e=>setIssueConfirm(e.target.checked)}/><span>Confirmei que o serviço foi prestado, os dados fiscais estão corretos e a OS ainda não foi faturada. Autorizo a emissão definitiva em produção de {fmt(draft.summary.final)}.</span></label>}{pending&&<p>{op.diagnostic?.identityMatched&&op.diagnostic?.remoteState==="authorized"?"O Fiscontrole informa autorização. O CRM está conferindo a identificação fiscal antes de liberar os arquivos.":op.diagnostic?.identityMatched&&op.diagnostic?.retryUnsent?"O provedor permite retomar um envio não iniciado. Confira o estado no Fiscontrole antes de continuar.":"Consultando o mesmo documento. Não crie outra nota nem repita a emissão."}</p>}{op.state==="authorized"&&<><p>Número da NFS-e: {op.official_number}</p>{op.rps_number&&<p>RPS: {op.rps_number}</p>}{op.protocol&&<p>Protocolo: {op.protocol}</p>}{op.access_key&&<div><p className="text-xs text-muted-foreground">Chave de acesso</p><p className="break-all text-xs">{op.access_key}</p></div>}{hasPermission("fiscal.documents.download")&&<div className="flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("pdf")}>Baixar PDF</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("authorized")}>Baixar XML</AdminButton></div>}{hasPermission("fiscal.homologation.events")&&hasPermission("fiscal.homologation.issue")&&<div className="space-y-2 border-t border-border pt-3">
 <AdminButton variant="secondary" disabled={busy} onClick={()=>void cancel("nfse_cancel_status")}>{op.cancel_state?"Consultar cancelamento":"Ver opções de cancelamento"}</AdminButton>
 {cancelOpen&&<div className="space-y-2">
 {op.cancel_state?<p>Cancelamento: {({sending:"Enviando solicitação",queued:"Na fila",processing:"Processando",awaiting_confirmation:"Aguardando confirmação",uncertain:"Resultado inconclusivo",rejected:"Rejeitado",authorized:"Autorizado"} as Record<string,string>)[op.cancel_state]||op.cancel_state}</p>:op.cancelOptions?.length?<><label className="block">Motivo informado pelo provedor<select className="mt-1 w-full rounded-md border border-border bg-background p-2" value={cancelCode} onChange={e=>{setCancelCode(e.target.value);setCancelAttest(false);}}><option value="">Selecione</option>{op.cancelOptions.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select></label><label className="block">Justificativa<textarea className="mt-1 w-full rounded-md border border-border bg-background p-2" maxLength={255} value={cancelText} onChange={e=>{setCancelText(e.target.value);setCancelAttest(false);}}/></label><label className="flex gap-2"><input type="checkbox" checked={cancelAttest} onChange={e=>setCancelAttest(e.target.checked)}/><span>Confirmo que a operação não foi concluída e autorizo solicitar o cancelamento fiscal.</span></label><AdminButton disabled={busy||!cancelAttest||!cancelCode||cancelText.trim().length<15} onClick={()=>void cancel("nfse_cancel_send")}>Solicitar cancelamento</AdminButton></>:<p className="text-xs text-muted-foreground">A API não retornou motivos de cancelamento reconhecidos para esta nota. Consulte o Fiscontrole antes de cancelar.</p>}
 {op.cancel_state==="queued"&&<><label className="flex gap-2"><input type="checkbox" checked={cancelAttest} onChange={e=>setCancelAttest(e.target.checked)}/>Confirmo o envio do evento já registrado.</label><AdminButton disabled={busy||!cancelAttest} onClick={()=>void cancel("nfse_cancel_process")}>Enviar cancelamento</AdminButton></>}
 </div>}</div>}</>}{["creating","create_uncertain","validating","validation_unknown","validation_rejected"].includes(op.state)&&<p className="text-muted-foreground">Não crie outra nota para esta OS. Confira o registro existente no Fiscontrole.</p>}</Section>}
 {!op&&<p className="text-xs text-muted-foreground">Confira os dados antes de confirmar a emissão fiscal.</p>}
 {busy&&<p role="status" className="text-xs text-muted-foreground">Consultando Fiscontrole…</p>}{error&&<p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{error}</p>}
 </div></AdminDialog>;
}
