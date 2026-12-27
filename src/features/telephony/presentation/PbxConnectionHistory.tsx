import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { formatDateTime } from "@/shared/domain/formatters";
import { localHistoryDate, historyFilterValues } from "../application/call-history";

type ConnectionRow = {
  extension_id:string; employee_id:string|null; employee_name:string|null; number:number;
  state:"online"|"offline"|"unknown"|"disabled"|"historical"; sampled_at:string|null;
  last_connected_at:string|null; last_disconnected_at:string|null; connected_seconds:number;
};
type ConnectionSession = {
  id:number; number:number; employee_name:string|null; connected_at:string; counted_until:string; last_confirmed_at:string;
  disconnected_at:string|null; end_reason:"offline"|"unknown"|"gap"|"reassigned"|null; connected_seconds:number;
};
type Summary = {snapshot_at:string;extensions:ConnectionRow[];sessions:ConnectionSession[];online_count:number;offline_count:number;unknown_count:number;connected_seconds:number};
const states:Record<ConnectionRow["state"],string>={online:"Conectado",offline:"Desconectado",unknown:"Sem confirmação",disabled:"Desativado",historical:"Histórico"};
const reasons:Record<NonNullable<ConnectionSession["end_reason"]>,string>={offline:"Desconectado",unknown:"Presença não confirmada",gap:"Telemetria interrompida",reassigned:"Ramal transferido"};
const duration=(value:number)=>{
  const seconds=Math.max(0, Math.floor(Number(value)||0));
  return Math.floor(seconds/3600)+"h "+Math.floor(seconds%3600/60)+"min "+seconds%60+"s";
};
const date=(value:string|null)=>value?formatDateTime(value,"—"):"—";
const tone=(state:ConnectionRow["state"])=>state==="online"?"text-emerald-600":state==="offline"?"text-red-600":"text-muted-foreground";

