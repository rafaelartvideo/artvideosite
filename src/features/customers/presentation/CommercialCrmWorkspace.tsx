import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, Users, UserRoundPlus, Filter, ChartNoAxesCombined, ListTodo, Target } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminHubPage } from "@/features/admin-shell/presentation/AdminNavigation";
import { TabRegistrations } from "@/features/registrations/presentation/TabRegistrations";

import { CrmActivitiesWorkspace } from "./CrmActivitiesWorkspace";
import { CrmGoalsWorkspace } from "./CrmGoalsWorkspace";
export const commercialSections=["overview","portfolio","leads","deals","activities","segments","goals"] as const;
export type CommercialSection=typeof commercialSections[number];
const items=[
 {id:"portfolio",label:"Carteira de clientes",icon:Users,description:"Responsáveis, classificações e carteira individual."},
 {id:"leads",label:"Leads e oportunidades",icon:UserRoundPlus,description:"Interessados, conversão e oportunidades dos atendimentos."},
 {id:"deals",label:"Negócios",icon:BriefcaseBusiness,description:"Negociações, Kanban e indicadores comerciais."},
 {id:"activities",label:"Atividades",icon:ListTodo,description:"Tarefas pendentes, atrasadas e concluídas."},
 {id:"goals",label:"Metas comerciais",icon:Target,description:"Metas mensais da empresa e dos responsáveis."},
 {id:"segments",label:"Segmentos",icon:Filter,description:"Públicos por classificação, origem e etiquetas."},
];
export function CommercialCrmWorkspace({section,onSection,onOpenCustomer,onOpenOrder}:{section:string|null;onSection:(section:CommercialSection)=>void;onOpenCustomer:(id:string)=>void;onOpenOrder?:(id:string,customerId?:string)=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();
 const current=commercialSections.includes(section as CommercialSection)?section as CommercialSection:"overview";
 const [editor,setEditor]=useState<{id:string;subpage:string|null}|null>(null);
 const enabled=!!activeOrganizationId&&!!user?.id&&hasPermission("customers.view");
 const summary=useQuery({queryKey:["crm-overview",activeOrganizationId,user?.id],enabled:enabled&&current==="overview",staleTime:30000,retry:false,queryFn:async()=>{
  const org=activeOrganizationId!;
  const [portfolio,leads,deals,tasks]=await Promise.all([
   supabase.from("crm_customer_portfolio").select("id",{count:"exact",head:true}).eq("organization_id",org),
   supabase.from("crm_manual_leads").select("id",{count:"exact",head:true}).eq("organization_id",org),
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",org).in("stage",["qualified","proposal","negotiation"]),
   supabase.from("crm_customer_activities").select("id",{count:"exact",head:true}).eq("organization_id",org).eq("status","pending")
  ]);
  if([portfolio,leads,deals,tasks].some(r=>r.error))throw Error("Indicadores indisponíveis");
  return [portfolio.count,leads.count,deals.count,tasks.count];
 }});
 if(!enabled)return null;
 if(current==="goals")return <CrmGoalsWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")}/>;
 if(current==="activities")return <CrmActivitiesWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")} onOpenCustomer={onOpenCustomer}/>;
 if(current!=="overview")return <TabRegistrations crmSection={current} onCloseCrm={()=>onSection("overview")} routeResourceId={editor?.id||null} routeSubpage={editor?.subpage||null} onRouteChange={(id,subpage)=>{
   if(id==="new")setEditor({id,subpage:subpage||null});
   else if(id){setEditor(null);onOpenCustomer(id);}
   else setEditor(null);
 }} onOpenOrder={onOpenOrder}/>;
 return <div className="space-y-4"><AdminHubPage title="CRM" description="Gestão de relacionamento e oportunidades comerciais" items={items} onSelect={id=>onSection(id as CommercialSection)}/>
 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{["Clientes na carteira","Leads registrados","Negócios em aberto","Atividades pendentes"].map((label,i)=><div key={label} className="rounded-lg border border-border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><ChartNoAxesCombined size={15}/>{label}</div><p className="mt-2 text-lg font-semibold">{summary.isError?"—":summary.data?.[i]??"…"}</p></div>)}</div>
 {summary.isError&&<p className="text-xs text-destructive">Não foi possível consultar os indicadores.</p>}</div>;
}
