import {useState,useRef} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {useAuth} from "@/lib/auth";
import {AdminSelect,AdminFieldLabel} from "@/shared/ui/admin/AdminFormControls";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
type Kind="cancel"|"correct";
type EventRow={id:string;kind:Kind;event_text:string;state:string;remote_sequence:number|null;official_code:string|null;protocol:string|null;created_at:string};
type EventStatus={documentState:string|null;available:Kind[];eventsRecognized:boolean;remoteEvents:{kind:Kind;sequence:number;state:string;officialCode:string|null;protocol:string|null}[];localEvents:EventRow[]};
const terminal=["authorized","rejected","discarded"];
const labels:Record<string,string>={prepared:"Preparado localmente",sending:"Enfileirando",queued:"Na fila",uncertain:"Resultado incerto",processing:"Processando",awaiting_confirmation:"Aguardando confirmação",authorized:"Autorizado em homologação",rejected:"Rejeitado",discarded:"Descartado antes do envio"};
const kindLabel=(k:Kind)=>k==="cancel"?"Cancelamento":"Carta de correção";
export function NfeEventPanel({organizationId,operationId,draftId,documentId,directOperation=false,sourceType="os",initialKind}:{organizationId:string;operationId:string;draftId?:string;documentId?:string;directOperation?:boolean;sourceType?:"os"|"sale"|"standalone";initialKind?:Kind}){
 const production=!!draftId||!!documentId||directOperation;const qc=useQueryClient();const {hasPermission}=useAuth();const lock=useRef(false);const environmentLabel=production?"produção":"homologação";
 const actionName=(action:string)=>(documentId||directOperation)?action.replace(/^nfe_/,"document_"):production?action.replace(/^nfe_/,sourceType==="standalone"?"avulsa_":"goods_"):action;
 const context=documentId?{documentId}:directOperation?{operationId}:production?(sourceType==="standalone"?{draftId}:{draftId,sourceType}):{operationId};
 const [kind,setKind]=useState<Kind|"">(initialKind??"");const [eventText,setEventText]=useState("");const [attest,setAttest]=useState(false);const [busy,setBusy]=useState(false);const [blocked,setBlocked]=useState(false);const [error,setError]=useState("");const [notice,setNotice]=useState("");
 const q=useQuery({queryKey:["fiscal-workspace",organizationId,"nfe-events",production?1:2,operationId],queryFn:()=>fiscalWorkspaceCall<EventStatus>(actionName("nfe_event_status"),organizationId,context),enabled:!!documentId||directOperation,retry:false,staleTime:0,refetchInterval:query=>production&&!busy&&query.state.data?.localEvents.some(e=>["sending","queued","uncertain","processing","awaiting_confirmation"].includes(e.state))?15000:false});
 async function refresh(){setError("");const result=await q.refetch();setBlocked(result.isError);}
 async function run(action:string,extra:Record<string,unknown>,message:string){
  if(busy||blocked||lock.current)return;lock.current=true;setBusy(true);setError("");setNotice("");setBlocked(true);
  try{await fiscalWorkspaceCall(actionName(action),organizationId,{...context,...extra});setNotice(message);setKind(initialKind??"");setEventText("");setAttest(false);}
  catch(e){setError(e instanceof Error?e.message:"Resultado não confirmado. Consulte antes de repetir.");}
  finally{const r=await q.refetch();setBlocked(r.isError);lock.current=false;setBusy(false);void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"issued-notes"]});void qc.invalidateQueries({queryKey:["fiscal-documents",organizationId]});}
 }
 async function downloadEvent(eventId:string){
   if(lock.current||busy||!hasPermission("fiscal.documents.download"))return;
   lock.current=true;setBusy(true);setError("");
   try{const file=await fiscalWorkspaceCall<{contentBase64:string;filename:string}>(actionName("nfe_event_download"),organizationId,{...context,eventId});const blob=new Blob([Uint8Array.from(atob(file.contentBase64),x=>x.charCodeAt(0))],{type:"application/xml"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
   catch(e){setError(e instanceof Error?e.message:"Não foi possível baixar o XML do evento.");}finally{lock.current=false;setBusy(false);}
 }
 const eventAllowed=(k:Kind)=>hasPermission(k==="cancel"?"fiscal.events.cancel":"fiscal.events.correct");
 const max=kind==="cancel"?255:1000;
 const open=q.data?.localEvents.some(e=>!terminal.includes(e.state));
 const canPrepare=(!initialKind||kind===initialKind)&&!busy&&!blocked&&!open&&!!kind&&eventAllowed(kind)&&q.data?.available.includes(kind)&&attest&&eventText.trim().length>=15&&eventText.trim().length<=max;
 return <section className="space-y-3 rounded-lg border border-border p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-2"><div><h5 className="font-medium">Eventos fiscais · {production?"Produção":"Homologação"}</h5><p className="text-xs text-muted-foreground">Cancelamento e CC-e. Somente a confirmação oficial do provedor encerra o evento.</p></div><AdminButton variant="secondary" size="sm" disabled={busy||q.isFetching} onClick={()=>void refresh()}>{q.isFetching?"Consultando…":"Consultar eventos"}</AdminButton></div>
 {q.isError&&<p role="alert" className="text-destructive">{q.error.message}</p>}
 {error&&<p role="alert" className="text-destructive">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {q.data&&!blocked&&<><p className="text-xs text-muted-foreground">Situação atual no provedor: {q.data.documentState||"Não confirmada"}</p>
 {!q.data.available.length&&!open&&<p className="text-sm text-muted-foreground">Nenhum evento disponível confirmado pelo provedor.</p>}
 {q.data.available.length>0&&!open&&<div className="space-y-2 rounded-md border border-border p-3"><div><AdminFieldLabel label="Tipo de evento" required/><AdminSelect ariaLabel="Tipo de evento" value={kind} loading={q.isFetching} disabled={busy} onValueChange={v=>{setKind(v as Kind|"");setAttest(false);setEventText("");}} options={[{value:"",label:"Selecione"},...q.data.available.filter(k=>eventAllowed(k)&&(!initialKind||k===initialKind)).map(k=>({value:k,label:kindLabel(k)}))]}/></div>{kind&&<><label className="block">{kind==="cancel"?"Justificativa":"Texto da correção"}<textarea className="mt-1 min-h-20 w-full rounded-md border border-border bg-background p-2" value={eventText} disabled={busy} maxLength={max} onChange={e=>setEventText(e.target.value.replace(/\r?\n/g," "))}/></label><p className="text-xs text-muted-foreground">{eventText.trim().length}/{max} caracteres · mínimo 15</p><label className="flex items-start gap-2"><input type="checkbox" checked={attest} disabled={busy} onChange={e=>setAttest(e.target.checked)}/><span>{kind==="cancel"?"Confirmo que a operação não foi realizada.":"Confirmo a revisão pelo responsável fiscal e que a correção não altera campos vedados."}</span></label><AdminButton variant={kind==="cancel"?"danger":"primary"} size="sm" disabled={!canPrepare} onClick={()=>void run("nfe_event_prepare",{kind,eventText,attest:true,confirm:true},"Evento preparado localmente. Nenhum envio realizado.")}>Preparar evento</AdminButton></>}</div>}
 {q.data.localEvents.map(e=><div key={e.id} className="space-y-2 rounded-md border border-border p-3"><div className="flex flex-wrap justify-between gap-2"><strong>{kindLabel(e.kind)}</strong><span className="text-xs text-muted-foreground">{e.state==="authorized"&&production?"Autorizado":labels[e.state]||e.state}</span></div><p className="break-words text-xs">{e.event_text}</p>{e.remote_sequence&&<p className="text-xs">Sequência {e.remote_sequence}</p>}{e.official_code&&<p className="text-xs">Código oficial: {e.official_code}{e.protocol?" · Protocolo: "+e.protocol:""}</p>}<div className="flex flex-wrap gap-2">
 {e.state==="prepared"&&eventAllowed(e.kind)&&<><AdminButton size="sm" disabled={busy} onClick={()=>{if(window.confirm("Enfileirar este evento de nota de produto em "+environmentLabel+"?"))void run("nfe_event_send",{eventId:e.id,confirm:true},"Solicitação registrada. Confira o estado do evento.");}}>Enfileirar evento</AdminButton><AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>{if(window.confirm("Descartar somente a preparação local?"))void run("nfe_event_discard",{eventId:e.id,confirm:true},"Preparação descartada.");}}>Descartar</AdminButton></>}
 {e.state==="queued"&&eventAllowed(e.kind)&&<AdminButton size="sm" disabled={busy} onClick={()=>{if(window.confirm(production?"Transmitir este evento fiscal definitivo em produção?":"Transmitir este evento em homologação, sem validade fiscal?"))void run("nfe_event_process",{eventId:e.id,confirm:true},"Processamento solicitado. Aguarde confirmação oficial.");}}>{production?"Transmitir evento":"Transmitir em homologação"}</AdminButton>}
 {e.state==="authorized"&&hasPermission("fiscal.documents.download")&&<AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void downloadEvent(e.id)}>Baixar XML do evento</AdminButton>}
 {["sending","queued","uncertain","processing","awaiting_confirmation"].includes(e.state)&&<AdminButton size="sm" variant="secondary" disabled={busy} onClick={()=>void run("nfe_event_check",{eventId:e.id},"Consulta do evento realizada.")}>Consultar confirmação</AdminButton>}
 </div></div>)}
 {!q.data.eventsRecognized&&<p className="text-xs text-muted-foreground">O formato dos eventos retornados ainda não foi reconhecido. Nenhuma transmissão será liberada.</p>}
 {!!q.data.remoteEvents.length&&<details className="text-xs text-muted-foreground"><summary>Eventos informados pelo provedor</summary>{q.data.remoteEvents.map(e=><p key={e.kind+":"+e.sequence} className="py-1">{kindLabel(e.kind)} · sequência {e.sequence} · {e.state}{e.protocol?" · "+e.protocol:""}</p>)}</details>}</>}
 {blocked&&<p className="text-xs text-muted-foreground">Atualize a consulta antes de prosseguir.</p>}
 </section>;
}
