import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { aggregatePbxPeriods, formatPbxAverage } from "../domain/pbx-dashboard-stats.mjs";
import { useQuery } from "@tanstack/react-query";
import { Phone, PhoneIncoming, PhoneOutgoing, PhoneMissed, PhoneCall, Clock, Network, CalendarDays } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AdminCard } from "@/shared/ui/admin/AdminLayout";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { localHistoryDate, historyFilterValues } from "@/features/telephony/application/call-history";
import { pbxRequest } from "@/features/telephony/application/pbx-request";
import { DashboardMetricCard } from "./DashboardUi";
import { PbxConnectionHistory } from "@/features/telephony/presentation/PbxConnectionHistory";

type PbxSummary={total:number;inbound:number;outbound:number;internal:number;answered:number;missed:number;failed:number;after_hours:number;holiday:number;ivr:number;unconfirmed:number;talk_seconds:number;inbound_answered:number;outbound_answered:number;inbound_avg_seconds:number|null;outbound_avg_seconds:number|null;returned:number;pending_returns:number;daily:PbxDay[];operators:PbxOperator[]};
type PbxDay={day:string;inbound:number;inbound_answered:number;outbound:number;outbound_answered:number;returned:number};
type PbxOperator={id:string|null;name:string;extensions:string|null;inbound_answered:number;outbound:number;outbound_answered:number;inbound_avg_seconds:number|null;outbound_avg_seconds:number|null;returned:number};
type Period="day"|"week"|"month";
const periodOptions=[{id:"day",label:"Dia"},{id:"week",label:"Semana"},{id:"month",label:"Mês"}] as const;
export function DashboardPbx({organizationId,userId,periodDays}:{organizationId:string;userId:string;periodDays:number}){
 const [period,setPeriod]=useState<Period>("day");
 const today=new Date(),start=new Date(today);start.setDate(start.getDate()-Math.min(93,Math.max(1,periodDays))+1);
 const filters={from:localHistoryDate(start),to:localHistoryDate(today),direction:"",disposition:"",number:""};
 const query=useQuery({
  queryKey:["dashboard","pbx","statistics-v2",organizationId,userId,filters.from,filters.to],
  enabled:Boolean(organizationId&&userId),staleTime:60_000,refetchOnWindowFocus:false,
  queryFn:async({signal})=>{
   const bounds=historyFilterValues(organizationId,filters);
   const result=await pbxRequest<{data:PbxSummary|null;error:unknown}>(requestSignal=>(supabase as any).rpc("pbx_dashboard_calls_v2",{p_org:organizationId,p_from:bounds.from,p_to:bounds.to}).abortSignal(requestSignal),"Dashboard de ligações",{signal});
   if(result.error||!result.data)throw new Error("Não foi possível consultar as ligações.");
   return result.data;
  }
 });
 const data=query.data;
 const series=useMemo(()=>aggregatePbxPeriods(data?.daily??[],period),[data?.daily,period]);
 const rate=data&&data.total?Math.round(data.answered/data.total*100):0;
 return <section className="space-y-3" aria-label="Dashboard de ligações">
  <div className="flex items-center gap-2"><Phone size={19} className="text-primary"/><div><h2 className="text-base font-bold text-foreground">PABX · Ligações</h2><p className="text-xs text-muted-foreground">Últimos {Math.min(93,Math.max(1,periodDays))} dias · cada ligação é contada individualmente</p></div></div>
  {query.isPending?<AdminWorkspaceSkeleton variant="cards" rows={2}/>:!data?<AdminCard className="p-4 text-sm text-muted-foreground"><p role="alert">Não foi possível consultar as ligações.</p><button type="button" className="mt-2 text-primary" onClick={()=>void query.refetch()}>Tentar novamente</button></AdminCard>:<>
   <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <DashboardMetricCard label="Total de ligações" value={data.total} icon={Phone} tone="blue"/>
    <DashboardMetricCard label="Recebidas" value={data.inbound} icon={PhoneIncoming} tone="blue"/>
    <DashboardMetricCard label="Realizadas" value={data.outbound} icon={PhoneOutgoing} tone="blue"/>
    <DashboardMetricCard label="Recebidas atendidas" value={data.inbound_answered} icon={PhoneIncoming} tone="green"/>
    <DashboardMetricCard label="Saídas atendidas" value={data.outbound_answered} icon={PhoneOutgoing} tone="green"/>
    <DashboardMetricCard label="Tempo médio · Recebidas" value={formatPbxAverage(data.inbound_avg_seconds)} icon={Clock} tone="blue" hint="Somente ligações atendidas"/>
    <DashboardMetricCard label="Tempo médio · Realizadas" value={formatPbxAverage(data.outbound_avg_seconds)} icon={Clock} tone="blue" hint="Somente ligações atendidas"/>
    <DashboardMetricCard label="Retornos concluídos" value={data.returned} icon={PhoneCall} tone="green" hint="Chamadas de retorno atendidas"/>
    <DashboardMetricCard label="Contatos sem retorno" value={data.pending_returns} icon={PhoneMissed} tone="amber" hint="Números distintos no período"/>
    <DashboardMetricCard label="Internas" value={data.internal} icon={PhoneCall} tone="slate"/>
    <DashboardMetricCard label="Atendidas" value={data.answered} icon={PhoneCall} tone="green" hint={rate+"% do total"}/>
    <DashboardMetricCard label="Não atendidas" value={data.missed+data.failed} icon={PhoneMissed} tone="red"/>
    <DashboardMetricCard label="Fora do horário" value={data.after_hours} icon={Clock} tone="amber"/>
    <DashboardMetricCard label="Feriados" value={data.holiday} icon={CalendarDays} tone="purple"/>
    <DashboardMetricCard label="Encerradas na URA" value={data.ivr} icon={Network} tone="blue"/>
    <DashboardMetricCard label="Sem confirmação" value={data.unconfirmed} icon={Phone} tone="slate"/>
    <DashboardMetricCard label="Tempo de conversa" value={Math.floor(data.talk_seconds/3600)+"h "+Math.floor(data.talk_seconds%3600/60)+"min"} icon={Clock} tone="green"/>
   </div>
   <AdminCard className="space-y-4 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
     <h3 className="text-sm font-semibold">Volume de ligações por período</h3>
     <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Agrupar ligações por">
      {periodOptions.map(option=><button key={option.id} type="button" aria-pressed={period===option.id} onClick={()=>setPeriod(option.id)}
       className={`rounded-md px-3 py-1.5 text-xs font-semibold ${period===option.id?"bg-primary text-primary-foreground":"text-muted-foreground hover:bg-muted"}`}>{option.label}</button>)}
     </div>
    </div>
    <div className="h-[280px] min-w-0 w-full">
     <ResponsiveContainer width="100%" height="100%">
      <BarChart data={series} margin={{left:-16,right:8,top:8,bottom:0}}>
       <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3"/>
       <XAxis dataKey="label" tick={{fontSize:10,fill:"var(--muted-foreground)"}} minTickGap={12}/>
       <YAxis allowDecimals={false} tick={{fontSize:10,fill:"var(--muted-foreground)"}}/>
       <Tooltip contentStyle={{backgroundColor:"var(--popover)",color:"var(--popover-foreground)",border:"1px solid var(--border)",borderRadius:8}}/>
       <Legend wrapperStyle={{fontSize:11}}/>
       <Bar name="Recebidas atendidas" dataKey="inbound_answered" fill="#16a34a" isAnimationActive={false} maxBarSize={32}/>
       <Bar name="Realizadas" dataKey="outbound" fill="#2563eb" isAnimationActive={false} maxBarSize={32}/>
       <Bar name="Saídas atendidas" dataKey="outbound_answered" fill="#0891b2" isAnimationActive={false} maxBarSize={32}/>
       <Bar name="Retornos concluídos" dataKey="returned" fill="#9333ea" isAnimationActive={false} maxBarSize={32}/>
      </BarChart>
     </ResponsiveContainer>
    </div>
    <div className="max-h-64 overflow-auto rounded-lg border border-border">
     <table className="w-full whitespace-nowrap text-xs">
      <thead className="sticky top-0 bg-muted text-muted-foreground"><tr>{["Período","Recebidas","Recebidas atendidas","Realizadas","Saídas atendidas","Retornos"].map((label,i)=><th key={label} scope="col" className={`px-3 py-2.5 font-semibold ${i?"text-right":"text-left"}`}>{label}</th>)}</tr></thead>
      <tbody>{series.map(row=><tr key={row.key} className="border-t border-border"><th scope="row" className="px-3 py-2 text-left font-medium">{row.label}</th>{[row.inbound,row.inbound_answered,row.outbound,row.outbound_answered,row.returned].map((value,i)=><td key={i} className="px-3 py-2 text-right tabular-nums">{value}</td>)}</tr>)}</tbody>
     </table>
    </div>
   </AdminCard>
   <AdminCard className="space-y-3 p-4">
    <div><h3 className="text-sm font-semibold">Desempenho por operadora</h3><p className="mt-1 text-xs text-muted-foreground">Atendimentos e saídas atribuídos ao funcionário vinculado ao ramal.</p></div>
    {data.operators.length===0?<p className="py-6 text-center text-xs text-muted-foreground">Nenhuma ligação no período.</p>:<div className="overflow-auto rounded-lg border border-border max-h-[420px]">
     <table className="w-full whitespace-nowrap text-xs">
      <thead className="sticky top-0 bg-muted text-muted-foreground"><tr>{["Operadora / Ramal","Recebidas atendidas","Tempo médio recebidas","Realizadas","Saídas atendidas","Tempo médio saídas","Retornos"].map((label,i)=><th scope="col" key={label} className={`px-3 py-2.5 font-semibold ${i?"text-right":"text-left"}`}>{label}</th>)}</tr></thead>
      <tbody>{data.operators.map(row=><tr key={row.id??"unknown"} className="border-t border-border">
       <th scope="row" className="px-3 py-3 text-left font-semibold">{row.name}{row.extensions&&<span className="mt-0.5 block font-normal text-muted-foreground">Ramal {row.extensions}</span>}</th>
       {[row.inbound_answered,formatPbxAverage(row.inbound_avg_seconds),row.outbound,row.outbound_answered,formatPbxAverage(row.outbound_avg_seconds),row.returned].map((value,i)=><td key={i} className="px-3 py-3 text-right tabular-nums">{value}</td>)}
      </tr>)}</tbody>
     </table>
    </div>}
    <p className="text-xs text-muted-foreground">Retorno: primeira saída atendida após uma ou mais chamadas recebidas não atendidas do mesmo número, dentro do período. Tentativas sem atendimento não contam como retorno.</p>
   </AdminCard>
   <AdminCard className="space-y-3 p-4"><h3 className="text-sm font-semibold">Distribuição das ligações</h3>{([{label:"Recebidas",value:data.inbound},{label:"Realizadas",value:data.outbound},{label:"Internas",value:data.internal}]).map(row=><div key={row.label} className="space-y-1"><div className="flex justify-between gap-2 text-xs"><span>{row.label}</span><span className="tabular-nums">{row.value}</span></div><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:(data.total?row.value/data.total*100:0)+"%"}}/></div></div>)}</AdminCard>
  </>}
  <AdminCard className="p-4"><PbxConnectionHistory organizationId={organizationId} viewerId={userId} periodDays={periodDays}/></AdminCard>
 </section>;
}
