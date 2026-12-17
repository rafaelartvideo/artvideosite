import { supabase } from "@/lib/supabase";
export type OrderCallQuoteGate="allowed"|"fill"|"forward"|"resend";
export async function checkOrderCallQuoteGate(org:string,orderId:string):Promise<OrderCallQuoteGate>{
 const {data,error}=await supabase.rpc("order_call_quote_gate_v1",{p_org:org,p_order:orderId});
 if(error)throw error;
 if(data!=="allowed"&&data!=="fill"&&data!=="forward"&&data!=="resend")throw Error("Não foi possível verificar o orçamento.");
 return data;
}
export function orderCallQuoteFeedback(state:Exclude<OrderCallQuoteGate,"allowed">){
 return state==="fill"?"Preencha e encaminhe o orçamento para liberar a ligação.":state==="resend"?"Reencaminhe a versão atual do orçamento para liberar a ligação.":"Encaminhe o orçamento para liberar a ligação.";
}
