import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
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
  if(duplicate){onChange(duplicate);setCreating(false);return;}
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
  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
   <FSelect label={correction?"Motivo da correção":"Motivo do cancelamento"} required value={value} error={error} disabled={disabled||creating||saving} loading={reasons.isPending} options={[{value:"",label:"Selecione o motivo..."},...options.map(reason=>({value:reason,label:reason}))]} onChange={(event:any)=>onChange(event.target.value)}/>
   <AdminIconButton variant="tertiary" ariaLabel="Adicionar motivo" title="Adicionar motivo" className="!size-10" disabled={disabled||saving||creating||!activeOrganizationId} onClick={()=>{setCreating(true);setDraft("");}}><Plus size={17}/></AdminIconButton>
  </div>
  {!correction && value && <p role="status" className="text-xs text-muted-foreground">{isFinanceReversalReason(value) ? "Estorno: registra a reversão do pagamento no financeiro e encerra a cobrança, sem gerar dívida. O histórico será preservado." : "Cancelamento por erro: o lançamento inteiro será cancelado, sem gerar dívida. O histórico será preservado."}</p>}
  {reasons.isError&&<p className="text-xs text-destructive">Não foi possível consultar os motivos cadastrados. <button type="button" className="underline" onClick={()=>void reasons.refetch()}>Tentar novamente</button></p>}
  {creating&&<div className="space-y-2 border-t border-border pt-3">
   <FInput label="Novo motivo" required value={draft} disabled={disabled||saving} maxLength={200} onChange={(event:any)=>setDraft(event.target.value)}/>
   <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={saving} onClick={()=>{setCreating(false);setDraft("");}}>Voltar</AdminButton><AdminButton disabled={disabled||draft.trim().length<3||saving} loading={saving} onClick={()=>void create()}>Salvar motivo</AdminButton></div>
  </div>}
 </div>;
}
