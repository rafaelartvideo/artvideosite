import {useEffect,useRef,useState} from "react";
import {MapPin,Radio,WifiOff} from "lucide-react";
import {AdminButton} from "@/shared/ui/admin/AdminLayout";
import {reportDriverJourneyGps} from "../infrastructure/driver-portal.repository";
import {systemErrorMessage} from "@/shared/domain/error-message";
const opts:PositionOptions={enableHighAccuracy:true,maximumAge:0,timeout:20000};
function geoMessage(e:GeolocationPositionError){return e.code===1?"Permita a localização precisa nas configurações do navegador.":e.code===2?"GPS indisponível. Ative a localização do aparelho.":"Não foi possível obter o GPS. Tente em local aberto.";}
export function requestDriverPosition():Promise<GeolocationPosition>{
 return new Promise((resolve,reject)=>{if(!navigator.geolocation){reject(new Error("GPS indisponível neste navegador."));return;}navigator.geolocation.getCurrentPosition(p=>p.coords.accuracy<=100?resolve(p):reject(new Error("GPS impreciso. Tente em local aberto.")),e=>reject(new Error(geoMessage(e))),opts);});
}
export function DriverGpsStatus({org,shiftId,visible=true}:{org:string;shiftId:string;visible?:boolean}){
 const [error,setError]=useState(""),[last,setLast]=useState(0),[now,setNow]=useState(Date.now()),[retry,setRetry]=useState(0);
 const lastPosition=useRef<GeolocationPosition|null>(null);
 useEffect(()=>{
  if(!navigator.geolocation){setError("GPS indisponível neste navegador.");return;}
  let disposed=false,inFlight=false,lastAttempt=0,watch:number|undefined;
  lastPosition.current=null;setLast(0);setError("");
  const send=async(p:GeolocationPosition)=>{
   if(disposed||inFlight||document.visibilityState!=="visible")return;
   if(p.coords.accuracy>100){setError("GPS impreciso; aguardando melhor sinal.");return;}
   const prev=lastPosition.current;
   const delta=prev?Math.hypot((p.coords.latitude-prev.coords.latitude)*111320,(p.coords.longitude-prev.coords.longitude)*111320*Math.cos(p.coords.latitude*Math.PI/180)):Infinity;
   const moving=(p.coords.speed??0)>=1.5||delta>=20;
   const t=Date.now();if(t-lastAttempt<(moving?10000:30000))return;
   if(prev&&p.timestamp<=prev.timestamp)return;
   lastAttempt=t;inFlight=true;
   try{const accepted=await reportDriverJourneyGps(org,shiftId,p);if(!disposed&&accepted){lastPosition.current=p;setLast(Date.now());setError("");}}
   catch(e){if(!disposed)setError(systemErrorMessage(e));}finally{inFlight=false;}
  };
  const fail=(e:GeolocationPositionError)=>{if(!disposed)setError(geoMessage(e));};
  const get=()=>{if(!disposed&&document.visibilityState==="visible")navigator.geolocation.getCurrentPosition(p=>void send(p),fail,opts);};
  watch=navigator.geolocation.watchPosition(p=>void send(p),fail,opts);get();
  const tick=window.setInterval(()=>{setNow(Date.now());if(Date.now()-lastAttempt>=30000)get();},15000);
  const resume=()=>{if(document.visibilityState==="visible")get();};
  window.addEventListener("online",resume);document.addEventListener("visibilitychange",resume);
  return()=>{disposed=true;if(watch!==undefined)navigator.geolocation.clearWatch(watch);window.clearInterval(tick);window.removeEventListener("online",resume);document.removeEventListener("visibilitychange",resume);};
 },[org,shiftId,retry]);
 const live=last>0&&now-last<60000&&!error;
 // Keep the watcher mounted across tabs; only its visual status is conditional.
 if(!visible)return null;
 return <div className={"mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs "+(live?"border-emerald-500/30 bg-emerald-500/5":"border-amber-500/30 bg-amber-500/5")}><div className="flex min-w-0 items-start gap-2">{live?<Radio size={16} className="mt-0.5 shrink-0 text-emerald-600"/>:error?<WifiOff size={16} className="mt-0.5 shrink-0 text-amber-600"/>:<MapPin size={16} className="mt-0.5 shrink-0 text-amber-600"/>}<div><strong>{live?"Localização ativa":error?"GPS precisa de atenção":"Aguardando posição GPS"}</strong><p className="text-muted-foreground">{error||"Mantenha o painel aberto. O navegador pode interromper o GPS com a tela bloqueada ou em outro aplicativo."}</p></div></div>{!live&&<AdminButton variant="secondary" size="sm" onClick={()=>setRetry(x=>x+1)}>Ativar localização</AdminButton>}</div>;
}
