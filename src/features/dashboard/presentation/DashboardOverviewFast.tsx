import { useEffect,useState } from "react";
import { useQueries,useInfiniteQuery,useQueryClient } from "@tanstack/react-query";
import { Activity,AlertTriangle,Banknote,CalendarDays,ClipboardList,TrendingUp,Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatCurrency } from "@/shared/domain/formatters";
import { AdminButton,AdminCard } from "@/shared/ui/admin/AdminLayout";
import { AdminMetricDetailDialog } from "@/shared/ui/admin/AdminMetricDetailDialog";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { DashboardMetricCard,DashboardPanel,DashboardLineChart,DashboardEmpty,type DashboardChartPoint } from "./DashboardUi";
import type { DashboardAccess } from "../domain/dashboard";
import type { AdminTab } from "@/features/admin-shell/domain/admin.types";

const sections=["orders","registrations","inventory","agenda","quotes"] as const;
type Section=typeof sections[number];
type Kind="opened"|"active"|"revenue"|"new"|"stock"|"today";
type Aggregate={opened?:number;active?:number;completed?:number;revenue?:number;waiting?:number;new?:number;low?:number;out?:number;today?:number;trend:DashboardChartPoint[]};
type DetailRow={id:string;title:string;subtitle?:string;amount?:number|null};
type Selection={kind:Kind;title:string;value:number|string;total:number;tab:AdminTab};
const pageSize=25;
const queryPrefix=(organizationId:string,userId:string,section:Section)=>["admin","dashboard",organizationId,"overview-aggregate",userId,section] as const;
const tables:Record<Section,string[]>={orders:["service_orders","order_statuses","os_situations"],registrations:["entities"],inventory:["inventory_items"],agenda:["appointments"],quotes:["quote_requests"]};

function mergeTrend(parts:DashboardChartPoint[][],periodDays:number){
 const days=new Map<string,number>();
 for(const points of parts)for(const point of points)days.set(point.name,(days.get(point.name)||0)+Number(point.value));
 const count=periodDays<=7?7:periodDays<=30?10:periodDays<=90?9:12;
 const span=Math.ceil(periodDays/count);
 const partsDate=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
 const part=(type:string)=>partsDate.find(p=>p.type===type)?.value;
 const today=new Date(part("year")+"-"+part("month")+"-"+part("day")+"T00:00:00Z");
 if(!Number.isFinite(today.getTime()))return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([name,value])=>({name:name.slice(8,10)+"/"+name.slice(5,7),value}));
 const start=new Date(today.getTime()-periodDays*86400000);
 return Array.from({length:Math.ceil((periodDays+1)/span)},(_,i)=>{
  const date=new Date(start.getTime()+i*span*86400000),key=date.toISOString().slice(0,10);
  let value=0;
  for(let d=0;d<span;d++)value+=days.get(new Date(date.getTime()+d*86400000).toISOString().slice(0,10))||0;
  return {name:key.slice(8,10)+"/"+key.slice(5,7),value};
 });
}

