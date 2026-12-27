import { supabase } from "@/lib/supabase";
import type {OriginMode,JourneyDestination} from "./logistics-routes.repository";

export type Driver = { id: string; employee_id: string; is_active: boolean };
import type {VehicleType} from "./vehicle-profile.repository";
export type Vehicle = { id: string; name: string; plate: string; capacity_kg: number | null; capacity_m3: number | null; is_active: boolean; vehicle_type?:VehicleType; brand?:string|null; model?:string|null; model_year?:number|null; color_hex?:string; availability?:"available"|"maintenance"|"unavailable"; registration_pending?:boolean; owner_driver_id?:string|null; baseline_odometer_km?:number|null; registration_photos?:string[] };
export type Shift = { id: string; driver_id: string; vehicle_id: string; tracker_id: string; started_at: string; start_pending?:boolean; planned_start_at?:string|null; ended_at: string | null; cancel_reason?:string|null; initial_odometer_km: number | null; final_odometer_km: number | null; gps_distance_km?:number|null; gps_quality?:"complete"|"partial"|"unavailable"|null; planned_geographic_km?:number|null };
export type EmployeeOption = { id: string; full_name: string; is_active: boolean; profile_id?:string|null; phone?:string|null; cpf?:string|null; function_name?:string|null };
function result<T>(response: { data: unknown; error: unknown }): T {
  if (response.error) throw response.error;
  return response.data as T;
}
export async function listFleet(org: string) {
  const [drivers, vehicles, employees, activeShifts, recentShifts] = await Promise.all([
    supabase.from("logistics_drivers").select("id,employee_id,is_active").eq("organization_id",org).order("id").limit(500),
    supabase.from("logistics_vehicles").select("id,name,plate,capacity_kg,capacity_m3,is_active,vehicle_type,brand,model,model_year,color_hex,availability,registration_pending,owner_driver_id,baseline_odometer_km,registration_photos").eq("organization_id",org).order("name").limit(500),
    supabase.from("employees").select("id,full_name,is_active,profile_id,phone,cpf,function_name").eq("organization_id",org).order("full_name").limit(500),
    supabase.from("logistics_shifts").select("id,driver_id,vehicle_id,tracker_id,started_at,start_pending,planned_start_at,ended_at,cancel_reason,initial_odometer_km,final_odometer_km,gps_distance_km,gps_quality,planned_geographic_km").eq("organization_id",org).is("ended_at",null).order("started_at",{ascending:false}).limit(500),
    supabase.from("logistics_shifts").select("id,driver_id,vehicle_id,tracker_id,started_at,start_pending,planned_start_at,ended_at,cancel_reason,initial_odometer_km,final_odometer_km,gps_distance_km,gps_quality,planned_geographic_km").eq("organization_id",org).not("ended_at","is",null).order("started_at",{ascending:false}).limit(50),
  ]);
  return { drivers: result<Driver[]>(drivers), vehicles: result<Vehicle[]>(vehicles), employees: result<EmployeeOption[]>(employees), activeShifts: result<Shift[]>(activeShifts), recentShifts: result<Shift[]>(recentShifts) };
}
export async function addDriver(org: string, employeeId: string) {
  result(await supabase.from("logistics_drivers").insert({organization_id:org,employee_id:employeeId}));
}
export async function addVehicle(org: string, input: {name:string;plate:string;capacity_kg:number|null;capacity_m3:number|null}) {
  result(await supabase.from("logistics_vehicles").insert({...input,organization_id:org}));
}
export async function startShift(org: string, input: {driver_id:string;vehicle_id:string;tracker_id:string;initial_odometer_km:number;departure_checklist:{tires:boolean;lights:boolean;cargo:boolean}}) {
  result(await supabase.from("logistics_shifts").insert({...input,organization_id:org}));
}
export async function cancelPendingJourney(org:string,id:string,reason:string){
 return result<number>(await supabase.rpc("cancel_pending_logistics_journey",{p_org:org,p_shift:id,p_reason:reason}));
}
export async function finishShift(org: string, id:string, final:number|null, checklist:{cargo:boolean;damage_notes:string}) {
  const rows = result<{id:string}[]>(await supabase.from("logistics_shifts").update({final_odometer_km:final,return_checklist:checklist}).eq("organization_id",org).eq("id",id).is("ended_at",null).select("id"));
  if (rows.length !== 1) throw new Error("Jornada não encontrada ou já encerrada.");
}

