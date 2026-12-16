import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";

export const isFinanceReversalReason=(reason:string)=>["estorno","estorno ou devolução do pagamento"].includes(reason.trim().toLocaleLowerCase("pt-BR"));
const defaults = ["Baixa lançada em duplicidade", "Valor incorreto", "Forma de pagamento incorreta", "Conta financeira incorreta", "Pagamento não recebido", "Baixa vinculada à conta incorreta", "Erro de lançamento", "Estorno ou devolução do pagamento"];

const correctionDefaults = ["Valor incorreto", "Quantidade de parcelas incorreta", "Forma de pagamento incorreta", "Conta financeira incorreta", "Vencimento incorreto", "Recebimento informado incorretamente", "Erro de lançamento"];
export function FinanceCancellationReasonField({value,onChange,disabled=false,error,allowReversal=true,kind="cancellation"}:{value:string;onChange:(value:string)=>void;disabled?:boolean;error?:string;allowReversal?:boolean;kind?:"cancellation"|"correction"}){
 const {activeOrganizationId}=useAuth();
 const client=useQueryClient();
 const correction=kind==="correction";
 const table=correction?"financial_correction_reasons":"financial_cancellation_reasons";
 const key=["finance",correction?"correction-reasons":"cancellation-reasons",activeOrganizationId];
 const [creating,setCreating]=useState(false);
 const [draft,setDraft]=useState("");
 const [previousValue,setPreviousValue]=useState("");
 const [saving,setSaving]=useState(false);
 const reasons=useQuery({queryKey:key,enabled:Boolean(activeOrganizationId),staleTime:60_000,queryFn:async()=>{
  const {data,error}=await (supabase as any).from(table).select("reason").eq("organization_id",activeOrganizationId).order("reason");
  if(error)throw error;
  return (data||[]).map((row:{reason:string})=>row.reason) as string[];
 }});
 const options=[...new Set([...(correction?correctionDefaults:defaults),...(reasons.data||[]),...(value?[value]:[])])].filter(reason=>correction||allowReversal||!isFinanceReversalReason(reason));
 const create=async()=>{
  const name=draft.trim();
  if(!activeOrganizationId||saving||name.length<3||name.length>200)return;
  if(!correction&&!allowReversal&&isFinanceReversalReason(name)){notifyAdmin("Não existe pagamento para estornar.","warning");return;}
  const duplicate=options.find(item=>item.toLocaleLowerCase("pt-BR")===name.toLocaleLowerCase("pt-BR"));
  if(duplicate){onChange(duplicate);setCreating(false);setDraft("");return;}
  setSaving(true);
  try{
   const {error}=await (supabase as any).from(table).insert({organization_id:activeOrganizationId,reason:name});
   if(error)throw error;
   client.setQueryData<string[]>(key,current=>[...new Set([...(current||[]),name])]);
   void client.invalidateQueries({queryKey:key});
   onChange(name);setCreating(false);setDraft("");notifyAdmin("Motivo cadastrado com sucesso.","success");
  }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível cadastrar o motivo."),"error");}
  finally{setSaving(false);}
 };
 return <div className="space-y-3">
  <div className={`grid items-end gap-2 transition-[grid-template-columns] duration-200 motion-reduce:transition-none ${creating?"grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]":"grid-cols-[minmax(0,1fr)_0px_auto] gap-x-0"}`}>
   <div className="min-w-0 pr-2"><FSelect label={correction?"Motivo da correção":"Motivo do cancelamento"} required value={value} error={error} disabled={disabled||creating||saving} loading={reasons.isPending} options={[{value:"",label:"Selecione o motivo..."},...options.map(reason=>({value:reason,label:reason}))]} onChange={(event:any)=>onChange(event.target.value)}/></div>
   <div className={`min-w-0 overflow-hidden transition-opacity duration-200 motion-reduce:transition-none ${creating?"opacity-100":"opacity-0"}`} aria-hidden={!creating}>
    {creating&&<div className="relative min-w-0"><FInput label="Novo motivo" required autoFocus value={draft} disabled={disabled||saving} maxLength={200} className="pr-9" onChange={(event:any)=>setDraft(event.target.value)} onKeyDown={(event:any)=>{if(event.key==="Enter"){event.preventDefault();void create();}if(event.key==="Escape"){event.stopPropagation();if(!saving){setCreating(false);setDraft("");onChange(previousValue);}}}}/><button type="button" aria-label="Cancelar novo motivo" title="Cancelar novo motivo" disabled={saving} className="absolute bottom-0 right-0 flex size-10 items-center justify-center text-muted-foreground hover:text-foreground" onClick={()=>{setCreating(false);setDraft("");onChange(previousValue);}}><X size={15}/></button></div>}
   </div>
   <AdminIconButton variant={creating?"success":"tertiary"} ariaLabel={creating?"Salvar motivo":"Adicionar motivo"} title={creating?"Salvar motivo":"Adicionar motivo"} className="!size-10 transition-colors" loading={saving} disabled={disabled||saving||!activeOrganizationId||(creating&&draft.trim().length<3)} onClick={()=>{if(creating){void create();return;}setPreviousValue(value);onChange("");setCreating(true);setDraft("");}}>{creating?<Check size={17}/>:<Plus size={17}/>}</AdminIconButton>
  </div>
  {!correction && value && <p role="status" className="text-xs text-muted-foreground">{isFinanceReversalReason(value) ? "Estorno: registra a reversão do pagamento no financeiro e encerra a cobrança, sem gerar dívida. O histórico será preservado." : "Cancelamento por erro: o lançamento inteiro será cancelado, sem gerar dívida. O histórico será preservado."}</p>}
  {reasons.isError&&<p className="text-xs text-destructive">Não foi possível consultar os motivos cadastrados. <button type="button" className="underline" onClick={()=>void reasons.refetch()}>Tentar novamente</button></p>}
 </div>;
}
