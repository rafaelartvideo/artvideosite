import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, LoaderCircle, Phone, PhoneMissed, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { pbxRequest } from "../application/pbx-request";
import { historyFilterValues, localHistoryDate } from "../application/call-history";
import { pbxContactPhoneKey, usePbxSavedContactCards } from "../application/pbx-saved-contact-cards";
import { formatPbxNumber, isOwnPbxLine } from "../domain/pbx-display";
import { normalizeNationalDestination } from "../application/outbound-dialing";

const PAGE_SIZE=10;
type MissedGroup={id:string;source:string;started_at:string;attempts:number};
type MissedResult={rows:MissedGroup[];count:number;totalCalls:number};
export function useMiniPbxMissedCalls(){
 const {activeOrganizationId,user}=useAuth();
 const queryClient=useQueryClient();
 const [page,setPage]=useState(1);
 const [today,setToday]=useState(()=>localHistoryDate(new Date()));
 const queryPrefix=["pbx","mini-missed",activeOrganizationId,user?.id] as const;
 useEffect(()=>{
  setPage(1);
 },[activeOrganizationId,user?.id,today]);
 useEffect(()=>{
  if(!activeOrganizationId||!user?.id)return;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const refresh=()=>{
   if(timer)return;
   timer=setTimeout(()=>{timer=undefined;void queryClient.invalidateQueries({queryKey:queryPrefix});},500);
  };
  const channel=supabase.channel(`pbx-mini-missed:${activeOrganizationId}:${user.id}`)
    .on("postgres_changes",{event:"*",schema:"public",table:"pbx_call_logs",filter:"organization_id=eq."+activeOrganizationId},refresh)
    .subscribe(status=>{if(status==="SUBSCRIBED")refresh();});
  const tick=()=>setToday(localHistoryDate(new Date()));
  const interval=setInterval(tick,60_000);
  const resume=()=>{tick();if(document.visibilityState!=="hidden")refresh();};
  window.addEventListener("focus",resume);
  document.addEventListener("visibilitychange",resume);
  return()=>{if(timer)clearTimeout(timer);clearInterval(interval);window.removeEventListener("focus",resume);document.removeEventListener("visibilitychange",resume);void supabase.removeChannel(channel);};
 },[activeOrganizationId,user?.id,queryClient]);
 const query=useQuery({
  queryKey:[...queryPrefix,today,page],
  enabled:Boolean(activeOrganizationId&&user?.id),
  staleTime:60_000,
  refetchInterval:60_000,
  queryFn:async({signal})=>{
   const start=new Date(today+"T00:00:00");start.setDate(start.getDate()-29);
   const {from,to}=historyFilterValues(activeOrganizationId,{from:localHistoryDate(start),to:today,direction:"inbound",disposition:"",number:""});
   const {data,error}=await pbxRequest(requestSignal=>supabase.rpc("pbx_mini_missed_groups",{
    p_org:activeOrganizationId!,p_from:from,p_to:to,p_page:page
   }).abortSignal(requestSignal),"Chamadas não atendidas",{signal});
   if(error||!data||!Array.isArray(data.rows)||!Number.isSafeInteger(data.count)||!Number.isSafeInteger(data.totalCalls))throw new Error("Não foi possível consultar as chamadas não atendidas.");
   return data as MissedResult;
  },
  placeholderData:(previous,previousQuery)=>previousQuery?.queryKey[2]===activeOrganizationId&&previousQuery?.queryKey[3]===user?.id?previous:undefined,
 });
 const count=query.data?.count;
 useEffect(()=>{if(count!==undefined&&page>Math.max(1,Math.ceil(count/PAGE_SIZE)))setPage(Math.max(1,Math.ceil(count/PAGE_SIZE)));},[count,page]);
 return {organizationId:activeOrganizationId,rows:query.data?.rows??[],count,totalCalls:query.data?.totalCalls,page,setPage,loading:query.isPending,fetching:query.isFetching,error:query.isError,refresh:()=>void query.refetch()};
}

