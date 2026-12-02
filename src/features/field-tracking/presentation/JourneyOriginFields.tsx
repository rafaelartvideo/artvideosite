import {useEffect,useRef,useState} from "react";
import {MapPin,LoaderCircle} from "lucide-react";
import {FInput,FToggle} from "@/shared/ui/admin/AdminFormControls";
import {AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {fetchAddressByZipCode,formatZipCode} from "@/lib/address";
import {MapContainer,TileLayer,CircleMarker,Polyline,Tooltip,useMap,useMapEvents} from "react-leaflet";
import type {RoutePoint} from "../infrastructure/logistics-routes.repository";
const cepCache=new Map<string,{point:RoutePoint;expires:number}>();
const cepInFlight=new Map<string,Promise<RoutePoint|null>>();
/** CEP geolocation is a suggestion only, never a verified house-number position. */
export async function lookupJourneyCepPoint(address:string):Promise<RoutePoint|null>{
 const cep=address.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)?.replace(/\D/g,"");
 if(!cep)return null;const cached=cepCache.get(cep);if(cached&&cached.expires>Date.now())return cached.point;if(cached)cepCache.delete(cep);
 if(cepInFlight.has(cep))return cepInFlight.get(cep)!;
 const request=(async()=>{const controller=new AbortController();const timeout=window.setTimeout(()=>controller.abort(),5000);try{const response=await fetch("https://brasilapi.com.br/api/cep/v2/"+cep,{signal:controller.signal});if(!response.ok)return null;const data=await response.json();const coords=data?.location?.coordinates;const latitude=Number(coords?.latitude),longitude=Number(coords?.longitude);const p=coords?.latitude!=null&&coords?.longitude!=null&&String(coords.latitude).trim()&&String(coords.longitude).trim()&&Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180?{latitude,longitude}:null;if(cepCache.size>=100)cepCache.delete(cepCache.keys().next().value!);if(p)cepCache.set(cep,{point:p,expires:3600000+Date.now()});return p;}catch{return null;}finally{window.clearTimeout(timeout);cepInFlight.delete(cep);}})();
 cepInFlight.set(cep,request);return request;
}
/** Resolve only postal codes, never send customer names or complete addresses to a public provider.
 * Keep approximate points separate from manually confirmed route coordinates.
 * Two concurrent requests, deduplicated by CEP and cached for an hour.
 */
