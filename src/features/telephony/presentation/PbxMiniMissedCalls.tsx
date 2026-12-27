import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LoaderCircle, Phone, PhoneMissed, RefreshCw } from "lucide-react";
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
 const [today,setToday]=useState(()=>localHistoryDate(new Date()));
 const queryPrefix=["pbx","mini-missed",activeOrganizationId,user?.id] as const;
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
 const query=useInfiniteQuery({
  queryKey:[...queryPrefix,today],
  initialPageParam:1,
  getNextPageParam:(lastPage,allPages)=>allPages.length*PAGE_SIZE<lastPage.count&&lastPage.rows.length?allPages.length+1:undefined,
  enabled:Boolean(activeOrganizationId&&user?.id),
  staleTime:60_000,
  refetchInterval:60_000,
  queryFn:async({signal,pageParam:page})=>{
   const start=new Date(today+"T00:00:00");start.setDate(start.getDate()-29);
   const {from,to}=historyFilterValues(activeOrganizationId,{from:localHistoryDate(start),to:today,direction:"inbound",disposition:"",number:""});
   const {data,error}=await pbxRequest(requestSignal=>supabase.rpc("pbx_mini_missed_groups",{
    p_org:activeOrganizationId!,p_from:from,p_to:to,p_page:page
   }).abortSignal(requestSignal),"Chamadas não atendidas",{signal});
   if(error||!data||!Array.isArray(data.rows)||!Number.isSafeInteger(data.count)||!Number.isSafeInteger(data.totalCalls))throw new Error("Não foi possível consultar as chamadas não atendidas.");
   return data as MissedResult;
  },
 });
 const first=query.data?.pages[0];
 const rows=[...new Map(query.data?.pages.flatMap(page=>page.rows).map(row=>[row.id,row] as const)??[]).values()];
 return {organizationId:activeOrganizationId,rows,count:first?.count,totalCalls:first?.totalCalls,loading:query.isPending,fetching:query.isFetching,loadingMore:query.isFetchingNextPage,moreError:query.isFetchNextPageError,hasMore:query.hasNextPage,error:query.isError&&!first,loadMore:()=>{if(query.hasNextPage&&!query.isFetching)void query.fetchNextPage({cancelRefetch:false});},refresh:()=>void query.refetch()};
}

