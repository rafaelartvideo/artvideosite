import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { formatDateTime } from "@/shared/domain/formatters";
type Consumption={os_count:number|null;sales_count:number|null;last_operation_at:string|null;paid_entries:number|null;received_gross:number|null;last_receipt_at:string|null;days_since_receipt:number|null};
type Loyalty={frequency_365:number;received_365:number;historical_received:number;days_since_receipt:number|null;loyalty_segment:string};
const loyaltyLabels:Record<string,string>={vip:"VIP sugerido",recurring:"Recorrente",recent:"Recente",followup:"Acompanhar",reactivation:"Possível reativação",no_history:"Sem recebimento registrado"};
const money=(value:number)=>Number(value).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export function CustomerCommercialSummary({organizationId,entityId}:{organizationId:string;entityId:string}){
 const {user,activeOrganizationId,hasPermission}=useAuth();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const finance=enabled&&hasPermission("finance.receivables.view");
 const deals=useQuery({queryKey:["crm-deals",organizationId,user?.id,"customer",entityId],enabled,staleTime:30000,retry:false,queryFn:async()=>{
  const [open,won,recent]=await Promise.all([
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).eq("entity_id",entityId).in("stage",["qualified","proposal","negotiation"]),
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).eq("entity_id",entityId).eq("stage","won"),
   supabase.from("crm_deals").select("id,title,stage,estimated_value").eq("organization_id",organizationId).eq("entity_id",entityId).order("updated_at",{ascending:false}).limit(5)
  ]);
  if(open.error||won.error||recent.error)throw Error("Negócios indisponíveis");
  return {open:open.count||0,won:won.count||0,recent:recent.data||[]};
 }});
 const [loyaltyOpen,setLoyaltyOpen]=useState(false);
 const loyalty=useQuery({queryKey:["crm-loyalty-profile",organizationId,user?.id,entityId],enabled:finance&&loyaltyOpen,staleTime:60000,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("crm_customer_loyalty").select("frequency_365,received_365,historical_received,days_since_receipt,loyalty_segment").eq("organization_id",organizationId).eq("id",entityId).maybeSingle();if(error)throw error;return data as Loyalty|null;}});
 const receipts=useQuery({queryKey:["crm-customer-receipts",organizationId,user?.id,entityId],enabled:finance,staleTime:30000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc("crm_customer_receipts_summary",{p_organization_id:organizationId,p_entity_id:entityId});if(error)throw error;
  return ((data||[])[0]||null) as {receipts_count:number;received_gross:number;last_receipt_at:string|null}|null;
 }});
 const consumption=useQuery({queryKey:["crm-customer-consumption",organizationId,user?.id,entityId],enabled,staleTime:60000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc("crm_customer_consumption",{p_org:organizationId,p_entity:entityId});if(error)throw error;return ((data||[])[0]||null) as Consumption|null;
 }});
 if(!enabled)return null;
 const profile=consumption.data;
 const days=profile?.days_since_receipt;
 const relationship=days==null?"Sem recebimento registrado":days<=90?"Relacionamento recente":days<=180?"Acompanhar relacionamento":"Possível reativação";
 const stages:Record<string,string>={qualified:"Qualificação",proposal:"Proposta",negotiation:"Negociação",won:"Ganho",lost:"Perdido"};
 return <Section title="Resumo comercial"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 {deals.isSuccess&&<><div><p className="text-xs text-muted-foreground">Negócios em aberto</p><p className="text-sm font-semibold">{deals.data.open}</p></div><div><p className="text-xs text-muted-foreground">Negócios ganhos</p><p className="text-sm font-semibold">{deals.data.won}</p></div></>}
 {finance&&receipts.data&&<><div><p className="text-xs text-muted-foreground">Recebimentos baixados (bruto)</p><p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">{money(receipts.data.received_gross)}</p></div><div><p className="text-xs text-muted-foreground">Último recebimento baixado</p><p className="text-sm font-semibold">{receipts.data.last_receipt_at?formatDateTime(receipts.data.last_receipt_at,"—"):"—"}</p></div></>}
 </div>{deals.isError&&<p className="text-xs text-destructive">Não foi possível consultar negócios.</p>}{finance&&receipts.isError&&<p className="text-xs text-destructive">Não foi possível consultar recebimentos.</p>}{finance&&receipts.isSuccess&&receipts.data&&<p className="mt-2 text-xs text-muted-foreground">Somente recebimentos registrados, baixados e não estornados. Não representa todo o histórico de compras.</p>}
 {consumption.isError&&<p className="mt-2 text-xs text-muted-foreground">Perfil de consumo indisponível.</p>}
 {profile&&<div className="mt-4 space-y-2 border-t border-border pt-3"><p className="text-xs font-semibold">Perfil de consumo</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 {profile.os_count!=null&&<div><p className="text-xs text-muted-foreground">Reparos concluídos</p><p className="text-sm font-semibold">{profile.os_count}</p></div>}
 {profile.sales_count!=null&&<div><p className="text-xs text-muted-foreground">Vendas confirmadas</p><p className="text-sm font-semibold">{profile.sales_count}</p></div>}
 {profile.last_operation_at&&<div><p className="text-xs text-muted-foreground">Última operação disponível</p><p className="text-sm font-semibold">{formatDateTime(profile.last_operation_at,"—")}</p></div>}
 {finance&&profile.paid_entries!=null&&<><div><p className="text-xs text-muted-foreground">Lançamentos com recebimento</p><p className="text-sm font-semibold">{profile.paid_entries}</p></div><div><p className="text-xs text-muted-foreground">Recência de recebimento</p><p className="text-sm font-semibold">{days==null?"—":days+" dias"}</p></div><div><p className="text-xs text-muted-foreground">Sugestão comercial</p><p className="text-sm font-semibold">{relationship}</p></div></>}
 </div>{finance&&profile.paid_entries!=null&&<p className="text-xs text-muted-foreground">Sugestão baseada na última baixa: até 90 dias, de 91 a 180 dias ou acima de 180 dias. Não é uma classificação de satisfação nem uma previsão de compra.</p>}</div>}
 {finance&&<details open={loyaltyOpen} onToggle={e=>setLoyaltyOpen(e.currentTarget.open)} className="mt-4 border-t border-border pt-3"><summary className="cursor-pointer text-xs font-semibold text-primary">Fidelização e valor histórico</summary>{loyaltyOpen&&<div className="mt-3 space-y-2">{loyalty.isError?<p className="text-xs text-destructive">Não foi possível consultar fidelização.</p>:loyalty.isPending?<p className="text-xs text-muted-foreground">Consultando…</p>:loyalty.data?<><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><p className="text-xs text-muted-foreground">Perfil sugerido</p><p className="text-sm font-semibold">{loyaltyLabels[loyalty.data.loyalty_segment]||"—"}</p></div><div><p className="text-xs text-muted-foreground">Lançamentos recebidos (365 dias)</p><p className="text-sm font-semibold">{loyalty.data.frequency_365}</p></div><div><p className="text-xs text-muted-foreground">Recebimentos brutos (365 dias)</p><p className="text-sm font-semibold">{money(loyalty.data.received_365)}</p></div><div><p className="text-xs text-muted-foreground">Valor histórico recebido</p><p className="text-sm font-semibold">{money(loyalty.data.historical_received)}</p></div></div><p className="text-xs text-muted-foreground">VIP sugerido: entre os 20% de maior valor recebido no último ano (mínimo de 10 clientes com valor positivo), com dois ou mais lançamentos recebidos e última baixa até 90 dias. Empates podem ampliar o grupo. A frequência conta lançamentos, não compras. Valor histórico não é lucro nem LTV futuro.</p></>:<p className="text-xs text-muted-foreground">Perfil disponível apenas para clientes ativos e com permissão financeira.</p>}</div>}</details>}
 {deals.data?.recent.length? <div className="mt-3 divide-y divide-border">{deals.data.recent.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span className="font-semibold">{d.title}</span><span className="text-muted-foreground">{stages[d.stage]||d.stage} · {money(d.estimated_value)} estimados</span></div>)}</div>:deals.isSuccess?<p className="mt-2 text-xs text-muted-foreground">Nenhum negócio registrado.</p>:null}</Section>;
}
