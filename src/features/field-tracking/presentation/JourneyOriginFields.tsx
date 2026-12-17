import {googleMapsUrl,parseGoogleMapsPoint} from "../../../../supabase/functions/_shared/google-maps-point.mjs";
import {supabase} from "@/lib/supabase";
import {JourneyRouteLines} from "./JourneyRouteLines";
import type {HeiGITRoute} from "./useHeiGITRouting";
import {LogisticsTileLayer} from "./LogisticsTileLayer";
import {useEffect,useId,useRef,useState,type ReactNode} from "react";
import {MapPin,LoaderCircle,X,Maximize2,LocateFixed,Search} from "lucide-react";
import {AdminFieldLabel,FInput,FToggle} from "@/shared/ui/admin/AdminFormControls";
import {AdminButton,AdminIconButton} from "@/shared/ui/admin/AdminLayout";
import {fetchAddressByZipCode,formatZipCode} from "@/lib/address";
import {MapContainer,CircleMarker,Tooltip,useMap,useMapEvents} from "react-leaflet";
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
 useEffect(()=>{const rows=JSON.parse(key) as string[];let active=true;const points:Record<string,RoutePoint>={};let next=0;setState({key,points:{},loading:rows.length>0});const worker=async()=>{while(active&&next<rows.length){const address=rows[next++];const point=await lookupJourneyCepPoint(address);if(active&&point){points[address]=point;setState({key,points:{...points},loading:true});}}};void Promise.allSettled([worker(),worker()]).then(()=>{if(active)setState({key,points:{...points},loading:false});});return()=>{active=false;};},[key]);
 return {points:state.key===key?state.points:{},loading:state.key===key?state.loading:key!=="[]"};
}
export function useJourneyCepPreview(){
 const [preview,setPreview]=useState<RoutePoint|null>(null),[searching,setSearching]=useState(false);const request=useRef(0);
 useEffect(()=>()=>{request.current++;},[]);
 const clear=()=>{request.current++;setPreview(null);setSearching(false);};
 const locate=async(address:string)=>{const id=++request.current;setPreview(null);setSearching(true);const point=await lookupJourneyCepPoint(address);if(request.current===id){setPreview(point);setSearching(false);}};
 return {preview,searching,locate,clear};
}
/** A postal code alone is not an origin address. */
export const validJourneyOriginAddress=(value:string)=>value.trim().length>=5&&value.trim().length<=250&&!/^\d{5}-?\d{3}$/.test(value.trim())&&!/^(?:https?:\/\/|www\.|maps\.app\.goo\.gl\/|goo\.gl\/)/i.test(value.trim())&&(routePointFromAddress(value)!==null||/\p{L}/u.test(value));
export const hasJourneyCep=(value:string)=>/\b\d{5}-?\d{3}\b/.test(value);
export const validManualJourneyOrigin=(value:string)=>validJourneyOriginAddress(value)&&hasJourneyCep(value);
export const departureDate=(value:string)=>value.slice(0,10);
export const departureTime=(value:string)=>value.slice(11,16);
export function JourneySchedule({value,onChange,back,onBack}:{value:string;onChange:(v:string)=>void;back?:boolean;onBack?:(v:boolean)=>void}){
 return <div className="grid min-w-0 grid-cols-2 items-end gap-3 sm:grid-cols-2"><FInput label="Data prevista" type="date" required value={departureDate(value)} onChange={(e:any)=>onChange(e.target.value+"T"+departureTime(value))}/><FInput label="Horário previsto" type="time" required value={departureTime(value)} onChange={(e:any)=>onChange(departureDate(value)+"T"+e.target.value)}/>{onBack&&<div className="col-span-2 flex min-h-[42px] items-center"><FToggle label="Retornar à origem" checked={Boolean(back)} onChange={onBack}/></div>}</div>;
}
const journeyAddressKeys=["street","number","neighborhood","city","state"] as const;
type JourneyAddressKey=typeof journeyAddressKeys[number];
type JourneyAddressDraft={zip:string;fields:Record<JourneyAddressKey,string>;missing:JourneyAddressKey[]};
const journeyAddressLabels:Record<JourneyAddressKey,string>={street:"Rua / Logradouro",number:"Número",neighborhood:"Bairro",city:"Cidade",state:"Estado (UF)"};
const journeyAddressLimits:Record<JourneyAddressKey,number>={street:100,number:12,neighborhood:50,city:50,state:2};
function composeJourneyAddress(draft:JourneyAddressDraft){
 return [...journeyAddressKeys.map(key=>draft.fields[key].trim()),draft.zip].filter(Boolean).join(", ");
}
function savedDraft(value:string):JourneyAddressDraft|null{
 const zip=formatZipCode(value.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??"");
 if(!zip||routePointFromAddress(value))return null;
 const parts=value.replace(/\b\d{5}-?\d{3}\b/g,"").split(",").map(s=>s.trim()).filter(Boolean);
 const state=parts.at(-1)??"";if(!/^[A-Z]{2}$/i.test(state)||parts.length<3)return null;
 const city=parts.at(-2)??"",street=parts[0]??"";
 const number=/^(?:\d+[A-Za-z0-9/-]*|S\/?N)$/i.test(parts[1]??"")?parts[1]:"";
 const neighborhood=parts.slice(number?2:1,-2).join(", ");
 const fields={street,number,neighborhood,city,state:state.toUpperCase()};
 return {zip,fields,missing:journeyAddressKeys.filter(k=>!fields[k])};
}
export function JourneyOriginFields({value,onChange,onMark,point,notice,onUseTracker,requireCep=true}:{value:string;onChange:(v:string)=>void;onMark:()=>void;point?:RoutePoint|null;notice?:ReactNode;onUseTracker?:()=>void;requireCep?:boolean}){
 const addressCep=formatZipCode(value.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??"");
 const [zip,setZip]=useState(addressCep),[loading,setLoading]=useState(false),[error,setError]=useState(""),[draft,setDraft]=useState<JourneyAddressDraft|null>(()=>savedDraft(value));
 const generation=useRef(0),lastEmitted=useRef(value);
 // External changes (saved journey, tracker or a coordinate) reset the local CEP form.
 // Changes emitted by the missing-field inputs keep their own editing state.
 useEffect(()=>{if(value===lastEmitted.current)return;lastEmitted.current=value;generation.current++;setZip(addressCep);setDraft(savedDraft(value));setLoading(false);setError("");},[value,addressCep]);
 useEffect(()=>()=>{generation.current++;},[]);
 const emit=(next:string)=>{lastEmitted.current=next;onChange(next);};
 const finishLookup=(formatted:string,a:Awaited<ReturnType<typeof fetchAddressByZipCode>>)=>{
  const fields={street:a?.street??"",number:"",neighborhood:a?.neighborhood??"",city:a?.city??"",state:a?.state??""};
  const next:JourneyAddressDraft={zip:formatted,fields,missing:journeyAddressKeys.filter(key=>!fields[key].trim())};
  setDraft(next);emit(composeJourneyAddress(next));
 };
 const lookup=async(raw:string)=>{
  const formatted=formatZipCode(raw),digits=formatted.replace(/\D/g,""),id=++generation.current;
  setZip(formatted);setDraft(null);setError("");
  // A new postal code must not silently keep the coordinates of the old one.
  if(addressCep&&addressCep!==formatted)emit("");
  if(digits.length!==8){setLoading(false);return;}
  setLoading(true);
  try{
   const a=await fetchAddressByZipCode(digits);
   if(id!==generation.current)return;
   finishLookup(formatted,a);
   if(!a)setError("CEP não encontrado. Preencha os campos manualmente.");
  }catch{
   if(id!==generation.current)return;
   finishLookup(formatted,null);setError("Não foi possível consultar o CEP. Preencha os campos manualmente.");
  }finally{if(id===generation.current)setLoading(false);}
 };
 const updateField=(key:JourneyAddressKey,raw:string)=>{
  if(!draft)return;
  const field=key==="state"?raw.replace(/[^a-z]/gi,"").toUpperCase().slice(0,2):raw;
  const next={...draft,fields:{...draft.fields,[key]:field}};
  setDraft(next);emit(composeJourneyAddress(next));
 };
 const editAddress=(next:string)=>{generation.current++;setLoading(false);setDraft(null);setError("");setZip(formatZipCode(next.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)??""));emit(next);};
 const incomplete=Boolean(draft&&(!draft.fields.street.trim()||!draft.fields.city.trim()||!draft.fields.state.trim()));
 return <div className="space-y-3">
 <div className="relative min-w-0">
 <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_76px_auto] items-end gap-2 sm:grid-cols-[105px_minmax(0,1fr)_76px_auto]">
 <div className="col-span-3 sm:col-span-1"><FInput label="CEP" required={requireCep} value={zip} onChange={(e:any)=>void lookup(e.target.value)} inputMode="numeric" maxLength={9} placeholder="00000-000" rightAction={loading?<LoaderCircle size={16} className="mr-2 animate-spin text-primary" role="status" aria-label="Consultando CEP"/>:undefined}/></div>
 <FInput label="Endereço de saída" required value={draft?draft.fields.street:value} maxLength={250} onChange={(e:any)=>draft?updateField("street",e.target.value):editAddress(e.target.value)} placeholder="Rua / logradouro"/>
 <FInput label="Número" value={draft?.fields.number??""} maxLength={12} placeholder="S/N" disabled={!draft} onChange={(e:any)=>updateField("number",e.target.value)}/>
 <div className="flex items-center gap-2"><AdminIconButton ariaLabel="Localizar endereço no mapa" title={point?"Ajustar ponto de origem":"Localizar endereço no mapa"} className="!h-[42px] !w-[42px]" disabled={loading||(requireCep&&zip.replace(/\D/g,"").length!==8)} onClick={onMark}><MapPin size={18}/></AdminIconButton>{onUseTracker&&<AdminIconButton ariaLabel="Usar posição do rastreador" title="Usar posição do rastreador" className="!h-[42px] !w-[42px]" onClick={onUseTracker}><LocateFixed size={18}/></AdminIconButton>}</div>
 </div>
 {notice&&<div className="absolute right-0 top-full z-30 mt-2 w-[min(100%,380px)] rounded-lg border border-amber-500/40 bg-card p-3 text-xs shadow-xl before:absolute before:-top-1.5 before:right-4 before:size-3 before:rotate-45 before:border-l before:border-t before:border-amber-500/40 before:bg-card" role="status">{notice}</div>}
 </div>
 {error&&<p role="alert" className="text-xs text-amber-600">{error}</p>}
 {draft&&<><p className="text-xs text-muted-foreground">{[draft.fields.neighborhood,draft.fields.city,draft.fields.state].filter(Boolean).join(" · ")}</p>{draft.missing.some(key=>key!=="number"&&key!=="street")&&<div className="grid min-w-0 grid-cols-2 gap-3">
 {draft.missing.filter(key=>key!=="number"&&key!=="street").map(key=><div key={key} className="min-w-0"><FInput label={journeyAddressLabels[key]} required={key==="city"||key==="state"} value={draft.fields[key]} maxLength={journeyAddressLimits[key]} onChange={(e:any)=>updateField(key,e.target.value)}/></div>)}
 </div>}{incomplete&&<p className="text-xs text-muted-foreground">Complete a rua, cidade e UF.</p>}</>}

 </div>;
}
export const routePointFromAddress=(address:string):RoutePoint|null=>{const p=parseGoogleMapsPoint(address);return p?{latitude:p.latitude,longitude:p.longitude}:null;};
/** A shared Maps link is an explicitly selected point, never automatic address geocoding. */
export function JourneyPointInput({org,onPick,onPreview}:{org:string;onPick:(p:RoutePoint)=>void;onPreview?:(p:RoutePoint|null)=>void}){
 const coordinatesId=useId();
 const [raw,setRaw]=useState(""),[candidate,setCandidate]=useState<(RoutePoint&{kind:string})|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const generation=useRef(0);
 useEffect(()=>()=>{generation.current++;},[]);
 const change=(value:string)=>{generation.current++;setRaw(value);setCandidate(null);setBusy(false);setError("");onPreview?.(null);};
 const locate=async()=>{
  const id=++generation.current;setError("");setCandidate(null);onPreview?.(null);
  let p=parseGoogleMapsPoint(raw,{allowViewport:true});
  if(!p){
   const url=googleMapsUrl(raw);
   if(!url){setError("Informe coordenadas válidas ou um link do Google Maps.");return;}
   if(!url.short){setError("O link não informa um ponto. No Google Maps, selecione o local exato e compartilhe novamente.");return;}
   setBusy(true);
   try{
    const {data,error}=await supabase.functions.invoke("logistics-heigit",{body:{organization_id:org,action:"resolve_maps_link",link:url.url.href}});
    if(id!==generation.current)return;
    if(error||!data?.success||!data.point)throw Error("Não foi possível localizar o ponto pelo link. Abra-o no Google Maps e copie as coordenadas do local.");
    p=data.point;
   }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Não foi possível consultar o link.");return;}
   finally{if(id===generation.current)setBusy(false);}
  }
  if(id!==generation.current||!p)return;
  setCandidate(p);onPreview?.({latitude:p.latitude,longitude:p.longitude});
 };
 return <div className="space-y-3 rounded-lg border border-border p-3">
 <p className="text-xs text-muted-foreground">Cole o link compartilhado do Google Maps ou as coordenadas. Confira o ponto no mapa antes de confirmar.</p>
 <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-end gap-2"><div className="min-w-0"><FInput label="Link do Google Maps ou coordenadas" value={raw} onChange={(e:any)=>change(e.target.value)} onKeyDown={(e:{key:string;preventDefault:()=>void})=>{if(e.key==="Enter"){e.preventDefault();if(raw.trim()&&!busy)void locate();}}} placeholder="https://maps.app.goo.gl/... ou latitude, longitude" maxLength={8192} className="h-[42px]"/></div><AdminButton type="button" className="!h-[42px] shrink-0 px-2 sm:px-4" disabled={!candidate||busy} onClick={()=>{if(candidate)onPick({latitude:candidate.latitude,longitude:candidate.longitude});}}>Usar ponto</AdminButton><AdminIconButton type="button" ariaLabel="Localizar ponto" title="Localizar ponto" className="!h-[42px] !w-[42px] shrink-0" loading={busy} disabled={!raw.trim()||busy} onClick={()=>void locate()}><Search size={18}/></AdminIconButton></div>
 {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 {candidate&&<div className="space-y-1"><div><AdminFieldLabel label="Coordenadas" htmlFor={coordinatesId}/><output id={coordinatesId} className="block break-words text-xs font-semibold text-foreground tabular-nums">{candidate.latitude.toFixed(6)}, {candidate.longitude.toFixed(6)}</output></div>{candidate.kind==="viewport"&&<p className="text-xs text-amber-700 dark:text-amber-300">O link contém apenas o centro do mapa. Confirme visualmente ou selecione o local correto no mapa.</p>}</div>}
 </div>;
}
function FitInitial({points,focus,fitVersion}:{points:[number,number][];focus?:[number,number];fitVersion:number}){
 const map=useMap();const pointKey=JSON.stringify(points),focusKey=JSON.stringify(focus??null);
 const lastFocus=useRef(""),lastFit=useRef(-1),fitted=useRef(false);
 useEffect(()=>{map.invalidateSize({pan:false});if(typeof ResizeObserver==="undefined")return;const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));observer.observe(map.getContainer());return()=>observer.disconnect();},[map]);
 useEffect(()=>{
  const p=JSON.parse(pointKey) as [number,number][],f=JSON.parse(focusKey) as [number,number]|null;
  const fit=()=>{if(p.length===1)map.setView(p[0],16);else if(p.length>1)map.fitBounds(p,{padding:[24,24],maxZoom:16});};
  if(lastFit.current!==fitVersion){lastFit.current=fitVersion;if(fitVersion>0){fit();lastFocus.current=focusKey;return;}}
  if(f&&lastFocus.current!==focusKey){lastFocus.current=focusKey;map.setView(f,16,{animate:true});return;}
  if(!f&&p.length&&!fitted.current){fit();fitted.current=true;}
  if(!f)lastFocus.current="";
 },[map,pointKey,focusKey,fitVersion]);return null;
}
function Pick({target,onPick}:{target:string|null;onPick:(p:RoutePoint)=>void}){useMapEvents({click:e=>{if(target)onPick({latitude:Number(e.latlng.lat.toFixed(6)),longitude:Number(e.latlng.lng.toFixed(6))});}});return null;}
export function InitialJourneyMap({org,origin,points,center,target,onPick,preview,searching,approximateOrigin,approximatePoints,road,hasReturn=false,onCancelPick,focusPoint,heightClassName="h-[280px]"}:{org:string;origin:RoutePoint|null;points:{id:string;point:RoutePoint;label:string}[];center:[number,number];target:string|null;onPick:(p:RoutePoint)=>void;preview?:RoutePoint|null;searching?:boolean;approximateOrigin?:RoutePoint|null;approximatePoints?:{id:string;point:RoutePoint;label:string}[];road?:HeiGITRoute;hasReturn?:boolean;onCancelPick?:()=>void;focusPoint?:RoutePoint|null;heightClassName?:string}){
 const [fitVersion,setFitVersion]=useState(0);
 const displayOrigin=origin??approximateOrigin;const displayPoints=[...points,...(approximatePoints??[]).filter(s=>!points.some(p=>p.id===s.id))];
 return <div className="space-y-2"><div data-wheel-zoom className="relative isolate overflow-hidden rounded-lg border border-border"><MapContainer center={displayOrigin?[displayOrigin.latitude,displayOrigin.longitude]:center} zoom={origin||points.length||center[0]!==-14.235?13:4} scrollWheelZoom className={heightClassName+" w-full"}><LogisticsTileLayer org={org}/><Pick target={target} onPick={onPick}/><FitInitial fitVersion={fitVersion} focus={preview?[preview.latitude,preview.longitude]:focusPoint?[focusPoint.latitude,focusPoint.longitude]:target&&target!=="origin"?undefined:displayOrigin?[displayOrigin.latitude,displayOrigin.longitude]:undefined} points={[...(displayOrigin?[[displayOrigin.latitude,displayOrigin.longitude] as [number,number]]:[]),...displayPoints.map(s=>[s.point.latitude,s.point.longitude] as [number,number])]}/>{preview&&<CircleMarker center={[preview.latitude,preview.longitude]} radius={9} pathOptions={{color:"#d97706",fillOpacity:.5,dashArray:"4 4"}}><Tooltip permanent>Ponto em ajuste</Tooltip></CircleMarker>}{displayOrigin&&<CircleMarker center={[displayOrigin.latitude,displayOrigin.longitude]} radius={8} pathOptions={{color:"#475569",fillOpacity:1,dashArray:origin?undefined:"3 3"}}><Tooltip permanent direction="left" offset={[-6,0]}>Origem{origin?"":" · aprox."}</Tooltip></CircleMarker>}{displayPoints.map(s=><CircleMarker key={s.id} center={[s.point.latitude,s.point.longitude]} radius={8} pathOptions={{color:s.id==="destination"?"#9333ea":"#2563eb",fillOpacity:.9,dashArray:points.some(p=>p.id===s.id)?undefined:"3 3"}}><Tooltip permanent direction="right" offset={[6,0]}>{s.label}{points.some(p=>p.id===s.id)?"":" · aprox."}</Tooltip></CircleMarker>)}<JourneyRouteLines road={road} hasReturn={hasReturn} trace={[]}/></MapContainer><div className="absolute right-2 top-2 z-[450] flex items-center gap-1">{displayPoints.length>0&&<button type="button" title="Enquadrar rota" aria-label="Enquadrar rota" className="grid size-8 place-items-center rounded-md border border-border bg-card text-foreground shadow-sm hover:bg-muted" onClick={()=>setFitVersion(n=>n+1)}><Maximize2 size={16}/></button>}{target&&onCancelPick&&<button type="button" title="Cancelar ajuste" aria-label="Cancelar ajuste" className="grid size-8 place-items-center rounded-md border border-border bg-card text-foreground shadow-sm hover:bg-muted" onClick={onCancelPick}><X size={16}/></button>}</div>{searching&&<span role="status" className="absolute bottom-6 left-2 z-[450] flex items-center gap-1 rounded-md bg-card px-2 py-1 text-xs text-muted-foreground shadow"><LoaderCircle size={14} className="animate-spin"/> Localizando</span>}{target&&<div className="pointer-events-none absolute bottom-6 right-2 z-[450] rounded-md bg-card px-2 py-1 text-xs font-medium text-primary shadow">Ajustar ponto</div>}</div></div>;
}
