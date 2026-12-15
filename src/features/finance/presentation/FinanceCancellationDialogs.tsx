import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatCurrency } from "@/shared/domain/formatters";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { financeServiceOrderLabel } from "../domain/finance-origin-label.mjs";

export function FinanceCancellationPasswordDialog({organizationId,onClose}:{organizationId:string;onClose:()=>void}){
 const [password,setPassword]=useState("");
 const [confirm,setConfirm]=useState("");
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState("");
 const status=useQuery({queryKey:["finance","cancellation-password-status",organizationId],queryFn:async()=>{
  const {data,error}=await (supabase as any).rpc("financial_cancellation_password_status_v1",{p_organization_id:organizationId});
  if(error)throw error;return Boolean(data?.configured);
 }});
 const save=async()=>{
  if(saving)return;
  if(password.length<6||new TextEncoder().encode(password).length>72){setError("Use uma senha de 6 a 72 bytes.");return;}
  if(password!==confirm){setError("As senhas não coincidem.");return;}
  setSaving(true);setError("");
  try{
   const {error}=await (supabase as any).rpc("set_financial_cancellation_password_v1",{p_organization_id:organizationId,p_password:password});
   if(error)throw error;
   await status.refetch();setPassword("");setConfirm("");
   notifyAdmin("Senha de cancelamento salva.","success");onClose();
  }catch(e){setError(systemErrorMessage(e));}
  finally{setSaving(false);}
 };
 return <AdminDialog open onClose={()=>{if(!saving)onClose();}} title="Senha de cancelamento" className="max-w-lg"
  preparing={status.isPending} preparingError={status.error?systemErrorMessage(status.error):null} onRetryPreparing={()=>void status.refetch()}
  footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Fechar</AdminButton><AdminButton disabled={status.isPending||status.isError} loading={saving} onClick={()=>void save()}>Salvar senha</AdminButton></div>}>
  <div className="space-y-3"><p className="text-sm text-muted-foreground">{status.data?"Senha configurada. Defina uma nova para substituir a atual.":"Defina a senha para autorizar o cancelamento das baixas desta empresa."}</p>
  <FInput label="Nova senha" type="password" autoComplete="new-password" required disabled={saving} value={password} onChange={(e:any)=>setPassword(e.target.value)}/>
  <FInput label="Confirmar senha" type="password" autoComplete="new-password" required disabled={saving} value={confirm} onChange={(e:any)=>setConfirm(e.target.value)} error={error}/></div>
 </AdminDialog>;
}

const PAGE_SIZE=20;
async function loadCancelled(organizationId:string,page:number){
 const {data,error,count}=await supabase.from("financial_settlements").select("id,financial_entry_id,entry_type,occurred_at,reversed_at,reversed_by,reversal_reason,gross_amount,payment_method_name_snapshot,financial_account_name_snapshot",{count:"exact"})
  .eq("organization_id",organizationId).eq("settlement_status","reversed").order("reversed_at",{ascending:false}).order("id",{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1);
 if(error)throw error;
 const rows=data||[];
 const entryIds=[...new Set(rows.map(r=>r.financial_entry_id))];
 const actorIds=[...new Set(rows.map(r=>r.reversed_by).filter((id):id is string=>Boolean(id)))];
 const [entries,actors,employees]=await Promise.all([
  entryIds.length?supabase.from("financial_entries").select("id,description,origin_type,origin_reference,source_details,counterpart_name_snapshot").eq("organization_id",organizationId).in("id",entryIds):Promise.resolve({data:[],error:null}),
  actorIds.length?supabase.from("profiles").select("id,full_name").in("id",actorIds):Promise.resolve({data:[],error:null}),
  actorIds.length?supabase.from("employees").select("profile_id,full_name").eq("organization_id",organizationId).in("profile_id",actorIds):Promise.resolve({data:[],error:null}),
 ]);
 if(entries.error)throw entries.error;
 const byEntry=new Map((entries.data||[]).map(e=>[e.id,e]));
 const names=new Map((actors.data||[]).map(a=>[a.id,a.full_name]));
 for(const a of employees.data||[])if(a.profile_id&&a.full_name)names.set(a.profile_id,a.full_name);
 return {total:count||0,rows:rows.map(row=>({...row,entry:byEntry.get(row.financial_entry_id),actor:row.reversed_by?names.get(row.reversed_by):null}))};
}
function date(value:string|null){return value?new Date(value).toLocaleString("pt-BR"):"—";}
export function FinanceCancelledSettlementsDialog({organizationId,onClose,onOpenEntry}:{organizationId:string;onClose:()=>void;onOpenEntry:(type:"receivable"|"payable",id:string)=>void}){
 const [page,setPage]=useState(0);
 const query=useQuery({queryKey:["finance","cancelled-settlements",organizationId,page],queryFn:()=>loadCancelled(organizationId,page),staleTime:0});
 const rows=query.data?.rows||[];
 const total=query.data?.total||0;
 return <AdminDialog open title="Baixas canceladas" onClose={onClose} className="max-w-6xl"
  preparing={query.isPending} preparingError={query.error?systemErrorMessage(query.error):null} onRetryPreparing={()=>void query.refetch()}
  footer={<div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{total} registros · Página {page+1} de {Math.max(1,Math.ceil(total/PAGE_SIZE))}</span><div className="flex gap-2"><AdminButton variant="secondary" disabled={page===0||query.isFetching} onClick={()=>setPage(p=>p-1)}>Anterior</AdminButton><AdminButton variant="secondary" disabled={(page+1)*PAGE_SIZE>=total||query.isFetching} onClick={()=>setPage(p=>p+1)}>Próxima</AdminButton><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div></div>}>
 <FinanceTableSurface><table className="w-full min-w-[820px] text-sm"><thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr>{["Origem","Baixa original","Cancelamento","Valor","Motivo","Ações"].map(label=><th key={label} className="p-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-border">
 {rows.length===0?<tr><td colSpan={6} className="p-8 text-center text-muted-foreground">Nenhuma baixa cancelada.</td></tr>:rows.map(row=><tr key={row.id} className="align-top"><td className="p-3"><p className="font-semibold">{row.entry?.origin_type==="service_order"?financeServiceOrderLabel((row.entry.source_details as any)?.os_number):row.entry?.origin_type==="pdv_sale"?"PDV":row.entry?.origin_type==="sales_order"?"Venda":row.entry?.description||"Lançamento financeiro"}</p><p className="text-xs text-muted-foreground">{row.entry?.description} · {row.entry?.counterpart_name_snapshot}</p></td><td className="p-3">{date(row.occurred_at)}<p className="text-xs text-muted-foreground">{row.payment_method_name_snapshot} · {row.financial_account_name_snapshot}</p></td><td className="p-3"><span className="rounded-full bg-red-100 px-2 py-1 text-xs font-bold text-red-700">Cancelada</span><p className="mt-2 text-xs">{date(row.reversed_at)}</p><p className="text-xs font-semibold">{row.actor||"Responsável não identificado"}</p></td><td className="p-3 font-bold tabular-nums">{formatCurrency(row.gross_amount)}</td><td className="max-w-64 break-words p-3 text-xs">{row.reversal_reason||"—"}</td><td className="p-3"><AdminButton variant="secondary" size="sm" onClick={()=>onOpenEntry(row.entry_type as "receivable"|"payable",row.financial_entry_id)}>Extrato</AdminButton></td></tr>)}
 </tbody></table></FinanceTableSurface>
 </AdminDialog>;
}
