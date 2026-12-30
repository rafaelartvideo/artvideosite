import { supabase } from "@/lib/supabase";
export type JobKind = "pickup" | "delivery";
export type JobStatus = "requested"|"assigned"|"loaded"|"arrived"|"collected"|"received"|"delivered"|"cancelled";
export type LogisticsJobEvent={status?:JobStatus;action?:string;at?:string;actor?:string;source?:string;recipient?:string|null;notes?:string|null;previous_kind?:JobKind;kind?:JobKind;previous_address?:string;address?:string;previous_start?:string;previous_end?:string;window_start?:string;window_end?:string};
export type LogisticsJob = {is_manual?:boolean;is_service?:boolean;requires_evidence?:boolean;generates_pay?:boolean;priority?:number;id:string;order_id:string|null;order_number:string|null;pickup_contact?:string|null;pickup_phone?:string|null;pickup_whatsapp?:string|null;pickup_customer_id?:string|null;pickup_equipment_type_id?:string|null;pickup_equipment?:string|null;kind:JobKind;status:JobStatus;collect_payment?:boolean;payment_amount?:number|null;payment_cash_amount?:number|null;payment_max_installments?:number;payment_received?:DeliveryPaymentRecord|null;address:string;window_start:string|null;window_end:string|null;shift_id:string|null;created_at:string;arrived_at:string|null;collected_at:string|null;finished_at:string|null;recipient:string|null;notes:string|null;events?:LogisticsJobEvent[];loaded_at?:string|null;last_actor?:string|null};
export type DeliveryPaymentRecord={amount:number;condition:"normal"|"cash";method_id:string;method_name:string;method_type:string;installments:number;conflict:boolean;confirmation_pending?:boolean;confirmation_reason?:string;confirmation_detail?:string;late?:boolean;paid_at:string;terms:{amount:number;cash_amount:number|null;max_installments:number}};
export type DeliveryPaymentTerms={payment_amount:number;payment_cash_amount:number|null;payment_max_installments:number};
/** suggested_amount é o saldo a receber; nulo quando o preço só é definido na conclusão. */
export type DeliveryPaymentOptions={suggested_amount:number|null;total:number|null;paid:number;max_discount:number;installments:number[];can_discount:boolean};
export type ScheduledLogisticsJob = LogisticsJob & {window_start:string;window_end:string};
export function hasLogisticsSchedule(job:LogisticsJob):job is ScheduledLogisticsJob {return Boolean(job.window_start && job.window_end);}
const fields = "id,order_id,order_number,pickup_contact,pickup_phone,pickup_whatsapp,pickup_customer_id,pickup_equipment_type_id,pickup_equipment,kind,status,address,window_start,window_end,shift_id,created_at,arrived_at,collected_at,finished_at,recipient,notes,collect_payment,payment_amount,payment_cash_amount,payment_max_installments,payment_received,is_manual,is_service,requires_evidence,generates_pay,priority";
const orderHistoryFields=fields+",loaded_at,last_actor,events";
export async function listJobs(org:string,orderId?:string):Promise<LogisticsJob[]> {
  let query=supabase.from("logistics_jobs").select(orderHistoryFields).eq("organization_id",org);
  if(orderId){
    const rows:LogisticsJob[]=[];
    for(let start=0;;start+=100){
      const {data,error}=await supabase.from("logistics_jobs").select(orderHistoryFields).eq("organization_id",org).eq("order_id",orderId).order("created_at",{ascending:false}).order("id",{ascending:false}).range(start,start+99);
      if(error)throw error;
      const page=(data??[]) as LogisticsJob[];
      rows.push(...page);if(page.length<100)return rows;
    }
  }
  else query=query.or("status.not.in.(received,delivered,cancelled),and(status.eq.received,order_id.is.null)");
  const {data,error}=await query.order("window_start").limit(200);
  if(error) throw error;
  return (data??[]) as LogisticsJob[];
}
export async function listJourneyJobs(org:string,shiftId:string):Promise<LogisticsJob[]> {
  const rows:LogisticsJob[]=[];
  for(let start=0;;start+=200){
    const {data,error}=await supabase.from("logistics_jobs").select(orderHistoryFields).eq("organization_id",org).eq("shift_id",shiftId).order("window_start").order("id").range(start,start+199);
    if(error)throw error;
    const page=(data??[]) as LogisticsJob[];
    rows.push(...page);
    if(page.length<200)return rows;
  }
}
export const LOGISTICS_HISTORY_PAGE_SIZE=12;
export type LogisticsHistoryFilter="all"|"completed"|"cancelled"|"unlinked";
export async function listJobHistory(org:string,page:number,filter:LogisticsHistoryFilter="all",kind:"all"|JobKind="all") {
  let query=supabase.from("logistics_jobs").select(orderHistoryFields,{count:"exact"}).eq("organization_id",org);
  if(filter==="completed")query=query.in("status",["received","delivered"]);
  else if(filter==="cancelled")query=query.eq("status","cancelled");
  else if(filter==="unlinked")query=query.eq("status","received").is("order_id",null).eq("is_manual",false);
  else query=query.in("status",["received","delivered","cancelled"]);
  if(kind!=="all")query=query.eq("kind",kind);
  const start=Math.max(0,page)*LOGISTICS_HISTORY_PAGE_SIZE;
  const {data,error,count}=await query.order("finished_at",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false}).order("id",{ascending:false}).range(start,start+LOGISTICS_HISTORY_PAGE_SIZE-1);
  if(error)throw error;
  return {rows:(data??[]) as LogisticsJob[],total:count??0};
}
// Novas condições confirmadas pelo CRM sempre levam os dois valores; registros antigos
// sem condições continuam legíveis e não são alterados automaticamente.
function requireDeliveryValues(terms: Partial<DeliveryPaymentTerms>) {
  if (terms.payment_amount == null || !Number.isFinite(terms.payment_amount) || terms.payment_amount <= 0 ||
      terms.payment_cash_amount == null || !Number.isFinite(terms.payment_cash_amount) || terms.payment_cash_amount <= 0 ||
      terms.payment_cash_amount > terms.payment_amount) throw Error("Informe o valor do pagamento e o valor à vista válido.");
}
export async function requestJob(org:string,orderId:string,input:{kind:JobKind;address:string;window_start:string;window_end:string;collect_payment?:boolean}&Partial<DeliveryPaymentTerms>) {
  if(input.collect_payment)requireDeliveryValues(input);
  const {error}=await supabase.from("logistics_jobs").insert({...input,organization_id:org,order_id:orderId});
  if(error) throw error;
}
export async function getDeliveryPaymentOptions(org:string,orderId:string):Promise<DeliveryPaymentOptions> {
  const {data,error}=await supabase.rpc("logistics_payment_options_v1",{p_org:org,p_order:orderId});
  if(error) throw error;
  return data as unknown as DeliveryPaymentOptions;
}
export async function setDeliveryPaymentTerms(org:string,jobId:string,terms:DeliveryPaymentTerms) {
  requireDeliveryValues(terms);
  const {error}=await supabase.rpc("logistics_set_payment_terms_v1",{p_org:org,p_job:jobId,p_amount:terms.payment_amount,p_cash:terms.payment_cash_amount,p_max:terms.payment_max_installments});
  if(error) throw error;
}
export async function advanceJob(org:string,job:LogisticsJob,status:JobStatus,extra:{shift_id?:string;recipient?:string;notes?:string}={}) {
  if(status==="assigned"&&!hasLogisticsSchedule(job))throw Error("Agende a coleta antes de atribuir uma jornada.");
  const {data,error}=await supabase.from("logistics_jobs").update({status,notes:extra.notes??null,recipient:extra.recipient??null,...extra}).eq("organization_id",org).eq("id",job.id).eq("status",job.status).select("id");
  if(error) throw error;
  if(data?.length!==1) throw Error("Operação alterada por outro usuário. Atualize a lista.");
}