export async function createJourney(org:string,input:{driver:string;vehicle:string;tracker:string|null;initial:number|null;checklist?:{tires:boolean;lights:boolean;cargo:boolean};departure:string;origin:string;originMode?:OriginMode;destination?:JourneyDestination;returnToOrigin:boolean;jobs:string[];originPoint?:{latitude:number;longitude:number}|null;stopPoints?:Record<string,{latitude:number;longitude:number}>}){
 return result<string>(await supabase.rpc("create_logistics_journey_v3",{p_org:org,p_driver:input.driver,p_vehicle:input.vehicle,p_tracker:input.tracker,p_initial:input.initial,p_checklist:input.checklist??{},p_departure:input.departure,p_origin:input.origin||null,p_return:input.returnToOrigin,p_jobs:input.jobs,p_origin_lat:input.originPoint?.latitude??null,p_origin_lon:input.originPoint?.longitude??null,p_stop_points:input.stopPoints??{},p_origin_mode:input.originMode??"manual",p_destination:input.destination??{mode:input.returnToOrigin?"origin":"none"}}));
}
export async function listDriverAvatars(profileIds:string[]):Promise<Record<string,string>>{
 if(!profileIds.length)return {};
 const {data:profiles,error}=await supabase.from("profiles").select("id,avatar_media_id").in("id",profileIds);if(error)throw error;
 const ids=(profiles??[]).flatMap(p=>p.avatar_media_id?[p.avatar_media_id]:[]);
 if(!ids.length)return {};
 const {data:media,error:mediaError}=await supabase.from("media").select("id,bucket_id,storage_path").in("id",ids).eq("bucket_id","avatars");if(mediaError)throw mediaError;
 const files=media??[];if(!files.length)return {};
 const {data:urls,error:urlError}=await supabase.storage.from("avatars").createSignedUrls(files.map(m=>m.storage_path),3600);if(urlError)throw urlError;
 return Object.fromEntries((profiles??[]).flatMap(p=>{const file=files.find(m=>m.id===p.avatar_media_id);const url=urls?.find(u=>u.path===file?.storage_path)?.signedUrl;return url?[[p.id,url]]:[];}));
}

export async function listDriverRegistrationPhotos(org:string):Promise<Record<string,string>>{
 const {data,error}=await supabase.rpc("list_driver_registration_photos_v1",{p_org:org});
 if(error)throw error;
 const rows=(data??[]) as {employee_id:string;storage_path:string}[];
 if(!rows.length)return {};
 const {data:urls,error:signError}=await supabase.storage.from("registration-photos").createSignedUrls(rows.map(r=>r.storage_path),3600);
 if(signError)throw signError;
 return Object.fromEntries(rows.flatMap(r=>{const url=urls?.find(u=>u.path===r.storage_path)?.signedUrl;return url?[[r.employee_id,url]]:[];}));
}

/** Closed shifts are paged separately so the board never loads the entire history. */
export async function listClosedShifts(org:string,page:number,pageSize=6){
 const start=Math.max(0,page)*pageSize;
 const response=await supabase.from("logistics_shifts")
  .select("id,driver_id,vehicle_id,tracker_id,started_at,start_pending,planned_start_at,ended_at,cancel_reason,initial_odometer_km,final_odometer_km,gps_distance_km,gps_quality,planned_geographic_km",{count:"exact"})
  .eq("organization_id",org).not("ended_at","is",null)
  .order("ended_at",{ascending:false}).order("id",{ascending:false})
  .range(start,start+pageSize-1);
 return {rows:result<Shift[]>(response),total:response.count??0};
}

export async function listDriverWhatsapps(org:string,employeeIds:string[]):Promise<Record<string,string>>{
 if(!employeeIds.length)return {};
 const {data,error}=await supabase.from("entities").select("legacy_employee_id,whatsapp").eq("organization_id",org).in("legacy_employee_id",employeeIds);
 if(error)throw error;
 return Object.fromEntries((data??[]).filter(e=>e.legacy_employee_id&&e.whatsapp).map(e=>[e.legacy_employee_id!,e.whatsapp!]));
}

export type DriverTrackerMode="none"|"new_traccar"|"existing_traccar"|"browser";
export async function registerDriverWithTracker(org:string,employee:string,mode:DriverTrackerMode,existing:string|null=null):Promise<{driver_id:string;tracker:{unit_id:string;unit_name?:string;device_identifier?:string|null}|null}>{const {data,error}=await supabase.rpc("register_logistics_driver_with_tracker",{p_org:org,p_employee:employee,p_mode:mode,p_existing:existing});if(error)throw error;return data;}
