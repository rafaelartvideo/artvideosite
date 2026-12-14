import { useEffect,useRef,useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Mic,Play,Pause,ArrowDownLeft,ArrowUpRight,LoaderCircle } from "lucide-react";
import { supabase,supabaseUrl } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { AdminDialog,AdminIconButton,BtnSecondary,Section } from "@/shared/ui/admin/AdminLayout";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminRecordingPlayer } from "@/shared/ui/admin/AdminRecordingPlayer";
import { createRecordingsApi,formatRecordingDuration,type RecordingPage,type RecordingRow } from "@/features/telephony/application/recordings";
import { formatPbxNumber } from "@/features/telephony/domain/pbx-display";

const PAGE_SIZE=20;
const LOADING_DELAY_MS=700;
const directions={inbound:"Entrada",outbound:"Saída",internal:"Interna"};
export function RecordingsList({organizationId,customerId,phone,inModal}:{organizationId:string;customerId?:string;phone?:string;inModal:boolean}){
 const {user}=useAuth();
 const [url,setUrl]=useState(""),[selected,setSelected]=useState<RecordingRow|null>(null),[playing,setPlaying]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState("");
 const [fade,setFade]=useState(false);
 const request=useRef<AbortController|null>(null),audio=useRef<HTMLAudioElement|null>(null),scroll=useRef<HTMLDivElement|null>(null);
 useEffect(()=>()=>{request.current?.abort();},[]);
 const q=useInfiniteQuery({queryKey:["crm-customer-recordings",organizationId,user?.id,customerId,phone],initialPageParam:1,retry:false,staleTime:0,refetchOnMount:'always',refetchInterval:false,refetchOnWindowFocus:false,refetchOnReconnect:false,
  queryFn:async({signal,pageParam})=>{
   const {data,error}=await (phone?supabase.rpc("pbx_contact_recordings",{p_organization_id:organizationId,p_phone:phone,p_page:pageParam,p_page_size:PAGE_SIZE}):supabase.rpc("crm_customer_recordings",{p_organization_id:organizationId,p_customer_id:customerId,p_page:pageParam,p_page_size:PAGE_SIZE})).abortSignal(signal);
   if(error)throw error;return data as RecordingPage;
  },getNextPageParam:(last,pages)=>last.rows.length&&pages.length*PAGE_SIZE<(pages[0]?.total??0)?pages.length+1:undefined});
 const [showLoading,setShowLoading]=useState(false);
 const pending=q.isPending&&q.isFetching;
 useEffect(()=>{
  setShowLoading(false);
  if(!pending)return;
  const timer=window.setTimeout(()=>setShowLoading(true),LOADING_DELAY_MS);
  return()=>window.clearTimeout(timer);
 },[pending]);
 const rows=Array.from(new Map((q.data?.pages??[]).flatMap(p=>p.rows).map(row=>[row.id,row] as const)).values());
 const total=q.data?.pages[0]?.total??0;
 const updateFade=()=>{const el=scroll.current;if(el)setFade(el.scrollHeight-el.clientHeight-el.scrollTop>4);};
 useEffect(()=>{const el=scroll.current;if(!el)return;updateFade();const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(updateFade):null;observer?.observe(el);if(el.firstElementChild)observer?.observe(el.firstElementChild);return()=>observer?.disconnect();},[rows.length,q.isFetchingNextPage,q.isPending]);
 const play=async(row:RecordingRow)=>{
  if(selected?.id===row.id&&url&&audio.current&&!audio.current.error){
   const media=audio.current;if(media.paused){if(media.ended)media.currentTime=0;void media.play().catch(()=>setError("Não foi possível reproduzir. Tente abrir a gravação novamente."));}else media.pause();return;
  }
  request.current?.abort();audio.current?.pause();const ctl=new AbortController();request.current=ctl;
  setBusy(row.id);setError("");setUrl("");setPlaying(false);setSelected(row);
  try{const value=await createRecordingsApi(supabase,organizationId,ctl.signal).playback(row.id,supabaseUrl);if(!ctl.signal.aborted)setUrl(value);}
  catch{if(!ctl.signal.aborted)setError("Não foi possível acessar a gravação.");}
  finally{if(!ctl.signal.aborted)setBusy("");}
 };
 const loadMore=()=>{if(q.hasNextPage&&!q.isFetchingNextPage&&!q.isFetchNextPageError)void q.fetchNextPage();};
 return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">{!phone&&<span>Gravações dos números vinculados exclusivamente ao cliente.</span>}<span className="tabular-nums" aria-live="polite">{q.isPending||q.isError?"—":rows.length+" de "+total+" gravações"}</span></div>
  <div className={"relative min-h-0 flex-1 "+(!inModal&&q.isPending?"min-h-24":"")}>
   <div ref={scroll} onScroll={updateFade} className={(inModal?"h-full":"max-h-[380px]")+" overflow-y-auto"} aria-busy={q.isPending}>
    {!q.isPending&&<AdminProgressiveTable square loadedCount={rows.length} totalCount={total} hasMore={!!q.hasNextPage} loadingMore={q.isFetchingNextPage} loadMoreError={q.isFetchNextPageError} onLoadMore={loadMore} onRetry={()=>void q.fetchNextPage()}>
     {rows.length>0&&<div className={phone?"min-w-0":"overflow-x-auto"}><table className={phone?"w-full table-fixed text-left text-xs [&_th]:!px-2 [&_th]:!py-2.5 [&_td]:!px-2 [&_td]:!py-2.5":"w-full min-w-[650px] text-left text-xs"}>
      <thead className="border-b border-border bg-muted/40 text-muted-foreground"><tr>{(phone?["Data / hora","Tipo","Duração","Funcionário","Ações"]:["Data / hora","Tipo","Número","Duração","Funcionário","Ações"]).map(label=><th key={label} scope="col" className={(phone?"px-1.5 py-3 break-words ":"whitespace-nowrap px-3 py-3 ")+"font-semibold "+(label==="Ações"?"text-right "+(phone?"w-[76px] whitespace-nowrap !text-center":""):phone&&label==="Data / hora"?"w-[27%]":phone&&label==="Duração"?"w-[18%]":phone&&label==="Tipo"?"w-[20%]":"")}>{label}</th>)}</tr></thead>
      <tbody>{rows.map(row=><tr key={row.id} className={"border-b border-border/60 last:border-0 hover:bg-muted/40 "+(selected?.id===row.id?"bg-primary/5":"")}>
       <td className={(phone?"break-words px-1.5":"whitespace-nowrap px-3")+" py-2.5 tabular-nums"}>{new Date(row.started_at).toLocaleString("pt-BR")}</td>
       <td className={(phone?"break-words px-1.5":"px-3")+" py-2.5"}><span className="inline-flex items-center gap-1 whitespace-nowrap">{row.scope==="inbound"?<ArrowDownLeft size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400"/>:row.scope==="outbound"?<ArrowUpRight size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400"/>:null}{directions[row.scope]??"—"}</span></td>{!phone&&<td className="whitespace-nowrap px-3 py-2.5">{row.contact_number?formatPbxNumber(row.contact_number):"—"}</td>}
       <td className={(phone?"px-1.5":"whitespace-nowrap px-3")+" py-2.5 tabular-nums"}>{formatRecordingDuration(row.duration_seconds)}</td>
       <td className={(phone?"break-words px-1.5":"px-3")+" py-2.5"}>{row.employee_name||"—"}</td>
       <td className={(phone?"!px-2 text-center":"px-3 text-right")+" py-2.5"}><AdminIconButton ariaLabel={selected?.id===row.id&&playing?"Pausar gravação":"Reproduzir gravação"} title={selected?.id===row.id&&playing?"Pausar":"Reproduzir"} variant="tertiary" className="!size-9 shrink-0 !rounded-lg" disabled={!!busy} loading={busy===row.id} onClick={()=>void play(row)}>{selected?.id===row.id&&playing?<Pause size={16}/>:<Play size={16}/>}</AdminIconButton></td>
      </tr>)}</tbody>
     </table></div>}
     {q.isError&&!rows.length?<div className="flex flex-col items-center gap-2 py-6 text-xs text-muted-foreground"><p role="alert">Não foi possível consultar as gravações.</p><BtnSecondary onClick={()=>void q.refetch()}>Tentar novamente</BtnSecondary></div>:!q.isPending&&!rows.length?<p className="py-8 text-center text-sm text-muted-foreground">{phone?"Nenhuma gravação encontrada para este contato.":"Nenhuma gravação disponível."}</p>:null}
    </AdminProgressiveTable>}
   </div>
   {pending&&showLoading&&<div role="status" aria-label="Consultando gravações" className="pointer-events-none absolute inset-0 flex items-center justify-center text-primary"><LoaderCircle aria-hidden="true" size={20} className="animate-spin"/></div>}
   {fade&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-card to-transparent"/>}
  </div>
  {rows.length>0&&<div className="shrink-0 space-y-1.5">
   <div className="min-h-[16px] truncate text-xs font-medium text-muted-foreground">{selected?new Date(selected.started_at).toLocaleString("pt-BR")+" · "+(selected.employee_name??directions[selected.scope]):"Reprodução"}</div>
   <AdminRecordingPlayer src={url} durationSeconds={selected?.duration_seconds??0} audioRef={audio} playOnLoad onPlayingChange={setPlaying} onError={()=>setError("Áudio indisponível. Selecione a gravação novamente.")}/>
   <p className="min-h-[16px] text-xs text-destructive" role="status">{error}</p>
  </div>}
 </div>;
}
export function CustomerRecordings({organizationId,customerId,asButton=false,className,labelClassName}:{organizationId:string;customerId?:string|null;asButton?:boolean;className?:string;labelClassName?:string}){
 const {activeOrganizationId,hasPermission,user}=useAuth();const [open,setOpen]=useState(false);
 if(!customerId||!user?.id||activeOrganizationId!==organizationId||!hasPermission("customers.view")||!hasPermission("pbx.recordings.view"))return null;
 const list=<RecordingsList key={organizationId+":"+customerId+":"+user.id} organizationId={organizationId} customerId={customerId} inModal={asButton}/>;
 if(!asButton)return <Section title="Gravações de ligações" actions={<BtnSecondary onClick={()=>setOpen(v=>!v)}>{open?"Recolher":"Ver gravações"}</BtnSecondary>}>{open?list:<p className="text-xs text-muted-foreground">Consulte as chamadas gravadas deste cliente.</p>}</Section>;
 return <><button type="button" title="Gravações do cliente" aria-label="Gravações do cliente" className={className||"inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-primary"} onClick={()=>setOpen(true)}><Mic size={14}/><span className={labelClassName}>Gravações</span></button>{open&&<AdminDialog open onClose={()=>setOpen(false)} title="Gravações do cliente" className="max-w-5xl h-[min(560px,calc(100dvh_-_1.5rem))]" bodyClassName="flex min-h-0 flex-col !overflow-hidden">{list}</AdminDialog>}</>;
}
