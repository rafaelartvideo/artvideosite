import {useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {LoaderCircle} from "lucide-react";
import {AdminDialog,AdminButton,Section} from "@/shared/ui/admin/AdminLayout";
import {AdminFieldLabel,AdminSelect,INPUT} from "@/shared/ui/admin/AdminFormControls";
import {useAuth} from "@/lib/auth";
import {fiscalWorkspaceCall} from "../infrastructure/fiscal-workspace.repository";
import {NfeEventPanel} from "./NfeEventPanel";
type Context={operationId:string;model:"55"|"NFSE";state:string;number:string;cancelState:string|null};
type ServiceStatus={state:string;cancel_state?:string|null;cancelOptions?:{code:string;label:string;restriction?:string}[]};
const states:Record<string,string>={sending:"Registrando solicitação",queued:"Aguardando transmissão",processing:"Processando",awaiting_confirmation:"Aguardando confirmação",uncertain:"Resultado inconclusivo",rejected:"Rejeitado",authorized:"Cancelamento autorizado"};
export function FiscalDocumentEventsDialog({organizationId,documentId,operationId,mode="events",onClose}:{organizationId:string;documentId?:string;operationId?:string;mode?:"events"|"cancel";onClose:()=>void}){
 const target=documentId?{documentId}:{operationId};const reference=documentId??operationId;
 const qc=useQueryClient();const {hasPermission}=useAuth();const lock=useRef(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[reason,setReason]=useState(""),[justification,setJustification]=useState(""),[confirmed,setConfirmed]=useState(false);
 const context=useQuery({queryKey:["fiscal-workspace",organizationId,"document-event-context",reference],queryFn:()=>fiscalWorkspaceCall<Context>("document_event_context",organizationId,target),retry:false,staleTime:0});
 const service=useQuery({queryKey:["fiscal-workspace",organizationId,"document-cancel-status",reference],queryFn:()=>fiscalWorkspaceCall<ServiceStatus>("document_cancel_status",organizationId,target),enabled:context.data?.model==="NFSE",retry:false,staleTime:0,refetchInterval:query=>!busy&&query.state.data?.state!=="cancelled"&&["sending","queued","processing","awaiting_confirmation","uncertain"].includes(query.state.data?.cancel_state??"")?15000:false});
 async function action(name:"send"|"process"|"download"){
   if(lock.current||busy||name!=="download"&&(!confirmed||!hasPermission("fiscal.events.cancel")))return;
   lock.current=true;setBusy(true);setError("");
   try{
     if(name==="download"){
       const file=await fiscalWorkspaceCall<{contentBase64:string;filename:string}>("document_cancel_download",organizationId,target);
       const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0))],{type:"application/xml"}));const a=document.createElement("a");a.href=url;a.download=file.filename;a.click();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
     }else{
       const next=await fiscalWorkspaceCall<ServiceStatus>("document_cancel_"+name,organizationId,{...target,confirm:true,attest:true,reasonCode:reason,eventText:justification.trim()});
       qc.setQueryData(["fiscal-workspace",organizationId,"document-cancel-status",reference],next);
     }
   }catch(e){setError(e instanceof Error?e.message:"Não foi possível confirmar o resultado. Consulte o evento existente.");}
   finally{if(name!=="download"){await service.refetch();void context.refetch();void qc.invalidateQueries({queryKey:["fiscal-workspace",organizationId,"issued-notes"]});void qc.invalidateQueries({queryKey:["fiscal-documents",organizationId]});}setConfirmed(false);lock.current=false;setBusy(false);}
 }
 const st=service.data;const state=st?.cancel_state;const cancelled=st?.state==="cancelled"||context.data?.state==="cancelled";
 const canCancel=hasPermission("fiscal.events.cancel");
 const justificationBytes=new TextEncoder().encode(justification.trim()).length;
 const selectedReason=st?.cancelOptions?.find(x=>x.code===reason);
 const canSend=canCancel&&!busy&&!service.isFetching&&!service.isError&&!state&&!cancelled&&confirmed&&!!st?.cancelOptions?.some(x=>x.code===reason)&&justificationBytes>=15&&justificationBytes<=255;
 return <AdminDialog open title={mode==="cancel"?"Cancelar nota fiscal":"Eventos fiscais"} description={context.data?(context.data.model==="55"?"Nota de produto":"Nota de serviço")+" · Nº "+context.data.number:"Consulta de documento emitido"} className="max-w-2xl" minimizable={false} onClose={busy?()=>{}:onClose} closable={!busy} footer={<div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Fechar</AdminButton>{context.data?.model==="NFSE"&&state==="queued"&&!cancelled&&<AdminButton variant="danger" disabled={!canCancel||busy||service.isFetching||service.isError||!confirmed} onClick={()=>void action("process")}>Transmitir cancelamento</AdminButton>}{context.data?.model==="NFSE"&&!state&&!cancelled&&!!st?.cancelOptions?.length&&<AdminButton variant="danger" disabled={!canSend} onClick={()=>void action("send")}>Solicitar cancelamento</AdminButton>}</div>}>
 {context.isPending?<div className="flex min-h-40 items-center justify-center" role="status" aria-label="Consultando vínculo fiscal"><LoaderCircle size={22} className="animate-spin text-primary"/></div>:context.isError?<p className="py-6 text-center text-sm text-muted-foreground">Não foi possível confirmar o vínculo com uma emissão autorizada deste CRM ou a permissão para eventos. Notas somente recebidas ou importadas não podem ser canceladas por esta ação.</p>:context.data.model==="55"?<NfeEventPanel organizationId={organizationId} operationId={context.data.operationId} documentId={documentId} directOperation={!documentId} initialKind={mode==="cancel"?"cancel":undefined}/>:<div className="space-y-3 text-sm">
 <Section title="Cancelamento da nota de serviço">
 {service.isPending?<div className="flex justify-center py-8" role="status" aria-label="Consultando cancelamento"><LoaderCircle size={20} className="animate-spin text-primary"/></div>:service.isError?<p role="alert" className="text-destructive">{service.error.message}</p>:cancelled?<p className="font-medium text-emerald-700 dark:text-emerald-400">Cancelada pelo autorizador.</p>:state?<><p className="font-medium">{states[state]??state}</p>{state==="queued"&&<label className="mt-3 flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={busy}/>Confirmo a transmissão definitiva do evento de cancelamento já registrado.</label>}</>:st?.cancelOptions?.length?<div className="space-y-3"><AdminFieldLabel label="Motivo" required/><AdminSelect ariaLabel="Motivo de cancelamento" value={reason} loading={service.isFetching} disabled={busy} options={[{value:"",label:"Selecione"},...st.cancelOptions.map(x=>({value:x.code,label:x.label}))]} onValueChange={v=>{setReason(v);setConfirmed(false);}}/>{selectedReason?.restriction&&<p className="text-xs text-muted-foreground">{selectedReason.restriction}</p>}<AdminFieldLabel label="Justificativa" required/><textarea className={INPUT+" min-h-24"} maxLength={255} value={justification} disabled={busy} onChange={e=>{setJustification(e.target.value.replace(/\r?\n/g," "));setConfirmed(false);}}/><p className="text-xs text-muted-foreground">{justificationBytes}/255 bytes · mínimo 15</p><label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo que a operação não foi realizada e autorizo solicitar o cancelamento fiscal.</label></div>:<p className="text-muted-foreground">O Fiscontrole não confirmou os motivos de cancelamento para esta nota. O envio permanece bloqueado até a confirmação do provedor.</p>}
 <div className="mt-3 flex flex-wrap gap-2"><AdminButton variant="secondary" size="sm" disabled={busy||service.isFetching} loading={service.isFetching} onClick={()=>{setConfirmed(false);void service.refetch();}}>Consultar situação</AdminButton>{cancelled&&state==="authorized"&&hasPermission("fiscal.documents.download")&&<AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>void action("download")}>Baixar XML do cancelamento</AdminButton>}</div>
 </Section>{error&&<p role="alert" className="text-destructive">{error}</p>}<p className="text-xs text-muted-foreground">A solicitação não cancela a nota imediatamente. Aguarde a confirmação da prefeitura. O cancelamento fiscal não altera automaticamente a OS, a venda, o estoque ou o financeiro.</p>
 </div>}
 </AdminDialog>;
}
