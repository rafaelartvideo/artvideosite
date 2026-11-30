import {useEffect} from "react";
import {useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";

// One channel per mounted logistics workspace. Only business records, never GPS points.
export function useLogisticsRealtime(org:string,operations:boolean){
 const qc=useQueryClient();
 useEffect(()=>{
  if(!org)return;
  let disposed=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  let fallback:ReturnType<typeof setInterval>|undefined;
  const keys=new Set<string>();
  const flush=()=>{timer=undefined;for(const key of keys)void qc.invalidateQueries({queryKey:[key,org]});keys.clear();};
  const enqueue=(...next:string[])=>{if(disposed)return;next.forEach(k=>keys.add(k));if(timer===undefined)timer=setTimeout(flush,500);};
  const all=()=>enqueue("logistics-fleet",...(operations?["logistics-jobs","logistics-route-jobs","logistics-route-plans","logistics-closed-shifts"]:[]));
  const channel=supabase.channel("logistics-workspace:"+org);
  for(const table of ["logistics_shifts","logistics_drivers","logistics_vehicles",...(operations?["logistics_jobs","logistics_route_plans"]:[])]){
   const change=()=>{if(table==="logistics_jobs")enqueue("logistics-jobs","logistics-route-jobs");else if(table==="logistics_route_plans")enqueue("logistics-route-plans");else if(table==="logistics_shifts")enqueue("logistics-fleet",...(operations?["logistics-closed-shifts"]:[]));else enqueue("logistics-fleet");};
   // Filtered inserts/updates; the logistics lifecycle uses status changes instead of deletes.
   channel.on("postgres_changes",{event:"INSERT",schema:"public",table,filter:"organization_id=eq."+org},change);
   channel.on("postgres_changes",{event:"UPDATE",schema:"public",table,filter:"organization_id=eq."+org},change);
  }
  channel.subscribe(status=>{
   if(disposed)return;
   if(status==="SUBSCRIBED"){if(fallback!==undefined){clearInterval(fallback);fallback=undefined;}all();}
   else if(status==="CHANNEL_ERROR"||status==="TIMED_OUT"||status==="CLOSED"){
    if(fallback===undefined)fallback=setInterval(()=>{if(document.visibilityState==="visible")all();},60000);
   }
  });
  const visibility=()=>{if(document.visibilityState==="visible")all();};
  document.addEventListener("visibilitychange",visibility);
  return()=>{disposed=true;document.removeEventListener("visibilitychange",visibility);if(timer!==undefined)clearTimeout(timer);if(fallback!==undefined)clearInterval(fallback);void supabase.removeChannel(channel);};
 },[org,operations,qc]);
}
