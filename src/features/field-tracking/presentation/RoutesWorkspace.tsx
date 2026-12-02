import {LogisticsEquipmentDetails,useLogisticsEquipment} from "./LogisticsEquipmentDetails";
import {useEffect,useMemo,useRef,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {CircleMarker,MapContainer,Polyline,TileLayer,Tooltip,useMap,useMapEvents} from "react-leaflet";
import {ArrowDown,ArrowUp,MapPin,Plus,Trash2} from "lucide-react";
import {JourneyOriginFields,JourneySchedule,useJourneyCepPreview} from "./JourneyOriginFields";
import {myShiftJobs} from "../infrastructure/logistics-pilot.repository";
import {AdminButton,AdminCard} from "@/shared/ui/admin/AdminLayout";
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
export function RoutesWorkspace({organizationId:org,units,onOpenFleet,onOpenJobs,initialShift}:{organizationId:string;units:FieldTrackingUnit[];initialShift?:string;onOpenFleet?:()=>void;onOpenJobs?:()=>void}){
 const fleet=useQuery({queryKey:["logistics-fleet",org],queryFn:()=>listFleet(org),retry:false,staleTime:60000,refetchOnWindowFocus:false});
 const [selected,setSelected]=useState(initialShift??"");
 if(fleet.isPending)return <AdminCard className="p-4">Carregando jornadas...</AdminCard>;
 if(fleet.isError||!fleet.data)return <AdminCard className="p-4">Não foi possível consultar jornadas. <AdminButton variant="secondary" onClick={()=>void fleet.refetch()}>Tentar novamente</AdminButton></AdminCard>;
 const {activeShifts,vehicles,drivers,employees}=fleet.data;
 const shift=initialShift?(activeShifts.some(s=>s.id===initialShift)?initialShift:""):activeShifts.some(s=>s.id===selected)?selected:activeShifts.length===1?activeShifts[0].id:"";
 const tracker=units.find(u=>u.organization_id===org&&u.id===activeShifts.find(s=>s.id===shift)?.tracker_id);
 const trackerPoint=tracker?.latitude!=null&&tracker.longitude!=null?point(Number(tracker.latitude),Number(tracker.longitude)):null;
 const center:[number,number]=trackerPoint?[trackerPoint.latitude,trackerPoint.longitude]:[-14.235,-51.9253];
 return <div className="space-y-3">{(!initialShift||!shift)&&<AdminCard className="p-4"><div className="flex flex-wrap items-center justify-between gap-3">{!initialShift&&<label className="min-w-[220px] flex-1 max-w-sm text-xs">Motorista e veículo<select className={field} value={shift} onChange={e=>setSelected(e.target.value)}><option value="">Selecione uma jornada</option>{activeShifts.map(s=><option key={s.id} value={s.id}>{employees.find(e=>e.id===drivers.find(d=>d.id===s.driver_id)?.employee_id)?.full_name??"Motorista"} · {vehicles.find(v=>v.id===s.vehicle_id)?.name??"Veículo"}</option>)}</select></label>}</div>
 {(!activeShifts.length||Boolean(initialShift&&!shift))&&<div className="mt-3 rounded-lg border border-dashed border-border p-4 text-sm"><p>A jornada não está mais aberta.</p>{onOpenFleet&&<AdminButton variant="primary" onClick={onOpenFleet}>Abrir frota e jornadas</AdminButton>}</div>}</AdminCard>}
 {shift&&<RouteEditor key={org+":"+shift} org={org} shift={shift} center={center} trackerPoint={trackerPoint} onOpenJobs={onOpenJobs}/>}</div>;
}
function RouteEditor({org,shift,center,trackerPoint,onOpenJobs}:{org:string;shift:string;center:[number,number];trackerPoint:RoutePoint|null;onOpenJobs?:()=>void}){
 const qc=useQueryClient();
 const cepPreview=useJourneyCepPreview();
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
 const unassigned=(pending.data??[]).filter(j=>j.status==="requested"&&!j.shift_id);
 const choices=[...available,...unassigned].filter(j=>!stops.some(s=>s.id===j.id)&&[stopName(j),j.address,j.pickup_contact??""].join(" ").toLowerCase().includes(search.toLowerCase()));
 const reset=()=>{setSuccess("");setComparison("");setError("");};
 const input=useMemo<RouteInput|null>(()=>origin&&departure&&Number.isFinite(Date.parse(departure))&&stops.length&&stops.every(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude))?{origin,departure:new Date(departure).toISOString(),speedKmh:Number(speed),returnToOrigin:back,stops}:null,[origin,departure,stops,speed,back]);
 const estimate=useMemo(()=>{if(!input)return null;try{return evaluateRoute(input);}catch{return null;}},[input]);
 const stale=stops.some(s=>!available.some(j=>j.id===s.id&&Date.parse(j.window_start)===Date.parse(s.window_start)&&Date.parse(j.window_end)===Date.parse(s.window_end)));
 const validAddress=linkOrigin.trim().length>=5&&!isLink(linkOrigin);
 const originReady=Boolean(origin||validAddress);
 const badStop=stops.some(s=>!Number.isInteger(s.serviceMinutes)||s.serviceMinutes<1||s.serviceMinutes>180);
 const blocker=!originReady?"Informe o endereço de saída ou marque a origem no mapa.":stale?"Revise as paradas alteradas antes de salvar.":!Number.isFinite(Date.parse(departure))?"Informe a data e hora de saída.":badStop?"Informe um tempo de atendimento entre 1 e 180 minutos.":!Number.isFinite(Number(speed))||Number(speed)<5||Number(speed)>100?"A velocidade de simulação deve ficar entre 5 e 100 km/h.":"";
 const canSave=!blocker;
 const externalLinks=useMemo(()=>{const from=origin??(validAddress?linkOrigin.trim():"");if(!from||!stops.length||stale)return [];const destinations=stops.map(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude)?s:available.find(j=>j.id===s.id)?.address??"");if(destinations.some(d=>typeof d==="string"&&isLink(d)))return [];try{return googleRouteLinks(from,destinations,back);}catch{return [];}},[origin,validAddress,linkOrigin,stops,available,back,stale]);
 const pick=(p:RoutePoint)=>{if(target==="origin"){setOrigin(p);if(!linkOrigin.trim())setLinkOrigin(p.latitude.toFixed(6)+", "+p.longitude.toFixed(6));}else if(target)setStops(rows=>rows.map(s=>s.id===target?{...s,...p}:s));setTarget(null);cepPreview.clear();reset();};
 const add=async(j:LogisticsJob)=>{if(busy||stops.length>=MAX_ROUTE_STOPS||stops.some(s=>s.id===j.id))return;reset();setBusy(true);try{
 if(j.status==="requested"){await advanceJob(org,j,"assigned",{shift_id:shift});await Promise.all([jobs.refetch(),qc.invalidateQueries({queryKey:["logistics-jobs",org]})]);}
 const p=parsePoint(j.address);setStops(rows=>[...rows,{id:j.id,latitude:p?.latitude??NaN,longitude:p?.longitude??NaN,window_start:j.window_start,window_end:j.window_end,serviceMinutes:10}]);setAdding(false);setSearch("");
 }catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const move=(i:number,d:number)=>{setStops(rows=>{const copy=[...rows];[copy[i],copy[i+d]]=[copy[i+d],copy[i]];return copy;});reset();};
 const optimize=()=>{if(!input||!estimate||stale)return;const r=optimizeRoute(input);setStops(r.stops);setComparison("Ordem sugerida por distância em linha reta e horários: "+fmt(r.baseline.km)+" → "+fmt(r.optimized.km)+" km.");setSuccess("");};
 const save=async()=>{if(!canSave||busy)return;setBusy(true);reset();try{await saveRoutePlan(org,shift,{origin,originAddress:validAddress?linkOrigin.trim():"",departure:new Date(departure).toISOString(),speedKmh:Number(speed),returnToOrigin:back,stops});setSuccess("Rota salva. O motorista já pode consultar em Minha rota.");await plans.refetch();}catch(e){setError(systemErrorMessage(e));}finally{setBusy(false);}};
 const load=(p:NonNullable<typeof plans.data>[number])=>{setDeparture(local(new Date(p.planned_departure)));setSpeed(String(p.assumed_speed_kmh));setBack(p.return_to_origin);setOrigin(p.origin_lat!=null&&p.origin_lon!=null?{latitude:p.origin_lat,longitude:p.origin_lon}:null);setLinkOrigin(p.origin_address??"");setStops(p.stops.map(s=>({...s,latitude:s.latitude??NaN,longitude:s.longitude??NaN})));setTarget(null);reset();};
 const initialized=useRef(false);
 const seenJobs=useRef(new Set<string>());
 useEffect(()=>{if(plans.isPending||jobs.isPending||plans.isError||jobs.isError)return;const latest=plans.data?.[0];const newStop=(j:LogisticsJob)=>{const p=parsePoint(j.address);return {id:j.id,latitude:p?.latitude??NaN,longitude:p?.longitude??NaN,window_start:j.window_start,window_end:j.window_end,serviceMinutes:10};};
 if(!initialized.current){initialized.current=true;if(latest)load(latest);const saved=(latest?.stops??[]).filter(s=>available.some(j=>j.id===s.id)).map(s=>({...s,latitude:s.latitude??NaN,longitude:s.longitude??NaN}));setStops([...saved,...available.filter(j=>!saved.some(s=>s.id===j.id)).map(newStop)]);seenJobs.current=new Set(available.map(j=>j.id));return;}
 const added=available.filter(j=>!seenJobs.current.has(j.id));seenJobs.current=new Set(available.map(j=>j.id));if(added.length)setStops(rows=>[...rows,...added.filter(j=>!rows.some(s=>s.id===j.id)).map(newStop)]);
 },[plans.isPending,plans.isError,plans.data,jobs.isPending,jobs.isError,jobs.data]);
 const completedMarkers=(allJobs.data??[]).filter(j=>!["requested","assigned","loaded","cancelled"].includes(j.status)).flatMap(j=>{const saved=[...stops,...(plans.data??[]).flatMap(p=>p.stops)].find(s=>s.id===j.id&&Number.isFinite(s.latitude)&&Number.isFinite(s.longitude));const p=saved??parsePoint(j.address);return p?[{job:j,latitude:p.latitude,longitude:p.longitude}]:[];});
 const reconcile=()=>{if(!jobs.isSuccess)return;setStops(old=>old.flatMap(s=>{const j=available.find(j=>j.id===s.id);return j?[{...s,window_start:j.window_start,window_end:j.window_end}]:[];}));reset();};
 const marked=stops.filter(s=>available.some(j=>j.id===s.id)&&Number.isFinite(s.latitude)&&Number.isFinite(s.longitude));
 const coords:[number,number][]=[...(origin?[origin]:[]),...marked,...completedMarkers].map(p=>[p.latitude,p.longitude]);
 const path=origin&&marked.length===stops.length&&marked.length?[[origin.latitude,origin.longitude] as [number,number],...marked.map(s=>[s.latitude,s.longitude] as [number,number]),...(back?[[origin.latitude,origin.longitude] as [number,number]]:[])]:[];
 if(jobs.isPending||plans.isPending||pending.isPending)return <AdminCard className="p-4">Carregando operações...</AdminCard>;
 if(jobs.isError||plans.isError||pending.isError)return <AdminCard className="space-y-2 p-4"><p role="alert">Não foi possível carregar as operações.</p><AdminButton variant="secondary" onClick={()=>{void jobs.refetch();void plans.refetch();void pending.refetch();}}>Tentar novamente</AdminButton></AdminCard>;
 return <div className="space-y-3"><div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
 <AdminCard className="space-y-4 p-4">
 <div className="flex items-center justify-between"><h3 className="font-semibold">Origem e horário</h3>{originReady&&<span className={"text-xs "+(origin?"text-emerald-600":"text-muted-foreground")}>{origin?"Origem marcada":"Endereço informado"}</span>}</div>
 <JourneyOriginFields value={linkOrigin} onChange={v=>{setLinkOrigin(v);setOrigin(parsePoint(v));reset();}} onMark={()=>{setTarget("origin");void cepPreview.locate(linkOrigin);}} point={origin}/>
 {trackerPoint&&<AdminButton variant="secondary" onClick={()=>{setOrigin(trackerPoint);if(!linkOrigin.trim())setLinkOrigin(trackerPoint.latitude.toFixed(6)+", "+trackerPoint.longitude.toFixed(6));setTarget(null);reset();}}>Usar posição do rastreador</AdminButton>}
 <JourneySchedule value={departure} onChange={v=>{setDeparture(v);reset();}} back={back} onBack={v=>{setBack(v);reset();}}/>
 <div className="border-t border-border pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Paradas <span className="text-xs text-muted-foreground">({stops.length}/{MAX_ROUTE_STOPS})</span></h3><AdminButton variant="primary" disabled={busy||stops.length>=MAX_ROUTE_STOPS} onClick={()=>setAdding(!adding)}><Plus className="size-4"/> Adicionar parada</AdminButton></div></div>
 {!stops.length&&<div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma parada adicionada. Selecione uma coleta ou entrega para começar.</div>}
 {adding&&<div className="space-y-2 rounded-lg border border-border p-3"><input className={field} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Buscar OS, cliente ou endereço" aria-label="Buscar parada"/>
 {choices.length? <div className="max-h-64 space-y-2 overflow-y-auto">{choices.map(j=><div key={j.id} className="flex items-center justify-between gap-2 border-b border-border pb-2"><div className="min-w-0"><strong className="text-sm">{stopName(j)}</strong><p className="break-words text-xs text-muted-foreground">{j.address}</p><p className="text-xs text-muted-foreground">{time(j.window_start)} · {j.status==="requested"?"Sem jornada":"Nesta jornada"}</p></div><AdminButton variant="secondary" disabled={busy} onClick={()=>void add(j)}>{j.status==="requested"?"Atribuir e adicionar":"Adicionar"}</AdminButton></div>)}</div>:<p className="text-sm text-muted-foreground">Nenhuma operação disponível para adicionar.</p>}
 <p className="text-xs text-muted-foreground">Atribuir e adicionar vincula a operação à jornada imediatamente, mesmo antes de salvar o roteiro.</p><div className="flex flex-wrap gap-2"><NewPreorderPickup org={org}/>{onOpenJobs&&<AdminButton variant="secondary" onClick={onOpenJobs}>Ver coletas e entregas</AdminButton>}</div></div>}
 {stops.map((s,i)=>{const j=available.find(j=>j.id===s.id);return <div key={s.id} className="rounded-lg border border-border p-3"><div className="flex items-start gap-3"><span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{i+1}</span><div className="min-w-0 flex-1"><strong className="text-sm">{j?stopName(j):"Operação alterada"}</strong><p className="break-words text-xs text-muted-foreground">{j?.address??"Atualize a lista."}</p><p className="text-xs text-muted-foreground">{time(s.window_start)} – {time(s.window_end)}</p></div><div className="flex shrink-0 gap-1"><button type="button" aria-label="Subir parada" title="Subir" disabled={i===0||busy} onClick={()=>move(i,-1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowUp className="size-4"/></button><button type="button" aria-label="Descer parada" title="Descer" disabled={i===stops.length-1||busy} onClick={()=>move(i,1)} className="rounded p-1.5 hover:bg-muted disabled:opacity-30"><ArrowDown className="size-4"/></button><button type="button" aria-label="Remover do roteiro" title="Remover do roteiro (mantém jornada)" disabled={busy} onClick={()=>{setStops(rows=>rows.filter(x=>x.id!==s.id));if(target===s.id)setTarget(null);reset();}} className="rounded p-1.5 text-red-600 hover:bg-muted"><Trash2 className="size-4"/></button></div></div>
 {j&&<div className="mt-2"><LogisticsEquipmentDetails org={org} job={j} details={equipment.data} compact/></div>}
 <div className="mt-2 flex flex-wrap items-center gap-2"><AdminButton variant="secondary" onClick={()=>{setTarget(s.id);void cepPreview.locate(j?.address??"");}}><MapPin className="size-4"/> {Number.isFinite(s.latitude)?"Alterar ponto":"Marcar ponto"}</AdminButton>{j&&(!isLink(j.address)||Number.isFinite(s.latitude))&&<NavigationLinks destination={Number.isFinite(s.latitude)?s:j.address}/>}</div>
 {advanced&&<label className="mt-2 block text-xs">Tempo no local (min)<input className={field} type="number" min="1" max="180" value={s.serviceMinutes} onChange={e=>{setStops(rows=>rows.map(x=>x.id===s.id?{...x,serviceMinutes:Number(e.target.value)}:x));reset();}}/></label>}</div>;})}
 {stale&&<AdminButton variant="secondary" disabled={busy} onClick={reconcile}>Revisar paradas alteradas</AdminButton>}
 {(allJobs.data??[]).some(j=>!["requested","assigned","loaded","cancelled"].includes(j.status))&&<div className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">Paradas em execução ou realizadas</h3>{(allJobs.data??[]).filter(j=>!["requested","assigned","loaded","cancelled"].includes(j.status)).map(j=><div key={j.id} className="space-y-2 rounded-lg border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-1"><strong className="text-sm">{stopName(j)}</strong><span className={"text-xs font-semibold "+(j.status==="arrived"?"text-primary":"text-emerald-600")}>{j.status==="arrived"?"No cliente":j.status==="collected"?"Coletada":j.status==="received"?"Recebida":"Entregue"}</span></div><p className="text-xs text-muted-foreground">{j.address}</p><LogisticsEquipmentDetails org={org} job={j} details={equipment.data} compact/></div>)}</div>}
 </AdminCard>
 <div className="space-y-3"><AdminCard className="space-y-3 p-3"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Mapa</h3><span className="text-xs text-muted-foreground">{marked.length}/{stops.length} paradas marcadas</span></div>
 {cepPreview.searching&&<p className="text-xs text-muted-foreground">Buscando localização aproximada do CEP…</p>}{target&&<div role="status" className="flex items-center justify-between gap-2 rounded-lg bg-primary/10 p-2 text-xs">{cepPreview.preview?"CEP aproximado. Confirme o ponto exato. ":""}Clique no mapa para marcar {target==="origin"?"a origem":"a parada "+(stops.findIndex(s=>s.id===target)+1)}.<AdminButton variant="secondary" onClick={()=>{setTarget(null);cepPreview.clear();}}>Cancelar</AdminButton></div>}
 <div className="relative isolate overflow-hidden rounded-lg border border-border"><MapContainer center={center} zoom={trackerPoint?13:4} scrollWheelZoom={false} className="h-[300px] w-full xl:h-[380px]"><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><MapPicker enabled={Boolean(target)} onPick={pick}/><FitPoints points={cepPreview.preview?[[cepPreview.preview.latitude,cepPreview.preview.longitude]]:coords}/>{cepPreview.preview&&target&&<CircleMarker center={[cepPreview.preview.latitude,cepPreview.preview.longitude]} radius={9} pathOptions={{color:"#d97706",fillOpacity:.5,dashArray:"4 4"}}><Tooltip permanent>CEP aproximado</Tooltip></CircleMarker>}{origin&&<CircleMarker center={[origin.latitude,origin.longitude]} radius={8} pathOptions={{color:"#475569",fillOpacity:1}}><Tooltip permanent>Origem</Tooltip></CircleMarker>}{stops.map((s,i)=>available.some(j=>j.id===s.id)&&Number.isFinite(s.latitude)&&Number.isFinite(s.longitude)?<CircleMarker key={s.id} center={[s.latitude,s.longitude]} radius={7} pathOptions={{color:"#2563eb"}}><Tooltip permanent>{i+1} · {available.find(j=>j.id===s.id)?.kind==="delivery"?"Entrega":"Coleta"}</Tooltip></CircleMarker>:null)}{completedMarkers.map(m=><CircleMarker key={"completed:"+m.job.id} center={[m.latitude,m.longitude]} radius={8} pathOptions={{color:["collected","received","delivered"].includes(m.job.status)?"#16a34a":"#2563eb",fillOpacity:.9}}><Tooltip permanent>{stopName(m.job)}</Tooltip></CircleMarker>)}{path.length>1&&<Polyline positions={path} pathOptions={{color:"#2563eb",dashArray:"6 6"}}/>}</MapContainer></div>
 <p className="text-xs text-muted-foreground">Azul: parada pendente · Verde: coleta ou entrega realizada · Cinza: origem. A linha representa a sequência geográfica, não o percurso pelas ruas.</p></AdminCard>
 <AdminCard className="space-y-3 p-4"><h3 className="font-semibold">Resumo da rota</h3><div className="grid grid-cols-2 gap-2"><div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Paradas</p><strong>{stops.length}</strong></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Distância geográfica</p><strong>{estimate?fmt(estimate.km)+" km":"—"}</strong></div></div>
 <button type="button" className="text-xs font-medium text-primary underline" onClick={()=>setAdvanced(!advanced)}>{advanced?"Ocultar opções avançadas":"Opções avançadas"}</button>
 {advanced&&<div className="space-y-2"><label className="block text-xs">Velocidade de simulação (km/h)<input className={field} type="number" min="5" max="100" value={speed} onChange={e=>{setSpeed(e.target.value);reset();}}/></label><AdminButton variant="secondary" disabled={!estimate||stale||busy} onClick={optimize}>Sugerir ordem geográfica</AdminButton><p className="text-xs text-muted-foreground">Requer pontos marcados. Não considera trânsito ou vias.</p>{comparison&&<p className="text-xs">{comparison}</p>}</div>}
 {estimate&&<p className="text-xs text-muted-foreground">Duração simulada: {fmt(estimate.durationMinutes)} min · {estimate.lateStops} atrasos previstos.</p>}
 {blocker&&<p role="status" className="rounded-lg bg-muted/60 p-3 text-sm">{blocker}</p>}
 {error&&<p role="alert" className="text-sm text-red-600">{error}</p>}{success&&<p role="status" className="text-sm text-emerald-600">{success}</p>}
 <div className="flex flex-wrap gap-2"><AdminButton variant="primary" disabled={!canSave||busy} loading={busy} onClick={()=>void save()}>Salvar rota</AdminButton></div>
 {externalLinks.length>0&&<div className="flex flex-wrap gap-2">{externalLinks.map((url:string,i:number)=><a key={i} className="rounded-lg border border-border px-3 py-2 text-sm" href={url} target="_blank" rel="noopener noreferrer">{externalLinks.length===1?"Abrir no Google Maps":"Abrir trecho "+(i+1)}</a>)}</div>}
 {canSave&&!externalLinks.length&&<p className="text-xs text-muted-foreground">Link completo indisponível. Navegue por parada após confirmar os endereços.</p>}
 </AdminCard></div></div>
 <AdminCard className="space-y-2 p-4"><h3 className="font-semibold">Rotas salvas</h3>{!plans.data?.length&&<p className="text-xs text-muted-foreground">Nenhuma rota salva nesta jornada.</p>}{plans.data?.map((p,i)=><div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2" key={p.id}><span className="text-sm">{time(p.created_at)} · {p.stops.length} paradas {i===0?"· Atual":""}</span><AdminButton variant="secondary" disabled={busy} onClick={()=>load(p)}>Abrir</AdminButton></div>)}</AdminCard></div>;
}
