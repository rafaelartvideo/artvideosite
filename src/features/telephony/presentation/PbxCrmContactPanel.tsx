import { WhatsAppValidatedMark } from "@/features/customers/presentation/WhatsAppValidatedMark";
import { formatDateTime } from "@/shared/domain/formatters";
import { useEffect, useState, useRef } from "react";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, ClipboardList, Cpu, LoaderCircle, RotateCcw, UserRound } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { StatusBadge } from "@/shared/ui/admin/AdminFeedback";
import { OrderImageThumb, OrderImageLightbox, type OrderImage } from "@/features/orders/presentation/OrderImages";
import { getOrderStatusBadgeClass } from "@/features/orders/domain/order-status-palette";
import type { CrmConversationContext } from "@/features/whatsapp-channels/presentation/UnionWhatsAppCrmMenu";
import { pbxContactPhoneKey } from "../application/pbx-saved-contact-cards";
import { formatPbxNumber } from "../domain/pbx-display";

type Response = Omit<CrmConversationContext, "orders"> & {
  orders?: CrmConversationContext["orders"];
  crm_orders?: CrmConversationContext["orders"];
  success?: boolean; error?: string; can_view_orders?: boolean; equipments_total?:number; orders_total?:number;
};
type Panel = "registration" | "equipments" | "orders" | null;

function Field({ label, value, extra }: { label: string; value?: string | null; extra?: React.ReactNode }) {
  if (!value) return null;
  return <div className="min-w-0">
    <span className="block text-[10px] font-semibold text-muted-foreground">{label}</span>
    <span className="block break-words text-xs text-foreground">{value}</span>
    {extra}
  </div>;
}
function date(value: string | null | undefined) {
  if (!value) return "";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "" : formatDateTime(parsed);
}
function document(value: string | null | undefined) {
  const digits=String(value || "").replace(/\D/g,"");
  if (digits.length===11) return `${digits.slice(0,3)}.${digits.slice(3,6)}.${digits.slice(6,9)}-${digits.slice(9)}`;
  if (digits.length===14) return `${digits.slice(0,2)}.${digits.slice(2,5)}.${digits.slice(5,8)}/${digits.slice(8,12)}-${digits.slice(12)}`;
  return value || "";
}

type Equipment=CrmConversationContext["equipments"][number];
type Order=CrmConversationContext["orders"][number];
const PAGE_SIZE=10;

