import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BriefcaseBusiness, Users, UserRoundPlus, Filter, ChartNoAxesCombined, ListTodo, Target, Megaphone } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { AdminHubPage } from "@/features/admin-shell/presentation/AdminNavigation";
import { TabRegistrations } from "@/features/registrations/presentation/TabRegistrations";

import { CrmActivitiesWorkspace } from "./CrmActivitiesWorkspace";
import { CrmGoalsWorkspace } from "./CrmGoalsWorkspace";
import { CrmCampaignsWorkspace } from "./CrmCampaignsWorkspace";
export const commercialSections=["overview","portfolio","leads","deals","activities","segments","goals","campaigns"] as const;
export type CommercialSection=typeof commercialSections[number];
const items=[
 {id:"portfolio",label:"Carteira de clientes",icon:Users,description:"Responsáveis, classificações e carteira individual."},
 {id:"leads",label:"Leads e oportunidades",icon:UserRoundPlus,description:"Interessados, conversão e oportunidades dos atendimentos."},
 {id:"deals",label:"Negócios",icon:BriefcaseBusiness,description:"Negociações, Kanban e indicadores comerciais."},
 {id:"activities",label:"Atividades",icon:ListTodo,description:"Tarefas pendentes, atrasadas e concluídas."},
 {id:"goals",label:"Metas comerciais",icon:Target,description:"Metas mensais da empresa e dos responsáveis."},
 {id:"campaigns",label:"Campanhas",icon:Megaphone,description:"Prepare públicos, mensagens e estimativas de envio."},
 {id:"segments",label:"Segmentos",icon:Filter,description:"Públicos por classificação, origem e etiquetas."},
];
export function CommercialCrmWorkspace({section,onSection,onOpenCustomer,onOpenOrder}:{section:string|null;onSection:(section:CommercialSection)=>void;onOpenCustomer:(id:string)=>void;onOpenOrder?:(id:string,customerId?:string)=>void}){
 const {activeOrganizationId,user,hasPermission}=useAuth();
 const current=commercialSections.includes(section as CommercialSection)?section as CommercialSection:"overview";
 const [editor,setEditor]=useState<{id:string;subpage:string|null}|null>(null);
 const enabled=!!activeOrganizationId&&!!user?.id&&hasPermission("customers.view");
 const summary=useQuery({queryKey:["crm-overview",activeOrganizationId,user?.id],enabled:enabled&&current==="overview",staleTime:30000,retry:false,queryFn:async()=>{
  const org=activeOrganizationId!;
  const now=new Date();const today=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now).filter(p=>["year","month","day"].includes(p.type));const date=["year","month","day"].map(type=>today.find(p=>p.type===type)?.value).join("-");
  const [portfolio,leads,deals,tasks,priority,overdue,closing]=await Promise.all([
   supabase.from("crm_customer_portfolio").select("id",{count:"exact",head:true}).eq("organization_id",org),
   supabase.from("crm_manual_leads").select("id",{count:"exact",head:true}).eq("organization_id",org),
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",org).in("stage",["qualified","proposal","negotiation"]),
   supabase.from("crm_customer_activities").select("id",{count:"exact",head:true}).eq("organization_id",org).eq("status","pending"),
   supabase.from("crm_lead_priority").select("id",{count:"exact",head:true}).eq("organization_id",org).gte("priority_score",50),
   supabase.from("crm_customer_activities").select("id",{count:"exact",head:true}).eq("organization_id",org).eq("status","pending").lt("due_at",now.toISOString()),
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",org).in("stage",["qualified","proposal","negotiation"]).lte("expected_close",date)
  ]);
  if([portfolio,leads,deals,tasks,priority,overdue,closing].some(r=>r.error))throw Error("Indicadores indisponíveis");
  return [portfolio.count,leads.count,deals.count,tasks.count,priority.count,overdue.count,closing.count];
 }});
 if(!enabled)return null;
 if(current==="campaigns")return <CrmCampaignsWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")}/>;
 if(current==="goals")return <CrmGoalsWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")}/>;
 if(current==="activities")return <CrmActivitiesWorkspace organizationId={activeOrganizationId!} onClose={()=>onSection("overview")} onOpenCustomer={onOpenCustomer}/>;
 if(current!=="overview")return <TabRegistrations crmSection={current} onCloseCrm={()=>onSection("overview")} routeResourceId={editor?.id||null} routeSubpage={editor?.subpage||null} onRouteChange={(id,subpage)=>{
   if(id==="new")setEditor({id,subpage:subpage||null});
   else if(id){setEditor(null);onOpenCustomer(id);}
   else setEditor(null);
 }} onOpenOrder={onOpenOrder}/>;
 return <div className="space-y-4"><div className="rounded-lg border border-border bg-card p-4"><h2 className="text-sm font-semibold">O que precisa de atenção</h2><div className="mt-3 grid gap-2 sm:grid-cols-3">{([{label:"Leads prioritários",section:"leads",index:4},{label:"Atividades atrasadas",section:"activities",index:5},{label:"Negócios com prazo até hoje",section:"deals",index:6}] as const).map(a=><button key={a.section} type="button" onClick={()=>onSection(a.section)} className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-3 text-left hover:bg-muted/50"><span className="text-xs font-semibold">{a.label}</span><span className="text-sm font-bold text-primary">{summary.isError?"—":summary.data?.[a.index]??"…"}</span></button>)}</div><p className="mt-2 text-xs text-muted-foreground">Prioridades calculadas com os registros atuais, sem enviar mensagens automaticamente.</p></div><AdminHubPage title="CRM" description="Gestão de relacionamento e oportunidades comerciais" items={items} onSelect={id=>onSection(id as CommercialSection)}/>
 <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{["Clientes na carteira","Leads registrados","Negócios em aberto","Atividades pendentes"].map((label,i)=><div key={label} className="rounded-lg border border-border bg-card p-4"><div className="flex items-center gap-2 text-xs text-muted-foreground"><ChartNoAxesCombined size={15}/>{label}</div><p className="mt-2 text-lg font-semibold">{summary.isError?"—":summary.data?.[i]??"…"}</p></div>)}</div>
 {summary.isError&&<p className="text-xs text-destructive">Não foi possível consultar os indicadores.</p>}</div>;
}
