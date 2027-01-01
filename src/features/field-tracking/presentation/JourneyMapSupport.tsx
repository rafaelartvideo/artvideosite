import {useEffect,useMemo,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {CircleMarker,Tooltip,Popup,useMap} from "react-leaflet";
import {ExternalLink,PanelTop,X,Info} from "lucide-react";
import {AdminDialog,AdminButton,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {PortalContainerProvider} from "@/shared/ui/primitives/portal-container";
import {LoadingState} from "@/shared/ui/admin/AdminFeedback";
import {useDetachedOrderEditor} from "@/features/orders/presentation/useDetachedOrderEditor";
import {supabase} from "@/lib/supabase";
import {summarizeStationaryPeriods,summarizeMovingSeconds,summarizeGpsCoverage} from "../domain/field-trip.mjs";
import {mergeJourneyPoints,lastPointId,POINTS_PAGE,POINTS_MAX} from "../domain/journey-points.mjs";
import type {Shift} from "../infrastructure/logistics.repository";

export type JourneyGpsPoint={id:number;latitude:number;longitude:number;accuracy_m:number|null;speed_mps?:number|null;recorded_at:string};
type StationaryStop={latitude:number;longitude:number;startedAt:string;endedAt:string;durationSeconds:number};
export const journeyMapDialogWidth="!w-[min(1120px,calc(100vw-2rem))] !max-w-[min(1120px,calc(100vw-2rem))] !h-[min(720px,calc(100dvh-2rem))] !max-h-[calc(100dvh-2rem)]";
export const journeyMapDialogBody="flex min-h-0 flex-col !overflow-hidden !p-3";
/** Leaflet needs a real container size after the CRM preparation animation and window resize. */
export function JourneyMapResize(){const map=useMap();useEffect(()=>{const node=map.getContainer();const resize=()=>map.invalidateSize({pan:false,debounceMoveend:true});resize();const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(resize):null;observer?.observe(node);return()=>observer?.disconnect();},[map]);return null;}
export function JourneyMapDialog({children,onClose,footer,preparing=false,preparingError,onRetry,preparingKey}:{children:ReactNode;onClose:()=>void;footer?:ReactNode;preparing?:boolean;preparingError?:string|null;onRetry?:()=>void;preparingKey?:string}){
 const {detached,detach,reintegrate}=useDetachedOrderEditor("Mapa da jornada");
 const close=()=>{if(detached)reintegrate();onClose();};
 return detached?createPortal(<PortalContainerProvider container={detached.host.ownerDocument.body}><section className="flex h-dvh min-h-0 flex-col bg-background text-foreground"><header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4"><h1 className="text-base font-bold">Mapa da jornada</h1><div className="flex items-center gap-2"><AdminButton size="sm" variant="secondary" onClick={reintegrate}><PanelTop size={15}/> Reintegrar ao CRM</AdminButton><AdminIconButton variant="ghost" ariaLabel="Fechar" onClick={close}><X size={16}/></AdminIconButton></div></header><div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">{children}</div>{footer&&<div className="shrink-0 border-t border-border bg-muted/60 p-4">{footer}</div>}</section></PortalContainerProvider>,detached.host):<AdminDialog open title="Mapa da jornada" onClose={close} className={journeyMapDialogWidth} bodyClassName={journeyMapDialogBody} minimizable={false} nestedScrollAssist headerActions={preparing||preparingError?undefined:<AdminIconButton ariaLabel="Destacar janela" title="Destacar janela" className="admin-desktop-window-control hidden md:inline-flex" onClick={detach}><ExternalLink size={16}/></AdminIconButton>} footer={footer}>
  {preparingError?<div className="grid flex-1 place-content-center justify-items-center gap-3 text-center"><p role="alert" className="text-sm">{preparingError}</p>{onRetry&&<AdminButton variant="secondary" onClick={onRetry}>Tentar novamente</AdminButton>}</div>
   :preparing?<div className="grid flex-1 place-content-center"><LoadingState text="Preparando mapa..."/></div>:null}
  <div key={preparingKey} className={preparing||preparingError?"hidden":"contents"}>{children}</div>
 </AdminDialog>;
}
export function useJourneyGpsPoints(org:string,shiftId:string,shift?:Shift){
 const client=useQueryClient();
 const queryKey=["journey-map-points",org,shiftId,shift?.tracker_id,shift?.started_at];
 return useQuery({queryKey,enabled:Boolean(shift&&!shift.start_pending),staleTime:15000,refetchInterval:shift?.ended_at?false:15000,refetchIntervalInBackground:false,retry:false,queryFn:async()=>{
  const s=shift!;let points=client.getQueryData<JourneyGpsPoint[]>(queryKey)??[];let after=lastPointId(points);
  for(let page=0;page<POINTS_MAX/POINTS_PAGE;page++){
   const {data,error}=await supabase.from("field_tracking_points").select("id,latitude,longitude,accuracy_m,speed_mps,recorded_at").eq("organization_id",org).eq("unit_id",s.tracker_id).gte("recorded_at",s.started_at).lte("recorded_at",s.ended_at??new Date().toISOString()).gt("id",after).order("id",{ascending:true}).limit(POINTS_PAGE);
   if(error)throw error;
   const rows=(data??[]) as JourneyGpsPoint[];
   points=mergeJourneyPoints(points,rows) as JourneyGpsPoint[];
   if(rows.length<POINTS_PAGE)break;
   after=rows[rows.length-1].id;
  }
  return points;
 }});
}
export const isCompletedMapJob=(j:{status:string;kind?:string})=>j.status==="received"||j.status==="delivered"||(j.kind==="pickup"&&j.status==="collected");
export function useJourneyMapStats(jobs:{status:string;kind?:string}[],points?:JourneyGpsPoint[]){
 return useMemo(()=>{const active=jobs.filter(j=>j.status!=="cancelled");const completed=active.filter(isCompletedMapJob).length;const stationary=summarizeStationaryPeriods(points??[]) as {stops:StationaryStop[];totalSeconds:number};const coverage=summarizeGpsCoverage(points??[]);const movingSeconds=summarizeMovingSeconds(points??[]);return {pending:active.length-completed,completed,movingSeconds,...coverage,...stationary};},[jobs,points]);
}
const duration=(seconds:number)=>{const mins=Math.floor(seconds/60);return mins>=60?Math.floor(mins/60)+"h "+String(mins%60).padStart(2,"0")+"min":mins+" min";};
export function JourneyMapStats({stats,hasGps,active=false}:{stats:ReturnType<typeof useJourneyMapStats>;hasGps:boolean;active?:boolean}){
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{if(!active)return;setNow(Date.now());const t=setInterval(()=>setNow(Date.now()),15000);return()=>clearInterval(t);},[active]);
 const age=stats.lastFix?Math.max(0,Math.floor((now-stats.lastFix)/1000)):null;
 const stale=active&&(age===null||age>120);
 const [showDetails,setShowDetails]=useState(false);
 const partial=stale||stats.gaps>0;
 const details=[stale?(age===null?"Aguardando GPS":"GPS sem atualização há "+duration(age)):"",stats.gaps>0?duration(stats.missingSeconds)+" sem cobertura entre registros ("+stats.gaps+" "+(stats.gaps===1?"lacuna":"lacunas")+")":"",partial?"Tempo sem sinal não contabilizado. Histórico parcial.":""].filter(Boolean).join(". ");
 return <div className="relative grid shrink-0 grid-cols-2 items-stretch gap-2 text-xs sm:grid-cols-4 sm:text-sm">{[{label:"Paradas pendentes",value:stats.pending,color:"text-blue-600 dark:text-blue-400"},{label:"Paradas concluídas",value:stats.completed,color:"text-emerald-600 dark:text-emerald-400"},{label:"Em movimento (GPS)",value:hasGps?duration(stats.movingSeconds):"—",color:"text-foreground"},{label:"Tempo parado (GPS)",value:hasGps?duration(stats.totalSeconds):"—",color:"text-amber-600 dark:text-amber-400"}].map(x=><div key={x.label} className="min-w-0 rounded-lg border border-border bg-muted/30 px-2.5 py-1.5"><div className="flex items-center gap-1"><p className="min-w-0 text-[11px] leading-tight text-muted-foreground">{x.label}</p>{x.label==="Tempo parado (GPS)"&&partial&&<button type="button" className="shrink-0 rounded text-amber-600 dark:text-amber-400" aria-label="Detalhes da cobertura GPS" aria-expanded={showDetails} onClick={()=>setShowDetails(v=>!v)} title={details}><Info size={14}/></button>}</div><strong className={"text-base leading-tight tabular-nums "+x.color}>{x.value}</strong>{x.label==="Tempo parado (GPS)"&&partial&&<span className="ml-1 text-[10px] text-muted-foreground">parcial</span>}</div>)}{showDetails&&partial&&<div role="status" className="absolute right-0 top-full z-[500] mt-1 w-[min(100%,300px)] rounded-lg border border-border bg-card p-2.5 text-xs shadow-lg"><div className="flex items-start gap-2"><p className="flex-1">{details}</p><button type="button" aria-label="Fechar detalhes GPS" onClick={()=>setShowDetails(false)}><X size={14}/></button></div></div>}</div>;
}
const eventTime=(value?:string|null)=>value?new Date(value).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"";
export function StopEventsPopup({title,job}:{title:string;job?:{kind?:string;arrived_at?:string|null;collected_at?:string|null;finished_at?:string|null}}){
 const events=[["Chegada",job?.arrived_at],[job?.kind==="pickup"?"Coleta":"Saída para entrega",job?.collected_at],[job?.kind==="pickup"?"Recebimento":"Entrega",job?.finished_at]].filter(([,at])=>at);
 return <Popup><strong>{title}</strong>{events.length?events.map(([label,at])=><div key={label}>{label}: {eventTime(at)}</div>):<div>Sem eventos registrados.</div>}</Popup>;
}
/** Início e fim do percurso realmente registrado. Lacunas entre trechos não são preenchidas. */
export function ObservedEndpoints({trace,finished}:{trace:[number,number][][];finished:boolean}){
 const points=trace.flat();
 if(!points.length)return null;
 return <><CircleMarker center={points[0]} radius={6} pathOptions={{color:"#059669",fillColor:"#ffffff",fillOpacity:1,weight:3}}><Tooltip>Início do percurso (GPS)</Tooltip></CircleMarker>{finished&&points.length>1&&<CircleMarker center={points[points.length-1]} radius={6} pathOptions={{color:"#059669",fillColor:"#059669",fillOpacity:1,weight:3}}><Tooltip>Fim do percurso (GPS)</Tooltip></CircleMarker>}</>;
}
export function StationaryMarkers({stops}:{stops:StationaryStop[]}){
 return <>{stops.map(s=><CircleMarker key={s.startedAt} center={[s.latitude,s.longitude]} radius={10} pathOptions={{color:"#b45309",fillColor:"#f59e0b",fillOpacity:.9,weight:3}}><Tooltip permanent direction="top" offset={[0,-9]}>STOP · {duration(s.durationSeconds)}</Tooltip><Popup><strong>Parado por {duration(s.durationSeconds)}</strong><div>Início: {new Date(s.startedAt).toLocaleString("pt-BR")}</div><div>Último registro: {new Date(s.endedAt).toLocaleString("pt-BR")}</div><small>Estimativa pelo GPS.</small></Popup></CircleMarker>)}</>;
}
export function StationaryLegend(){return <span className="inline-flex items-center gap-1.5" title="Período observado de pelo menos 1 minuto em até 50 metros. Lacunas de GPS não são somadas."><span className="size-2.5 rounded-full bg-amber-500"/>STOP · tempo parado observado</span>;}