function EquipmentRow({equipment,organizationId,customerId,canViewOrders}:{equipment:Equipment;organizationId:string;customerId:string;canViewOrders:boolean}){
 const ref=useRef<HTMLDivElement>(null);
 const [visible,setVisible]=useState(false),[preview,setPreview]=useState<OrderImage|null>(null);
 const {user}=useAuth();
 useEffect(()=>{
  const node=ref.current;if(!node||!canViewOrders||visible)return;
  if(typeof IntersectionObserver==="undefined"){setVisible(true);return;}
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"120px"});
  observer.observe(node);return()=>observer.disconnect();
 },[canViewOrders,visible]);
 const label=useQuery({queryKey:["pbx","equipment-label",organizationId,user?.id,customerId,equipment.id],enabled:visible&&canViewOrders,staleTime:5*60_000,retry:false,queryFn:async({signal})=>{
  const orders=await supabase.from("service_orders").select("id").eq("organization_id",organizationId).eq("customer_id",customerId).eq("customer_equipment_id",equipment.id).order("created_at",{ascending:false}).limit(30).abortSignal(signal);
  if(orders.error)throw orders.error;
  const ids=(orders.data||[]).map(o=>o.id);if(!ids.length)return null;
  const result=await supabase.from("service_order_media").select("id,service_order_id,media_id,sort_order,media:media(id,file_name,bucket_id,storage_path)").in("service_order_id",ids).gte("sort_order",500).lt("sort_order",1000).order("sort_order").limit(60).abortSignal(signal);
  if(result.error)throw result.error;
  const items=(result.data||[]) as unknown as {id:string;service_order_id:string;media_id:string;media:{id:string;file_name:string;bucket_id:string|null;storage_path:string}|null}[];
  const item=ids.flatMap(id=>items.filter(m=>m.service_order_id===id&&m.media?.storage_path))[0];
  return item?{key:item.id,mediaId:item.media_id,media:item.media,name:item.media?.file_name||"Foto da etiqueta",kind:"label"} as OrderImage:null;
 }});
 const name=[equipment.equipment_brand_name,equipment.equipment_model_name].filter(Boolean).join(" · ")||equipment.equipment_type_name||"Equipamento";
 return <div ref={ref} className="flex min-w-0 items-start gap-3 border-b border-border px-3 py-2.5 last:border-0">
  <div className="shrink-0">{label.data?<OrderImageThumb image={label.data} onView={()=>setPreview(label.data!)}/>:<span title="Sem foto de etiqueta disponível" className="grid size-12 place-items-center rounded-lg border border-border text-muted-foreground">{label.isFetching?<LoaderCircle size={16} className="animate-spin"/>:<Cpu size={20}/>}</span>}</div>
  <div className="min-w-0 flex-1"><p className="break-words text-xs font-semibold">{name}</p>
   <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
    {equipment.equipment_type_name&&<span>{equipment.equipment_type_name}</span>}
    {equipment.serial_number&&<span>Série: {equipment.serial_number}</span>}
    {equipment.technical_values?.map((field,i)=>{const value=field.value_text??field.value_number;if(value===null||value===undefined||value==="")return null;return <span key={field.technical_field_id||i}>{field.label_snapshot||field.field_key_snapshot||"Campo técnico"}: {String(value)}</span>;})}
   </div>
  </div>
  {preview&&<OrderImageLightbox image={preview} onClose={()=>setPreview(null)}/>}
 </div>;
}

