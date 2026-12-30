import { supabase } from "@/lib/supabase";
import type { LogisticsJob } from "./logistics-jobs.repository";
export type OriginMode="manual"|"gps";
export type JourneyDestination={mode:"none"|"origin"}|{mode:"address";name:string;address:string;latitude:number;longitude:number;locationId?:string};
export const planDestination=(p:{destination?:JourneyDestination|null;return_to_origin:boolean}):JourneyDestination=>p.destination??{mode:p.return_to_origin?"origin":"none"};
export type RoutePoint={latitude:number;longitude:number};
export type RouteStop=RoutePoint&{id:string;window_start:string;window_end:string;serviceMinutes:number};
export type RouteInput={origin:RoutePoint;departure:string;speedKmh:number;returnToOrigin:boolean;destination?:RoutePoint|null;stops:RouteStop[]};
export type RoutePlan={id:string;shift_id:string;planned_departure:string;origin_lat:number|null;origin_lon:number|null;origin_address:string|null;return_to_origin:boolean;origin_mode?:OriginMode;destination?:JourneyDestination|null;assumed_speed_kmh:number;stops:RouteStop[];created_at:string;method:"geographic"};
export async function listRouteJobs(org:string,shiftId:string):Promise<LogisticsJob[]> {
  const {data,error}=await supabase.from("logistics_jobs").select("id,order_id,order_number,pickup_contact,pickup_phone,pickup_customer_id,pickup_equipment,kind,status,address,window_start,window_end,shift_id,created_at,arrived_at,collected_at,finished_at,recipient,notes,is_manual,is_service,priority")
    .eq("organization_id",org).eq("shift_id",shiftId).in("status",["assigned","loaded"]).order("window_start").limit(101);
  if(error)throw error;
  return (data??[]) as LogisticsJob[];
}
export async function listRoutePlans(org:string,shiftId:string):Promise<RoutePlan[]> {
  const {data,error}=await supabase.from("logistics_route_plans").select("id,shift_id,planned_departure,origin_lat,origin_lon,origin_address,return_to_origin,origin_mode,destination,assumed_speed_kmh,stops,created_at,method")
    .eq("organization_id",org).eq("shift_id",shiftId).order("created_at",{ascending:false}).limit(10);
  if(error)throw error;
  return (data??[]) as RoutePlan[];
}
export async function saveRoutePlan(org:string,shiftId:string,input:Omit<RouteInput,"origin"|"destination">&{origin:RoutePoint|null;originAddress:string;originMode?:OriginMode;destination?:JourneyDestination}) {
  const {error}=await supabase.from("logistics_route_plans").insert({organization_id:org,shift_id:shiftId,planned_departure:input.departure,origin_lat:input.origin?.latitude??null,origin_lon:input.origin?.longitude??null,origin_address:input.originAddress||null,return_to_origin:input.destination?input.destination.mode==="origin":input.returnToOrigin,origin_mode:input.originMode??"manual",destination:input.destination??null,assumed_speed_kmh:input.speedKmh,stops:input.stops.map(s=>({...s,latitude:Number.isFinite(s.latitude)?s.latitude:null,longitude:Number.isFinite(s.longitude)?s.longitude:null}))});
  if(error)throw error;
}


type CustomerRouteAddress={id:string;customer_id:string;street:string|null;number:string|null;complement:string|null;neighborhood:string|null;city:string|null;state:string|null;zip_code:string|null;shared_map_url:string|null};
const addressKey=(value:string)=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"");
const fullAddress=(a:CustomerRouteAddress)=>[a.street,a.number,a.complement,a.neighborhood,a.city,a.state,a.zip_code].filter(Boolean).join(", ");
function savedPin(url:string|null):RoutePoint|null {
 if(!url)return null;
 try{const parsed=new URL(url);if(parsed.protocol!=="https:"||!["www.google.com","google.com","maps.google.com","www.google.com.br","maps.google.com.br"].includes(parsed.hostname))return null;
 const pin=parsed.href.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
 const q=parsed.searchParams.get("query")??parsed.searchParams.get("q")??"";
 const pair=pin??q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
 if(!pair)return null;
 const latitude=Number(pair[1]),longitude=Number(pair[2]);
 return Number.isFinite(latitude)&&Number.isFinite(longitude)&&latitude>=-34&&latitude<=6&&longitude>=-74&&longitude<=-32?{latitude,longitude}:null;
 }catch{return null;}
}
/** Match only the same customer and complete, unique address. Never infer from CEP alone. */
export async function listJourneyCustomerAddresses(org:string,jobs:LogisticsJob[]){
 const orders=[...new Set(jobs.map(j=>j.order_id).filter((id):id is string=>Boolean(id)))];
 const orderCustomers=new Map<string,string>();
 if(orders.length){const result=await supabase.from("service_orders").select("id,customer_id").eq("organization_id",org).in("id",orders);if(result.error)throw result.error;for(const o of result.data??[])if(o.customer_id)orderCustomers.set(o.id,o.customer_id);}
 const customerFor=(j:LogisticsJob)=>j.order_id?orderCustomers.get(j.order_id):j.pickup_customer_id;
 const ids=[...new Set(jobs.map(customerFor).filter((id):id is string=>Boolean(id)))];
 if(!ids.length)return {};
 const {data,error}=await supabase.from("customer_addresses").select("id,customer_id,street,number,complement,neighborhood,city,state,zip_code,shared_map_url").eq("organization_id",org).in("customer_id",ids);
 if(error)throw error;
 const result:Record<string,{address:CustomerRouteAddress;point:RoutePoint|null}>={};
 for(const j of jobs){const customer=customerFor(j);const matches=((data??[]) as CustomerRouteAddress[]).filter(a=>a.customer_id===customer&&Boolean(a.street&&a.number&&a.city&&a.state&&a.zip_code)&&addressKey(fullAddress(a))===addressKey(j.address));if(matches.length===1)result[j.id]={address:matches[0],point:savedPin(matches[0].shared_map_url)};}
 return result;
}
/** Fill only an empty location link, and guard against a concurrent address edit. */
export async function saveJourneyCustomerPin(org:string,address:CustomerRouteAddress,point:RoutePoint){
 if(address.shared_map_url)return false;
 if(!Number.isFinite(point.latitude)||!Number.isFinite(point.longitude)||point.latitude< -34||point.latitude>6||point.longitude< -74||point.longitude> -32)return false;
 const url="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(point.latitude+","+point.longitude);
 let query=supabase.from("customer_addresses").update({shared_map_url:url}).eq("organization_id",org).eq("id",address.id).eq("customer_id",address.customer_id);
 for(const field of ["street","number","complement","neighborhood","city","state","zip_code"] as const)query=address[field]===null?query.is(field,null):query.eq(field,address[field]!);
 query=address.shared_map_url===null?query.is("shared_map_url",null):query.eq("shared_map_url","");
 const {data,error}=await query.select("id");if(error)throw error;return data?.length===1;
}
