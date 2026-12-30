import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Check, CircleAlert, Clock, ExternalLink, Eye, Paperclip, RefreshCw, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { listFinancialAttachments, uploadFinancialAttachment } from "@/features/finance/infrastructure/finance-documents.repository";
import { FinanceEvidenceViewer } from "@/features/finance/presentation/FinanceOrderEvidenceGallery";
import type { FinancialAttachment } from "@/features/finance/domain/finance.types";
import { ACTION_STATE_LABELS, actionState } from "../domain/uni-chat-view.mjs";
import type { UniAction } from "./UniMessage";

type Line={label:string;value:string};
const BADGES:Record<string,string>={pending:"admin-semantic-warning",executed:"admin-semantic-success",failed:"admin-semantic-error"};
const INACTIVE:Record<string,string>={
 superseded:"Há uma prévia mais nova nesta conversa. Esta não foi lançada.",
 cancelled:"Descartada. Nada foi lançado.",
 expired:"O prazo para confirmar terminou e nada foi lançado. Peça uma nova prévia.",
};

// Prévia da despesa. Nada é gravado antes do botão de confirmação; a resposta do servidor define o estado.
export function UniExpenseCard({action,organizationId,busy,onDecide}:{action:UniAction;organizationId:string;busy:boolean;onDecide:(action:UniAction,confirm:boolean,allowDuplicate?:boolean)=>Promise<void>}){
 const picker=useRef<HTMLInputElement>(null),failedFile=useRef<File|null>(null);
 const [receipt,setReceipt]=useState<{busy:boolean;message:string;failed:boolean;sent:boolean}>({busy:false,message:"",failed:false,sent:false});
 const [viewing,setViewing]=useState<FinancialAttachment|null>(null);
 const [now,setNow]=useState(()=>Date.now());
 const state=actionState(action,now) as keyof typeof ACTION_STATE_LABELS;
 // O cartão vence sozinho na tela, sem precisar de outra mensagem.
 useEffect(()=>{
  if(state!=="pending"||!action.expires_at)return;
  const timer=window.setTimeout(()=>setNow(Date.now()),Math.max(0,Date.parse(action.expires_at)-Date.now())+250);
  return ()=>window.clearTimeout(timer);
 },[state,action.expires_at]);
 const lines:Line[]=Array.isArray(action.payload?.preview)?action.payload.preview:[];
 const amount=lines.find(line=>line.label==="Valor")?.value;
 const warning=lines.find(line=>line.label==="Atenção")?.value;
 const details=lines.filter(line=>line.label!=="Valor"&&line.label!=="Atenção");
 const expires=action.expires_at?new Date(action.expires_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}):"";
 const attach=async(file:File|undefined|null)=>{
  if(!file||!action.entryId||receipt.busy)return;
  setReceipt(old=>({...old,busy:true,message:"Enviando comprovante…",failed:false}));
  // Repetir o envio usa o mesmo lançamento: a despesa não é criada de novo.
  try{await uploadFinancialAttachment(organizationId,action.entryId,file,"receipt");failedFile.current=null;setReceipt({busy:false,message:"Comprovante anexado ao lançamento.",failed:false,sent:true});}
  catch(e){failedFile.current=file;setReceipt(old=>({...old,busy:false,message:e instanceof Error?e.message:"Não foi possível anexar o comprovante.",failed:true}));}
 };
 const view=async()=>{
  if(!action.entryId)return;
  try{
   const list=await listFinancialAttachments(organizationId,action.entryId);
   const latest=list.find(item=>item.attachment_type==="receipt")||list[0];
   if(latest)setViewing(latest);else setReceipt(old=>({...old,message:"Este lançamento ainda não tem comprovante.",failed:false}));
  }catch{setReceipt(old=>({...old,message:"Não foi possível abrir o comprovante.",failed:true}));}
 };
 return <article aria-label={action.summary} className="mt-3 w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card text-sm">
  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
   <p className="text-xs font-semibold text-muted-foreground">{state==="executed"?"Despesa lançada":"Prévia da despesa"}</p>
   <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${BADGES[state]||"border-border bg-muted text-muted-foreground"}`}>
    {state==="executed"?<Check size={12}/>:state==="pending"?<Clock size={12}/>:<CircleAlert size={12}/>} {ACTION_STATE_LABELS[state]}
   </span>
  </header>
  <div className="space-y-3 px-4 py-3">
   {amount?<p className={`text-2xl font-bold tabular-nums ${state==="pending"||state==="executed"?"text-foreground":"text-muted-foreground line-through"}`}>{amount}</p>:<p className="font-semibold">{action.summary}</p>}
   <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">{details.map(line=><div key={line.label} className="min-w-0"><dt className="text-muted-foreground">{line.label}</dt><dd className="break-words font-medium">{line.value}</dd></div>)}</dl>
   {warning&&state==="pending"&&<p className="admin-semantic-warning rounded-md border px-3 py-2 text-xs">{warning}</p>}
   {action.message&&(state==="pending"||state==="executed"||state==="failed")&&<p role="status" className={`text-xs ${action.duplicate||state==="failed"?"text-destructive":"text-muted-foreground"}`}>{action.message}</p>}
   {INACTIVE[state]&&<p role="status" className="text-xs text-muted-foreground">{INACTIVE[state]}</p>}
   {state==="pending"&&<p className="text-xs text-muted-foreground">Nada foi gravado ainda.{expires?` Confirme até ${expires}.`:""} Para corrigir, diga ou escreva o que mudar.</p>}
  </div>
  {(state==="pending"||action.entryId)&&<footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-2.5">
   {state==="pending"&&<>
    <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>onDecide(action,false)}><X size={14}/> Descartar</AdminButton>
    <AdminButton size="sm" disabled={busy} onClick={()=>onDecide(action,true,action.duplicate===true)}><Check size={14}/> {action.duplicate?"Lançar mesmo assim":"Confirmar e lançar"}</AdminButton>
   </>}
   {action.entryId&&<Link className="mr-auto inline-flex items-center gap-1 text-xs font-semibold underline-offset-2 hover:underline" to={adminPath("finance","payables",action.entryId)}><ExternalLink size={13}/> {state==="executed"?"Abrir lançamento":"Ver o lançamento existente"}</Link>}
   {action.entryId&&state==="executed"&&<>
    <input ref={picker} hidden type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void attach(file);}}/>
    {receipt.sent&&<AdminButton variant="secondary" size="sm" onClick={()=>view()}><Eye size={14}/> Ver comprovante</AdminButton>}
    {receipt.failed&&failedFile.current&&<AdminButton variant="secondary" size="sm" disabled={receipt.busy} onClick={()=>attach(failedFile.current)}><RefreshCw size={14}/> Tentar novamente</AdminButton>}
    <AdminButton variant="secondary" size="sm" disabled={receipt.busy} onClick={()=>picker.current?.click()}><Paperclip size={14}/> Anexar comprovante</AdminButton>
   </>}
  </footer>}
  {receipt.message&&<p role="status" className={`px-4 pb-2.5 text-xs ${receipt.failed?"text-destructive":"text-muted-foreground"}`}>{receipt.message}</p>}
  {viewing&&<FinanceEvidenceViewer document={viewing} organizationId={organizationId} onClose={()=>setViewing(null)}/>}
 </article>;
}
