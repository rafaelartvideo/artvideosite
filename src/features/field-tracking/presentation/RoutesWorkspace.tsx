import {LiveVehicleMarker} from "./LiveVehicleMarker";
import {LogisticsEquipmentDetails,useLogisticsEquipment} from "./LogisticsEquipmentDetails";
import {useEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {CircleMarker,MapContainer,TileLayer,Tooltip,useMap,useMapEvents} from "react-leaflet";
import {ArrowDown,ArrowUp,MapPin,Plus,Trash2,Maximize2,LoaderCircle,X} from "lucide-react";
import {JourneyOriginFields,JourneySchedule,useJourneyCepPreview,useAutomaticJourneyPoints} from "./JourneyOriginFields";
import {myShiftJobs} from "../infrastructure/logistics-pilot.repository";
import {AdminButton,AdminCard,AdminDialog,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {notifyAdmin} from "@/shared/ui/admin/AdminFeedback";
import {systemErrorMessage} from "@/shared/domain/error-message";
import {evaluateRoute,optimizeRoute,MAX_ROUTE_STOPS} from "../domain/route-planner.mjs";
import type {FieldTrackingUnit} from "../domain/field-tracking";
import {listFleet} from "../infrastructure/logistics.repository";
import {advanceJob,listJobs,jobReference,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
import {NewPreorderPickup} from "./LogisticsPreorder";
import {NavigationLinks} from "./NavigationLinks";
import {googleRouteLinks} from "../domain/navigation-links.mjs";
import {listRouteJobs,listRoutePlans,saveRoutePlan,type RouteInput,type RoutePoint,type RouteStop} from "../infrastructure/logistics-routes.repository";
const field="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const fmt=(v:number)=>v.toLocaleString("pt-BR",{maximumFractionDigits:1});
const time=(v:string)=>new Date(v).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"});
const local=(d:Date)=>new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);
const stopName=(j:LogisticsJob)=> (j.kind==="pickup"?"Coleta":"Entrega")+" · "+jobReference(j);
const isLink=(s:string)=>/^(https?:\/\/|www\.|maps\.app\.goo\.gl\/|goo\.gl\/)/i.test(s.trim());
function point(lat:number,lon:number):RoutePoint|null{return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?{latitude:lat,longitude:lon}:null;}
function parsePoint(raw:string):RoutePoint|null{
 const direct=raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
 if(direct)return point(Number(direct[1]),Number(direct[2]));
 try{const url=new URL(raw);if(!["www.google.com","google.com","maps.google.com","www.google.com.br","maps.google.com.br"].includes(url.hostname))return null;
 const pin=url.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
 if(pin)return point(Number(pin[1]),Number(pin[2]));
 const q=url.searchParams.get("query")??url.searchParams.get("q");const pair=q?.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);return pair?point(Number(pair[1]),Number(pair[2])):null;
 }catch{return null;}
}
function MapPicker({onPick,enabled}:{onPick:(p:RoutePoint)=>void;enabled:boolean}){useMapEvents({click:e=>{if(enabled)onPick({latitude:Number(e.latlng.lat.toFixed(6)),longitude:Number(e.latlng.lng.toFixed(6))});}});return null;}
function FitPoints({points}:{points:[number,number][]}){
 const map=useMap();const key=JSON.stringify(points);
 useEffect(()=>{const p=JSON.parse(key) as [number,number][];if(p.length===1)map.setView(p[0],15);else if(p.length>1)map.fitBounds(p,{padding:[32,32],maxZoom:16});},[map,key]);
 return null;
}
export function RoutesWorkspace({organizationId:org,units,onOpenFleet,onOpenJobs,initialShift,onClose}:{organizationId:string;units:FieldTrackingUnit[];initialShift?:string;onOpenFleet?:()=>void;onOpenJobs?:()=>void;onClose?:()=>void}){
 const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),retry:false,staleTime:60000,refetchOnWindowFocus:false});
 const [selected,setSelected]=useState(initialShift??"");
 const shell=(body:ReactNode)=>onClose?<AdminDialog open onClose={onClose} title="Gerenciar jornada" className="max-w-6xl" footer={<AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton>}>{body}</AdminDialog>:body;
 if(fleet.isPending)return shell(<div className="flex min-h-40 items-center justify-center"><LoaderCircle className="size-6 animate-spin text-primary"/></div>);
 if(fleet.isError||!fleet.data)return shell(<AdminCard className="p-4">Não foi possível consultar jornadas. <AdminButton variant="secondary" onClick={()=>void fleet.refetch()}>Tentar novamente</AdminButton></AdminCard>);
 const {activeShifts,vehicles,drivers,employees}=fleet.data;
 const shift=initialShift?(activeShifts.some(s=>s.id===initialShift)?initialShift:""):activeShifts.some(s=>s.id===selected)?selected:activeShifts.length===1?activeShifts[0].id:"";
 const activeShift=activeShifts.find(s=>s.id===shift);
 const tracker=units.find(u=>u.organization_id===org&&u.id===activeShifts.find(s=>s.id===shift)?.tracker_id);
 const trackerPoint=tracker?.latitude!=null&&tracker.longitude!=null?point(Number(tracker.latitude),Number(tracker.longitude)):null;
 const center:[number,number]=trackerPoint?[trackerPoint.latitude,trackerPoint.longitude]:[-14.235,-51.9253];
 if(onClose&&shift)return <RouteEditor key={org+":"+shift} org={org} shift={shift} center={center} trackerPoint={trackerPoint} liveTracker={activeShift&&!activeShift.start_pending&&!activeShift.ended_at?tracker:undefined} onOpenJobs={onOpenJobs} onClose={onClose}/>;
 if(onClose&&!shift)return shell(<p className="py-8 text-center text-sm text-muted-foreground">A jornada não está mais aberta.</p>);
 return <div className="space-y-3">{(!initialShift||!shift)&&<AdminCard className="p-4"><div className="flex flex-wrap items-center justify-between gap-3">{!initialShift&&<label className="min-w-[220px] flex-1 max-w-sm text-xs">Motorista e veículo<select className={field} value={shift} onChange={e=>setSelected(e.target.value)}><option value="">Selecione uma jornada</option>{activeShifts.map(s=><option key={s.id} value={s.id}>{employees.find(e=>e.id===drivers.find(d=>d.id===s.driver_id)?.employee_id)?.full_name??"Motorista"} · {vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo"}</option>)}</select></label>}</div>
 {(!activeShifts.length||Boolean(initialShift&&!shift))&&<div className="mt-3 rounded-lg border border-dashed border-border p-4 text-sm"><p>A jornada não está mais aberta.</p>{onOpenFleet&&<AdminButton variant="primary" onClick={onOpenFleet}>Abrir frota e jornadas</AdminButton>}</div>}</AdminCard>}
 {shift&&<RouteEditor key={org+":"+shift} org={org} shift={shift} center={center} trackerPoint={trackerPoint} onOpenJobs={onOpenJobs}/>}</div>;
}
function RouteEditor({org,shift,center,trackerPoint,liveTracker,onOpenJobs,onClose}:{org:string;shift:string;center:[number,number];trackerPoint:RoutePoint|null;liveTracker?:FieldTrackingUnit;onOpenJobs?:()=>void;onClose?:()=>void}){
 const qc=useQueryClient();
 const cepPreview=useJourneyCepPreview();
 const [expanded,setExpanded]=useState(false);
 const jobs=useQuery({queryKey:["logistics-route-jobs",org,shift],queryFn:()=>listRouteJobs(org,shift),retry:false,refetchOnWindowFocus:false});
 const pending=useQuery({queryKey:["logistics-jobs",org],queryFn:()=>listJobs(org),retry:false,refetchOnWindowFocus:false});
 const plans=useQuery({queryKey:["logistics-route-plans",org,shift],queryFn:()=>listRoutePlans(org,shift),retry:false,refetchOnWindowFocus:false});
 const [departure,setDeparture]=useState(()=>local(new Date()));
 const [speed,setSpeed]=useState("30"),[origin,setOrigin]=useState<RoutePoint|null>(null),[linkOrigin,setLinkOrigin]=useState(""),[back,setBack]=useState(true);
 const [stops,setStops]=useState<RouteStop[]>([]),[target,setTarget]=useState<string|null>(null),[advanced,setAdvanced]=useState(false),[adding,setAdding]=useState(false),[search,setSearch]=useState("");
 const [error,setError]=useState(""),[success,setSuccess]=useState(""),[busy,setBusy]=useState(false),[comparison,setComparison]=useState("");
 const allJobs=useQuery({queryKey:["logistics-my-jobs",org,shift],queryFn:()=>myShiftJobs(org,shift),staleTime:30000,retry:false});
 const equipment=useLogisticsEquipment(org,allJobs.data??jobs.data??[]);
 const available=jobs.data??[];
 const auto=useAutomaticJourneyPoints([...(origin?[]:[linkOrigin]),...(allJobs.data??available).filter(j=>j.status!=="cancelled"&&!stops.some(s=>s.id===j.id&&Number.isFinite(s.latitude)&&Number.isFinite(s.longitude))).map(j=>j.address)],plans.isSuccess&&jobs.isSuccess);
 const approxOrigin=auto.points[linkOrigin.trim()];const displayOrigin=origin??approxOrigin;
 const unassigned=(pending.data??[]).filter(j=>j.status==="requested"&&!j.shift_id);
 const choices=[...available,...unassigned].filter(j=>!stops.some(s=>s.id===j.id)&&[stopName(j),j.address,j.pickup_contact??""].join(" ").toLowerCase().includes(search.toLowerCase()));
 const reset=()=>{setSuccess("");setComparison("");setError("");};
 const simulationStops=stops.map(s=>{if(Number.isFinite(s.latitude)&&Number.isFinite(s.longitude))return s;const address=available.find(j=>j.id===s.id)?.address??"";const point=parsePoint(address)??auto.points[address.trim()];return point?{...s,...point}:s;});
 const simulationApproximate=!origin||stops.some(s=>!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude));
 const input:RouteInput|null=displayOrigin&&departure&&Number.isFinite(Date.parse(departure))&&simulationStops.length&&simulationStops.every(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude))?{origin:displayOrigin,departure:new Date(departure).toISOString(),speedKmh:Number(speed),returnToOrigin:back,stops:simulationStops}:null;
 const estimate=useMemo(()=>{if(!input)return null;try{return evaluateRoute(input);}catch{return null;}},[input]);
 const stale=stops.some(s=>!available.some(j=>j.id===s.id&&Date.parse(j.window_start)===Date.parse(s.window_start)&&Date.parse(j.window_end)===Date.parse(s.window_end)));
 const validAddress=linkOrigin.trim().length>=5&&!isLink(linkOrigin);
 const originReady=Boolean(origin||validAddress);
 const badStop=stops.some(s=>!Number.isInteger(s.serviceMinutes)||s.serviceMinutes<1||s.serviceMinutes>180);
 const blocker=!originReady?"Informe o endereço de saída ou marque a origem no mapa.":stale?"Revise as paradas alteradas antes de salvar.":!Number.isFinite(Date.parse(departure))?"Informe a data e hora de saída.":badStop?"Informe um tempo de atendimento entre 1 e 180 minutos.":!Number.isFinite(Number(speed))||Number(speed)<5||Number(speed)>100?"A velocidade de simulação deve ficar entre 5 e 100 km/h.":"";
 const canSave=!blocker&&jobs.isSuccess&&plans.isSuccess&&pending.isSuccess;
 const externalLinks=useMemo(()=>{const from=validAddress?linkOrigin.trim():origin;if(!from||!stops.length||stale)return [];const destinations=stops.map(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude)?s:available.find(j=>j.id===s.id)?.address??"");if(destinations.some(d=>typeof d==="string"&&isLink(d)))return [];try{return googleRouteLinks(from,destinations,back);}catch{return [];}},[origin,validAddress,linkOrigin,stops,available,back,stale]);
 const pick=(p:RoutePoint)=>{if(target==="origin"){setOrigin(p);if(!linkOrigin.trim())setLinkOrigin(p.latitude.toFixed(6)+", "+p.longitude.toFixed(6));}else if(target)setStops(rows=>rows.map(s=>s.id===target?{...s,...p}:s));setTarget(null);cepPreview.clear();reset();};
 const add=async(j:LogisticsJob)=>{if(busy||stops.length>=MAX_ROUTE_STOPS||stops.some(s=>s.id===j.id))return;reset();setBusy(true);try{
 if(j.status==="requested"){await advanceJob(org,j,"assigned",{shift_id:shift});await Promise.all([jobs.refetch(),qc.invalidateQueries({queryKey:["logistics-jobs",org]})]);}
 const p=parsePoint(j.address);setStops(rows=>[...rows,{id:j.id,latitude:p?.latitude??NaN,longitude:p?.longitude??NaN,window_start:j.window_start,window_end:j.window_end,serviceMinutes:10}]);setAdding(false);setSearch("");cepPreview.clear();
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const move=(i:number,d:number)=>{setStops(rows=>{const copy=[...rows];[copy[i],copy[i+d]]=[copy[i+d],copy[i]];return copy;});reset();};
 const optimize=()=>{if(!input||!estimate||stale)return;const r=optimizeRoute(input);setStops(old=>r.stops.flatMap(s=>{const original=old.find(x=>x.id===s.id);return original?[original]:[];}));setComparison("Ordem sugerida por distância em linha reta e horários: "+fmt(r.baseline.km)+" → "+fmt(r.optimized.km)+" km.");setSuccess("");};
 const save=async()=>{if(!canSave||busy)return;setBusy(true);reset();try{await saveRoutePlan(org,shift,{origin,originAddress:validAddress?linkOrigin.trim():"",departure:new Date(departure).toISOString(),speedKmh:Number(speed),returnToOrigin:back,stops});notifyAdmin("Rota salva com sucesso.","success");await plans.refetch();}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const load=(p:NonNullable<typeof plans.data>[number])=>{setDeparture(local(new Date(p.planned_departure)));setSpeed(String(p.assumed_speed_kmh));setBack(p.return_to_origin);setOrigin(p.origin_lat!=null&&p.origin_lon!=null?{latitude:p.origin_lat,longitude:p.origin_lon}:null);setLinkOrigin(p.origin_address??"");setStops(p.stops.map(s=>({...s,latitude:s.latitude??NaN,longitude:s.longitude??NaN})));setTarget(null);reset();};
 const initialized=useRef(false);
 const seenJobs=useRef(new Set<string>());
 useEffect(()=>{if(plans.isPending||jobs.isPending||plans.isError||jobs.isError)return;const latest=plans.data?.[0];const newStop=(j:LogisticsJob)=>{const p=parsePoint(j.address);return {id:j.id,latitude:p?.latitude??NaN,longitude:p?.longitude??NaN,window_start:j.window_start,window_end:j.window_end,serviceMinutes:10};};
 if(!initialized.current){initialized.current=true;if(latest)load(latest);const saved=(latest?.stops??[]).filter(s=>available.some(j=>j.id===s.id)).map(s=>({...s,latitude:s.latitude??NaN,longitude:s.longitude??NaN}));setStops([...saved,...available.filter(j=>!saved.some(s=>s.id===j.id)).map(newStop)]);seenJobs.current=new Set(available.map(j=>j.id));return;}
 const added=available.filter(j=>!seenJobs.current.has(j.id));seenJobs.current=new Set(available.map(j=>j.id));if(added.length)setStops(rows=>[...rows,...added.filter(j=>!rows.some(s=>s.id===j.id)).map(newStop)]);
 },[plans.isPending,plans.isError,plans.data,jobs.isPending,jobs.isError,jobs.data]);
 const completedMarkers=(allJobs.data??[]).filter(j=>!["requested","assigned","loaded","cancelled"].includes(j.status)).flatMap(j=>{const saved=[...stops,...(plans.data??[]).flatMap(p=>p.stops)].find(s=>s.id===j.id&&Number.isFinite(s.latitude)&&Number.isFinite(s.longitude));const exact=saved??parsePoint(j.address);const p=exact??auto.points[j.address.trim()];return p?[{job:j,latitude:p.latitude,longitude:p.longitude,approximate:!exact}]:[];});
 const reconcile=()=>{if(!jobs.isSuccess)return;setStops(old=>old.flatMap(s=>{const j=available.find(j=>j.id===s.id);return j?[{...s,window_start:j.window_start,window_end:j.window_end}]:[];}));reset();};
 const activeMarkers=stops.flatMap((s,i)=>{const job=available.find(j=>j.id===s.id);if(!job)return [];const exact=Number.isFinite(s.latitude)&&Number.isFinite(s.longitude)?s:parsePoint(job.address);const p=exact??auto.points[job.address.trim()];return p?[{id:s.id,index:i+1,job,latitude:p.latitude,longitude:p.longitude,approximate:!exact}]:[];});
 const coords:[number,number][]=[...(displayOrigin?[displayOrigin]:[]),...activeMarkers,...completedMarkers].map(p=>[p.latitude,p.longitude]);
 const totalStops=stops.filter(s=>available.some(j=>j.id===s.id)).length+(allJobs.data??[]).filter(j=>!["requested","assigned","loaded","cancelled"].includes(j.status)).length;
 const markedCount=activeMarkers.length+completedMarkers.length;
 const current=liveTracker?.latitude!=null&&liveTracker.longitude!=null?point(Number(liveTracker.latitude),Number(liveTracker.longitude)):null;
 const fresh=Boolean(liveTracker?.is_sharing&&liveTracker.last_recorded_at&&Date.now()-Date.parse(liveTracker.last_recorded_at)<120000);
 const mapView=(large=false)=><div className="relative isolate overflow-hidden rounded-lg border border-border"><MapContainer center={center} zoom={trackerPoint?13:4} scrollWheelZoom={large} className={large?"h-[min(72dvh,760px)] w-full":"h-[340px] w-full xl:h-[400px]"}><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><MapPicker enabled={Boolean(target)} onPick={pick}/><FitPoints points={cepPreview.preview?[[cepPreview.preview.latitude,cepPreview.preview.longitude]]:coords}/>{displayOrigin&&<CircleMarker center={[displayOrigin.latitude,displayOrigin.longitude]} radius={9} pathOptions={{color:"#475569",fillColor:"#475569",fillOpacity:1,dashArray:origin?undefined:"3 3"}}><Tooltip permanent direction="left" offset={[-6,0]}>Origem{origin?"":" · CEP"}</Tooltip></CircleMarker>}{activeMarkers.map(m=><CircleMarker key={m.id} center={[m.latitude,m.longitude]} radius={8} pathOptions={{color:"#2563eb",fillColor:"#2563eb",fillOpacity:.9,dashArray:m.approximate?"3 3":undefined}}><Tooltip permanent direction="right" offset={[6,0]}>{m.index} · {stopName(m.job)}{m.approximate?" · CEP":""}</Tooltip></CircleMarker>)}{completedMarkers.map(m=><CircleMarker key={"completed:"+m.job.id} center={[m.latitude,m.longitude]} radius={8} pathOptions={{color:["collected","received","delivered"].includes(m.job.status)?"#16a34a":"#2563eb",fillOpacity:.9,dashArray:m.approximate?"3 3":undefined}}><Tooltip permanent>{stopName(m.job)}{m.approximate?" · CEP":""}</Tooltip></CircleMarker>)}{current&&<LiveVehicleMarker position={[current.latitude,current.longitude]} heading={liveTracker?.heading} recordedAt={liveTracker?.last_recorded_at} live={fresh} moving={fresh&&Number(liveTracker?.speed_mps??0)*3.6>=3}><Tooltip permanent>{fresh?"Veículo · ao vivo":"Última posição GPS"}</Tooltip></LiveVehicleMarker>}</MapContainer></div>;
 const legend=<div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">{[["#475569","Origem"],["#2563eb","Pendente"],["#16a34a","Realizada"]].map(([color,label])=><span key={label} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{backgroundColor:color}}/>{label}</span>)}<span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full border-2 border-dashed border-muted-foreground"/> CEP aproximado</span></div>;
 const footer=<div className="flex flex-wrap items-center justify-between gap-2">{onClose&&<AdminButton variant="secondary" disabled={busy} onClick={onClose}>Fechar</AdminButton>}<div className="ml-auto flex flex-wrap items-center gap-2">{externalLinks.map((url:string,i:number)=><a key={i} className="inline-flex min-h-[42px] items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-semibold hover:bg-muted" href={url} target="_blank" rel="noopener noreferrer">{externalLinks.length===1?"Abrir no Google Maps":"Abrir trecho "+(i+1)}</a>)}<AdminButton disabled={!canSave||busy} loading={busy} onClick={()=>void save()}>Salvar rota</AdminButton></div></div>;
 const wrap=(body:ReactNode)=>onClose?<AdminDialog open onClose={()=>{if(!busy)onClose();}} title="Gerenciar jornada" className="max-w-6xl" bodyClassName="max-h-[75dvh] overflow-y-auto" footer={footer}>{body}</AdminDialog>:<>{body}{footer}</>;
 if(jobs.isPending||plans.isPending||pending.isPending)return wrap(<div className="flex min-h-40 items-center justify-center"><LoaderCircle className="size-6 animate-spin text-primary"/></div>);
 if(jobs.isError||plans.isError||pending.isError)return wrap(<AdminCard className="space-y-2 p-4"><p role="alert">Não foi possível carregar as operações.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void plans.refetch();void pending.refetch();}}>Tentar novamente</AdminButton></AdminCard>);
 return wrap(<div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
 <div className="min-w-0 space-y-4">
 <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Origem e Horário</h3><span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold "+(origin?"bg-emerald-500/10 text-emerald-600 dark:text-emerald-400":approxOrigin?"bg-blue-500/10 text-blue-600 dark:text-blue-400":"bg-amber-500/10 text-amber-700 dark:text-amber-300")}><span className="size-2 rounded-full bg-current"/>{origin?"Ponto de origem salvo":approxOrigin?"Origem localizada (CEP)":auto.loading?"Localizando origem":"Aguardando origem"}</span></div>
 <JourneyOriginFields value={linkOrigin} onChange={v=>{setLinkOrigin(v);setOrigin(parsePoint(v));setTarget(null);cepPreview.clear();reset();}} onMark={()=>{setTarget("origin");void cepPreview.locate(linkOrigin);}} point={origin}/>
 {trackerPoint&&<AdminButton variant="secondary" onClick={()=>{setOrigin(trackerPoint);cepPreview.clear();setLinkOrigin(trackerPoint.latitude.toFixed(6)+", "+trackerPoint.longitude.toFixed(6));setTarget(null);reset();}}>Usar posição do rastreador</AdminButton>}
 <JourneySchedule value={departure} onChange={v=>{setDeparture(v);reset();}} back={back} onBack={v=>{setBack(v);reset();}}/>
 <div className="border-t border-border pt-4 space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Paradas <span className="text-xs text-muted-foreground">({stops.length}/{MAX_ROUTE_STOPS})</span></h3><AdminButton variant="primary" disabled={busy||stops.length>=MAX_ROUTE_STOPS} onClick={()=>setAdding(!adding)}><Plus className="size-4"/> Adicionar parada</AdminButton></div>
 {!stops.length&&<div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma parada adicionada. Selecione uma coleta ou entrega para começar.</div>}
 {adding&&<div className="space-y-2 rounded-lg border border-border p-3"><input className={field} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço" aria-label="Buscar parada"/>
 {choices.length? <div className="max-h-64 space-y-2 overflow-y-auto">{choices.map(j=><div key={j.id} className="flex items-center justify-between gap-2 border-b border-border pb-2"><div className="min-w-0"><strong className="text-sm">{stopName(j)}</strong><p className="break-words text-xs text-muted-foreground">{j.address}</p><p className="text-xs text-muted-foreground">{time(j.window_start)} · {j.status==="requested"?"Sem jornada":"Nesta jornada"}</p></div><AdminButton variant="secondary" disabled={busy} onClick={()=>void add(j)}>{j.status==="requested"?"Atribuir e adicionar":"Adicionar"}</AdminButton></div>)}</div>:<p className="text-sm text-muted-foreground">Nenhuma operação disponível para adicionar.</p>}
 <p className="text-xs text-muted-foreground">Atribuir e adicionar vincula a operação à jornada imediatamente, mesmo antes de salvar o roteiro.</p><div className="flex flex-wrap gap-2"><NewPreorderPickup org={org}/>{onOpenJobs&&<AdminButton variant="secondary" onClick={onOpenJobs}>Ver coletas e entregas</AdminButton>}</div></div>}
 {stops.map((s,i)=>{const j=available.find(j=>j.id===s.id);return <div key={s.id} className="rounded-lg border border-border p-3"><div className="flex items-start gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{i+1}</span><div className="min-w-0 flex-1"><strong className="text-sm">{j?stopName(j):"Operação alterada"}</strong><p className="break-words text-xs text-muted-foreground">{j?.address??"Atualize a lista."}</p><p className="text-xs text-muted-foreground">{time(s.window_start)} – {time(s.window_end)}</p></div><div className="flex shrink-0 gap-1"><button type="button" aria-label="Subir parada" title="Subir" disabled={i===0||busy} onClick={()=>move(i,-1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowUp className="size-4"/></button><button type="button" aria-label="Descer parada" title="Descer" disabled={i===stops.length-1||busy} onClick={()=>move(i,1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowDown className="size-4"/></button><button type="button" aria-label="Remover do roteiro" title="Remover do roteiro (mantém jornada)" disabled={busy} onClick={()=>{setStops(rows=>rows.filter(x=>x.id!==s.id));if(target===s.id)setTarget(null);reset();}} className="rounded p-1.5 text-red-600 hover:bg-muted"><Trash2 className="size-4"/></button></div></div>
 {j&&<div className="mt-2"><LogisticsEquipmentDetails org={org} job={j} details={equipment.data} compact/></div>}
 <div className="mt-3 flex flex-wrap items-center justify-center gap-2"><AdminButton variant="secondary" onClick={()=>{setTarget(s.id);void cepPreview.locate(j?.address??"");}}><MapPin className="size-4"/> {Number.isFinite(s.latitude)?"Alterar ponto":j&&auto.points[j.address.trim()]?"Ajustar ponto":"Marcar ponto"}</AdminButton>{j&&(!isLink(j.address)||Number.isFinite(s.latitude))&&<NavigationLinks destination={Number.isFinite(s.latitude)?s:j.address}/>}</div>
 {advanced&&<label className="mt-2 block text-xs">Tempo no local (min)<input className={field} type="number" min="1" max="180" value={s.serviceMinutes} onChange={e=>{setStops(rows=>rows.map(x=>x.id===s.id?{...x,serviceMinutes:Number(e.target.value)}:x));reset();}}/></label>}</div>;})}
 {stale&&<AdminButton variant="secondary" disabled={busy} onClick={reconcile}>Revisar paradas alteradas</AdminButton>}
 {(allJobs.data??[]).some(j=>!["requested","assigned","loaded","cancelled"].includes(j.status))&&<div className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">Paradas em execução ou realizadas</h3>{(allJobs.data??[]).filter(j=>!["requested","assigned","loaded","cancelled"].includes(j.status)).map(j=><div key={j.id} className="space-y-2 rounded-lg border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-1"><strong className="text-sm">{stopName(j)}</strong><span className={"text-xs font-semibold "+(j.status==="arrived"?"text-primary":"text-emerald-600")}>{j.status==="arrived"?"No cliente":j.status==="collected"?"Coletada":j.status==="received"?"Recebida":"Entregue"}</span></div><p className="text-xs text-muted-foreground">{j.address}</p><LogisticsEquipmentDetails org={org} job={j} details={equipment.data} compact/></div>)}</div>}
 </div></div>
 <div className="min-w-0 space-y-3"><AdminCard className="space-y-3 p-3"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Mapa</h3><div className="flex items-center gap-2">{auto.loading&&<LoaderCircle size={16} className="animate-spin text-primary" aria-label="Localizando endereços"/>}<span className="inline-flex items-center rounded-full bg-primary/10 px-2.5 py-1 text-sm font-bold tabular-nums text-primary">{markedCount}/{totalStops} localizadas</span><AdminIconButton variant="ghost" ariaLabel="Expandir mapa" title="Expandir mapa" onClick={()=>setExpanded(true)}><Maximize2 size={17}/></AdminIconButton></div></div>
 {target&&<div className="flex items-center justify-between gap-2 text-xs text-primary"><span>Ajustando {target==="origin"?"origem":"parada"}</span><AdminIconButton variant="ghost" ariaLabel="Sair do ajuste" onClick={()=>{setTarget(null);cepPreview.clear();}}><X size={14}/></AdminIconButton></div>}
 {!expanded&&mapView()}{legend}</AdminCard>
 {expanded&&<AdminDialog open title="Mapa da jornada" onClose={()=>setExpanded(false)} className="!max-w-[min(1400px,96vw)]" minimizable={false} nestedScrollAssist footer={legend}>{mapView(true)}</AdminDialog>}
 <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Resumo da rota</h3><div className="grid grid-cols-2 gap-2"><div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Paradas</p><strong>{stops.length}</strong></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">{simulationApproximate?"Distância geográfica aprox.":"Distância geográfica"}</p><strong>{estimate?fmt(estimate.km)+" km":"—"}</strong></div></div>
 <button type="button" className="text-xs font-medium text-primary underline" onClick={()=>setAdvanced(!advanced)}>{advanced?"Ocultar opções avançadas":"Opções avançadas"}</button>
 {advanced&&<div className="space-y-2"><label className="block text-xs">Velocidade de simulação (km/h)<input className={field} type="number" min="5" max="100" value={speed} onChange={e=>{setSpeed(e.target.value);reset();}}/></label><AdminButton variant="secondary" disabled={!estimate||stale||busy} onClick={optimize}>Sugerir ordem geográfica</AdminButton><p className="text-xs text-muted-foreground">Usa os pontos localizados, sem considerar trânsito ou vias.</p>{comparison&&<p className="text-xs">{comparison}</p>}</div>}
 <p className="text-xs text-muted-foreground">Percurso pelas ruas disponível em Abrir no Google Maps. O cálculo de rota viária no CRM ainda não está configurado.</p>
 {estimate&&<p className="text-xs text-muted-foreground">Duração geográfica simulada: {fmt(estimate.durationMinutes)} min · {estimate.lateStops} atrasos previstos.</p>}
 {blocker&&<p role="status" className="rounded-lg bg-muted/60 p-3 text-sm">{blocker}</p>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
 </AdminCard></div></div>);
}
