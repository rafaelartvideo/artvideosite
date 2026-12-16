import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Users,UserRoundPlus,BriefcaseBusiness,ListTodo,Clock,Target,TrendingUp,Megaphone,RefreshCw,ChevronRight} from "lucide-react";
import {supabase} from "@/lib/supabase";
import {useAuth} from "@/lib/auth";
import {Section,BtnSecondary,AdminSectionEmpty} from "@/shared/ui/admin/AdminLayout";
import {INPUT} from "@/shared/ui/admin/AdminFormControls";
import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import {formatDateTime} from "@/shared/domain/formatters";
import {CrmHelp} from "./CrmUi";
import type {CrmFocus} from "./CrmNavigation";
import type {CommercialSection} from "./CommercialCrmWorkspace";
const localDay=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const money=(n:number)=>Number(n).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const count=(n:number)=>Number(n).toLocaleString("pt-BR");
type Priority={id:string;title:string;detail:string;customerId?:string|null};
type Productivity={leads_created:number;leads_converted:number;won_deals:number;lost_deals:number;won_estimated:number};
type Goal={owner_employee_id:string|null;target_count:number;target_value:number;won_count:number;won_value:number};
const openStages=["qualified","proposal","negotiation"];
export function CrmManagementOverview({organizationId,onSection,onPriority,onOpenCustomer}:{organizationId:string;onSection:(section:CommercialSection)=>void;onPriority:(section:CommercialSection,focus:CrmFocus)=>void;onOpenCustomer:(id:string)=>void}){
 const {user,activeOrganizationId,hasPermission}=useAuth();
 const enabled=!!user?.id&&activeOrganizationId===organizationId&&hasPermission("customers.view");
 const [month,setMonth]=useState(()=>localDay().slice(0,7));
 const validMonth=/^\d{4}-(0[1-9]|1[0-2])$/.test(month);
 const nextMonth=validMonth?new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),1)).toISOString().slice(0,10):"";
 const current=useQuery({queryKey:["crm-overview",organizationId,user?.id,"management"],enabled,retry:false,staleTime:30000,refetchInterval:false,queryFn:async()=>{
  const now=new Date().toISOString(),day=localDay();
  const [customers,leads,deals,tasks,priority,overdue,closing]=await Promise.all([
   supabase.from("crm_customer_portfolio").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).eq("is_active",true),
   supabase.from("crm_manual_leads").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).not("stage","in","(won,lost)"),
   supabase.from("crm_deals").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).in("stage",openStages),
   supabase.from("crm_customer_activities").select("id",{count:"exact",head:true}).eq("organization_id",organizationId).eq("status","pending"),
   supabase.from("crm_lead_priority").select("id,name,interest,priority_score,customer_entity_id",{count:"exact"}).eq("organization_id",organizationId).gte("priority_score",50).order("priority_score",{ascending:false}).order("id").limit(5),
   supabase.from("crm_customer_activities").select("id,title,entity_id,due_at",{count:"exact"}).eq("organization_id",organizationId).eq("status","pending").lt("due_at",now).order("due_at").order("id").limit(5),
   supabase.from("crm_deals").select("id,title,entity_id,expected_close,estimated_value",{count:"exact"}).eq("organization_id",organizationId).in("stage",openStages).lte("expected_close",day).order("expected_close").order("id").limit(5)
  ]);
  const groups:{title:string;section:CommercialSection;focus:CrmFocus;total:number|null;items:Priority[];error:boolean}[]=[
   {title:"Leads prioritários",section:"leads",focus:"priority",total:priority.count,error:!!priority.error,items:(priority.data||[]).map(r=>({id:r.id,title:r.name,detail:[r.interest,"Prioridade "+r.priority_score].filter(Boolean).join(" · "),customerId:r.customer_entity_id}))},
   {title:"Atividades atrasadas",section:"activities",focus:"overdue",total:overdue.count,error:!!overdue.error,items:(overdue.data||[]).map(r=>({id:r.id,title:r.title,detail:formatDateTime(r.due_at,"—"),customerId:r.entity_id}))},
   {title:"Negócios com prazo até hoje",section:"deals",focus:"closing",total:closing.count,error:!!closing.error,items:(closing.data||[]).map(r=>({id:r.id,title:r.title,detail:(r.expected_close||"").split("-").reverse().join("/")+" · "+money(r.estimated_value),customerId:r.entity_id}))}
  ];
  return {counts:[customers,leads,deals,tasks].map(r=>r.error?null:r.count),groups};
 }});
 const monthly=useQuery({queryKey:["crm-overview",organizationId,user?.id,"monthly",month],enabled:enabled&&validMonth,retry:false,staleTime:30000,refetchInterval:false,queryFn:async()=>{
  const [p,g]=await Promise.all([supabase.rpc("crm_commercial_productivity",{p_org:organizationId,p_start:month+"-01",p_end:nextMonth}),supabase.rpc("crm_goal_progress",{p_org:organizationId,p_month:month+"-01"})]);
  const rows=(p.data||[]) as Productivity[];
  const totals=rows.reduce((a,r)=>({leads:a.leads+Number(r.leads_created),converted:a.converted+Number(r.leads_converted),won:a.won+Number(r.won_deals),lost:a.lost+Number(r.lost_deals),value:a.value+Number(r.won_estimated)}),{leads:0,converted:0,won:0,lost:0,value:0});
  return {totals:p.error?null:totals,goalError:!!g.error,goal:(g.data as Goal[]|null)?.find(r=>r.owner_employee_id===null)||null};
 }});
 if(!enabled)return null;
 const t=monthly.data?.totals;const goal=monthly.data?.goal;
 const refresh=()=>{void current.refetch();if(validMonth)void monthly.refetch();};
 const busy=current.isFetching||monthly.isFetching;
 return <div className="min-w-0 space-y-4">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-base font-semibold">Visão geral</h2><p className="text-xs text-muted-foreground">Gestão comercial</p></div><BtnSecondary disabled={busy} onClick={refresh}><RefreshCw size={15} className={busy?"animate-spin":""}/> Atualizar</BtnSecondary></div>
  <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{([{label:"Clientes ativos",Icon:Users,section:"portfolio"},{label:"Leads em aberto",Icon:UserRoundPlus,section:"leads"},{label:"Negócios em aberto",Icon:BriefcaseBusiness,section:"deals"},{label:"Atividades pendentes",Icon:ListTodo,section:"activities"}] as const).map((s,i)=><button key={s.section} type="button" onClick={()=>onSection(s.section)} className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 text-left hover:bg-muted/40"><span className="min-w-0"><span className="flex items-center gap-1 text-xs font-medium text-muted-foreground"><s.Icon size={15} className="shrink-0"/>{s.label}</span><span className="mt-2 block text-xl font-semibold tabular-nums">{current.isPending?"…":current.data?.counts[i]==null?"—":count(current.data.counts[i]!)}</span></span><ChevronRight size={15} className="shrink-0 text-muted-foreground"/></button>)}</div>
  <Section title={<span className="inline-flex items-center gap-1">O que precisa de atenção<CrmHelp label="Prioridades">Mostra até cinco registros por grupo, ordenados por prioridade ou vencimento. Os totais consideram todos os registros acessíveis.</CrmHelp></span>}>
  {current.isPending?<LoadingState text="Consultando prioridades..."/>:current.isError?<p className="text-sm text-destructive">Não foi possível consultar as prioridades.</p>:<div className="grid gap-3 xl:grid-cols-3">{current.data?.groups.map(g=><div key={g.section} className="min-w-0 rounded-lg border border-border"><div className="flex items-center justify-between gap-2 border-b border-border p-3"><h3 className="text-xs font-semibold">{g.title}</h3><span className="rounded-md bg-muted px-2 py-1 text-xs font-semibold tabular-nums">{g.total??"—"}</span></div>{g.error?<p className="p-3 text-xs text-destructive">Consulta indisponível.</p>:g.items.length===0?<AdminSectionEmpty>Nenhum registro pendente.</AdminSectionEmpty>:<div className="divide-y divide-border">{g.items.map(r=><button key={r.id} type="button" onClick={()=>r.customerId?onOpenCustomer(r.customerId):onPriority(g.section,g.focus)} className="flex w-full items-center gap-2 p-3 text-left hover:bg-muted/40"><span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{r.title}</span><span className="mt-1 block truncate text-[11px] text-muted-foreground">{r.detail}</span></span><ChevronRight size={14} className="shrink-0 text-muted-foreground"/></button>)}</div>}<div className="border-t border-border p-2"><BtnSecondary onClick={()=>onPriority(g.section,g.focus)}>Ver todos <ChevronRight size={14}/></BtnSecondary></div></div>)}</div>}
  </Section>
  <Section title={<span className="inline-flex items-center gap-1">Resultados comerciais<CrmHelp label="Resultados">Valores de negócios ganhos são estimativas comerciais, não receita ou recebimentos. A conversão de negócios considera os ganhos e perdidos no mês, não a proporção entre leads criados e convertidos.</CrmHelp></span>}>
   <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><label className="flex items-center gap-2 text-xs font-semibold">Mês<input aria-label="Mês dos resultados" type="month" className={INPUT+" max-w-[180px]"} value={month} onChange={e=>setMonth(e.target.value)}/></label><BtnSecondary onClick={()=>onSection("goals")}><Target size={15}/> Metas e produtividade</BtnSecondary></div>
   {!validMonth?<p className="text-xs text-muted-foreground">Selecione um mês válido.</p>:monthly.isPending?<LoadingState text="Consultando resultados comerciais..."/>:monthly.isError?<p className="text-xs text-destructive">Resultados indisponíveis.</p>:<div className="space-y-3">
   {t?<div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">{[{label:"Leads criados",value:count(t.leads)},{label:"Leads convertidos",value:count(t.converted)},{label:"Negócios ganhos",value:count(t.won)},{label:"Negócios perdidos",value:count(t.lost)},{label:"Conversão de negócios",value:t.won+t.lost?(100*t.won/(t.won+t.lost)).toFixed(1)+"%":"—"},{label:"Valor ganho estimado",value:money(t.value)}].map(s=><div key={s.label} className="min-w-0 rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{s.label}</p><p className="mt-1 break-words text-base font-semibold tabular-nums">{s.value}</p></div>)}</div>:<p className="text-xs text-destructive">Indicadores comerciais indisponíveis.</p>}
   {monthly.data?.goalError?<p className="text-xs text-destructive">Meta da empresa indisponível.</p>:goal?<div className="rounded-lg border border-border p-3"><div className="mb-3 flex items-center gap-2"><Target size={16} className="text-primary"/><p className="text-sm font-semibold">Meta da empresa</p></div><div className="grid gap-3 sm:grid-cols-2">{[{label:"Negócios ganhos",value:Number(goal.won_count),target:Number(goal.target_count),format:count},{label:"Valor ganho estimado",value:Number(goal.won_value),target:Number(goal.target_value),format:money}].filter(s=>s.target>0).map(s=>{const percent=100*s.value/s.target;return <div key={s.label}><div className="flex flex-wrap justify-between gap-1 text-xs"><span>{s.label}</span><span className="font-semibold">{s.format(s.value)} / {s.format(s.target)} · {percent.toFixed(0)}%</span></div><div role="progressbar" aria-label={s.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100,percent)} className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:Math.max(0,Math.min(100,percent))+"%"}}/></div></div>;})}</div></div>:<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3"><span className="text-xs text-muted-foreground">Nenhuma meta geral definida para o mês.</span><BtnSecondary onClick={()=>onSection("goals")}>Ver metas</BtnSecondary></div>}
   </div>}
  </Section>
  <Section title="Acessos rápidos"><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{([{label:"Clientes e segmentos",Icon:Users,section:"portfolio"},{label:"Negócios",Icon:BriefcaseBusiness,section:"deals"},{label:"Atividades e pós-venda",Icon:Clock,section:"activities"},{label:"Marketing",Icon:Megaphone,section:"campaigns"}] as const).map(s=><button key={s.section} onClick={()=>onSection(s.section)} type="button" className="flex items-center gap-2 rounded-lg border border-border p-3 text-left text-xs font-semibold hover:bg-muted/40"><s.Icon size={16} className="text-muted-foreground"/><span className="flex-1">{s.label}</span><ChevronRight size={14}/></button>)}</div></Section>
 </div>;
}
