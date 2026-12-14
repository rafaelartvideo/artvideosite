import { CrmFollowupWorkspace } from "./CrmFollowupWorkspace";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { AdminPage,Section,BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatDateTime } from "@/shared/domain/formatters";
type Activity={id:string;entity_id:string;title:string;kind:string;due_at:string|null;status:string;customer:{name:string}|null};
const options=[{value:"pending",label:"Pendentes"},{value:"overdue",label:"Atrasadas"},{value:"completed",label:"Concluídas"},{value:"cancelled",label:"Canceladas"}];
const kinds:Record<string,string>={task:"Tarefa",call:"Ligação",whatsapp:"WhatsApp",follow_up:"Acompanhamento",post_sale:"Pós-venda"};
export function CrmActivitiesWorkspace({organizationId,onClose,onOpenCustomer}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();const qc=useQueryClient();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
 const [tab,setTab]=useState<"activities"|"followup">("activities");const [filter,setFilter]=useState("pending");const [busy,setBusy]=useState("");
 const q=useProgressiveItemsQuery({queryKey:["crm-activities-workspace",organizationId,user?.id,filter,1],pageSize:30,enabled:enabled&&tab==="activities",retry:false,queryFn:async(page)=>{
  let req=supabase.from("crm_customer_activities").select("id,entity_id,title,kind,due_at,status,customer:entities!crm_customer_activities_entity_id_fkey(name)",{count:"exact"}).eq("organization_id",organizationId).eq("status",filter==="overdue"?"pending":filter);
  if(filter==="overdue")req=req.lt("due_at",new Date().toISOString());
  const {data,error,count}=await req.order("due_at",{ascending:true,nullsFirst:false}).order("id").range((page-1)*30,page*30-1);
  if(error)throw error;return {items:(data||[]) as unknown as Activity[],total:count||0};
 }});
 const change=async(a:Activity,status:"completed"|"cancelled")=>{if(!canWrite||busy||a.status!=="pending")return;setBusy(a.id);try{
  const {error}=await supabase.from("crm_customer_activities").update({status}).eq("organization_id",organizationId).eq("entity_id",a.entity_id).eq("id",a.id).eq("status","pending").select("id").single();if(error)throw error;
  void qc.invalidateQueries({queryKey:["crm-activities-workspace",organizationId]});void qc.invalidateQueries({queryKey:["crm-activities",organizationId,a.entity_id]});void qc.invalidateQueries({queryKey:["crm-journey",organizationId,a.entity_id]});void qc.invalidateQueries({queryKey:["crm-overview",organizationId]});notifyAdmin("Atividade atualizada.","success");
 }catch{notifyAdmin("Não foi possível atualizar a atividade.","error");}finally{setBusy("");}};
 if(!enabled)return null;
 return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Atividades" subtitle="Acompanhe retornos, tarefas e pós-venda dos clientes" maxW="max-w-7xl"><div className="space-y-4 p-4 sm:p-5"><div className="flex flex-wrap gap-2">{([{id:"activities",label:"Atividades"},{id:"followup",label:"Pós-venda e satisfação"}] as const).map(t=><button key={t.id} type="button" aria-pressed={tab===t.id} onClick={()=>setTab(t.id)} className={"rounded-lg border px-3 py-2 text-xs font-semibold "+(tab===t.id?"border-primary text-primary":"border-border text-muted-foreground")}>{t.label}</button>)}</div>{tab==="followup"?<CrmFollowupWorkspace organizationId={organizationId} onOpenCustomer={onOpenCustomer}/>:<Section title="Atividades comerciais" actions={<AdminSelect ariaLabel="Situação" value={filter} options={options} onValueChange={setFilter}/>}>
 <p className="mb-3 text-xs text-muted-foreground">As novas atividades são registradas na ficha do cliente. Agendamentos operacionais permanecem na Agenda.</p>
 {q.isError?<p className="text-sm text-destructive">Não foi possível consultar atividades.</p>:q.isPending?<p className="text-xs text-muted-foreground">Consultando atividades…</p>:!q.data?.items.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma atividade neste filtro.</p>:<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="atividades"><div className="overflow-x-auto"><table className="min-w-[700px] text-left"><thead><tr><th>Atividade</th><th>Cliente</th><th>Tipo</th><th>Prazo</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(a=><tr key={a.id}><td className="font-semibold">{a.title}</td><td>{a.customer?.name||"Cliente"}</td><td>{kinds[a.kind]||a.kind}</td><td>{a.due_at?formatDateTime(a.due_at,"—"):"—"}{a.status==="pending"&&a.due_at&&Date.parse(a.due_at)<Date.now()&&<p className="text-destructive">Atrasada</p>}</td><td><div className="flex flex-wrap gap-1"><BtnSecondary onClick={()=>onOpenCustomer(a.entity_id)}>Cliente</BtnSecondary>{canWrite&&a.status==="pending"&&<><BtnSecondary disabled={!!busy} onClick={()=>void change(a,"completed")}>Concluir</BtnSecondary><BtnSecondary disabled={!!busy} onClick={()=>void change(a,"cancelled")}>Cancelar</BtnSecondary></>}</div></td></tr>)}</tbody></table></div></AdminProgressiveTable>}
 </Section>}</div></AdminPage>;
}
