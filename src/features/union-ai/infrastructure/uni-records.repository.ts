import { supabase } from "@/lib/supabase";
import { invokeUni } from "./uni-client";

export type UniRecordType="image"|"pdf"|"xml"|"video"|"file";
export type UniRecordItem={source:string;id:string;name:string;type:UniRecordType;mime:string;size:number|null;date:string|null;origin:string;url:string;analyzable:boolean};
export type UniRecordList={order:{id:string;number:string};groups:{key:string;label:string;items:UniRecordItem[]}[];unavailable:string[];max:number};
export type UniOrderChoice={id:string;number:string;detail:string};

/** Registros já guardados na OS. O servidor lê com o acesso do próprio usuário e devolve endereços temporários. */
export const listUniRecords=(organizationId:string,orderId:string,signal?:AbortSignal):Promise<UniRecordList>=>
 invokeUni({action:"uni_records",organization_id:organizationId,order_id:orderId},signal) as Promise<UniRecordList>;

/** Número da OS aberta, para o cabeçalho; vazio quando o usuário não a enxerga. */
export async function getUniOrderNumber(organizationId:string,orderId:string):Promise<string>{
 const {data}=await supabase.from("service_orders").select("os_number").eq("organization_id",organizationId).eq("id",orderId).maybeSingle();
 return String((data as any)?.os_number||"");
}

/** OS que o usuário já enxerga (RLS), para escolher de onde vêm os registros. */
export async function searchUniOrders(organizationId:string,term:string):Promise<UniOrderChoice[]>{
 const clean=term.replace(/[^\p{L}\p{N}-]/gu,"").slice(0,30);
 let query=supabase.from("service_orders").select("id,os_number,model,created_at").eq("organization_id",organizationId).order("created_at",{ascending:false}).limit(12);
 if(clean)query=query.ilike("os_number",`%${clean}%`);
 const {data,error}=await query;
 if(error)throw Error("Não foi possível buscar as OS.");
 return (data||[]).map((row:any)=>({id:String(row.id),number:String(row.os_number||"OS"),detail:[row.model,row.created_at?new Date(row.created_at).toLocaleDateString("pt-BR"):""].filter(Boolean).join(" · ")}));
}
