import { supabase } from "@/lib/supabase";
import { validateRules, type RuleStage, type RuleSet } from "../domain/order-rules";

export async function assertOrderRulesForStage(organizationId:string,orderId:string,stage:RuleStage){
 const orderResponse=await supabase.from("service_orders").select("*").eq("organization_id",organizationId).eq("id",orderId).single();
 if(orderResponse.error)throw orderResponse.error;
 const order=orderResponse.data as any;
 if(!order?.order_rules_snapshot)return;
 // Retornos reutilizam os registros de entrada da OS raiz; a solução continua sendo validada no retorno.
 const imagesResponse=await supabase.from("service_order_media").select("sort_order").eq("organization_id",organizationId).eq("service_order_id",order.return_root_id||orderId).gte("sort_order",0).lt("sort_order",1000);
 if(imagesResponse.error)throw imagesResponse.error;
 const images=(imagesResponse.data||[]).map(x=>({kind:x.sort_order>=500?"label":"equipment"}));
 const error=validateRules(order.order_rules_snapshot as RuleSet,order,images,stage);
 if(error)throw new Error(error);
}
