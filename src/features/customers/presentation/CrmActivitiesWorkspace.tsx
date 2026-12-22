import {useCrmFocus} from "./CrmNavigation";
import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import {AdminSubsectionTabs} from "@/shared/ui/admin/AdminSubsectionTabs";
import {ListTodo,HeartHandshake} from "lucide-react";
import { CrmHelp } from "./CrmUi";
import { CrmFollowupWorkspace } from "./CrmFollowupWorkspace";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { AdminSegmentedControl,AdminPage,Section,BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect } from "@/shared/ui/admin/AdminFormControls";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatDateTime } from "@/shared/domain/formatters";
type Activity={id:string;entity_id:string;title:string;kind:string;due_at:string|null;status:string;customer:{name:string}|null};
import {STATUS_TONE_CLASSES} from "@/shared/domain/status-tone";
const options=[{value:"pending",label:"Pendentes"},{value:"overdue",label:"Atrasadas"},{value:"completed",label:"Concluídas"},{value:"cancelled",label:"Canceladas"}];
const kinds:Record<string,string>={task:"Tarefa",call:"Ligação",whatsapp:"WhatsApp",follow_up:"Acompanhamento",post_sale:"Pós-venda"};
export function CrmActivitiesWorkspace({organizationId,onClose,onOpenCustomer,onOpenOrder}:{organizationId:string;onClose:()=>void;onOpenCustomer:(id:string)=>void;onOpenOrder?:(id:string)=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();const qc=useQueryClient();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const canWrite=enabled&&(hasPermission("customers.edit")||hasPermission("customers.update"));
 const [tab,setTab]=useState<"activities"|"followup">("activities");const initialFocus=useCrmFocus();const [filter,setFilter]=useState(initialFocus==="overdue"?"overdue":"pending");const [busy,setBusy]=useState("");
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
 return <AdminPage open onClose={onClose} smoothMotion={false} breadcrumb="CRM" title="Atividades" subtitle="Acompanhe retornos, tarefas e pós-venda dos clientes" maxW="max-w-none" fullPage><div className="min-w-0 space-y-4"><AdminSubsectionTabs value={tab} items={[{id:"activities",label:"Atividades",Icon:ListTodo},{id:"followup",label:"Pós-venda e satisfação",Icon:HeartHandshake}]} onChange={setTab} ariaLabel="Atividades do CRM"/>{tab==="followup"?<CrmFollowupWorkspace organizationId={organizationId} onOpenCustomer={onOpenCustomer} onOpenOrder={onOpenOrder}/>:<Section title="Atividades comerciais" actions={<AdminSelect ariaLabel="Situação" value={filter} options={options} onValueChange={setFilter}/>}>
 <CrmHelp label="Atividades">As novas atividades são registradas na ficha do cliente. Agendamentos operacionais permanecem na Agenda.</CrmHelp>
 {q.isError?<p className="text-sm text-destructive">Não foi possível consultar atividades.</p>:q.isPending?<LoadingState text="Consultando atividades..."/>:!q.data?.items.length?<p className="py-6 text-center text-sm text-muted-foreground">Nenhuma atividade neste filtro.</p>:<AdminProgressiveTable {...q.progressive} fadeBottom countLabel="atividades"><div className="overflow-x-auto"><table className="min-w-[700px] text-left"><thead><tr><th>Atividade</th><th>Cliente</th><th>Tipo</th><th>Prazo</th><th>Ações</th></tr></thead><tbody>{q.data.items.map(a=><tr key={a.id}><td className="font-semibold">{a.title}</td><td>{a.customer?.name||"Cliente"}</td><td>{kinds[a.kind]||a.kind}</td><td>{a.due_at?formatDateTime(a.due_at,"—"):"—"}{a.status==="pending"&&a.due_at&&Date.parse(a.due_at)<Date.now()?<p className="mt-1"><span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES.danger.badge}>Atrasada</span></p>:<p className="mt-1"><span className={"inline-block rounded-full border px-2 py-0.5 text-xs font-semibold "+STATUS_TONE_CLASSES[a.status==="completed"?"success":a.status==="cancelled"?"neutral":"pending"].badge}>{a.status==="completed"?"Concluída":a.status==="cancelled"?"Cancelada":"Pendente"}</span></p>}</td><td><div className="flex flex-wrap gap-1"><BtnSecondary onClick={()=>onOpenCustomer(a.entity_id)}>Cliente</BtnSecondary>{canWrite&&a.status==="pending"&&<><BtnSecondary disabled={!!busy} onClick={()=>void change(a,"completed")}>Concluir</BtnSecondary><BtnSecondary disabled={!!busy} onClick={()=>void change(a,"cancelled")}>Cancelar</BtnSecondary></>}</div></td></tr>)}</tbody></table></div></AdminProgressiveTable>}
 </Section>}</div></AdminPage>;
}
