import {useEffect,useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import {useAuth} from "@/lib/auth";
import type {RoutePoint} from "../infrastructure/logistics-routes.repository";
export type HeiGITCandidate=RoutePoint&{label:string;confidence:number;exact:boolean};
export type HeiGITRoute={geometry:[number,number][];distance_m:number;duration_s:number;attribution:string;license:string};
type Status={configured:boolean;enabled:boolean};
type Result={success:boolean;code?:string};
const errorMessages:Record<string,string>={key_missing:"Chave HeiGIT não configurada.",approval_required:"Integração aguardando liberação de privacidade.",quota_reached:"Limite de consultas atingido. Utilize a navegação externa.",provider_key_rejected:"Chave HeiGIT recusada.",no_feasible_route:"Não foi possível encontrar uma sequência que respeite todos os horários.",provider_unavailable:"Roteamento temporariamente indisponível."};
async function call<T>(org:string,action:string,body:Record<string,unknown>={}):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 const response=await Promise.race([supabase.functions.invoke("logistics-heigit",{body:{...body,organization_id:org,action}}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error("Tempo limite de consulta atingido.")),20000);})]).finally(()=>clearTimeout(timer));
 if(response.error){let code="";try{code=(await response.error.context?.json())?.code??"";}catch{}throw new Error(errorMessages[code]??"Serviço de mapas indisponível.");}
 const data=response.data as T&Result;
 if(!data?.success)throw new Error(errorMessages[data?.code??""]??"Serviço de mapas indisponível.");
 return data;
}
export function useHeiGITStatus(org:string,allowed=true){
 const {user}=useAuth();
 return useQuery({queryKey:["heigit-status",org,user?.id],queryFn:()=>call<Status>(org,"status"),enabled:Boolean(org&&user?.id&&allowed),staleTime:60000,gcTime:300000,retry:false,refetchOnWindowFocus:false});
}
const coordinate=(p:RoutePoint):[number,number]=>[p.longitude,p.latitude];
const normalized=(s:string)=>s.trim().replace(/\s+/g," ");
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
 const [state,setState]=useState<{key:string;points:Record<string,HeiGITCandidate>;loading:boolean;failed:boolean}>({key:"",points:{},loading:false,failed:false});
 useEffect(()=>{
  if(!enabled||!stable||!user?.id)return;
  const list=JSON.parse(stable) as string[];
  let active=true,next=0,failed=false;const points:Record<string,HeiGITCandidate>={};
  setState({key:scopedKey,points:{},loading:list.length>0,failed:false});
  const worker=async()=>{while(active&&next<list.length){const address=list[next++];try{
   const res=await qc.fetchQuery({queryKey:["heigit-geocode",org,user.id,address],queryFn:()=>call<{candidates:HeiGITCandidate[]}>(org,"geocode",{address}),staleTime:600000,gcTime:900000,retry:false});
   // No silent selection of a different house, street or postal code.
   const exact=res.candidates.find(c=>c.exact);
   if(exact)points[address]=exact;
  }catch{failed=true;}if(active)setState({key:scopedKey,points:{...points},loading:true,failed});}};
  void Promise.all([worker(),worker()]).then(()=>{if(active)setState({key:scopedKey,points:{...points},loading:false,failed});});
  return()=>{active=false;};
 },[org,user?.id,enabled,stable,scopedKey,qc]);
 const points=state.key===scopedKey&&enabled?state.points:{};
 return {status,enabled,points,point:(address:string)=>points[normalized(address)],loading:enabled&&key!=="[]"&&(stable!==key||state.key!==scopedKey||state.loading),failed:state.key===scopedKey&&state.failed};
}
export function useHeiGITRoute(org:string,points:(RoutePoint|null|undefined)[],enabled:boolean){
 const {user}=useAuth();
 const complete=enabled&&points.length>=2&&points.length<=32&&points.every(p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude));
 const key=JSON.stringify(complete?points.map(p=>coordinate(p!)):[]);
 const stable=useDebouncedKey(key,900);
 return useQuery({queryKey:["heigit-route",org,user?.id,stable],queryFn:()=>call<HeiGITRoute>(org,"directions",{coordinates:JSON.parse(stable)}),enabled:Boolean(user?.id&&complete&&stable===key),staleTime:600000,gcTime:900000,retry:false,refetchOnWindowFocus:false,refetchOnReconnect:false});
}
export async function testHeiGIT(org:string){return call<{connected:boolean}>(org,"test");}
export async function optimizeHeiGIT(org:string,origin:RoutePoint,stops:{point:RoutePoint;serviceMinutes:number;window_start:string;window_end:string}[],departure:string,back:boolean){
 return call<{order:number[]}>(org,"optimization",{start:coordinate(origin),departure:Math.floor(Date.parse(departure)/1000),return_to_origin:back,jobs:stops.map(s=>({location:coordinate(s.point),service:s.serviceMinutes*60,window:[Math.floor(Date.parse(s.window_start)/1000),Math.floor(Date.parse(s.window_end)/1000)]}))});
}
export const toLeafletRoad=(route?:HeiGITRoute):[number,number][]=>route?.geometry.map(p=>[p[1],p[0]])??[];