export function DashboardOverviewFast({organizationId,userId,periodDays,access,visibility,onRestore,onNavigate,onOpenOrder}:{organizationId:string;userId:string;periodDays:number;access:DashboardAccess;visibility:{metrics:boolean;movement:boolean;alerts:boolean};onRestore:()=>void;onNavigate:(tab:AdminTab)=>void;onOpenOrder:(id:string)=>void}){
 const queryClient=useQueryClient();
 const [selected,setSelected]=useState<(Selection&{scope:string})|null>(null);
 const scope=JSON.stringify([organizationId,userId,periodDays,access]);
 const selection=selected?.scope===scope?selected:null;
 const setSelection=(next:Selection|null)=>setSelected(next?{...next,scope}:null);
 const flags=sections.map(section=>({
  section,
  metrics:visibility.metrics&&section!=="quotes",
  movement:visibility.movement&&(section==="orders"||section==="quotes"),
  alerts:visibility.alerts&&(section==="orders"||section==="inventory"||section==="agenda"),
 }));
 const queries=useQueries({queries:flags.map(f=>({
  queryKey:[...queryPrefix(organizationId,userId,f.section),periodDays,f.metrics,f.movement,f.alerts],
  enabled:Boolean(organizationId&&userId&&access[f.section]&&(f.metrics||f.movement||f.alerts)),
  staleTime:5*60_000,refetchOnWindowFocus:true,retry:false,
  queryFn:async({signal}:{signal:AbortSignal}):Promise<Aggregate>=>{
   const {data,error}=await (supabase as any).rpc("load_dashboard_overview_aggregate_v1",{p_organization_id:organizationId,p_period_days:periodDays,p_section:f.section,p_metrics:f.metrics,p_movement:f.movement,p_alerts:f.alerts}).abortSignal(signal);
   if(error)throw error;return data as Aggregate;
  },
 }))});
 const enabledSections=flags.filter(f=>access[f.section]&&(f.metrics||f.movement||f.alerts)).map(f=>f.section);
 const subscriptionKey=enabledSections.join(",");
 useEffect(()=>{
  if(!organizationId||!userId||!subscriptionKey)return;
  const channel=supabase.channel("dashboard-overview:"+organizationId+":"+userId);
  const timers=new Map<Section,ReturnType<typeof setTimeout>>();
  for(const section of subscriptionKey.split(",") as Section[])for(const table of tables[section]){
   channel.on("postgres_changes",{event:"*",schema:"public",table,filter:"organization_id=eq."+organizationId},()=>{
    const timer=timers.get(section);if(timer)clearTimeout(timer);
    timers.set(section,setTimeout(()=>{timers.delete(section);void queryClient.invalidateQueries({queryKey:queryPrefix(organizationId,userId,section)});},600));
   });
  }
  channel.subscribe();
  return()=>{for(const timer of timers.values())clearTimeout(timer);void supabase.removeChannel(channel);};
 },[organizationId,userId,subscriptionKey,queryClient]);
 const detail=useInfiniteQuery({
  queryKey:["admin","dashboard",organizationId,"overview-detail",userId,periodDays,selection?.kind],
  enabled:Boolean(organizationId&&userId&&selection),initialPageParam:0,staleTime:30_000,retry:false,
  queryFn:async({pageParam,signal})=>{
   const {data,error}=await (supabase as any).rpc("load_dashboard_overview_detail_v1",{p_organization_id:organizationId,p_period_days:periodDays,p_kind:selection!.kind,p_offset:pageParam}).abortSignal(signal);
   if(error)throw error;const rows=(data||[]) as DetailRow[];return {rows:rows.slice(0,pageSize),hasMore:rows.length>pageSize,offset:pageParam};
  },getNextPageParam:last=>last.hasMore?last.offset+pageSize:undefined,
 });
 const get=(section:Section)=>queries[sections.indexOf(section)];
 const orders=get("orders"),registrations=get("registrations"),inventory=get("inventory"),agenda=get("agenda");
 const metrics=[
  {section:"orders",kind:"opened",title:`OS em ${periodDays} dias`,value:orders.data?.opened,total:orders.data?.opened,tab:"orders",icon:ClipboardList,tone:"blue",hint:"abertas no período"},
  {section:"orders",kind:"active",title:"OS em andamento",value:orders.data?.active,total:orders.data?.active,tab:"orders",icon:Activity,tone:"purple",hint:"ainda não concluídas"},
  {section:"orders",kind:"revenue",title:"Faturamento",value:orders.data?formatCurrency(Number(orders.data.revenue||0)):undefined,total:orders.data?.completed,tab:"orders",icon:Banknote,tone:"green",hint:`últimos ${periodDays} dias`},
  {section:"registrations",kind:"new",title:"Novos cadastros",value:registrations.data?.new,total:registrations.data?.new,tab:"customers",icon:Users,tone:"blue",hint:`últimos ${periodDays} dias`},
  {section:"agenda",kind:"today",title:"Agenda hoje",value:agenda.data?.today,total:agenda.data?.today,tab:"agenda",icon:CalendarDays,tone:"amber",hint:"compromissos"},
  {section:"inventory",kind:"stock",title:"Alertas de estoque",value:inventory.data?Number(inventory.data.low||0)+Number(inventory.data.out||0):undefined,total:inventory.data?Number(inventory.data.low||0)+Number(inventory.data.out||0):undefined,tab:"inventory",icon:AlertTriangle,tone:"red",hint:"baixo ou zerado"},
 ] as const;
 const movementQueries=([ "orders","quotes"] as const).filter(s=>access[s]).map(get);
 const alertQueries=(["orders","inventory","agenda"] as const).filter(s=>access[s]).map(get);
 const alerts=[
  {value:orders.data?.waiting,title:"OS aguardando",subtitle:"Verifique clientes ou pendências",tab:"orders",tone:"text-amber-600"},
  {value:inventory.data?.out,title:"itens sem estoque",subtitle:"Reposição necessária",tab:"inventory",tone:"text-red-600"},
  {value:inventory.data?.low,title:"itens com estoque baixo",subtitle:"Próximos do mínimo",tab:"inventory",tone:"text-amber-600"},
  {value:agenda.data?.today,title:"compromissos hoje",subtitle:"Confira a agenda do dia",tab:"agenda",tone:"text-blue-600"},
 ] as const;
 const pending=(qs:typeof queries)=>qs.some(q=>q.isPending&&!q.data);
 const failed=(qs:typeof queries)=>qs.filter(q=>q.isError&&!q.data);
 const retry=(qs:typeof queries)=><button type="button" className="text-xs font-semibold text-primary" onClick={()=>qs.forEach(q=>void q.refetch())}>Tentar novamente</button>;
 const rows=[...new Map((detail.data?.pages||[]).flatMap(p=>p.rows).map(r=>[r.id,r])).values()].map(r=>({id:r.id,title:r.title,subtitle:r.subtitle,amount:r.amount==null?undefined:formatCurrency(Number(r.amount)),onClick:()=>selection?.tab==="orders"?onOpenOrder(r.id):selection&&onNavigate(selection.tab)}));
 if(!visibility.metrics&&!visibility.movement&&!visibility.alerts)return <AdminCard className="flex min-h-[200px] flex-col items-center justify-center gap-3 p-4"><p className="text-sm font-bold">Nenhum painel selecionado nesta seção.</p><AdminButton size="sm" onClick={onRestore}>Mostrar todos</AdminButton></AdminCard>;
 return <div className="space-y-4">
  {visibility.metrics&&<div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
   {metrics.filter(m=>access[m.section]).map(m=>{const q=get(m.section);const value=m.value;return <div className="min-w-0" key={m.kind}><DashboardMetricCard label={m.title} value={value===undefined?(q.isError?"—":<span aria-label="Carregando indicador" className="inline-block h-6 w-14 animate-pulse rounded bg-muted"/>):value} icon={m.icon} tone={m.tone} hint={q.isError&&!q.data?"Consulta indisponível":m.hint} onClick={value===undefined?undefined:()=>setSelection({kind:m.kind,title:m.title,value,total:Number(m.total||0),tab:m.tab})}/>{q.isError&&!q.data&&retry([q])}</div>;})}
  </div>}
  {(visibility.movement||visibility.alerts)&&<div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
   {visibility.movement&&<DashboardPanel title="Movimentação do período" subtitle="OS e orçamentos recebidos" icon={TrendingUp}>
    {failed(movementQueries).length?<div className="flex h-full flex-col items-center justify-center gap-2"><DashboardEmpty text="Não foi possível carregar toda a movimentação." />{retry(failed(movementQueries))}</div>:pending(movementQueries)?<div className="flex h-full items-center justify-center"><LoadingState text="Carregando movimentação..." /></div>:<DashboardLineChart data={mergeTrend(movementQueries.map(q=>q.data?.trend||[]),periodDays)}/>}
   </DashboardPanel>}
   {visibility.alerts&&<DashboardPanel title="Atenção agora" subtitle="Prioridades operacionais" icon={AlertTriangle}>
    <div className="h-full overflow-y-auto divide-y divide-border">{alerts.filter(a=>Number(a.value)>0).map(a=><button key={a.title} type="button" onClick={()=>onNavigate(a.tab)} className="flex w-full items-center gap-3 py-3 text-left"><AlertTriangle size={18} className={a.tone}/><span><strong className="block text-xs">{a.value} {a.title}</strong><span className="text-[10px] text-muted-foreground">{a.subtitle}</span></span></button>)}
    {pending(alertQueries)&&<LoadingState text="Carregando prioridades..." />}{failed(alertQueries).length>0&&<div className="py-3 text-xs text-muted-foreground">Algumas prioridades não foram carregadas. {retry(failed(alertQueries))}</div>}
    {!pending(alertQueries)&&!failed(alertQueries).length&&!alerts.some(a=>Number(a.value)>0)&&<DashboardEmpty text="Nenhuma prioridade crítica agora."/>}</div>
   </DashboardPanel>}
  </div>}
  {selection&&<AdminMetricDetailDialog open onClose={()=>setSelection(null)} title={selection.title} value={selection.value} description="Registros que compõem o indicador." rows={rows} loading={detail.isPending} error={detail.isError&&!detail.data?"Não foi possível carregar os detalhes.":null} toolbar={detail.isError&&!detail.data?<AdminButton size="sm" onClick={()=>void detail.refetch()}>Tentar novamente</AdminButton>:undefined}
    progressive={{loadedCount:rows.length,totalCount:Math.max(selection.total,rows.length),hasMore:Boolean(detail.hasNextPage),loadingMore:detail.isFetchingNextPage,loadMoreError:detail.isFetchNextPageError,onLoadMore:()=>{if(!detail.isFetching)void detail.fetchNextPage({cancelRefetch:false});},onRetry:()=>{if(!detail.isFetching)void detail.fetchNextPage({cancelRefetch:false});}}} onViewAll={()=>onNavigate(selection.tab)}/>}
 </div>;
}
