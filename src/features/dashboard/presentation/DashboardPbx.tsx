import { useQuery } from "@tanstack/react-query";
import { Phone, PhoneIncoming, PhoneOutgoing, PhoneMissed, PhoneCall, Clock, Network, CalendarDays } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AdminCard } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { localHistoryDate, historyFilterValues } from "@/features/telephony/application/call-history";
import { pbxRequest } from "@/features/telephony/application/pbx-request";
import { DashboardMetricCard } from "./DashboardUi";
import { PbxConnectionHistory } from "@/features/telephony/presentation/PbxConnectionHistory";

type PbxSummary={total:number;inbound:number;outbound:number;internal:number;answered:number;missed:number;failed:number;after_hours:number;holiday:number;ivr:number;unconfirmed:number;talk_seconds:number};
export function DashboardPbx({organizationId,userId,periodDays}:{organizationId:string;userId:string;periodDays:number}){
 const today=new Date(),start=new Date(today);start.setDate(start.getDate()-Math.min(93,Math.max(1,periodDays))+1);
 const filters={from:localHistoryDate(start),to:localHistoryDate(today),direction:"",disposition:"",number:""};
 const query=useQuery({
  queryKey:["dashboard","pbx",organizationId,userId,filters.from,filters.to],
  enabled:Boolean(organizationId&&userId),staleTime:60_000,refetchOnWindowFocus:false,
  queryFn:async({signal})=>{
   const bounds=historyFilterValues(organizationId,filters);
   const result=await pbxRequest<{data:PbxSummary|null;error:unknown}>(requestSignal=>(supabase as any).rpc("pbx_dashboard_calls_v1",{p_org:organizationId,p_from:bounds.from,p_to:bounds.to}).abortSignal(requestSignal),"Dashboard de ligações",{signal});
   if(result.error||!result.data)throw new Error("Não foi possível consultar as ligações.");
   return result.data;
  }
 });
 const data=query.data;
 const rate=data&&data.total?Math.round(data.answered/data.total*100):0;
 return <section className="space-y-3" aria-label="Dashboard de ligações">
  <div className="flex items-center gap-2"><Phone size={19} className="text-primary"/><div><h2 className="text-base font-bold text-foreground">PABX · Ligações</h2><p className="text-xs text-muted-foreground">Últimos {Math.min(93,Math.max(1,periodDays))} dias · cada ligação é contada individualmente</p></div></div>
  {query.isPending?<AdminWorkspaceSkeleton variant="cards" rows={2}/>:!data?<AdminCard className="p-4 text-sm text-muted-foreground"><p role="alert">Não foi possível consultar as ligações.</p><button type="button" className="mt-2 text-primary" onClick={()=>void query.refetch()}>Tentar novamente</button></AdminCard>:<>
   <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <DashboardMetricCard label="Total de ligações" value={data.total} icon={Phone} tone="blue"/>
    <DashboardMetricCard label="Recebidas" value={data.inbound} icon={PhoneIncoming} tone="blue"/>
    <DashboardMetricCard label="Realizadas" value={data.outbound} icon={PhoneOutgoing} tone="blue"/>
    <DashboardMetricCard label="Internas" value={data.internal} icon={PhoneCall} tone="slate"/>
    <DashboardMetricCard label="Atendidas" value={data.answered} icon={PhoneCall} tone="green" hint={rate+"% do total"}/>
    <DashboardMetricCard label="Não atendidas" value={data.missed+data.failed} icon={PhoneMissed} tone="red"/>
    <DashboardMetricCard label="Fora do horário" value={data.after_hours} icon={Clock} tone="amber"/>
    <DashboardMetricCard label="Feriados" value={data.holiday} icon={CalendarDays} tone="purple"/>
    <DashboardMetricCard label="Encerradas na URA" value={data.ivr} icon={Network} tone="blue"/>
    <DashboardMetricCard label="Sem confirmação" value={data.unconfirmed} icon={Phone} tone="slate"/>
    <DashboardMetricCard label="Tempo de conversa" value={Math.floor(data.talk_seconds/3600)+"h "+Math.floor(data.talk_seconds%3600/60)+"min"} icon={Clock} tone="green"/>
   </div>
   <AdminCard className="space-y-3 p-4"><h3 className="text-sm font-semibold">Distribuição das ligações</h3>{([{label:"Recebidas",value:data.inbound},{label:"Realizadas",value:data.outbound},{label:"Internas",value:data.internal}]).map(row=><div key={row.label} className="space-y-1"><div className="flex justify-between gap-2 text-xs"><span>{row.label}</span><span className="tabular-nums">{row.value}</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:(data.total?row.value/data.total*100:0)+"%"}}/></div></div>)}</AdminCard>
  </>}
  <AdminCard className="p-4"><PbxConnectionHistory organizationId={organizationId} viewerId={userId} periodDays={periodDays}/></AdminCard>
 </section>;
}
