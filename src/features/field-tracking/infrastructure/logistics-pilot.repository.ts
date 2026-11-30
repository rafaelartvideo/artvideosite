import { supabase } from "@/lib/supabase";
import type { LogisticsJob } from "./logistics-jobs.repository";
import type { Shift } from "./logistics.repository";
export type ExpenseCategory="fuel"|"toll"|"parking"|"maintenance"|"other";
export type Expense={id:string;shift_id:string;category:ExpenseCategory;amount:number;description:string;liters:number|null;created_at:string};
const jobFields="id,order_id,order_number,kind,status,address,window_start,window_end,shift_id,created_at,arrived_at,collected_at,finished_at,recipient,notes";
export async function myActiveShift(org:string,employeeId:string):Promise<Shift|null>{
 const {data:driver,error}=await supabase.from("logistics_drivers").select("id").eq("organization_id",org).eq("employee_id",employeeId).eq("is_active",true).maybeSingle();
 if(error)throw error;
 if(!driver)return null;
 const {data,error:err}=await supabase.from("logistics_shifts").select("id,driver_id,vehicle_id,tracker_id,started_at,ended_at,initial_odometer_km,final_odometer_km").eq("organization_id",org).eq("driver_id",driver.id).is("ended_at",null).maybeSingle();
 if(err)throw err;return data as Shift|null;
}
export async function myShiftJobs(org:string,shift:string):Promise<LogisticsJob[]>{
 const {data,error}=await supabase.from("logistics_jobs").select(jobFields).eq("organization_id",org).eq("shift_id",shift).order("window_start").limit(201);
 if(error)throw error;return (data??[]) as LogisticsJob[];
}
export async function listExpenses(org:string,shift?:string,since?:string):Promise<Expense[]>{
 let q=supabase.from("logistics_expenses").select("id,shift_id,category,amount,description,liters,created_at").eq("organization_id",org);
 if(shift)q=q.eq("shift_id",shift);if(since)q=q.gte("created_at",since);
 const {data,error}=await q.order("created_at",{ascending:false}).limit(501);if(error)throw error;return (data??[]) as Expense[];
}
export async function addExpense(org:string,shift:string,input:{category:ExpenseCategory;amount:number;description:string;liters:number|null}){
 const {error}=await supabase.from("logistics_expenses").insert({...input,organization_id:org,shift_id:shift});if(error)throw error;
}
export async function logisticsMetrics(org:string,since:string){
 const [jobs,shifts,expenses]=await Promise.all([
 supabase.from("logistics_jobs").select("id,kind,status,window_end,arrived_at,collected_at,finished_at").eq("organization_id",org).gte("finished_at",since).in("status",["received","delivered"]).limit(501),
 supabase.from("logistics_shifts").select("id,initial_odometer_km,final_odometer_km,started_at,ended_at").eq("organization_id",org).gte("ended_at",since).limit(501),
 listExpenses(org,undefined,since)]);
 if(jobs.error)throw jobs.error;if(shifts.error)throw shifts.error;
 return {jobs:jobs.data??[],shifts:shifts.data??[],expenses};
}