export type IncidentCategory="absent"|"address"|"vehicle"|"damage"|"delay"|"other";
export type LogisticsIncident={id:string;job_id:string;category:IncidentCategory;description:string;created_at:string;resolved_at:string|null;resolution:string|null};
export async function listIncidents(org:string,job:string):Promise<LogisticsIncident[]>{
 const {data,error}=await supabase.from("logistics_incidents").select("id,job_id,category,description,created_at,resolved_at,resolution").eq("organization_id",org).eq("job_id",job).order("created_at",{ascending:false}).limit(100);
 if(error)throw error;return (data??[]) as LogisticsIncident[];
}
export async function reportIncident(org:string,job:string,category:IncidentCategory,description:string){
 const {error}=await supabase.from("logistics_incidents").insert({organization_id:org,job_id:job,category,description});if(error)throw error;
}
export async function resolveIncident(org:string,id:string,resolution:string){
 const {data,error}=await supabase.from("logistics_incidents").update({resolution}).eq("organization_id",org).eq("id",id).is("resolved_at",null).select("id");
 if(error)throw error;if(data?.length!==1)throw Error("Ocorrência já resolvida ou indisponível.");
}
export async function rescheduleJob(org:string,job:LogisticsJob,start:string,end:string,notes:string){
 let query=supabase.from("logistics_jobs").update({window_start:start,window_end:end,notes}).eq("organization_id",org).eq("id",job.id).eq("status",job.status);
 query=job.window_start===null?query.is("window_start",null):query.eq("window_start",job.window_start);
 query=job.window_end===null?query.is("window_end",null):query.eq("window_end",job.window_end);
 const {data,error}=await query.select("id");
 if(error)throw error;if(data?.length!==1)throw Error("Operação alterada por outro usuário. Atualize a lista.");
}

