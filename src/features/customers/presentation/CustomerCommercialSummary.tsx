import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { Section } from "@/shared/ui/admin/AdminLayout";
import { formatDateTime } from "@/shared/domain/formatters";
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
 const receipts=useQuery({queryKey:["crm-customer-receipts",organizationId,user?.id,entityId],enabled:finance,staleTime:30000,retry:false,queryFn:async()=>{
  const {data,error}=await supabase.rpc("crm_customer_receipts_summary",{p_organization_id:organizationId,p_entity_id:entityId});if(error)throw error;
  return ((data||[])[0]||null) as {receipts_count:number;received_gross:number;last_receipt_at:string|null}|null;
 }});
 if(!enabled)return null;
 const stages:Record<string,string>={qualified:"Qualificação",proposal:"Proposta",negotiation:"Negociação",won:"Ganho",lost:"Perdido"};
 return <Section title="Resumo comercial"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 {deals.isSuccess&&<><div><p className="text-xs text-muted-foreground">Negócios em aberto</p><p className="text-sm font-semibold">{deals.data.open}</p></div><div><p className="text-xs text-muted-foreground">Negócios ganhos</p><p className="text-sm font-semibold">{deals.data.won}</p></div></>}
 {finance&&receipts.data&&<><div><p className="text-xs text-muted-foreground">Recebimentos baixados (bruto)</p><p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">{money(receipts.data.received_gross)}</p></div><div><p className="text-xs text-muted-foreground">Último recebimento baixado</p><p className="text-sm font-semibold">{receipts.data.last_receipt_at?formatDateTime(receipts.data.last_receipt_at,"—"):"—"}</p></div></>}
 </div>{deals.isError&&<p className="text-xs text-destructive">Não foi possível consultar negócios.</p>}{finance&&receipts.isError&&<p className="text-xs text-destructive">Não foi possível consultar recebimentos.</p>}{finance&&receipts.isSuccess&&receipts.data&&<p className="mt-2 text-xs text-muted-foreground">Somente recebimentos registrados, baixados e não estornados. Não representa todo o histórico de compras.</p>}
 {deals.data?.recent.length? <div className="mt-3 divide-y divide-border">{deals.data.recent.map(d=><div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><span className="font-semibold">{d.title}</span><span className="text-muted-foreground">{stages[d.stage]||d.stage} · {money(d.estimated_value)} estimados</span></div>)}</div>:deals.isSuccess?<p className="mt-2 text-xs text-muted-foreground">Nenhum negócio registrado.</p>:null}</Section>;
}
