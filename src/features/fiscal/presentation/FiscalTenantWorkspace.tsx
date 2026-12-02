import {useState,useEffect,useRef} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {FileText,FileClock,Link2,ShieldCheck} from "lucide-react";
import {AdminButton,AdminDialog,AdminCard,Section} from "@/shared/ui/admin/AdminLayout";
import {TopTableScrollbar} from "@/shared/ui/admin/TopTableScrollbar";
import {FInput} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {NfeEventPanel} from "./NfeEventPanel";
export type FiscalWorkspaceTab="dashboard"|"documents"|"issue"|"drafts"|"settings";
type Summary={captured:number;authorizedTests:number;drafts:number|null;links:number|null};
export type Draft={id:string;service_order_id?:string;os_number:string;model:"55"|"NFSE";state:"review"|"discarded";summary:{modelSubtotal:number;final:number;discount:number;mixed:boolean;discountReview:boolean};created_at:string;updated_at:string;source_updated_at:string;operation?:{id:string;state:string}|null;nfseOperation?:NfseOperation|null;goodsOperation?:GoodsOperation|null};
const fmt=(n:number)=>(n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const prefix=(org:string)=>["fiscal-workspace",org];
// Match the server's largest-remainder allocation (NF-e wins ties).
function modelAmounts(draft:Draft){
 const gross=draft.summary.modelSubtotal,discount=draft.summary.discount,total=draft.summary.final;
 if(!draft.summary.mixed)return {discount,total};
 const overall=total+discount;
 if(!Number.isSafeInteger(overall)||overall<=0||gross<=0||gross>=overall)return {discount:0,total:gross};
 const numerator=BigInt(gross)*BigInt(discount),denominator=BigInt(overall);
 const remainder=numerator%denominator;
 const twice=remainder*BigInt(2);
 const allocated=Number(numerator/denominator)+(twice>denominator||twice===denominator&&draft.model==="55"?1:0);
 return {discount:allocated,total:gross-allocated};
}
export function FiscalTenantDashboard({organizationId}:{organizationId:string}){
 const q=useQuery({queryKey:[...prefix(organizationId),"summary"],queryFn:()=>fiscalWorkspaceCall<Summary>("workspace_summary",organizationId),retry:false,staleTime:30000});
 return <section className="space-y-3"><div><h2 className="text-sm font-semibold">Visão geral</h2><p className="text-xs text-muted-foreground">Indicadores da empresa vinculada. A captura não garante a totalidade das emissões.</p></div>
 {q.isPending?<p className="text-sm text-muted-foreground">Carregando indicadores…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Documentos capturados",value:q.data.captured,Icon:FileText},{label:"NF-e autorizadas em teste",value:q.data.authorizedTests,Icon:ShieldCheck},{label:"Rascunhos em revisão",value:q.data.drafts,Icon:FileClock},{label:"Vínculos fiscais",value:q.data.links,Icon:Link2}].filter(c=>c.value!==null).map(({label,value,Icon})=><div key={label} className="rounded-lg border border-border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><Icon size={16}/>{label}</div><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>)}</div>}
 <div className="rounded-lg border border-border bg-card p-4"><h3 className="text-sm font-semibold">Ambiente de emissão</h3><p className="mt-1 text-sm text-muted-foreground">NF-e e NFS-e em produção, condicionadas à preparação fiscal e aos requisitos da operação. NFC-e depende de credenciamento.</p></div></section>;
}
export function FiscalTenantDrafts({organizationId,onGoToIssue}:{organizationId:string;onGoToIssue:(id:string)=>void}){
 const {hasPermission}=useAuth();
 const [selected,setSelected]=useState<Draft|null>(null);
 const qc=useQueryClient();const [busy,setBusy]=useState<string|null>(null);const [error,setError]=useState("");const [showDiscarded,setShowDiscarded]=useState(false);const [showFinalized,setShowFinalized]=useState(false);
 const q=useQuery({queryKey:[...prefix(organizationId),"drafts"],queryFn:()=>fiscalWorkspaceCall<Draft[]>("draft_list",organizationId),retry:false,staleTime:0,refetchInterval:30000,refetchOnWindowFocus:true});
 async function discard(id:string){
  if(busy||!window.confirm("Descartar definitivamente esta preparação local? O rascunho remoto continuará no Fiscontrole; nenhuma nota será cancelada. Não descarte se houve transmissão fora do CRM."))return;
  setBusy(id);setError("");
  try{await fiscalWorkspaceCall("draft_discard",organizationId,{draftId:id,confirm:true});await qc.invalidateQueries({queryKey:prefix(organizationId)});}catch(e){setError(e instanceof Error?e.message:"Não foi possível descartar.");}finally{setBusy(null);}
 }
 const rows=(q.data||[]).filter(d=>(showDiscarded||d.state==="review")&&(showFinalized||!["authorized","cancelled"].includes(d.goodsOperation?.state??d.nfseOperation?.state??"")));
 return <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold">Rascunhos de ordens de serviço</h2><p className="text-xs text-muted-foreground">Acompanhe documentos vinculados às ordens de serviço.</p></div></div>
 <div className="flex flex-wrap gap-4"><label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={showDiscarded} onChange={e=>setShowDiscarded(e.target.checked)}/> Mostrar descartados</label><label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={showFinalized} onChange={e=>setShowFinalized(e.target.checked)}/> Mostrar autorizadas e canceladas</label></div>
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 {q.isPending?<p className="text-sm text-muted-foreground">Consultando rascunhos…</p>:q.isError?<p role="alert" className="text-sm text-destructive">{q.error.message}</p>:rows.length===0?<p className="py-6 text-center text-sm text-muted-foreground">Nenhum rascunho. Abra uma OS concluída e utilize Fiscal para preparar uma nota.</p>:<AdminCard square><div className="overflow-x-auto"><TopTableScrollbar/><table className="w-full border-collapse text-left text-xs"><thead className="border-b border-border bg-muted/45 text-xs text-muted-foreground"><tr><th className="px-4 py-3">OS</th><th className="px-4 py-3">Modelo</th><th className="px-4 py-3">Valor líquido</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3">Preparado em</th><th className="px-4 py-3">Ações</th></tr></thead><tbody className="divide-y divide-border">{rows.map(d=><tr key={d.id} className="hover:bg-muted/45"><td className="px-4 py-3 font-semibold">{d.service_order_id&&hasPermission("orders.view")&&hasPermission("orders.details.view")?<a href={"/admin/orders/"+encodeURIComponent(d.service_order_id)+"?org="+encodeURIComponent(organizationId)} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{d.os_number}</a>:d.os_number}</td><td className="px-4 py-3">{d.model==="55"?"NF-e":"NFS-e"}</td><td className="px-4 py-3">{fmt(modelAmounts(d).total)}{d.summary.discountReview&&<p className="text-xs text-muted-foreground">Desconto: {fmt(modelAmounts(d).discount)}</p>}</td><td className="px-4 py-3">{d.state==="discarded"?"Descartado":d.goodsOperation?nfseState(d.goodsOperation.state):d.nfseOperation?nfseState(d.nfseOperation.state):d.operation?d.operation.state==="authorized"?"Autorizada em teste":d.operation.state==="rejected"?"Rejeitada em teste":"Vinculada à emissão":d.state==="review"?"Em revisão":"Descartado"}</td><td className="whitespace-nowrap px-4 py-3">{new Date(d.created_at).toLocaleString("pt-BR")}</td><td className="px-4 py-3">{d.state==="review"&&<div className="flex flex-wrap gap-1">{d.goodsOperation?<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>setSelected(d)}>Ver NF-e</AdminButton>:d.nfseOperation?<><AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>setSelected(d)}>Ver NFS-e</AdminButton>{["draft","validated","validation_rejected"].includes(d.nfseOperation.state)&&!d.nfseOperation.official_number&&hasPermission("fiscal.drafts.manage")&&<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>void discard(d.id)}>{busy===d.id?"Descartando…":"Descartar"}</AdminButton>}</>:d.operation?hasPermission("fiscal.homologation.issue")&&<><AdminButton size="sm" variant="secondary" onClick={()=>onGoToIssue(d.operation!.id)}>Ver teste</AdminButton><AdminButton size="sm" onClick={()=>setSelected(d)}>Emitir NF-e</AdminButton></>:<>{d.model==="55"&&hasPermission("fiscal.homologation.issue")&&<AdminButton size="sm" disabled={!!busy} onClick={()=>setSelected(d)}>Emitir NF-e</AdminButton>}{d.model==="NFSE"&&hasPermission("fiscal.settings.manage")&&<AdminButton size="sm" disabled={!!busy} onClick={()=>setSelected(d)}>Preparar NFS-e</AdminButton>}<AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={()=>void discard(d.id)}>{busy===d.id?"Descartando…":"Descartar"}</AdminButton></>}</div>}</td></tr>)}</tbody></table></div></AdminCard>}
 <p className="text-xs text-muted-foreground">Descartar bloqueia a emissão pelo CRM, preserva o histórico e não exclui o rascunho remoto. Confira novamente a OS, o perfil e os valores antes de emitir.</p>{selected&&selected.model==="NFSE"&&<PrepareLinkedNfse key={selected.id} organizationId={organizationId} draft={selected} onClose={()=>{setSelected(null);void qc.invalidateQueries({queryKey:prefix(organizationId)});}}/>}{selected&&selected.model==="55"&&<PrepareProductionNfe key={selected.id} organizationId={organizationId} draft={selected} onClose={()=>{setSelected(null);void qc.invalidateQueries({queryKey:prefix(organizationId)});}}/>}</section>;
}

export function PrepareLinkedNfe({organizationId,draft,onClose,onPrepared}:{organizationId:string;draft:Draft;onClose:()=>void;onPrepared:(id:string)=>void}){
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

type RecoveryCandidates={recognized:boolean;truncated:boolean;candidates:{id:string;state:string;series:string;createdAt:string}[]};
function ProductionDraftRecovery({organizationId,draftId,sourceType="os",model,onRecovered,disabled=false}:{organizationId:string;draftId:string;sourceType?:"os"|"sale";model:"55"|"NFSE";onRecovered:(row:any)=>void;disabled?:boolean}){
 const [result,setResult]=useState<RecoveryCandidates|null>(null);const [selected,setSelected]=useState("");const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const action=model==="NFSE"?"nfse_recovery":"goods_recovery";
 async function run(link:boolean){
  if(busy||disabled||link&&(!confirm||!selected||!result?.candidates.some(c=>c.id===selected)))return;
  setBusy(true);setError("");
  try{if(link){const row=await fiscalWorkspaceCall(action+"_link",organizationId,{draftId,sourceType,remoteId:selected,confirm:true});onRecovered(row);}
   else{setResult(await fiscalWorkspaceCall<RecoveryCandidates>(action+"_list",organizationId,{draftId,sourceType}));setSelected("");setConfirm(false);}}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar o rascunho existente.");}
  finally{setBusy(false);setConfirm(false);}
 }
 return <Section title="Recuperar rascunho existente" contentClassName="space-y-3"><p className="text-xs text-muted-foreground">Consulte os rascunhos do Fiscontrole após criação inconclusiva. O servidor confere empresa, modelo, série, dados comerciais e ausência de transmissão antes de vincular. Nenhuma nota nova será criada.</p>
 <AdminButton variant="secondary" size="sm" disabled={busy||disabled} onClick={()=>void run(false)}>{busy?"Consultando…":"Buscar rascunho existente"}</AdminButton>
 {result&&(!result.recognized?<p>O formato da listagem não foi reconhecido. Consulte o portal.</p>:<>{result.truncated&&<p className="text-xs text-muted-foreground">A listagem pode estar incompleta. Não presuma que não existe um documento.</p>}{!result.candidates.length?<p>Nenhum candidato encontrado. Não repita a criação automaticamente.</p>:<><label className="block">Rascunho encontrado<select className="mt-1 w-full rounded-md border border-border bg-background p-2" value={selected} disabled={busy||disabled} onChange={e=>{setSelected(e.target.value);setConfirm(false);}}><option value="">Selecione</option>{result.candidates.map(c=><option key={c.id} value={c.id}>{new Date(c.createdAt).toLocaleString("pt-BR")} · Série {c.series} · {c.id}</option>)}</select></label><label className="flex gap-2"><input type="checkbox" checked={confirm} disabled={!selected||busy||disabled} onChange={e=>setConfirm(e.target.checked)}/>Confirmo que quero conferir e recuperar somente este rascunho, sem transmissão.</label><AdminButton disabled={!selected||!confirm||busy||disabled} onClick={()=>void run(true)}>Conferir e vincular</AdminButton></>}</>)}
 {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}</Section>;
}
const nfseState=(state:string)=>({discarded:"Descartada localmente",creating:"Criando rascunho",draft:"Rascunho no Fiscontrole",create_uncertain:"Criação inconclusiva",validating:"Validando",validated:"Validada localmente",validation_rejected:"Validação rejeitada",validation_unknown:"Validação inconclusiva",issuing:"Solicitando emissão",queued:"Na fila de transmissão",processing:"Transmitindo",awaiting_confirmation:"Aguardando autorização",issue_uncertain:"Emissão inconclusiva",authorized:"Autorizada",rejected:"Rejeitada pela prefeitura",cancelled:"Cancelada"} as Record<string,string>)[state]||state;
type NfsePreview={payload:{model:string;series:string;commercial:{items:{description:string;quantity:string;unit_price:string;discount:string}[];customer:{name:string;tax_id:string;address:Record<string,string>};competence:string;service_location:string;service_selection:{nbs:string;national_code:string}}};profileLabel:string;profileVersion:number|string;fingerprint:string};
type NfseOperation={id:string;state:string;error_code:string|null;issue_enabled?:boolean;official_number?:string|null;protocol?:string|null;access_key?:string|null;rps_number?:string|null;cancel_state?:string|null;cancelOptions?:{code:string;label:string}[];diagnostic?:{retryAllowed?:boolean;detail?:{retryAllowed?:boolean};validationMessage?:string;remoteState?:string;retryUnsent?:boolean;protocolPresent?:boolean;identityMatched?:boolean}};
export function PrepareLinkedNfse({organizationId,draft,onClose}:{organizationId:string;draft:Draft;onClose:()=>void}){
 const [municipalityOverride,setMunicipality]=useState<string|null>(null);const [competenceOverride,setCompetence]=useState<string|null>(null);const [preview,setPreview]=useState<NfsePreview|null>(null);const [op,setOp]=useState<NfseOperation|null>(draft.nfseOperation??null);const [confirm,setConfirm]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const {hasPermission}=useAuth();const [issueConfirm,setIssueConfirm]=useState(false);const pollCount=useRef(0);const autoPreviewKey=useRef("");
 const [cancelOpen,setCancelOpen]=useState(false);const [cancelText,setCancelText]=useState("");const [cancelCode,setCancelCode]=useState("");const [cancelAttest,setCancelAttest]=useState(false);
 const [serviceProfileKey,setServiceProfileKey]=useState("");
 const [fastEmission,setFastEmission]=useState(false);
 const defaults=useQuery({queryKey:[...prefix(organizationId),"nfse-defaults",draft.id],enabled:!op,queryFn:()=>fiscalWorkspaceCall<{city:string|null;uf:string|null;competence:string|null;requiresExplicitProfile?:boolean;availableProfiles?:{id:string;version:string|number;label:string}[]}>("nfse_draft_defaults",organizationId,{draftId:draft.id}),retry:false,staleTime:0});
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
 const serviceProfiles=defaults.data?.availableProfiles??[];
 const selectedServiceProfile=serviceProfiles.find(p=>`${p.id}:${p.version}`===serviceProfileKey);
 const profileReady=!defaults.isError&&(!defaults.data?.requiresExplicitProfile||!!selectedServiceProfile);
 const serviceProfileArgs=selectedServiceProfile?{serviceProfileId:selectedServiceProfile.id,serviceProfileVersion:String(selectedServiceProfile.version)}:{};
 const canValidate=op?.state==="draft"||(op?.state==="validation_unknown"&&(op.diagnostic?.retryAllowed===true||op.diagnostic?.detail?.retryAllowed===true));
 async function run(action:"nfse_draft_preview"|"nfse_draft_create"|"nfse_draft_validate"|"nfse_draft_check"|"nfse_draft_issue"|"nfse_draft_process"){
  if(busy)return;
  setBusy(true);setError("");
  try{
   const args={draftId:draft.id,municipality,competence,...serviceProfileArgs,confirm:["nfse_draft_issue","nfse_draft_process"].includes(action)?issueConfirm:confirm,requestKey:preview?.fingerprint};
   if(action==="nfse_draft_preview"){setPreview(await fiscalWorkspaceCall<NfsePreview>(action,organizationId,args));setConfirm(false);}
   else{setOp(await fiscalWorkspaceCall<NfseOperation>(action,organizationId,args));setConfirm(false);setIssueConfirm(false);}
  }catch(e){setError(e instanceof Error?e.message:"Resultado inconclusivo. Feche e consulte o rascunho antes de repetir.");if(action!=="nfse_draft_preview")setPreview(null);}
  finally{setBusy(false);}
 }
 useEffect(()=>{
  if(op||preview||busy||defaultsLoading||!profileReady||!/^28\d{5}$/.test(municipality)||!competence)return;
  const key=municipality+"|"+competence+"|"+serviceProfileKey;
  if(autoPreviewKey.current===key)return;
  const timer=window.setTimeout(()=>{autoPreviewKey.current=key;void run("nfse_draft_preview");},250);
  return ()=>window.clearTimeout(timer);
 },[op,preview,busy,defaultsLoading,municipality,competence,profileReady,serviceProfileKey]);
 const fastAvailable=!draft.summary.mixed&&hasPermission("fiscal.homologation.issue")&&!!preview&&!op&&preview.payload.commercial.items.length===1&&preview.payload.commercial.items[0].quantity==="1";
 const canIssue=op?.issue_enabled===true&&op.state==="validated"&&hasPermission("fiscal.homologation.issue");
 const canProcess=op?.issue_enabled===true&&op.state==="queued"&&hasPermission("fiscal.homologation.issue");
 const canFastIssue=fastAvailable&&fastEmission;
 async function fastIssue(){
   if(busy||!preview||!confirm||!canFastIssue)return;setBusy(true);setError("");
   try{
    const args={draftId:draft.id,municipality,competence,...serviceProfileArgs,confirm:true,requestKey:preview.fingerprint};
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
 return <AdminDialog open title="NFS-e em produção" description={"OS "+draft.os_number+" · Emissão fiscal"} onClose={busy?()=>{}:onClose} closable={!busy} minimizable={false} className="max-w-xl" footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>{op?"Fechar":"Cancelar"}</AdminButton>{!op&&!preview&&<AdminButton disabled={busy||defaultsLoading||!profileReady||!/^28\d{5}$/.test(municipality)||!competence} onClick={()=>void run("nfse_draft_preview")}>Conferir rascunho</AdminButton>}{!op&&preview&&<AdminButton disabled={busy||!confirm} onClick={()=>void (canFastIssue?fastIssue():run("nfse_draft_create"))}>{canFastIssue?"Emitir NFS-e":"Salvar rascunho"}</AdminButton>}{canValidate&&<AdminButton disabled={busy||!confirm} onClick={()=>void run("nfse_draft_validate")}>{op?.state==="draft"?"Validar NFS-e":"Tentar validar novamente"}</AdminButton>}{(canIssue||canProcess)&&<AdminButton disabled={busy||!issueConfirm} onClick={()=>void run(canIssue?"nfse_draft_issue":"nfse_draft_process")}>{canIssue?"Emitir NFS-e":"Processar transmissão"}</AdminButton>}{op&&["validation_unknown","validation_rejected","validated","draft","issuing","queued","processing","awaiting_confirmation","issue_uncertain","authorized","rejected","cancelled"].includes(op.state)&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("nfse_draft_check")}>Consultar situação</AdminButton>}</div>}>
 <div className="space-y-4 text-sm">
 <Section title="Resumo financeiro">
   <div className="grid grid-cols-3 gap-3 tabular-nums">
     <div><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Serviço</p><p className="mt-1 font-medium">{fmt(draft.summary.modelSubtotal)}</p></div>
     <div className="border-l border-border pl-3"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Desconto</p><p className={"mt-1 font-medium "+(modelAmounts(draft).discount>0?"text-destructive":"")}>{fmt(modelAmounts(draft).discount)}</p></div>
     <div className="border-l border-border pl-3"><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Valor líquido</p><p className="mt-1 font-semibold text-emerald-700 dark:text-emerald-400">{fmt(modelAmounts(draft).total)}</p></div>
   </div>
 </Section>
 {!op&&<Section title="Dados da prestação">
   {defaults.isError&&<p role="alert" className="text-destructive">{defaults.error.message}</p>}
   {defaults.data?.requiresExplicitProfile&&<label className="block">Perfil fiscal do serviço avulso <span className="text-destructive">*</span><select className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3" value={serviceProfileKey} disabled={busy} onChange={e=>{setServiceProfileKey(e.target.value);setPreview(null);setConfirm(false);setError("");}}><option value="">Selecione o perfil aplicável</option>{serviceProfiles.map(p=><option key={`${p.id}:${p.version}`} value={`${p.id}:${p.version}`}>{p.label} · versão {p.version}</option>)}</select><p className="mt-1 text-xs text-muted-foreground">Escolha a classificação fiscal correta para todos os serviços desta NFS-e. Não é necessário cadastrar o serviço avulso.</p></label>}
   <div className="grid gap-3 sm:grid-cols-2">
     <FInput id="nfse-municipality" label="Município IBGE do tomador" required inputMode="numeric" maxLength={7} value={municipality} disabled={busy} onChange={(e:{target:{value:string}})=>{setMunicipality(e.target.value.replace(/\D/g,"").slice(0,7));setPreview(null);setConfirm(false);setError("");}} placeholder="Código de 7 dígitos" hint={defaultsLoading?"Buscando município cadastrado…":defaults.data?.city?[defaults.data.city,uf].filter(Boolean).join(" · "):"Confira o código IBGE do endereço."}/>
     <FInput id="nfse-competence" label="Competência do serviço" required type="date" value={competence} disabled={busy} onChange={(e:{target:{value:string}})=>{setCompetence(e.target.value);setPreview(null);setConfirm(false);setError("");}} hint="Data sugerida pela conclusão da OS."/>
   </div>
 </Section>}
 {!op&&preview&&<Section title="Conferência fiscal" contentClassName="space-y-2"><p className="font-medium">Perfil: {preview.profileLabel} · versão {preview.profileVersion} · Série {preview.payload.series}</p><p>Tomador: {preview.payload.commercial.customer.name}</p><p className="text-xs text-muted-foreground">CPF/CNPJ: {preview.payload.commercial.customer.tax_id}</p><p className="text-xs text-muted-foreground">{[preview.payload.commercial.customer.address.street,preview.payload.commercial.customer.address.number,preview.payload.commercial.customer.address.complement,preview.payload.commercial.customer.address.district,preview.payload.commercial.customer.address.uf,preview.payload.commercial.customer.address.postal_code].filter(Boolean).join(", ")}</p><p>Serviços: {preview.payload.commercial.items.map(i=>i.description).join("; ")}</p><p>Competência: {preview.payload.commercial.competence} · Local: {preview.payload.commercial.service_location}</p><p>Município IBGE: {preview.payload.commercial.customer.address.municipality}</p>{fastAvailable&&<label className="flex gap-2"><input type="checkbox" checked={fastEmission} disabled={busy} onChange={e=>{setFastEmission(e.target.checked);setConfirm(false);}}/>Emissão rápida (criar, validar e transmitir em produção)</label>}<label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/><span>Conferi o tomador, município, competência, valores e perfil, e confirmei que a OS ainda não foi faturada. {canFastIssue?"Autorizo a emissão definitiva em produção.":"Autorizo somente a criação do rascunho."}</span></label></Section>}
 {op&&<Section title="Situação da NFS-e" contentClassName="space-y-2"><p className="font-medium">{nfseState(op.state)}</p>{op.error_code&&<p className="text-destructive">{op.error_code==="VALIDATION_RESPONSE_UNRECOGNIZED"?"O retorno da validação ainda não foi confirmado. Consulte a situação do mesmo rascunho.":op.error_code}</p>}{op.state!=="authorized"&&op.state!=="validated"&&op.diagnostic!=null&&<details><summary className="cursor-pointer text-xs text-muted-foreground">Diagnóstico técnico</summary><pre className="max-h-52 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(op.diagnostic,null,2)}</pre></details>}{op.diagnostic?.validationMessage&&<p className="text-xs text-destructive">{op.diagnostic.validationMessage}</p>}{canValidate&&<label className="flex items-start gap-2"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/><span>Autorizo a validação local do mesmo rascunho, sem transmissão.</span></label>}{op.state==="validated"&&<p>{op.issue_enabled?"Validação fiscal concluída.":"Validação concluída. A transmissão deste rascunho ainda não está liberada."}</p>}{(canIssue||canProcess)&&<label className="flex items-start gap-2"><input type="checkbox" checked={issueConfirm} disabled={busy} onChange={e=>setIssueConfirm(e.target.checked)}/><span>Confirmei que o serviço foi prestado, os dados fiscais estão corretos e a OS ainda não foi faturada. Autorizo a emissão definitiva em produção de {fmt(modelAmounts(draft).total)}.</span></label>}{pending&&<p>{op.diagnostic?.identityMatched&&op.diagnostic?.remoteState==="authorized"?"O Fiscontrole informa autorização. O CRM está conferindo a identificação fiscal antes de liberar os arquivos.":op.diagnostic?.identityMatched&&op.diagnostic?.retryUnsent?"O provedor permite retomar um envio não iniciado. Confira o estado no Fiscontrole antes de continuar.":"Consultando o mesmo documento. Não crie outra nota nem repita a emissão."}</p>}{op.state==="authorized"&&<><p>Número da NFS-e: {op.official_number}</p>{op.rps_number&&<p>RPS: {op.rps_number}</p>}{op.protocol&&<p>Protocolo: {op.protocol}</p>}{op.access_key&&<div><p className="text-xs text-muted-foreground">Chave de acesso</p><p className="break-all text-xs">{op.access_key}</p></div>}{hasPermission("fiscal.documents.download")&&<div className="flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("pdf")}>Baixar PDF</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("authorized")}>Baixar XML</AdminButton></div>}{hasPermission("fiscal.homologation.events")&&hasPermission("fiscal.homologation.issue")&&<div className="space-y-2 border-t border-border pt-3">
 <AdminButton variant="secondary" disabled={busy} onClick={()=>void cancel("nfse_cancel_status")}>{op.cancel_state?"Consultar cancelamento":"Ver opções de cancelamento"}</AdminButton>
 {cancelOpen&&<div className="space-y-2">
 {op.cancel_state?<p>Cancelamento: {({sending:"Enviando solicitação",queued:"Na fila",processing:"Processando",awaiting_confirmation:"Aguardando confirmação",uncertain:"Resultado inconclusivo",rejected:"Rejeitado",authorized:"Autorizado"} as Record<string,string>)[op.cancel_state]||op.cancel_state}</p>:op.cancelOptions?.length?<><label className="block">Motivo informado pelo provedor<select className="mt-1 w-full rounded-md border border-border bg-background p-2" value={cancelCode} onChange={e=>{setCancelCode(e.target.value);setCancelAttest(false);}}><option value="">Selecione</option>{op.cancelOptions.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select></label><label className="block">Justificativa<textarea className="mt-1 w-full rounded-md border border-border bg-background p-2" maxLength={255} value={cancelText} onChange={e=>{setCancelText(e.target.value);setCancelAttest(false);}}/></label><label className="flex gap-2"><input type="checkbox" checked={cancelAttest} onChange={e=>setCancelAttest(e.target.checked)}/><span>Confirmo que a operação não foi concluída e autorizo solicitar o cancelamento fiscal.</span></label><AdminButton disabled={busy||!cancelAttest||!cancelCode||cancelText.trim().length<15} onClick={()=>void cancel("nfse_cancel_send")}>Solicitar cancelamento</AdminButton></>:<p className="text-xs text-muted-foreground">A API não retornou motivos de cancelamento reconhecidos para esta nota. Consulte o Fiscontrole antes de cancelar.</p>}
 {op.cancel_state==="queued"&&<><label className="flex gap-2"><input type="checkbox" checked={cancelAttest} onChange={e=>setCancelAttest(e.target.checked)}/>Confirmo o envio do evento já registrado.</label><AdminButton disabled={busy||!cancelAttest} onClick={()=>void cancel("nfse_cancel_process")}>Enviar cancelamento</AdminButton></>}
 </div>}</div>}</>}{["creating","create_uncertain","validating","validation_unknown","validation_rejected"].includes(op.state)&&<p className="text-muted-foreground">Não crie outra nota para esta OS. Confira o registro existente no Fiscontrole.</p>}</Section>}
 {op?.state==="create_uncertain"&&<ProductionDraftRecovery organizationId={organizationId} draftId={draft.id} model="NFSE" disabled={busy} onRecovered={row=>{setOp(row);setError("");setConfirm(false);setIssueConfirm(false);}}/>}
 {!op&&<p className="text-xs text-muted-foreground">Confira os dados antes de confirmar a emissão fiscal.</p>}
 {busy&&<p role="status" className="text-xs text-muted-foreground">Consultando Fiscontrole…</p>}{error&&<p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{error}</p>}
 </div></AdminDialog>;
}

type GoodsOperation={id:string;state:string;official_number?:string|null;access_key?:string|null;protocol?:string|null;error_code?:string|null;diagnostic?:{providerStatus?:number;providerCode?:string;validationMessage?:string}};
type GoodsPreview={payload:{model:string;series:string;commercial:{customer:{name:string;tax_id:string;address:Record<string,string>};items:{description:string;quantity:string;unit_price:string;discount:string;catalog_code:string}[];payment:{type:string;amount:string}}};profileLabel:string;profileVersion:string|number;fingerprint:string};
export function PrepareProductionNfe({organizationId,draft,onClose,sourceType="os"}:{organizationId:string;draft:Draft;onClose:()=>void;sourceType?:"os"|"sale"}){
 const context={draftId:draft.id,sourceType};
 const {hasPermission}=useAuth();
 const [op,setOp]=useState<GoodsOperation|null>(draft.goodsOperation??null);const [preview,setPreview]=useState<GoodsPreview|null>(null);
 const [series,setSeries]=useState("");const [municipalityOverride,setMunicipality]=useState<string|null>(null);const [confirmed,setConfirmed]=useState(false);const [issueConfirmed,setIssueConfirmed]=useState(false);const [fastEmission,setFastEmission]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState("");
 const poll=useRef(0);
 const defaults=useQuery({queryKey:[...prefix(organizationId),"goods-defaults",sourceType,draft.id],queryFn:()=>fiscalWorkspaceCall<{city:string|null;uf:string|null}>("goods_draft_defaults",organizationId,context),enabled:!op,retry:false,staleTime:0});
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
 const defaultsLoading=!op&&(defaults.isLoading||cities.isLoading);

 const status=useQuery({queryKey:[...prefix(organizationId),"goods-production",draft.id],queryFn:()=>fiscalWorkspaceCall<{operation:GoodsOperation|null;ready:boolean;series:string[]}>("goods_draft_status",organizationId,context),enabled:!op,retry:false,staleTime:0});
 useEffect(()=>{if(status.data?.operation)setOp(status.data.operation);else if(status.data?.series.length===1)setSeries(status.data.series[0]);},[status.data]);
 const pending=!!op&&["queued","processing","issuing","awaiting_confirmation","issue_uncertain"].includes(op.state);
 async function run(action:string){
  if(busy)return;setBusy(true);setError("");
  try{
    if(action==="goods_draft_preview"){setPreview(await fiscalWorkspaceCall<GoodsPreview>(action,organizationId,{...context,series,municipality}));setConfirmed(false);}
    else if(action==="goods_draft_create"&&preview&&confirmed){
     const expanded=preview.payload.commercial.items.length>1||preview.payload.commercial.items.some(i=>i.quantity!=="1");
     let row=await fiscalWorkspaceCall<GoodsOperation>(action,organizationId,{...context,series,municipality,requestKey:preview.fingerprint,confirm:true});setOp(row);setPreview(null);
     if(row.state==="draft"){row=await fiscalWorkspaceCall<GoodsOperation>("goods_draft_validate",organizationId,{...context,confirm:true});setOp(row);}
     if(row.state==="validated"&&fastEmission&&!expanded&&!draft.summary.mixed){row=await fiscalWorkspaceCall<GoodsOperation>("goods_draft_issue",organizationId,{...context,confirm:true});setOp(row);}
    }else{setOp(await fiscalWorkspaceCall<GoodsOperation>(action,organizationId,{...context,confirm:["goods_draft_issue","goods_draft_process"].includes(action)?issueConfirmed:confirmed}));}
  }catch(e){setError(e instanceof Error?e.message:"Não foi possível concluir. Consulte o documento existente antes de tentar novamente.");if(action==="goods_draft_create"){setPreview(null);void status.refetch();}}
  finally{setConfirmed(false);setIssueConfirmed(false);setBusy(false);}
 }
 useEffect(()=>{if(!pending||busy||poll.current>=12)return;const timer=window.setTimeout(()=>{poll.current++;void run("goods_draft_check");},10000);return ()=>window.clearTimeout(timer);},[pending,busy,op]);
 async function download(kind:"authorized"|"pdf"){
  if(busy)return;setBusy(true);setError("");
  try{const file=await fiscalWorkspaceCall<{contentBase64:string;mime:string;filename:string}>("goods_draft_download",organizationId,{...context,kind});const blob=new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:file.mime});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
  catch(e){setError(e instanceof Error?e.message:"Arquivo indisponível.");}finally{setBusy(false);}
 }
 const canContinue=!!op&&["draft","validation_unknown","validated","queued"].includes(op.state);
 const buttonAction=op?.state==="validated"?"goods_draft_issue":op?.state==="queued"?"goods_draft_process":"goods_draft_validate";
 return <AdminDialog open onClose={busy?()=>{}:onClose} closable={!busy} minimizable={false} title="NF-e em produção" description={(sourceType==="sale"?"Venda ":"OS ")+draft.os_number+" · Venda de mercadorias"} className="max-w-xl" footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Fechar</AdminButton>{!op&&!preview&&<AdminButton disabled={busy||defaultsLoading||!status.data?.ready||!series||!/^28\d{5}$/.test(municipality)} onClick={()=>void run("goods_draft_preview")}>Conferir nota</AdminButton>}{!op&&preview&&<AdminButton disabled={busy||!confirmed} onClick={()=>void run("goods_draft_create")}>{fastEmission&&!draft.summary.mixed&&preview.payload.commercial.items.length===1&&preview.payload.commercial.items[0].quantity==="1"?"Emitir NF-e":"Salvar e validar NF-e"}</AdminButton>}{canContinue&&<AdminButton disabled={busy||(["validated","queued"].includes(op?.state??"")?!issueConfirmed:!confirmed)} onClick={()=>void run(buttonAction)}>{op?.state==="validated"?"Emitir NF-e":op?.state==="queued"?"Processar envio":"Validar nota"}</AdminButton>}{op&&<AdminButton variant="secondary" disabled={busy} onClick={()=>void run("goods_draft_check")}>Consultar situação</AdminButton>}</div>}>
 <div className="space-y-4 text-sm">
 <Section title="Resumo financeiro"><div className="grid grid-cols-3 gap-3"><div>Produtos<p className="font-semibold">{fmt(draft.summary.modelSubtotal)}</p></div><div>Desconto<p className="text-destructive">{fmt(modelAmounts(draft).discount)}</p></div><div>Total<p className="font-semibold text-emerald-600">{fmt(modelAmounts(draft).total)}</p></div></div></Section>
 {!op&&<Section title="Dados fiscais"><div className="space-y-3">{status.isPending?<p>Consultando disponibilidade…</p>:status.isError?<p className="text-destructive">{status.error.message}</p>:!status.data.ready?<p className="text-destructive">O provedor ainda não confirmou a disponibilidade de NF-e em produção. Confira a preparação fiscal.</p>:<label className="block">Série<select className="mt-1 w-full rounded-md border border-border bg-background p-2" value={series} disabled={busy} onChange={e=>{setSeries(e.target.value);setPreview(null);setConfirmed(false);}}><option value="">Selecione</option>{status.data.series.map(s=><option key={s}>{s}</option>)}</select></label>}<FInput id="goods-ibge" label="Município IBGE do destinatário" value={municipality} inputMode="numeric" maxLength={7} disabled={busy} onChange={(e:{target:{value:string}})=>{setMunicipality(e.target.value.replace(/\D/g,"").slice(0,7));setPreview(null);setConfirmed(false);setError("");}} placeholder="Código de 7 dígitos" hint={defaultsLoading?"Buscando município cadastrado…":matchingCities.length===1?[defaults.data?.city,uf].filter(Boolean).join(" · "):"Confira o código IBGE do endereço cadastrado."}/><p className="text-xs text-muted-foreground">Venda concluída de mercadorias com perfil fiscal comum, consumidor não contribuinte em Sergipe e pagamento à vista em dinheiro. O perfil deve estar vinculado em produção.</p></div></Section>}
 {!op&&preview&&<Section title="Conferência fiscal"><p>{preview.payload.commercial.customer.name} · {preview.payload.commercial.customer.tax_id}</p><p>{Object.values(preview.payload.commercial.customer.address).join(" · ")}</p><p>Perfil: {preview.profileLabel} · v{preview.profileVersion}</p>{preview.payload.commercial.items.map((item,index)=><p key={index}>{item.description} · {item.quantity} × R$ {item.unit_price}</p>)}<>{!draft.summary.mixed&&preview.payload.commercial.items.length===1&&preview.payload.commercial.items[0].quantity==="1"&&<label className="mt-3 flex gap-2"><input type="checkbox" checked={fastEmission} disabled={busy} onChange={e=>{setFastEmission(e.target.checked);setConfirmed(false);}}/>Emissão rápida (criar, validar e transmitir em produção)</label>}</><label className="mt-3 flex gap-2"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>{!fastEmission||draft.summary.mixed||preview.payload.commercial.items.length!==1||preview.payload.commercial.items[0].quantity!=="1"?"Confirmei os itens e valores desta NF-e. Autorizo apenas criar e validar o rascunho, sem transmitir.":"Confirmei os dados fiscais, a venda real e que não há outra nota emitida. Autorizo a emissão definitiva em produção."}</label></Section>}
 {op&&<Section title="Situação"><p className="font-medium">{nfseState(op.state)}</p>{op.error_code&&<p className="text-destructive">A operação ainda não foi confirmada. Consulte a situação antes de prosseguir.</p>}{op.diagnostic?.validationMessage&&<p className="text-destructive">{op.diagnostic.validationMessage}</p>}{pending&&<p>Consultando o mesmo documento. Não repita a emissão.</p>}{canContinue&&<label className="flex gap-2"><input key={op.state} type="checkbox" checked={["validated","queued"].includes(op.state)?issueConfirmed:confirmed} disabled={busy} onChange={e=>{if(["validated","queued"].includes(op.state))setIssueConfirmed(e.target.checked);else setConfirmed(e.target.checked);}}/>Autorizo {op.state==="validated"||op.state==="queued"?"a transmissão fiscal em produção":"a validação do mesmo rascunho"}.</label>}{op.state==="authorized"&&<><p>Número: {op.official_number}</p><p>Protocolo: {op.protocol}</p><p className="break-all text-xs">Chave: {op.access_key}</p>{hasPermission("fiscal.documents.download")&&<div className="flex flex-wrap gap-2"><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("pdf")}>Baixar PDF</AdminButton><AdminButton variant="secondary" disabled={busy} onClick={()=>void download("authorized")}>Baixar XML</AdminButton></div>}</>}</Section>}
 {op?.state==="create_uncertain"&&<ProductionDraftRecovery organizationId={organizationId} draftId={draft.id} sourceType={sourceType} model="55" disabled={busy} onRecovered={row=>{setOp(row);setError("");setConfirmed(false);}}/>}
 {op&&["authorized","cancelled"].includes(op.state)&&hasPermission("fiscal.homologation.events")&&hasPermission("fiscal.homologation.issue")&&<NfeEventPanel organizationId={organizationId} operationId={op.id} draftId={draft.id} sourceType={sourceType}/>}
 {busy&&<p role="status">Consultando Fiscontrole…</p>}{error&&<p role="alert" className="text-destructive">{error}</p>}
 </div></AdminDialog>;
}
