import {useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {LoaderCircle,RefreshCw} from "lucide-react";
import {AdminDialog,AdminButton,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {NfeEventPanel} from "./NfeEventPanel";
type Context={operationId:string;model:"55"|"NFSE";state:string;number:string;cancelState:string|null};
type ServiceStatus={state:string;cancel_state?:string|null;cancelOptions?:{code:string;label:string;restriction?:string;municipal?:boolean;requiresOperationNotCompleted?:boolean}[]};
const activeCancellationStates=["sending","queued","processing","awaiting_confirmation","uncertain"];
const states:Record<string,string>={sending:"Registrando solicitação",queued:"Aguardando transmissão",processing:"Processando",awaiting_confirmation:"Aguardando confirmação",uncertain:"Resultado inconclusivo",rejected:"Rejeitado",authorized:"Cancelamento autorizado"};
export function FiscalDocumentEventsDialog({organizationId,documentId,operationId,mode="events",modelHint,numberHint,onClose}:{organizationId:string;documentId?:string;operationId?:string;mode?:"events"|"cancel";modelHint?:"55"|"NFSE";numberHint?:string|null;onClose:()=>void}){
 const target=documentId?{documentId}:{operationId};const reference=documentId??operationId;
 const qc=useQueryClient();const {hasPermission}=useAuth();const lock=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[reason,setReason]=useState(""),[justification,setJustification]=useState(""),[confirmed,setConfirmed]=useState(false);
 const context=useQuery({queryKey:["fiscal-workspace",organizationId,"document-event-context",reference],queryFn:()=>fiscalWorkspaceCall<Context>("document_event_context",organizationId,target),retry:false,staleTime:0});
 const service=useQuery({queryKey:["fiscal-workspace",organizationId,"document-cancel-status",reference],queryFn:()=>fiscalWorkspaceCall<ServiceStatus>("document_cancel_status",organizationId,target),enabled:context.data?.model==="NFSE",retry:false,staleTime:0,refetchInterval:query=>!busy&&query.state.data?.state!=="cancelled"&&activeCancellationStates.includes(query.state.data?.cancel_state??"")?15000:false});
 async function action(name:"send"|"process"|"download"){
   if(lock.current||busy||name!=="download"&&(!confirmed||!hasPermission("fiscal.events.cancel")))return;
   lock.current=true;setBusy(true);setError("");
   try{
     if(name==="download"){
       const file=await fiscalWorkspaceCall<{contentBase64:string;filename:string}>("document_cancel_download",organizationId,target);
       const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:"application/xml"}));const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
     }else{
       const next=await fiscalWorkspaceCall<ServiceStatus>("document_cancel_"+name,organizationId,{...target,confirm:true,attest:true,municipalRequirementsConfirmed:selectedReason?.municipal===true&&confirmed,operationNotCompleted:selectedReason?.requiresOperationNotCompleted!==false&&confirmed,reasonCode:reason,eventText:justification.trim()});
       qc.setQueryData(["fiscal-workspace",organizationId,"document-cancel-status",reference],next);
     }
   }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar o resultado. Consulte o evento existente.");}
   finally{if(name!=="download"){await service.refetch();void context.refetch();void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"issued-notes"]});void qc.invalidateQueries({queryKey:["fiscal-documents",organizationId]});}setConfirmed(false);lock.current=false;setBusy(false);}
 }
 const st=service.data;const state=st?.cancel_state;const cancelled=st?.state==="cancelled"||context.data?.state==="cancelled";
 const canCancel=hasPermission("fiscal.events.cancel");
 const justificationBytes=new TextEncoder().encode(justification.trim()).length;
 const selectedReason=st?.cancelOptions?.find(x=>x.code===reason);
 const model=context.data?.model??modelHint;
 const number=context.data?.number??numberHint;
 const isService=model==="NFSE";
 const loadingReasons=context.isPending||service.isPending||service.isFetching;
 const contextVerified=context.isSuccess&&context.data.model==="NFSE";
 const canSend=contextVerified&&canCancel&&!busy&&!loadingReasons&&!service.isError&&!state&&!cancelled&&confirmed&&!!selectedReason&&justificationBytes>=15&&justificationBytes<=255;
 const showRequest=isService&&!context.isError&&!state&&!cancelled;
 const showRefresh=isService&&!cancelled&&activeCancellationStates.includes((st?state:context.data?.cancelState)??"");
 const refresh=async()=>{
   setConfirmed(false);setError("");
   const checked=await context.refetch();
   if(checked.isSuccess&&checked.data?.model==="NFSE")await service.refetch();
   void qc.invalidateQueries({queryKey:["fiscal-documents",organizationId]});
 };
 return <AdminDialog open
   title={mode==="cancel"?"Cancelar nota fiscal":"Eventos fiscais"}
   description={model?(model==="55"?"Nota de produto":"Nota de serviço")+(number?" · Nº "+number:""):"Consulta de documento emitido"}
   className="max-w-2xl" minimizable={false} onClose={busy?()=>{}:onClose} closable={!busy}
   headerActions={showRefresh&&<AdminIconButton variant="secondary" ariaLabel="Consultar situação" title="Consultar situação" disabled={busy||context.isFetching||service.isFetching} loading={context.isFetching||service.isFetching} onClick={refresh}><RefreshCw size={16} aria-hidden="true"/></AdminIconButton>}
   footer={<div className="flex flex-wrap justify-end gap-2">
     <AdminButton variant="secondary" disabled={busy} onClick={onClose}>Fechar</AdminButton>
     {isService&&state==="queued"&&!cancelled&&<AdminButton disabled={!contextVerified||!canCancel||busy||loadingReasons||service.isError||!confirmed} onClick={()=>void action("process")}>Transmitir cancelamento</AdminButton>}
     {showRequest&&<AdminButton variant="primary" disabled={!canSend} onClick={()=>void action("send")}>Solicitar</AdminButton>}
   </div>}>
   {context.isError?<p role="alert" className="text-sm text-muted-foreground">Não foi possível confirmar o vínculo com uma emissão autorizada deste CRM ou a permissão para eventos. Notas somente recebidas ou importadas não podem ser canceladas por esta ação.</p>
   :model==="55"&&context.isSuccess?<NfeEventPanel organizationId={organizationId} operationId={context.data.operationId} documentId={documentId} directOperation={!documentId} initialKind={mode==="cancel"?"cancel":undefined}/>
   :isService?<div className="space-y-4 text-sm">
     {cancelled?<p className="font-medium text-emerald-700 dark:text-emerald-400">Cancelada pelo autorizador.</p>
     :state?<div className="space-y-3"><p className="font-medium">{states[state]??state}</p>{state==="queued"&&<label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy||loadingReasons||service.isError}/>Confirmo a transmissão definitiva do evento de cancelamento já registrado.</label>}</div>
     :<div className="space-y-4">
       <div><AdminFieldLabel label="Motivo" required/><AdminSelect ariaLabel="Motivo de cancelamento" value={reason} loading={loadingReasons} disabled={busy||!contextVerified||service.isError||!st?.cancelOptions?.length} options={[{value:"",label:"Selecione"},...(st?.cancelOptions??[]).map(x=>({value:x.code,label:x.label}))]} onValueChange={v=>{setReason(v);setConfirmed(false);}}/>
       {selectedReason?.restriction&&<p className="mt-1.5 text-xs text-muted-foreground">{selectedReason.restriction}</p>}
       {!loadingReasons&&!service.isError&&!st?.cancelOptions?.length&&<p className="mt-1.5 text-xs text-muted-foreground">O Fiscontrole não confirmou os motivos de cancelamento para esta nota.</p>}</div>
       <div><AdminFieldLabel label="Justificativa" required/><textarea aria-label="Justificativa" className={INPUT+" min-h-24"} maxLength={255} value={justification} disabled={busy} onChange={e=>{setJustification(e.target.value.replace(/\r?\n/g," "));setConfirmed(false);}}/><p className="mt-1 text-xs text-muted-foreground">{justificationBytes}/255 bytes · mínimo 15</p></div>
       <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy||!contextVerified||loadingReasons||service.isError||!selectedReason} onChange={e=>setConfirmed(e.target.checked)}/>{selectedReason?.municipal?"Confirmo que cumpro os requisitos municipais, inclusive os documentos exigidos, "+(selectedReason.requiresOperationNotCompleted?"que o serviço não foi prestado, ":"")+"e autorizo solicitar o cancelamento fiscal.":"Confirmo que a operação não foi realizada e autorizo solicitar o cancelamento fiscal."}</label>
     </div>}
     {service.isError&&<p role="alert" className="text-destructive">{service.error.message}</p>}
     {cancelled&&state==="authorized"&&hasPermission("fiscal.documents.download")&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void action("download")}>Baixar XML do cancelamento</AdminButton>}
     {error&&<p role="alert" className="text-destructive">{error}</p>}
     <p className="text-xs text-muted-foreground">A solicitação não cancela a nota imediatamente. Aguarde a confirmação da prefeitura. O cancelamento fiscal não altera automaticamente a OS, a venda, o estoque ou o financeiro.</p>
   </div>:<div className="flex min-h-24 items-center justify-center" role="status" aria-label="Consultando vínculo fiscal"><LoaderCircle size={22} className="animate-spin text-primary"/></div>}
 </AdminDialog>;
}