export function PbxMiniMissedCalls({history,canReturn,onReturn,ownLineNumbers}:{
 history:ReturnType<typeof useMiniPbxMissedCalls>;
 canReturn:boolean;
 onReturn:(number:string)=>void;
 ownLineNumbers:readonly string[];
}){
 const cards=usePbxSavedContactCards(history.organizationId,true,history.rows.map(row=>row.source).filter(number=>!isOwnPbxLine(number,ownLineNumbers)));
 const scrollRef=useRef<HTMLDivElement>(null);
 const [fade,setFade]=useState(false);
 const checkScroll=()=>{
  const area=scrollRef.current;
  if(!area)return;
  const remaining=area.scrollHeight-area.scrollTop-area.clientHeight;
  setFade(remaining>4);
  if(remaining<120&&history.hasMore&&!history.fetching&&!history.moreError)history.loadMore();
 };
 useLayoutEffect(()=>{
  const area=scrollRef.current;if(!area)return;
  checkScroll();
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(checkScroll);
  observer?.observe(area);
  if(area.firstElementChild)observer?.observe(area.firstElementChild);
  return()=>observer?.disconnect();
 },[history.rows.length,history.hasMore,history.fetching,history.moreError,history.loading]);
 return <div className="flex h-full min-h-0 flex-col gap-3">
  <div className="flex shrink-0 items-center justify-between gap-2">
   <div><h3 className="flex items-center gap-1.5 text-sm font-bold"><PhoneMissed size={16} className="text-red-600 dark:text-red-400"/> Não atendidas</h3><p className="mt-0.5 text-xs text-muted-foreground">Recebidas · últimos 30 dias · por número</p></div>
   {history.fetching&&!history.loadingMore&&<LoaderCircle size={15} className="animate-spin text-muted-foreground"/>}
  </div>
  <div className="relative min-h-0 flex-1"><div ref={scrollRef} onScroll={checkScroll} tabIndex={0} aria-label="Lista de chamadas não atendidas" className="h-full overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
  {history.loading?<div className="flex justify-center py-8"><LoaderCircle size={23} className="animate-spin text-primary"/></div>:history.error?<div role="alert" className="space-y-2 py-4 text-center text-xs text-destructive">Não foi possível consultar o histórico.<button type="button" className="mx-auto flex items-center gap-1.5 text-primary" onClick={history.refresh}><RefreshCw size={14}/> Tentar novamente</button></div>:!history.rows.length?<p className="py-8 text-center text-sm text-muted-foreground">Nenhuma chamada não atendida.</p>:<div className="divide-y divide-border rounded-lg border border-border">
   {history.rows.map(row=>{
    const number=isOwnPbxLine(row.source,ownLineNumbers)?"":row.source;
    const contact=cards[pbxContactPhoneKey(number)];
    const valid=Boolean(normalizeNationalDestination(number));
    const enabled=canReturn&&valid;
    return <div key={row.id} className="flex min-w-0 items-center gap-2 p-2.5">
     <ContactPhotoPreview url={contact?.avatarUrl} name={contact?.name||formatPbxNumber(number)} className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-red-500/10 text-red-600 dark:text-red-400"><PhoneMissed size={16}/>{contact?.avatarUrl&&<img src={contact.avatarUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" onError={event=>{event.currentTarget.hidden=true;}}/>}</ContactPhotoPreview>
     <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{contact?.name||formatPbxNumber(number)||"Número não identificado"}</p>{contact?.name&&<p className="truncate text-xs text-muted-foreground">{formatPbxNumber(number)}</p>}<p className="text-[11px] text-muted-foreground">Última: {new Date(row.started_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"})}</p></div>
     {row.attempts>1&&<span className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-red-500/10 px-2 py-1 text-xs font-semibold text-red-600 dark:text-red-400" title={row.attempts+" chamadas não atendidas"} aria-label={row.attempts+" chamadas não atendidas"}>{row.attempts}</span>}
     <button type="button" disabled={!enabled} aria-label={"Retornar ligação para "+(contact?.name||formatPbxNumber(number)||"número não identificado")} title={!valid?"Número indisponível":!canReturn?"Conecte um ramal autorizado e aguarde o fim da chamada atual":"Retornar ligação"} onClick={()=>onReturn(number)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-40 dark:text-emerald-400"><Phone size={16}/></button>
    </div>;
   })}
  </div>}
  {history.loadingMore&&<div role="status" aria-label="Carregando mais chamadas" className="flex justify-center py-3"><LoaderCircle size={16} className="animate-spin text-muted-foreground"/></div>}
  {history.moreError&&<button type="button" onClick={history.loadMore} className="w-full py-3 text-xs text-primary">Tentar carregar mais chamadas</button>}
  {!history.loadingMore&&!history.moreError&&history.hasMore&&<button type="button" onClick={history.loadMore} className="w-full py-3 text-xs text-muted-foreground hover:text-primary">Carregar mais chamadas</button>}
  </div>
  {(fade||history.hasMore)&&!history.loadingMore&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 flex h-8 items-end justify-center bg-gradient-to-t from-card via-card/60 to-transparent"><ChevronDown size={15} className="text-muted-foreground"/></div>}
  </div>
  {history.count!==undefined&&!history.error&&<div className="shrink-0 text-xs text-muted-foreground">{history.count} {history.count===1?"número":"números"} · {history.totalCalls} {history.totalCalls===1?"chamada":"chamadas"}</div>}
 </div>;
}