function ContactCrmList({organizationId,phone,customerId,panel,canViewOrders}:{organizationId:string;phone:string;customerId:string;panel:"equipments"|"orders";canViewOrders:boolean}){
 const {user}=useAuth();
 const q=useInfiniteQuery({queryKey:["pbx","crm-contact-list",organizationId,user?.id,phone,customerId,panel],initialPageParam:1,staleTime:30000,retry:false,
  queryFn:async({pageParam,signal})=>{
   const {data,error}=await supabase.functions.invoke<Response>("union-pbx-contact-cards",{body:{action:"context",organization_id:organizationId,phone,panel,page:pageParam},signal});
   if(error||!data?.success||data.customer?.id!==customerId)throw new Error("Não foi possível consultar os registros.");
   const rows=panel==="equipments"?data.equipments||[]:data.crm_orders||data.orders||[];
   return {rows,total:panel==="equipments"?(data.equipments_total??rows.length):(data.orders_total??rows.length)};
  },getNextPageParam:(last,pages)=>last.rows.length&&pages.reduce((sum,p)=>sum+p.rows.length,0)<last.total?pages.length+1:undefined});
 const rows=Array.from(new Map((q.data?.pages.flatMap(p=>p.rows)||[]).map(row=>[row.id,row] as const)).values());
 const total=q.data?.pages[0]?.total??0;
 return <div className="relative max-h-[300px] overflow-y-auto overscroll-contain">
  <AdminProgressiveTable square className="!border-0 !shadow-none" loadedCount={rows.length} totalCount={total} hasMore={!!q.hasNextPage} loadingMore={q.isFetchingNextPage} loadMoreError={q.isFetchNextPageError} onLoadMore={()=>{if(q.hasNextPage&&!q.isFetchingNextPage)void q.fetchNextPage();}} onRetry={()=>void q.fetchNextPage()}>
   {q.isPending?<p role="status" className="flex min-h-20 items-center justify-center gap-2 text-xs text-primary"><LoaderCircle size={15} className="animate-spin"/> Consultando...</p>:q.isError&&!rows.length?<button type="button" className="w-full py-5 text-xs text-primary" onClick={()=>void q.refetch()}>Não foi possível consultar. Tentar novamente</button>:!rows.length?<p className="py-5 text-center text-xs text-muted-foreground">{panel==="equipments"?"Nenhum equipamento cadastrado.":"Nenhuma OS encontrada."}</p>:null}
   {panel==="equipments"?(rows as Equipment[]).map(equipment=><EquipmentRow key={equipment.id} equipment={equipment} organizationId={organizationId} customerId={customerId} canViewOrders={canViewOrders}/>):(rows as Order[]).map(order=>{
    const status=order.cancelled_at?"Cancelada":order.completed_at?"Fechada":order.order_status?.name||"Aberta";
    const equipment=[order.customer_equipment?.equipment_brand_name||order.equipment_brand?.name,order.customer_equipment?.equipment_model_name||order.equipment_model?.name||order.model].filter(Boolean).join(" · ");
    return <div key={order.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-2.5 last:border-0">
     <a href={`/admin/orders/${encodeURIComponent(order.id)}?org=${encodeURIComponent(organizationId)}`} target="_blank" rel="noopener noreferrer" className="min-w-[120px] flex-1 break-words text-xs font-semibold text-primary hover:underline">OS {order.os_number}{equipment?" · "+equipment:""}</a>
     <span className={`inline-flex shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${getOrderStatusBadgeClass(status)}`}>{status}</span>
     {order.situation?.name&&<StatusBadge status={order.situation.name} color={order.situation.color}/>}
     {order.created_at&&<span className="shrink-0 text-[10px] text-muted-foreground">{date(order.created_at)}</span>}
    </div>;
   })}
  </AdminProgressiveTable>
 </div>;
}

export function PbxCrmContactPanel({
  organizationId, phone, active, source,
}: {
  organizationId: string | null;
  phone: string;
  active: boolean;
  source?: "crm" | "pbx" | "whatsapp" | "ramal" | null;
}) {
  const { hasPermission, user } = useAuth();
  const canViewCustomers=hasPermission("customers.view");
  const canViewOrders=hasPermission("orders.details.view");
  const key=pbxContactPhoneKey(phone);
  const [panel,setPanel]=useState<Panel>(null);
  const cacheKey = key;
  const query = useQuery({
    queryKey: ["pbx", "crm-contact", organizationId, cacheKey, user?.id || "", canViewOrders],
    enabled: Boolean(active && organizationId && cacheKey && canViewCustomers),
    staleTime: 30_000,
    refetchOnMount: "always",
    queryFn: async ({signal}) => {
      const {data,error} = await supabase.functions.invoke<Response>("union-pbx-contact-cards",{
        body:{action:"context",organization_id:organizationId,phone:cacheKey,summary_only:true},
        signal,
      });
      if(error || !data?.success) throw new Error(data?.error || "Dados do CRM indisponíveis.");
      // The PBX edge function returns crm_orders, while the shared CRM panel uses orders.
      const orders = data.crm_orders ?? data.orders;
      if (canViewOrders && data.customer && data.can_view_orders !== false && !Array.isArray(orders)) {
        throw new Error("Não foi possível consultar as OS do cliente.");
      }
      return { ...data, orders: Array.isArray(orders) ? orders : [] };
    },
  });
  const context = query.data || null;
  const ready = Boolean(context) || query.isError;
  const error = query.isError && !context
    ? (query.error instanceof Error ? query.error.message : "Não foi possível consultar o cliente.") : "";
  useEffect(()=>{setPanel(null);},[organizationId,cacheKey]);
  if(!active||!key||!canViewCustomers) return null;

  const customer=ready?context?.customer:null;
  const panels=[
    {id:"registration" as const,title:"Dados de cadastro",icon:UserRound},
    {id:"equipments" as const,title:"Equipamentos",icon:Cpu,count:context?.equipments_total??context?.equipments?.length??0},
    ...(canViewOrders && context?.can_view_orders !== false?[{id:"orders" as const,title:"OS recentes",icon:ClipboardList,count:context?.orders_total??context?.orders?.length??0}]:[]),
  ];

  return <section aria-label="Dados do cliente no CRM" className="mt-5 border-t border-border pt-4">
    <h4 className="mb-3 text-sm font-bold">Dados do CRM</h4>
    {!ready ? <p role="status" className="flex min-h-16 items-center justify-center gap-2 py-4 text-center text-xs text-primary">
      <LoaderCircle size={15} className="animate-spin"/> Consultando cliente vinculado...
    </p> : error ? <div className="space-y-2 text-xs text-muted-foreground">
      <p>{error}</p>
      <button type="button" className="inline-flex items-center gap-1 text-primary" onClick={()=>void query.refetch()}>
        <RotateCcw size={13}/> Tentar novamente
      </button>
    </div> : context?.ambiguous ? <p className="text-xs leading-5 text-amber-700 dark:text-amber-300">
      Mais de um cadastro possui este número. Confirme o cliente no CRM antes de consultar OS ou equipamentos.
    </p> : !customer ? <p className="py-4 text-center text-xs leading-5 text-muted-foreground">
      {source==="pbx" ? "Contato salvo na agenda PABX, sem cliente correspondente no CRM." : "Nenhum cliente do CRM encontrado para este número."}
    </p> : <>
      <div className="space-y-1">
        {panels.map(item=><div key={item.id} className="min-w-0 rounded-lg border border-border">
          <button type="button" aria-expanded={panel===item.id} onClick={()=>setPanel(old=>old===item.id?null:item.id)}
            className="flex min-h-10 w-full items-center gap-2 px-3 text-left text-xs font-semibold hover:bg-muted/50">
            <item.icon size={16} className="shrink-0 text-primary"/>
            <span className="min-w-0 flex-1">{item.title}</span>
            {"count" in item && <span className="font-normal text-muted-foreground">{item.count}</span>}
            <ChevronDown size={15} className={`shrink-0 text-muted-foreground transition-transform ${panel===item.id?"rotate-180":""}`}/>
          </button>
          {panel===item.id&&<div className={item.id==="registration"?"border-t border-border p-3":"border-t border-border"}>
            {item.id==="registration"&&<div className="grid grid-cols-2 gap-3">
              <Field label="Nome" value={customer.name}/>
              <Field label="CPF/CNPJ" value={document(customer.cnpj||customer.document)}/>
              <Field label="E-mail" value={customer.email}/>
              <Field label="Telefone" value={formatPbxNumber(customer.phone || "")}/>
              <Field label="WhatsApp" value={formatPbxNumber(customer.whatsapp || "")} extra={<WhatsAppValidatedMark customerRef={customer.id} whatsapp={customer.whatsapp} className="mt-0.5" organizationId={organizationId} />}/>
              <Field label="Razão social" value={customer.legal_name}/>
              <Field label="Nome fantasia" value={customer.trade_name}/>
              {customer.addresses?.map(address=><div key={address.id} className="col-span-2">
                <Field label={address.is_default?"Endereço principal":"Endereço"}
                  value={[address.street,address.number,address.neighborhood,address.city,address.state].filter(Boolean).join(", ")}/>
              </div>)}
            </div>}
            {(item.id==="equipments"||item.id==="orders")&&organizationId&&<ContactCrmList key={item.id+":"+customer.id} organizationId={organizationId} phone={cacheKey} customerId={customer.id} panel={item.id} canViewOrders={canViewOrders}/>}

          </div>}
        </div>)}
      </div>
    </>}
  </section>;
}