export function PbxMiniMissedCalls({history,canReturn,onReturn,ownLineNumbers}:{
 history:ReturnType<typeof useMiniPbxMissedCalls>;
 canReturn:boolean;
 onReturn:(number:string)=>void;
 ownLineNumbers:readonly string[];
}){
 const cards=usePbxSavedContactCards(history.organizationId,true,history.rows.map(row=>row.source).filter(number=>!isOwnPbxLine(number,ownLineNumbers)));
 const pages=Math.max(1,Math.ceil((history.count??0)/PAGE_SIZE));
 return <div className="space-y-3">
  <div className="flex items-center justify-between gap-2">
   <div><h3 className="flex items-center gap-1.5 text-sm font-bold"><PhoneMissed size={16} className="text-red-600 dark:text-red-400"/> Não atendidas</h3><p className="mt-0.5 text-xs text-muted-foreground">Recebidas · últimos 30 dias · por número</p></div>
   {history.fetching&&<LoaderCircle size={15} className="animate-spin text-muted-foreground"/>}
  </div>
  {history.loading?<div className="flex justify-center py-8"><LoaderCircle size={23} className="animate-spin text-primary"/></div>:history.error?<div role="alert" className="space-y-2 py-4 text-center text-xs text-destructive">Não foi possível consultar o histórico.<button type="button" className="mx-auto flex items-center gap-1.5 text-primary" onClick={history.refresh}><RefreshCw size={14}/> Tentar novamente</button></div>:!history.rows.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma chamada não atendida.</p>:<div className="divide-y divide-border rounded-lg border border-border">
   {history.rows.map(row=>{
    const number=isOwnPbxLine(row.source,ownLineNumbers)?"":row.source;
    const contact=cards[pbxContactPhoneKey(number)];
    const valid=Boolean(normalizeNationalDestination(number));
    const enabled=canReturn&&valid&&!history.fetching;
    return <div key={row.id} className="flex min-w-0 items-center gap-2 p-2.5">
     <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400"><PhoneMissed size={16}/></span>
     <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{contact?.name||formatPbxNumber(number)||"Número não identificado"}</p>{contact?.name&&<p className="truncate text-xs text-muted-foreground">{formatPbxNumber(number)}</p>}<p className="text-[11px] text-muted-foreground">Última: {new Date(row.started_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"})}</p></div>
     {row.attempts>1&&<span className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-red-500/10 px-2 py-1 text-xs font-semibold text-red-600 dark:text-red-400" title={row.attempts+" chamadas não atendidas"} aria-label={row.attempts+" chamadas não atendidas"}>{row.attempts}</span>}
     <button type="button" disabled={!enabled} aria-label={"Retornar ligação para "+(contact?.name||formatPbxNumber(number)||"número não identificado")} title={!valid?"Número indisponível":!canReturn?"Conecte um ramal autorizado e aguarde o fim da chamada atual":"Retornar ligação"} onClick={()=>onReturn(number)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"><Phone size={16}/></button>
    </div>;
   })}
  </div>}
  {history.count!==undefined&&!history.error&&<div className="flex items-center justify-between text-xs text-muted-foreground"><span>{history.count} {history.count===1?"número":"números"} · {history.totalCalls} {history.totalCalls===1?"chamada":"chamadas"}</span>{pages>1&&<div className="flex items-center gap-1"><button type="button" aria-label="Página anterior" disabled={history.page<=1||history.fetching} onClick={()=>history.setPage(p=>Math.max(1,p-1))} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ChevronLeft size={16}/></button><span>{history.page}/{pages}</span><button type="button" aria-label="Próxima página" disabled={history.page>=pages||history.fetching} onClick={()=>history.setPage(p=>p+1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ChevronRight size={16}/></button></div>}</div>}
 </div>;
}