// Operação manual não tem OS: não é uma pré-OS aguardando vínculo.
export const jobReference=(job:LogisticsJob)=>job.order_number?"OS "+job.order_number:(job.is_manual?"Manual ":"Pré-OS ")+job.id.slice(0,8).toUpperCase();
export async function requestPreorderPickup(org:string,input:{pickup_contact:string;pickup_phone:string;pickup_whatsapp:string|null;pickup_customer_id:string;pickup_equipment_type_id:string;pickup_address:Record<string,string>;pickup_equipment:string;address:string;window_start:string;window_end:string}){
 const {error}=await supabase.from("logistics_jobs").insert({...input,organization_id:org,kind:"pickup"});if(error)throw error;
}
export async function findPickupOrder(org:string,number:string){
 const {data,error}=await supabase.from("service_orders").select("id,os_number,customer_id").eq("organization_id",org).eq("os_number",number.trim()).is("cancelled_at",null).limit(2);if(error)throw error;
 if(data?.length!==1)throw Error("OS não encontrada ou número ambíguo. Confira o cadastro.");
 return data[0];
}
export async function linkPickupOrder(org:string,job:string,order:string){
 const {data,error}=await supabase.from("logistics_jobs").update({order_id:order}).eq("organization_id",org).eq("id",job).eq("status","received").is("order_id",null).select("id");if(error)throw error;if(data?.length!==1)throw Error("Coleta já vinculada ou indisponível.");
}

// Only resolve the employee names recorded in this order's events; RLS remains authoritative.
export async function listLogisticsActorNames(org:string,actors:string[]):Promise<Record<string,string>>{
 const names:Record<string,string>={};
 for(let i=0;i<actors.length;i+=50){
  const {data,error}=await supabase.from("employees").select("profile_id,full_name").eq("organization_id",org).in("profile_id",actors.slice(i,i+50));
  if(error)throw error;
  for(const employee of data??[])if(employee.profile_id&&employee.full_name)names[employee.profile_id]=employee.full_name;
 }
 return names;
}
export function canCancelLogisticsJob(job:LogisticsJob){return job.status==="requested"||job.status==="assigned";}
export async function cancelLogisticsJob(org:string,job:LogisticsJob,reason:string){
 if(!canCancelLogisticsJob(job)||!reason.trim()||reason.trim().length>1000)throw Error("Informe um motivo válido. Esta operação precisa estar solicitada ou atribuída.");
 await advanceJob(org,job,"cancelled",{notes:reason.trim(),...(job.recipient?{recipient:job.recipient}:{})});
}

export function canEditLogisticsRequest(job:LogisticsJob){return job.status==="requested"&&!job.shift_id&&Boolean(job.order_id);}
export async function editLogisticsRequest(org:string,job:LogisticsJob,input:{kind:JobKind;address:string;window_start:string|null;window_end:string|null}){
 if(!canEditLogisticsRequest(job))throw Error("A solicitação já foi atribuída ou encerrada.");
 let query=supabase.from("logistics_jobs").update(input).eq("organization_id",org).eq("id",job.id).eq("order_id",job.order_id!).eq("status","requested").is("shift_id",null).eq("kind",job.kind).eq("address",job.address);
 query=job.window_start===null?query.is("window_start",null):query.eq("window_start",job.window_start);
 query=job.window_end===null?query.is("window_end",null):query.eq("window_end",job.window_end);
 const {data,error}=await query.select("id");
 if(error)throw error;if(data?.length!==1)throw Error("A solicitação foi alterada por outro usuário. Atualize e tente novamente.");
}

