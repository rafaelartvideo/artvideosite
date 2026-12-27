import {useQuery} from "@tanstack/react-query";
import {supabase} from "@/lib/supabase";
import {distanceKm,summarizeFieldTrip} from "../domain/field-trip.mjs";
import {listRoutePlans,planDestination,type RoutePoint} from "../infrastructure/logistics-routes.repository";
import type {Shift} from "../infrastructure/logistics.repository";
import type {LogisticsJob} from "../infrastructure/logistics-jobs.repository";
import {useSavedJourneyRoad} from "./useHeiGITRouting";
import {useJourneyGpsPoints,type JourneyGpsPoint} from "./JourneyMapSupport";

type Metric={km:number|null;partial?:boolean;geographic?:boolean};
const empty:Metric={km:null};
const valid=(p:RoutePoint|null|undefined):p is RoutePoint=>Boolean(p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&Math.abs(p.latitude)<=90&&Math.abs(p.longitude)<=180);
export function observedDistance(points:JourneyGpsPoint[]|undefined,start:string,end?:string|null,limited=false):Metric{
 if(!points||points.length<2)return empty;
 const from=Date.parse(start),to=end?Date.parse(end):Date.now();
 if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)return empty;
 const rows=points.filter(p=>Date.parse(p.recorded_at)>=from&&Date.parse(p.recorded_at)<=to);
 if(rows.length<2)return empty;
 const result=summarizeFieldTrip(rows);
 if(result.accepted<1||rows.filter(p=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&(p.accuracy_m==null||Number(p.accuracy_m)<=100)).length<2)return empty;
 const partial=limited||result.gaps>0||result.rejected>0||Date.parse(rows[0].recorded_at)-from>120000||to-Date.parse(rows[rows.length-1].recorded_at)>120000;
 return {km:result.distanceKm,partial};
}
export function DistanceValue({metric}:{metric:Metric}){
 return <span className="whitespace-nowrap tabular-nums">{metric.km==null?"—":<>{metric.km.toLocaleString("pt-BR",{minimumFractionDigits:1,maximumFractionDigits:1})} km{metric.partial&&<span className="block text-[10px] text-amber-600 dark:text-amber-400">GPS parcial</span>}{metric.geographic&&<span className="block text-[10px] text-muted-foreground">Linha reta</span>}</>}</span>;
}
function usePlan(org:string,shiftId:string,enabled:boolean){
 return useQuery({queryKey:["logistics-route-plans",org,shiftId],queryFn:()=>listRoutePlans(org,shiftId),enabled,staleTime:30000,retry:false,refetchOnWindowFocus:false});
}
export function useJourneyDistances(org:string,shift:Shift|undefined){
 const shiftId=shift?.id??"";
 const plans=usePlan(org,shiftId,Boolean(shift));
 const plan=plans.data?.[0];
 const gps=useJourneyGpsPoints(org,shiftId,shift);
 const road=useSavedJourneyRoad(org,shiftId,plan,Boolean(shift&&!shift.ended_at));
 const origin=plan&&plan.origin_lat!=null&&plan.origin_lon!=null?{latitude:plan.origin_lat,longitude:plan.origin_lon}:null;
 const dest=plan?planDestination(plan):null;
 const points=plan?[origin,...plan.stops,...(dest?.mode==="origin"?[origin]:dest?.mode==="address"?[dest]:[])]:[];
 let estimated:Metric=empty;
 if(road.data&&Number.isFinite(road.data.distance_m))estimated={km:road.data.distance_m/1000};
 else if(shift?.planned_geographic_km!=null)estimated={km:Number(shift.planned_geographic_km),geographic:true};
 else if(points.length>=2&&points.every(valid))estimated={km:points.reduce((n,p,i)=>i?n+distanceKm(points[i-1]!,p!):n,0),geographic:true};
 const actual:Metric=shift?.start_pending?empty:shift?.gps_distance_km!=null?{km:Number(shift.gps_distance_km),partial:shift.gps_quality==="partial"}:shift?observedDistance(gps.data,shift.started_at,shift.ended_at,(gps.data?.length??0)>=1000):empty;
 return {actual,estimated};
}
export function JourneyDistanceCell({org,shift,kind}:{org:string;shift:Shift;kind:"actual"|"estimated"}){
 const metrics=useJourneyDistances(org,shift);
 return <DistanceValue metric={metrics[kind]}/>;
}
export function JourneyDistanceDetails({org,shift,inline=false}:{org:string;shift:Shift;inline?:boolean}){
 const m=useJourneyDistances(org,shift);
 return <div className={inline?"contents":"grid grid-cols-2 gap-3 text-sm"}><div><p className="text-xs text-muted-foreground">Distância percorrida (GPS)</p><strong><DistanceValue metric={m.actual}/></strong></div><div><p className="text-xs text-muted-foreground">Distância estimada</p><strong><DistanceValue metric={m.estimated}/></strong></div></div>;
}
export function JobDistances({org,job,shift,kind}:{org:string;job:LogisticsJob;shift?:Shift;kind:"actual"|"estimated"|"both"}){
 const shiftId=job.shift_id??"";
 const plans=usePlan(org,shiftId,Boolean(shiftId));
 const gps=useJourneyGpsPoints(org,shiftId,shift);
 const displacements=useQuery({queryKey:["logistics-jobs",org,"displacements",shiftId],enabled:Boolean(shiftId&&shift&&!shift.start_pending),staleTime:30000,refetchInterval:30000,refetchIntervalInBackground:false,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("logistics_displacements").select("job_id,started_at").eq("organization_id",org).eq("shift_id",shiftId).limit(1000);if(error)throw error;return data??[];}});
 const history=useQuery({queryKey:["closed-journey-map",org,shiftId,false],enabled:Boolean(shiftId&&!shift&&job.arrived_at),staleTime:60000,retry:false,queryFn:async()=>{const {data,error}=await supabase.rpc("logistics_closed_map_points",{p_org:org,p_shift:shiftId,p_driver_only:false});if(error)throw error;return (data??[]) as JourneyGpsPoint[];}});
 const closedDisplacements=useQuery({queryKey:["logistics-jobs",org,"displacements-closed",shiftId],enabled:Boolean(shiftId&&!shift&&job.arrived_at),staleTime:60000,retry:false,queryFn:async()=>{const {data,error}=await supabase.from("logistics_displacements").select("job_id,started_at").eq("organization_id",org).eq("shift_id",shiftId).limit(1000);if(error)throw error;return data??[];}});
 const plan=plans.data?.find(p=>p.stops.some(s=>s.id===job.id)),i=plan?.stops.findIndex(s=>s.id===job.id)??-1;
 const stop=i>=0?plan?.stops[i]:null;
 const previous=i>0?plan?.stops[i-1]:plan&&plan.origin_lat!=null&&plan.origin_lon!=null?{latitude:plan.origin_lat,longitude:plan.origin_lon}:null;
 const estimated:Metric=valid(stop)&&valid(previous)?{km:distanceKm(previous,stop),geographic:true}:empty;
 const started=(displacements.data??closedDisplacements.data)?.find(d=>d.job_id===job.id)?.started_at;
 const points=gps.data??history.data;
 const actual:Metric=started&&job.status!=="cancelled"&&(job.arrived_at||shift&&!shift.start_pending)?observedDistance(points,started,job.arrived_at,(gps.data?.length??0)>=1000||(history.data?.length??0)>5000):empty;
 return kind==="both"?<div className="grid grid-cols-2 gap-3 text-sm"><div><p className="text-xs text-muted-foreground">Distância percorrida até o cliente</p><strong><DistanceValue metric={actual}/></strong></div><div><p className="text-xs text-muted-foreground">Distância estimada do trecho</p><strong><DistanceValue metric={estimated}/></strong></div></div>:<DistanceValue metric={kind==="actual"?actual:estimated}/>;
}
