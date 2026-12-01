import {useEffect,useMemo,useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {CircleMarker,MapContainer,Polyline,TileLayer,Tooltip,useMap} from "react-leaflet";
import {AdminCard,AdminButton} from "@/shared/ui/admin/AdminLayout";
import {supabase} from "@/lib/supabase";
import {listRoutePlans} from "../infrastructure/logistics-routes.repository";
import {jobReference,type LogisticsJob} from "../infrastructure/logistics-jobs.repository";
import type {Shift} from "../infrastructure/logistics.repository";
import {summarizeFieldTrip} from "../domain/field-trip.mjs";
import "leaflet/dist/leaflet.css";
type Pos=[number,number];
type Tracker={latitude?:number|null;longitude?:number|null;last_seen_at?:string|null;last_recorded_at?:string|null;is_sharing?:boolean;heading?:number|null};
const pos=(lat:unknown,lon:unknown):Pos|null=>typeof lat==="number"&&typeof lon==="number"&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?[lat,lon]:null;
function Fit({points}:{points:Pos[]}){const map=useMap();const key=JSON.stringify(points);useEffect(()=>{const p=JSON.parse(key) as Pos[];if(p.length===1)map.setView(p[0],14);else if(p.length>1)map.fitBounds(p,{padding:[30,30],maxZoom:16});},[map,key]);return null;}
export default function JourneyMap({org,shiftId,jobs,tracker,managerShift,observed}:{org:string;shiftId:string;jobs:LogisticsJob[];tracker?:Tracker;managerShift?:Shift;observed?:Pos[][]}){
 const plans=useQuery({queryKey:["logistics-route-plans",org,shiftId],queryFn:()=>listRoutePlans(org,shiftId),staleTime:30000,retry:false});
 const track=useQuery({queryKey:["journey-map-points",org,shiftId,managerShift?.started_at],enabled:Boolean(managerShift&&!managerShift.start_pending),staleTime:60000,refetchInterval:60000,refetchIntervalInBackground:false,retry:false,queryFn:async()=>{const s=managerShift!;const {data,error}=await supabase.from("field_tracking_points").select("id,latitude,longitude,accuracy_m,recorded_at").eq("organization_id",org).eq("unit_id",s.tracker_id).gte("recorded_at",s.started_at).lte("recorded_at",s.ended_at??new Date().toISOString()).order("recorded_at",{ascending:false}).order("id",{ascending:false}).limit(1000);if(error)throw error;return (data??[]).reverse();}});
 const live=useQuery({queryKey:["journey-map-live",org,managerShift?.tracker_id],enabled:Boolean(managerShift&&!managerShift.start_pending&&!managerShift.ended_at),staleTime:10000,refetchInterval:15000,refetchIntervalInBackground:false,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("field_tracking_units").select("latitude,longitude,last_seen_at,last_recorded_at,is_sharing,heading").eq("organization_id",org).eq("id",managerShift!.tracker_id).maybeSingle();if(error)throw error;return data as Tracker|null;}});
 const unit=live.data??tracker;const [follow,setFollow]=useState(false);
 const plan=plans.data?.[0],origin=pos(plan?.origin_lat,plan?.origin_lon);
 const markers=(plan?.stops??[]).map((s,i)=>({id:s.id,index:i+1,point:pos(s.latitude,s.longitude),job:jobs.find(j=>j.id===s.id)}));
 const marked=markers.filter(m=>m.point!==null);
 const missing=jobs.filter(j=>j.status!=="cancelled"&&!marked.some(m=>m.id===j.id)).length;
 const current=managerShift?.start_pending?null:pos(unit?.latitude,unit?.longitude);
 const trace=useMemo(()=>observed??(track.data?summarizeFieldTrip(track.data).segments:[]),[observed,track.data]);
 const full=Boolean(origin&&marked.length&&marked.length===markers.length);
 const line:Pos[]=full?[origin!,...marked.map(m=>m.point!),...(plan?.return_to_origin?[origin!]:[])]:[];
 const bounds:Pos[]=[...(origin?[origin]:[]),...marked.map(m=>m.point!),...(!origin&&!marked.length&&current?[current]:[])];
 const center=bounds[0]??current??[-10.91,-37.07];
 const recent=Boolean(unit?.is_sharing&&unit.last_recorded_at&&Date.now()-Date.parse(unit.last_recorded_at)<120000);
 return <AdminCard className="space-y-2 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">Mapa da jornada</strong><span className="text-xs text-muted-foreground">{marked.length} paradas no mapa{missing?" · "+missing+" sem coordenadas":""}</span>{current&&<AdminButton variant="secondary" size="sm" onClick={()=>setFollow(v=>!v)}>{follow?"Ver rota":"Seguir veículo"}</AdminButton>}</div>
 {plans.isError&&<p className="text-xs text-red-600">Não foi possível consultar a rota.</p>}
 {!bounds.length&&!current?<p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Sem coordenadas disponíveis. Marque a origem e as paradas em Gerenciar rota.</p>:<div className="relative isolate overflow-hidden rounded-lg border border-border"><MapContainer center={center} zoom={13} scrollWheelZoom={false} className="h-[300px] w-full sm:h-[380px]"><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><Fit points={follow&&current?[current]:bounds}/>{origin&&<CircleMarker center={origin} radius={8} pathOptions={{color:"#64748b",fillOpacity:1}}><Tooltip permanent>Origem</Tooltip></CircleMarker>}{marked.map(m=><CircleMarker key={m.id} center={m.point!} radius={8} pathOptions={{color:m.job?.kind==="delivery"?"#059669":"#2563eb",fillOpacity:0.9}}><Tooltip permanent>{m.index} · {m.job?(m.job.kind==="pickup"?"Coleta ":"Entrega ")+jobReference(m.job):"Parada"}</Tooltip></CircleMarker>)}{line.length>1&&<Polyline positions={line} pathOptions={{color:"#2563eb",dashArray:"7 7",weight:3}}/>}{trace.map((s:Pos[],i:number)=>s.length>1?<Polyline key={i} positions={s} pathOptions={{color:"#059669",weight:4,opacity:0.85}}/>:null)}{current&&<CircleMarker center={current} radius={10} pathOptions={{color:recent?"#dc2626":"#64748b",fillOpacity:0.8}}><Tooltip permanent>{recent?"Veículo · ao vivo":"Última posição GPS"}</Tooltip></CircleMarker>}</MapContainer></div>}
 <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"><span>● Azul: coleta</span><span className="text-emerald-600">● Verde: entrega</span><span>– – Rota planejada (linha reta)</span><span className="text-emerald-600">━ Percurso GPS</span></div>{missing>0&&<p className="text-xs text-muted-foreground">As operações sem coordenadas não são posicionadas automaticamente; marque os endereços no planejamento.</p>}{track.data&&track.data.length>=1000&&<p className="text-xs text-muted-foreground">Trajeto exibido limitado aos últimos 1.000 pontos.</p>}{track.isError&&<p className="text-xs text-muted-foreground">Trajeto GPS indisponível.</p>}</AdminCard>;
}