export function useAutomaticJourneyPoints(addresses:string[],enabled=true){
 const key=JSON.stringify(enabled?[...new Set(addresses.map(a=>a.trim()).filter(a=>a&&!routePointFromAddress(a)&&/\b\d{5}-?\d{3}\b/.test(a)))].sort():[]);
 const [state,setState]=useState<{key:string;points:Record<string,RoutePoint>;loading:boolean}>({key:"",points:{},loading:false});
 useEffect(()=>{const rows=JSON.parse(key) as string[];let active=true;const points:Record<string,RoutePoint>={};let next=0;setState({key,points:{},loading:rows.length>0});const worker=async()=>{while(active&&next<rows.length){const address=rows[next++];const point=await lookupJourneyCepPoint(address);if(active&&point){points[address]=point;setState({key,points:{...points},loading:true});}}};void Promise.all([worker(),worker()]).then(()=>{if(active)setState({key,points:{...points},loading:false});});return()=>{active=false;};},[key]);
 return {points:state.key===key?state.points:{},loading:state.key===key?state.loading:key!=="[]"};
}
export function useJourneyCepPreview(){
 const [preview,setPreview]=useState<RoutePoint|null>(null),[searching,setSearching]=useState(false);const request=useRef(0);
 useEffect(()=>()=>{request.current++;},[]);
 const clear=()=>{request.current++;setPreview(null);setSearching(false);};
 const locate=async(address:string)=>{const id=++request.current;setPreview(null);setSearching(true);const point=await lookupJourneyCepPoint(address);if(request.current===id){setPreview(point);setSearching(false);}};
 return {preview,searching,locate,clear};
}
export const departureDate=(value:string)=>value.slice(0,10);
export const departureTime=(value:string)=>value.slice(11,16);
export function JourneySchedule({value,onChange,back,onBack}:{value:string;onChange:(v:string)=>void;back:boolean;onBack:(v:boolean)=>void}){
 return <div className="grid min-w-0 grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"><FInput label="Data prevista" type="date" required value={departureDate(value)} onChange={(e:any)=>onChange(e.target.value+"T"+departureTime(value))}/><FInput label="Horário previsto" type="time" required value={departureTime(value)} onChange={(e:any)=>onChange(departureDate(value)+"T"+e.target.value)}/><div className="col-span-2 flex min-h-[42px] items-center sm:col-span-1"><FToggle label="Retornar à origem" checked={back} onChange={onBack}/></div></div>;
}
export function JourneyOriginFields({value,onChange,onMark,point}:{value:string;onChange:(v:string)=>void;onMark:()=>void;point?:RoutePoint|null}){
 const [zip,setZip]=useState(()=>formatZipCode(value.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??"")),[loading,setLoading]=useState(false),[error,setError]=useState("");
 const generation=useRef(0);const lastValue=useRef(value);lastValue.current=value;
 const addressCep=formatZipCode(value.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??"");
 useEffect(()=>{generation.current++;setZip(addressCep);setLoading(false);setError("");},[addressCep]);
 useEffect(()=>{return()=>{generation.current++;};},[]);
 const lookup=async(raw:string)=>{setZip(formatZipCode(raw));setError("");const id=++generation.current;const digits=raw.replace(/\D/g,"");if(digits.length!==8){setLoading(false);return;}setLoading(true);const previous=lastValue.current;try{const a=await fetchAddressByZipCode(digits);if(id!==generation.current)return;if(!a){setError("CEP não encontrado.");return;}if(lastValue.current===previous)onChange([a.street,a.neighborhood,a.city,a.state,formatZipCode(digits)].filter(Boolean).join(", "));}catch{if(id===generation.current)setError("Não foi possível consultar o CEP.");}finally{if(id===generation.current)setLoading(false);}};
 const hasCep=zip.replace(/\D/g,"").length===8||/\b\d{5}-?\d{3}\b/.test(value);
 return <div className="space-y-3"><div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[120px_minmax(0,1fr)_auto]"><div className="col-span-2 sm:col-span-1"><FInput label="CEP" value={zip} onChange={(e:any)=>void lookup(e.target.value)} inputMode="numeric" maxLength={9} placeholder="00000-000" rightAction={loading?<LoaderCircle size={16} className="mr-2 animate-spin text-primary"/>:undefined}/></div><FInput label="Endereço de saída" required value={value} maxLength={250} onChange={(e:any)=>onChange(e.target.value)} placeholder="Rua, número, bairro e cidade"/><AdminIconButton ariaLabel="Localizar endereço no mapa" title={point?"Ajustar ponto de origem":"Localizar endereço no mapa"} className="!h-[42px] !w-[42px]" disabled={value.trim().length<5&&hasCep} onClick={onMark}><MapPin size={18}/></AdminIconButton></div>{error&&<p role="alert" className="text-xs text-amber-600">{error}</p>}</div>;

}
export const routePointFromAddress=(address:string):RoutePoint|null=>{let raw=address.trim();try{const u=new URL(raw);if(!["www.google.com","google.com","maps.google.com","www.google.com.br","maps.google.com.br"].includes(u.hostname))return null;const pin=u.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);raw=pin?pin[1]+","+pin[2]:u.searchParams.get("query")??u.searchParams.get("q")??"";}catch{}const pair=raw.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);if(!pair)return null;const latitude=Number(pair[1]),longitude=Number(pair[2]);return Math.abs(latitude)<=90&&Math.abs(longitude)<=180?{latitude,longitude}:null;};
function FitInitial({points}:{points:[number,number][]}){const map=useMap();const key=JSON.stringify(points);useEffect(()=>{const coords=JSON.parse(key) as [number,number][];if(coords.length===1)map.setView(coords[0],15);else if(coords.length>1)map.fitBounds(coords,{padding:[24,24],maxZoom:16});},[map,key]);return null;}
function Pick({target,onPick}:{target:string|null;onPick:(p:RoutePoint)=>void}){useMapEvents({click:e=>{if(target)onPick({latitude:Number(e.latlng.lat.toFixed(6)),longitude:Number(e.latlng.lng.toFixed(6))});}});return null;}
export function InitialJourneyMap({origin,points,center,target,onPick,preview,searching,approximateOrigin,approximatePoints,roadLine}:{origin:RoutePoint|null;points:{id:string;point:RoutePoint;label:string}[];center:[number,number];target:string|null;onPick:(p:RoutePoint)=>void;preview?:RoutePoint|null;searching?:boolean;approximateOrigin?:RoutePoint|null;approximatePoints?:{id:string;point:RoutePoint;label:string}[];roadLine?:[number,number][]}){
 const displayOrigin=origin??approximateOrigin;const displayPoints=[...points,...(approximatePoints??[]).filter(s=>!points.some(p=>p.id===s.id))];
 return <div className="space-y-2"><div className="relative isolate overflow-hidden rounded-lg border border-border"><MapContainer center={displayOrigin?[displayOrigin.latitude,displayOrigin.longitude]:center} zoom={origin||points.length||center[0]!==-14.235?13:4} scrollWheelZoom={false} className="h-[280px] w-full"><TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"/><Pick target={target} onPick={onPick}/><FitInitial points={preview?[[preview.latitude,preview.longitude]]:[...(displayOrigin?[[displayOrigin.latitude,displayOrigin.longitude] as [number,number]]:[]),...displayPoints.map(s=>[s.point.latitude,s.point.longitude] as [number,number])]}/>{preview&&<CircleMarker center={[preview.latitude,preview.longitude]} radius={9} pathOptions={{color:"#d97706",fillOpacity:.5,dashArray:"4 4"}}><Tooltip permanent>CEP aproximado</Tooltip></CircleMarker>}{displayOrigin&&<CircleMarker center={[displayOrigin.latitude,displayOrigin.longitude]} radius={8} pathOptions={{color:"#475569",fillOpacity:1,dashArray:origin?undefined:"3 3"}}><Tooltip permanent direction="left" offset={[-6,0]}>Origem{origin?"":" · CEP"}</Tooltip></CircleMarker>}{displayPoints.map(s=><CircleMarker key={s.id} center={[s.point.latitude,s.point.longitude]} radius={8} pathOptions={{color:"#2563eb",fillOpacity:.9,dashArray:points.some(p=>p.id===s.id)?undefined:"3 3"}}><Tooltip permanent direction="right" offset={[6,0]}>{s.label}{points.some(p=>p.id===s.id)?"":" · CEP"}</Tooltip></CircleMarker>)}{roadLine&&roadLine.length>1&&<Polyline positions={roadLine} pathOptions={{color:"#2563eb",weight:5,opacity:.85}}/>}</MapContainer></div>{searching&&<span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><LoaderCircle size={14} className="animate-spin"/> Localizando</span>}{target&&<p className="text-xs font-medium text-primary">Selecione um ponto no mapa para ajustar.</p>}</div>;
}
