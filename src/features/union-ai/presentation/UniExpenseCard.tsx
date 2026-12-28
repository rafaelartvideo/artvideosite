import { useRef, useState } from "react";
import { Link } from "react-router";
import { Check, Paperclip, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { uploadFinancialAttachment } from "@/features/finance/infrastructure/finance-documents.repository";
import type { UniAction } from "./UniMessage";

// Prévia da despesa. Nada é gravado antes do botão de confirmação; a resposta do servidor define o estado.
export function UniExpenseCard({action,organizationId,busy,onDecide}:{action:UniAction;organizationId:string;busy:boolean;onDecide:(action:UniAction,confirm:boolean,allowDuplicate?:boolean)=>Promise<void>}){
 const picker=useRef<HTMLInputElement>(null);
 const [receipt,setReceipt]=useState<{busy:boolean;message:string;failed:boolean}>({busy:false,message:"",failed:false});
 const lines:{label:string;value:string}[]=Array.isArray(action.payload?.preview)?action.payload.preview:[];
 const pending=action.status==="pending";
 const expires=action.expires_at?new Date(action.expires_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}):"";
 const attach=async(file:File|undefined)=>{
  if(!file||!action.entryId||receipt.busy)return;
  setReceipt({busy:true,message:"Enviando comprovante…",failed:false});
  try{await uploadFinancialAttachment(organizationId,action.entryId,file,"receipt");setReceipt({busy:false,message:"Comprovante anexado ao lançamento.",failed:false});}
  catch(e){setReceipt({busy:false,message:e instanceof Error?e.message:"Não foi possível anexar o comprovante.",failed:true});}
 };
 return <div className="mt-3 space-y-2 rounded-lg border border-border bg-card p-3 text-xs">
  <p className="font-semibold">{action.summary}</p>
  <dl className="divide-y divide-border">{lines.map(line=><div key={line.label} className="flex items-start justify-between gap-3 py-1"><dt className="text-muted-foreground">{line.label}</dt><dd className="min-w-0 break-words text-right font-medium">{line.value}</dd></div>)}</dl>
  {action.message&&<p role="status" className={action.duplicate||action.status==="failed"?"text-destructive":"text-muted-foreground"}>{action.message}</p>}
  {pending&&<>
   <p className="text-muted-foreground">Nada foi gravado ainda.{expires?` Confirme até ${expires}.`:""} Para corrigir, diga o que mudar.</p>
   <div className="flex flex-wrap justify-end gap-2">
    <AdminButton variant="secondary" size="sm" disabled={busy} onClick={()=>onDecide(action,false)}><X size={14}/> Descartar</AdminButton>
    <AdminButton size="sm" disabled={busy} onClick={()=>onDecide(action,true,action.duplicate===true)}><Check size={14}/> {action.duplicate?"Lançar mesmo assim":"Confirmar e lançar"}</AdminButton>
   </div>
  </>}
  {!pending&&!action.message&&<p role="status" className="text-muted-foreground">{action.status==="cancelled"?"Descartada. Nada foi gravado.":action.status}</p>}
  {action.entryId&&<div className="flex flex-wrap items-center justify-end gap-2">
   <Link className="underline" to={adminPath("finance","payables",action.entryId)}>{action.status==="executed"?"Abrir lançamento":"Ver o lançamento existente"}</Link>
   {action.status==="executed"&&<>
    <input ref={picker} hidden type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void attach(file);}}/>
    <AdminButton variant="secondary" size="sm" disabled={receipt.busy} onClick={()=>picker.current?.click()}><Paperclip size={14}/> Anexar comprovante</AdminButton>
   </>}
  </div>}
  {receipt.message&&<p role="status" className={receipt.failed?"text-destructive":"text-muted-foreground"}>{receipt.message}</p>}
 </div>;
}
