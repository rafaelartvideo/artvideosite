import { lazy, Suspense, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminDialog, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { InlineLoading, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { useAgendaCalendar } from "@/features/appointments/application/useAgendaCalendar";
import { useNewAppointment } from "@/features/appointments/application/useNewAppointment";
import { NewAppointmentDialog } from "@/features/appointments/presentation/NewAppointmentDialog";

const EmbeddedNewOrder=lazy(()=>import("@/features/orders/presentation/TabOrders").then(m=>({default:m.TabOrders})));
const EmbeddedSales=lazy(()=>import("@/features/sales/presentation/TabSales").then(m=>({default:m.TabSales})));
export type CustomerActionKind="order"|"sale"|"appointment";
type Context={organizationId:string;entityId:string;customerId:string;name:string;onClose:()=>void;onCreated?:(id:string)=>void};
function CustomerAppointment({organizationId,customerId,onClose,onCreated}:Context&{onCreated:()=>void}){
  const {user,hasPermission}=useAuth();
  const agenda=useAgendaCalendar({organizationId,userId:user?.id??null,canView:true,canViewOthers:hasPermission("agenda.view_others"),onToast:notifyAdmin});
  const controller=useNewAppointment({organizationId,userId:user?.id??null,cursor:agenda.cursor,situations:agenda.appointmentSituations,situationsLoading:agenda.loading,technicians:agenda.technicians,onCreated:()=>onCreated(),onToast:notifyAdmin});
  const controllerRef=useRef(controller);controllerRef.current=controller;
  const opened=useRef(false);
  const customer=useQuery({queryKey:["crm-action-customer",organizationId,user?.id,customerId],retry:false,queryFn:async()=>{
    const {data,error}=await supabase.from("customers").select("id,customer_type,full_name,trade_name,document,cnpj,phone,whatsapp,addresses:customer_addresses(*)").eq("organization_id",organizationId).eq("id",customerId).single();
    if(error||!data)throw error||Error("Cliente não encontrado.");
    return data;
  }});
  useEffect(()=>{
    if(!customer.data||opened.current)return;
    opened.current=true;
    controllerRef.current.openDialog();
    void controllerRef.current.selectCustomer(customer.data);
  },[customer.data]);
  if(!controller.open)return <AdminDialog open onClose={onClose} title="Novo agendamento" footer={<BtnSecondary onClick={onClose}>Fechar</BtnSecondary>}>
    <div className="flex min-h-28 items-center justify-center">{customer.isError?<p className="text-sm text-destructive">Não foi possível consultar o cliente.</p>:<InlineLoading text="Preparando agendamento..."/>}</div>
  </AdminDialog>;
  return <NewAppointmentDialog controller={{...controller,setOpen:value=>{controller.setOpen(value);if(value===false)onClose();}}} allowedTechnicianId={agenda.myEmployeeId}/>;
}
export function CustomerActionDialogs({kind,...context}:Context&{kind:CustomerActionKind}){
  const {activeOrganizationId,hasPermission}=useAuth();
  const qc=useQueryClient();
  if(activeOrganizationId!==context.organizationId||!context.customerId)return null;
  const done=()=>{void qc.invalidateQueries({queryKey:["crm-journey",context.organizationId,context.entityId]});context.onClose();};
  if(kind==="order"&&hasPermission("orders.create"))return <Suspense fallback={<AdminDialog open onClose={context.onClose} title="Nova OS"><InlineLoading text="Preparando OS..."/></AdminDialog>}>
    <EmbeddedNewOrder initialOrderId="new" initialCustomerId={context.customerId} organizationIdOverride={context.organizationId} detailOnly embeddedCreate onEmbeddedClose={context.onClose} onEmbeddedCreated={orderId=>{context.onCreated?.(orderId);notifyAdmin("OS criada com sucesso.","success");done();}}/>
  </Suspense>;
  if(kind==="appointment"&&hasPermission("agenda.view")&&hasPermission("agenda.create"))return <CustomerAppointment {...context} onCreated={done}/>;
  if(kind==="sale"&&hasPermission("sales.view")&&hasPermission("sales.create"))return <AdminDialog open onClose={context.onClose} title="Nova venda" description={context.name} className="max-w-[1440px]">
    <Suspense fallback={<div className="flex min-h-28 items-center justify-center"><InlineLoading text="Preparando venda..."/></div>}>
      <EmbeddedSales embeddedCustomer={{organizationId:context.organizationId,customerId:context.customerId}} onEmbeddedComplete={done} onEmbeddedSaleCreated={context.onCreated}/>
    </Suspense>
  </AdminDialog>;
  return null;
}
