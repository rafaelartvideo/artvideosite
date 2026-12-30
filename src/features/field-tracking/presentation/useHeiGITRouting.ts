import {useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import {useAuth} from "@/lib/auth";
import type {RoutePoint,RoutePlan} from "../infrastructure/logistics-routes.repository";
import {planDestination} from "../infrastructure/logistics-routes.repository";
export type HeiGITCandidate=RoutePoint&{label:string;confidence:number;exact:boolean;approximate?:boolean;provider?:"geoapify"|"heigit"|"tomtom";buildingMatch?:boolean;postalMismatch?:boolean;matchedPostalCode?:string};
export type HeiGITRoute={geometry:[number,number][];way_points?:number[];provider?:"tomtom";distance_m:number;duration_s:number;attribution:string;license:string};
type Status={configured:boolean;enabled:boolean;optimizationEnabled?:boolean;geocodingProvider?:"geoapify"|"heigit"|"tomtom"};
type Result={success:boolean;code?:string};
const errorMessages:Record<string,string>={key_missing:"Chave TomTom não configurada.",approval_required:"Integração aguardando liberação de privacidade.",quota_reached:"Limite de consultas atingido. Utilize a navegação externa.",provider_key_rejected:"Chave TomTom recusada.",no_feasible_route:"Não foi possível encontrar uma sequência que respeite todos os horários.",provider_unavailable:"Roteamento temporariamente indisponível.",provider_timeout:"O serviço de mapas excedeu o tempo limite.",provider_transport:"Falha de comunicação com o serviço de mapas.",provider_invalid_request:"O serviço de mapas recusou os parâmetros da consulta.",provider_endpoint_not_found:"Endpoint não encontrado no serviço de mapas.",provider_invalid_response:"Resposta inválida do HeiGIT.",point_not_routable:"Não foi encontrada uma rua navegável próxima ao ponto.",route_not_found:"Não foi encontrada uma rota entre os pontos.",quota_unavailable:"Não foi possível consultar o controle de cotas.",invalid_route:"O serviço de mapas não retornou uma rota válida."};
async function call<T>(org:string,action:string,body:Record<string,unknown>={}):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 const response=await Promise.race([supabase.functions.invoke("logistics-heigit",{body:{...body,organization_id:org,action,map_provider:"tomtom"}}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("Tempo limite de consulta atingido.")),action==="geocode"?60000:20000);})]).finally(()=>clearTimeout(timer));
 if(response.error){let detail:any;try{detail=await response.error.context?.json();}catch{}const suffix=[Number.isInteger(detail?.upstream_status)?"HTTP "+detail.upstream_status:"",Number.isInteger(detail?.upstream_code)?"ORS "+detail.upstream_code:""].filter(Boolean).join(" · ");throw new Error((errorMessages[detail?.code??""]??"Serviço de mapas indisponível.")+(suffix?" ("+suffix+")":""));}
 const data=response.data as T&Result;
 if(!data?.success)throw new Error(errorMessages[data?.code??""]??"Serviço de mapas indisponível.");
 return data;
}
export function useHeiGITStatus(org:string,allowed=true){
 const {user}=useAuth();
 return useQuery({queryKey:["tomtom-status",org,user?.id],queryFn:()=>call<Status>(org,"status"),enabled:Boolean(org&&user?.id&&allowed),staleTime:60000,gcTime:300000,retry:false,refetchOnWindowFocus:false});
}
const coordinate=(p:RoutePoint):[number,number]=>[p.longitude,p.latitude];
const normalized=(s:string)=>s.trim().replace(/\s+/g," ");
const words=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
const cepOf=(s:string)=>s.match(/\b\d{5}-?\d{3}\b/g)?.at(-1)?.replace(/\D/g,"")??"";
function addressParts(address:string){
 const parts=address.split(/\b\d{5}-?\d{3}\b/)[0].split(",").map(s=>s.trim()).filter(Boolean);
 const state=parts.length>2&&/^[A-Z]{2}$/i.test(parts.at(-1)??"")?parts.pop()!:"";
 return {street:parts[0]??"",city:state&&parts.length>=2?parts.at(-1)!:"",state,hasHouse:parts.slice(1,-1).some(s=>/^\d+[a-z]?$/i.test(s))||/\bn[º°o.]?\s*\d+/i.test(address)};
}
// A street or matching CEP is a preview, never a confirmed house number.
function approximateCandidate(address:string,candidates:HeiGITCandidate[]){
 const cep=cepOf(address),{street,city}=addressParts(address);
 const contains=(label:string,part:string)=>(" "+words(label)+" ").includes(" "+words(part)+" ");
 return candidates.find(c=>{
  if(c.exact||!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||c.confidence<.5)return false;
  const candidateCep=cepOf(c.label);
  if(cep&&candidateCep&&cep!==candidateCep)return false;
  return Boolean(street&&city&&words(street).length>=4&&contains(c.label,street)&&contains(c.label,city));
 });
}
const isAddress=(s:string)=>s.length>=8&&s.length<=250&&!/^(?:https?:|www\.)/i.test(s)&&!/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(s)&&/\p{L}/u.test(s);
function useDebouncedKey(key:string,delay:number){
 const [stable,setStable]=useState("");
 useEffect(()=>{const t=window.setTimeout(()=>setStable(key),delay);return()=>window.clearTimeout(t);},[key,delay]);
 return stable===key?stable:"";
}
export function useHeiGITLocations(org:string,addresses:string[],allowed=true){
 const {user}=useAuth();const qc=useQueryClient();const status=useHeiGITStatus(org,allowed);
 const enabled=Boolean(allowed&&status.data?.enabled&&user?.id);
 const key=JSON.stringify(enabled?[...new Set(addresses.map(normalized).filter(isAddress))].sort().slice(0,31):[]);
 const scopedKey=org+":"+user?.id+":"+key;
 const stable=useDebouncedKey(key,1400);
 const [attempt,setAttempt]=useState(0);
 const retry=(onlyAddress?:string)=>{if(!enabled||!user?.id)return;for(const address of (JSON.parse(key) as string[]).filter(address=>!onlyAddress||address===normalized(onlyAddress)))void qc.invalidateQueries({queryKey:["logistics-geocode-tomtom-v2",org,user.id,address],exact:true,refetchType:"none"});setAttempt(a=>a+1);};
 const [state,setState]=useState<{key:string;points:Record<string,HeiGITCandidate>;approximate:Record<string,HeiGITCandidate>;loading:boolean;failed:boolean}>({key:"",points:{},approximate:{},loading:false,failed:false});
 useEffect(()=>{
  if(!enabled||!stable||!user?.id)return;
  const list=JSON.parse(stable) as string[];
  let active=true,next=0,failed=false;const points:Record<string,HeiGITCandidate>={},approximate:Record<string,HeiGITCandidate>={};
  setState({key:scopedKey,points:{},approximate:{},loading:list.length>0,failed:false});
  const worker=async()=>{while(active&&next<list.length){const address=list[next++];try{
   const res=await qc.fetchQuery({queryKey:["logistics-geocode-tomtom-v2",org,user.id,address],queryFn:()=>call<{candidates:HeiGITCandidate[]}>(org,"geocode",{address}),staleTime:q=>q.state.data?.candidates.length?600000:0,gcTime:900000,retry:false});
   const exact=res.candidates.find(c=>c.exact);
   if(exact)points[address]=exact;
   else{
    const suggestion=res.candidates.find(c=>c.approximate===true)??approximateCandidate(address,res.candidates);
    if(suggestion)approximate[address]=suggestion;
   }
  }catch{failed=true;}if(active)setState({key:scopedKey,points:{...points},approximate:{...approximate},loading:true,failed});}};
  void Promise.all([worker(),worker()]).then(()=>{if(active)setState({key:scopedKey,points:{...points},approximate:{...approximate},loading:false,failed});});
  return()=>{active=false;};
 },[org,user?.id,enabled,stable,scopedKey,qc,attempt]);
 const points=state.key===scopedKey&&enabled?state.points:{};
 const approximate=state.key===scopedKey&&enabled?state.approximate:{};
 return {status,enabled,retry,points,point:(address:string)=>points[normalized(address)],approximatePoint:(address:string)=>approximate[normalized(address)],loading:enabled&&key!=="[]"&&(stable!==key||state.key!==scopedKey||state.loading),failed:state.key===scopedKey&&state.failed};
}
export function useHeiGITRoute(org:string,points:(RoutePoint|null|undefined)[],enabled:boolean){
 const {user}=useAuth();
 const complete=enabled&&points.length>=2&&points.length<=32&&points.every(p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude));
 const key=JSON.stringify(complete?points.map(p=>coordinate(p!)):[]);
 const stable=useDebouncedKey(key,900);
 return useQuery({queryKey:["tomtom-route",org,user?.id,stable],queryFn:()=>call<HeiGITRoute>(org,"directions",{coordinates:JSON.parse(stable)}),enabled:Boolean(user?.id&&complete&&stable===key),staleTime:600000,gcTime:900000,retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false});
}
/** Driver/manager overview uses only the server-authorized saved plan, never arbitrary coordinates. */
export function useSavedJourneyRoad(org:string,shift:string,plan:RoutePlan|undefined,enabled:boolean){
 const {user}=useAuth();
 const destination=plan?planDestination(plan):null;
 const ready=Boolean(enabled&&user?.id&&plan&&plan.origin_lat!=null&&plan.origin_lon!=null&&(plan.stops.length||destination?.mode==="address")&&plan.stops.every(s=>Number.isFinite(s.latitude)&&Number.isFinite(s.longitude)));
 return useQuery({queryKey:["tomtom-saved-journey-road",org,user?.id,shift,plan?.id,plan?.origin_lat,plan?.origin_lon,plan?.destination],queryFn:()=>call<HeiGITRoute>(org,"journey_directions",{shift_id:shift,plan_id:plan!.id}),enabled:ready,staleTime:600000,gcTime:900000,retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false});
}
export async function testHeiGIT(org:string){return call<{connected:boolean}>(org,"test");}
export async function optimizeHeiGIT(org:string,origin:RoutePoint,stops:{point:RoutePoint;serviceMinutes:number;window_start:string;window_end:string}[],departure:string,back:boolean,finalDestination?:RoutePoint){
 return call<{order:number[]}>(org,"optimization",{start:coordinate(origin),departure:Math.floor(Date.parse(departure)/1000),return_to_origin:back,end:finalDestination?coordinate(finalDestination):undefined,jobs:stops.map(s=>({location:coordinate(s.point),service:s.serviceMinutes*60,window:[Math.floor(Date.parse(s.window_start)/1000),Math.floor(Date.parse(s.window_end)/1000)]}))});
}
export const toLeafletRoad=(route?:HeiGITRoute):[number,number][]=>route?.geometry.map(p=>[p[1],p[0]])??[];

export function useLogisticsMapConfig(org:string){const {user}=useAuth();return useQuery({queryKey:["logistics-map-config",org,user?.id],queryFn:()=>call<{provider:"tomtom"|"osm";mapKey?:string}>(org,"map_config"),enabled:Boolean(org&&user?.id),staleTime:600000,gcTime:900000,retry:false,refetchOnWindowFocus:false});}
