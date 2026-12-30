import { supabase } from "@/lib/supabase";
import type { LogisticsJob } from "./logistics-jobs.repository";
import type { Shift } from "./logistics.repository";
export type ExpenseCategory="fuel"|"toll"|"parking"|"maintenance"|"other";
export type Expense={id:string;shift_id:string;category:ExpenseCategory;amount:number;description:string;liters:number|null;created_at:string;financial_entry_id:string|null;receipt_path:string|null};
const jobFields="id,order_id,order_number,pickup_contact,pickup_phone,pickup_whatsapp,pickup_customer_id,pickup_equipment,kind,status,address,window_start,window_end,shift_id,created_at,arrived_at,collected_at,finished_at,recipient,notes,collect_payment,payment_amount,payment_cash_amount,payment_max_installments,payment_received,is_manual,is_service,requires_evidence,generates_pay,priority";
export async function myActiveShift(org:string,employeeId:string):Promise<Shift|null>{
 const {data:driver,error}=await supabase.from("logistics_drivers").select("id").eq("organization_id",org).eq("employee_id",employeeId).eq("is_active",true).maybeSingle();
 if(error)throw error;
 if(!driver)return null;
 const {data,error:err}=await supabase.from("logistics_shifts").select("id,driver_id,vehicle_id,tracker_id,started_at,start_pending,planned_start_at,ended_at,initial_odometer_km,final_odometer_km").eq("organization_id",org).eq("driver_id",driver.id).is("ended_at",null).maybeSingle();
 if(err)throw err;return data as Shift|null;
}
export async function myShiftJobs(org:string,shift:string):Promise<LogisticsJob[]>{
 const {data,error}=await supabase.from("logistics_jobs").select(jobFields).eq("organization_id",org).eq("shift_id",shift).order("window_start").limit(201);
 if(error)throw error;return (data??[]) as LogisticsJob[];
}
export async function listExpenses(org:string,shift?:string,since?:string,until?:string):Promise<Expense[]>{
 let q=supabase.from("logistics_expenses").select("id,shift_id,category,amount,description,liters,created_at,financial_entry_id,receipt_path").eq("organization_id",org);
 if(shift)q=q.eq("shift_id",shift);if(since)q=q.gte("created_at",since);if(until)q=q.lt("created_at",until);
 const {data,error}=await q.order("created_at",{ascending:false}).limit(501);if(error)throw error;return (data??[]) as Expense[];
}
export async function addExpense(org:string,shift:string,input:{category:ExpenseCategory;amount:number;description:string;liters:number|null}){
 const {error}=await supabase.from("logistics_expenses").insert({...input,organization_id:org,shift_id:shift});if(error)throw error;
}
export async function logisticsMetrics(org:string,since:string,until:string){
 const [jobs,shifts,expenses]=await Promise.all([
 supabase.from("logistics_jobs").select("id,kind,status,window_end,arrived_at,collected_at,finished_at").eq("organization_id",org).gte("finished_at",since).lt("finished_at",until).in("status",["received","delivered"]).limit(501),
 supabase.from("logistics_shifts").select("id,initial_odometer_km,final_odometer_km,gps_distance_km,gps_quality,started_at,ended_at").eq("organization_id",org).gte("ended_at",since).lt("ended_at",until).limit(501),
 listExpenses(org,undefined,since,until)]);
 if(jobs.error)throw jobs.error;if(shifts.error)throw shifts.error;
 return {jobs:jobs.data??[],shifts:shifts.data??[],expenses};
}

export async function logisticsFinanceCategories(org:string){
 const {data,error}=await supabase.from("financial_categories").select("id,name").eq("organization_id",org).eq("nature","expense").eq("is_active",true).order("name").limit(500);if(error)throw error;return (data??[]) as {id:string;name:string}[];
}
export async function exportExpense(org:string,id:string,category:string,due:string,counterpart:string){
 const {data,error}=await supabase.rpc("export_logistics_expense",{p_org:org,p_expense:id,p_category:category,p_due:due,p_counterpart:counterpart});if(error)throw error;return data as string;
}

export type PerformanceRow={group_type:"driver"|"vehicle";group_id:string;group_name:string;shifts:number;km:number;expenses:number;fuel_liters:number;pickups:number;deliveries:number;on_time:number;measured:number;avg_pickup_minutes:number|null;avg_delivery_minutes:number|null};
export async function logisticsPerformance(org:string,from:string,to:string):Promise<PerformanceRow[]>{
 const {data,error}=await supabase.rpc("logistics_performance",{p_org:org,p_from:from,p_to:to});if(error)throw error;return (data??[]) as PerformanceRow[];
}
/** Comprovante enviado pelo aplicativo do motorista. Bucket privado: link assinado e curto, liberado pela RLS. */
export async function expenseReceiptUrl(path:string):Promise<string>{
 const {data,error}=await supabase.storage.from("logistics-expense-receipts").createSignedUrl(path,300);
 if(error||!data?.signedUrl)throw error??Error("Comprovante indisponível.");return data.signedUrl;
}
