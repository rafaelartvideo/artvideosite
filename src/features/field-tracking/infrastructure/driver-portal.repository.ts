import {supabase} from "@/lib/supabase";
import type {VehicleType} from "./vehicle-profile.repository";
export type DriverPortalContext={
 shift:{id:string;vehicle_id:string;tracker_id:string;started_at:string;start_pending?:boolean;planned_start_at?:string|null;initial_odometer_km:number|null;departure_checklist:{tires:boolean;lights:boolean;cargo:boolean}};
 vehicle:{name:string;plate:string;brand:string|null;model:string|null;vehicle_type:VehicleType;color_hex:string;urban_kml:number|null;tank_liters:number|null;fuel_type?:string|null;gnv_urban_kmm3?:number|null;gnv_capacity_m3?:number|null;maintenance_due:string|null};
 tracker:{id?:string;provider?:"native"|"traccar_client"|"traccar_server";name?:string;battery_level?:number|null;charging?:boolean|null;phone_tracking?:boolean;latitude?:number|null;longitude?:number|null;accuracy_m?:number|null;heading?:number|null;is_active:boolean;is_sharing:boolean;last_seen_at:string|null;last_recorded_at:string|null;speed_mps:number|null}|null;
 contacts:{id:string;name:string|null;phone:string|null;equipment:string|null}[];
 displacements:{job_id:string;started_at:string}[];
};
type Point={id:number;latitude:number;longitude:number;accuracy_m:number|null;recorded_at:string};
export async function driverPortalContext(org:string):Promise<DriverPortalContext|null>{
 const {data,error}=await supabase.rpc("driver_portal_context",{p_org:org});if(error)throw error;return data as DriverPortalContext|null;
}
export async function driverTrip(org:string,shift:string):Promise<{points:Point[];limited:boolean}>{
 const {data,error}=await supabase.rpc("driver_portal_trip",{p_org:org,p_shift:shift});if(error)throw error;const rows=(data??[]) as Point[];return {points:rows.slice(-1000),limited:rows.length>1000};
}
export async function startDisplacement(org:string,job:string){
 const {data,error}=await supabase.rpc("driver_start_displacement",{p_org:org,p_job:job});if(error)throw error;return data as string;
}
export async function closeDriverShift(org:string,shift:string,final:number|null,cargo:boolean,notes:string){
 const {error}=await supabase.rpc("driver_finish_own_shift",{p_org:org,p_shift:shift,p_final:final,p_cargo:cargo,p_notes:notes});if(error)throw error;
}

export async function beginDriverJourney(org:string,shift:string,position?:GeolocationPosition){
 const {data,error}=await supabase.rpc("driver_begin_journey_v2",{p_org:org,p_shift:shift,p_lat:position?.coords.latitude??null,p_lon:position?.coords.longitude??null,p_accuracy:position?.coords.accuracy??null,p_recorded:position?new Date(position.timestamp).toISOString():null});if(error)throw error;return data as string;
}

export async function reportDriverJourneyGps(org:string,shift:string,position:GeolocationPosition){
 const c=position.coords;
 const {data,error}=await supabase.rpc("report_driver_journey_gps",{p_org:org,p_shift:shift,p_lat:c.latitude,p_lon:c.longitude,p_accuracy:c.accuracy,p_speed:c.speed,p_heading:c.heading,p_recorded:new Date(position.timestamp).toISOString()});if(error)throw error;return data===true;
}
export type DriverPaymentMethod={id:string;name:string;type:string};
export async function listDriverPaymentMethods(org:string):Promise<DriverPaymentMethod[]>{
 const {data,error}=await supabase.rpc("driver_payment_methods_v1",{p_org:org});if(error)throw error;return (data??[]) as unknown as DriverPaymentMethod[];
}
export type DriverDeliveryTerms={payment_amount:number|null;payment_cash_amount:number|null;payment_max_installments:number;payment_settled?:boolean};
/** Condições vigentes por parada, já limitadas ao saldo da OS (a mesma leitura do aplicativo). */
export async function driverDeliveryTerms(org:string):Promise<Record<string,DriverDeliveryTerms>>{
 const {data,error}=await supabase.rpc("driver_app_snapshot_v2",{p_org:org});
 if(error)throw error;
 const jobs=((data as unknown as {jobs?:(DriverDeliveryTerms&{id:string})[]})?.jobs)??[];
 return Object.fromEntries(jobs.map(({id,payment_amount,payment_cash_amount,payment_max_installments,payment_settled})=>[id,{payment_amount,payment_cash_amount,payment_max_installments,payment_settled}]));
}
export async function recordDeliveryPayment(org:string,job:string,op:string,input:{method:string;amount:number;installments:number;condition:"normal"|"cash";seenAmount:number;seenCash:number|null;seenMax:number;confirmationReason?:string;confirmationDetail?:string}){
 const {error}=await supabase.rpc(input.confirmationReason?"driver_request_payment_confirmation_v1":"driver_record_delivery_payment_v1",{p_org:org,p_job:job,p_op:op,p_amount:input.amount,p_method:input.method,p_installments:input.installments,p_condition:input.condition,p_seen_amount:input.seenAmount,p_seen_cash:input.seenCash,p_seen_max:input.seenMax,...(input.confirmationReason?{p_at:new Date().toISOString(),p_reason:input.confirmationReason,p_detail:input.confirmationDetail||""}:{})});
 if(error)throw error;
}