export function PbxConnectionHistory({organizationId,viewerId,employeeId,periodDays=30}:{organizationId:string;viewerId:string;employeeId?:string;periodDays?:number}){
  const days=Math.min(93,Math.max(1,periodDays));
  const today=new Date(),first=new Date(today);first.setDate(first.getDate()-days+1);
  const filters={from:localHistoryDate(first),to:localHistoryDate(today),direction:"",disposition:"",number:""};
  const client=useQueryClient();
  const [now,setNow]=useState(()=>Date.now());
  const query=useQuery({
    queryKey:["pbx","extension-connections",organizationId,viewerId,employeeId||"all",filters.from,filters.to],
    enabled:Boolean(organizationId&&viewerId),
    staleTime:600_000,refetchInterval:600_000,retry:false,
    queryFn:async({signal})=>{
      const range=historyFilterValues(organizationId,filters);
      const {data,error}=await (supabase as any).rpc("pbx_extension_connection_history_v1",{
        p_org:organizationId,p_employee:employeeId||null,p_from:range.from,p_to:range.to
      }).abortSignal(signal);
      if(error||!data)throw new Error("Não foi possível consultar as conexões.");
      return data as Summary;
    }
  });
  const data=query.data;
  useEffect(()=>{
    if(!organizationId||!viewerId)return;
    const refresh=()=>void client.invalidateQueries({queryKey:["pbx","extension-connections",organizationId,viewerId]});
    const channel=(supabase as any).channel("pbx-presence:"+organizationId+":"+viewerId+":"+(employeeId||"all"))
      .on("postgres_changes",{event:"*",schema:"public",table:"pbx_presence_revision",filter:"organization_id=eq."+organizationId},refresh)
      .subscribe((status:string)=>{if(status==="SUBSCRIBED")refresh();});
    return ()=>{void supabase.removeChannel(channel);};
  },[client,organizationId,viewerId,employeeId]);
  useEffect(()=>{
    setNow(Date.now());
    if(!data?.online_count)return;
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[data]);
  const expiry=(sample:string|null)=>sample?Date.parse(sample)+720_000:0;
  const liveState=(row:ConnectionRow):ConnectionRow["state"]=>row.state==="online"&&now>expiry(row.sampled_at)?"unknown":row.state;
  const elapsed=(sample:string|null)=>{
    if(!data||!sample||now>expiry(sample))return 0;
    return Math.max(0,Math.floor((now-Date.parse(data.snapshot_at))/1000))||0;
  };
  const online=data?.extensions.filter(row=>liveState(row)==="online")||[];
  const onlineSeconds=online.reduce((total,row)=>total+elapsed(row.sampled_at),0);
  return <section aria-label="Conexões dos ramais" className="space-y-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-sm font-bold text-foreground">{employeeId?"Acesso ao ramal":"Conexões dos ramais"}</h3>
      <span className="text-xs text-muted-foreground">Últimos {days} dias</span>
    </div>
    {query.isPending?<p role="status" className="text-xs text-muted-foreground">Consultando conexões...</p>:!data?<div className="text-xs text-muted-foreground"><p role="alert">Não foi possível consultar as conexões.</p><button type="button" className="mt-2 text-primary" onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[["Conectados",online.length],["Desconectados",data.offline_count],["Sem confirmação",data.unknown_count+data.online_count-online.length],["Tempo conectado",duration(data.connected_seconds+onlineSeconds)]].map(([label,value])=><div key={label} className="rounded-lg border border-border p-3"><div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-sm font-bold tabular-nums text-foreground">{value}</div></div>)}
      </div>
      {data.extensions.length===0?<p className="text-xs text-muted-foreground">Nenhum ramal ou histórico encontrado.</p>:<div className="max-h-80 overflow-auto rounded-lg border border-border">
        <table className="w-full min-w-[560px] text-left text-xs">
          <thead className="sticky top-0 bg-card text-muted-foreground"><tr>{["Ramal",...(employeeId?[]:["Funcionário"]),"Status","Última conexão","Última desconexão","Tempo no período"].map(label=><th key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-border">{data.extensions.map(row=><tr key={row.extension_id+":"+row.employee_id+":"+row.number}>
            <td className="px-3 py-2 font-semibold">{row.number}</td>{!employeeId&&<td className="px-3 py-2">{row.employee_name||(row.employee_id?"Funcionário não localizado":"Sem funcionário")}</td>}
            <td className={"px-3 py-2 font-semibold "+tone(liveState(row))}>{states[liveState(row)]}</td>
            <td className="whitespace-nowrap px-3 py-2">{date(row.last_connected_at)}</td>
            <td className="whitespace-nowrap px-3 py-2">{date(row.last_disconnected_at)}</td>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{duration(row.connected_seconds+(liveState(row)==="online"?elapsed(row.sampled_at):0))}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <h4 className="text-xs font-semibold text-foreground">Últimas sessões {employeeId?"registradas":"no período"}</h4>
      {data.sessions.length? <div className="max-h-72 overflow-auto rounded-lg border border-border">
        <table className="w-full min-w-[530px] text-left text-xs">
          <thead className="sticky top-0 bg-card text-muted-foreground"><tr>{["Ramal",...(employeeId?[]:["Funcionário"]),"Conexão","Desconexão","Duração"].map(label=><th key={label} className="px-3 py-2 font-semibold">{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-border">{data.sessions.map(row=><tr key={row.id}>
            <td className="px-3 py-2 font-semibold">{row.number}</td>{!employeeId&&<td className="px-3 py-2">{row.employee_name||"—"}</td>}
            <td className="whitespace-nowrap px-3 py-2">{date(row.connected_at)}</td>
            <td className="px-3 py-2">{row.disconnected_at?date(row.disconnected_at):row.end_reason?<>{reasons[row.end_reason]}<span className="block text-muted-foreground">Última confirmação: {date(row.counted_until)}</span></>:<>Em andamento<span className="block text-muted-foreground">Confirmado: {date(row.last_confirmed_at)}</span></>}</td>
            <td className="whitespace-nowrap px-3 py-2 tabular-nums">{duration(row.connected_seconds+(!row.end_reason?elapsed(row.last_confirmed_at):0))}</td>
          </tr>)}</tbody>
        </table>
      </div>:<p className="text-xs text-muted-foreground">Nenhuma sessão registrada.</p>}
      <p className="text-[11px] text-muted-foreground">Eventos do Asterisk em tempo real, com reconciliação a cada 10 minutos. Sem comunicação, a sessão fica sem confirmação; não inventamos uma desconexão.</p>
    </>}
  </section>;
}
