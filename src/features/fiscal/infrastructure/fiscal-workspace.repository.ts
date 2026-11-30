import { supabase } from "@/lib/supabase";

const messages:Record<string,string>={
 FISCAL_ACCESS_DENIED:"Você não possui a permissão fiscal necessária.",
 FISCAL_ORDER_REVIEW_REQUIRED:"A OS não está concluída ou possui um atendimento especial que exige revisão.",
 FISCAL_ORDER_TOTALS_UNVERIFIED:"Confira os valores comerciais da OS antes de preparar a nota.",
 FISCAL_DRAFT_SOURCE_CHANGED:"A OS mudou depois da preparação. Revise e descarte o rascunho anterior antes de preparar novamente.",
 FISCAL_DRAFT_EXISTS:"Já existe um rascunho para esta OS e modelo. Consulte a lista.",
 FISCAL_ORDER_OUTSIDE_PILOT:"A OS não se enquadra no piloto de NF-e de um único produto, sem serviços ou peças de resolução.",
 FISCAL_PAYMENT_OUTSIDE_PILOT:"A forma de pagamento registrada não corresponde ao piloto à vista em dinheiro.",
 FISCAL_PROFILE_LINK_REQUIRED:"Vincule primeiro o produto a um perfil de NF-e vigente em Configurações.",
 FISCAL_CUSTOMER_OUTSIDE_PILOT:"Confira o destinatário PF e o endereço fiscal único em Sergipe.",
 FISCAL_DRAFT_ALREADY_LINKED:"Este rascunho já está vinculado a uma operação. Consulte a emissão.",
 FISCAL_DRAFT_NOT_FOUND:"Rascunho indisponível ou já descartado.",
 PROFILE_OR_SERIES_UNVERIFIED:"O perfil não está mais disponível nessa versão. Atualize a consulta.",
 EMITTER_BINDING_REQUIRED:"O emitente precisa ser vinculado pela administração da plataforma.",
 EMITTER_IDENTITY_UNVERIFIED:"A identidade do emitente não pôde ser confirmada.",
 FISCAL_PROVIDER_INVENTORY_UNAVAILABLE:"Não foi possível conferir a empresa no Fiscontrole."
};
export async function fiscalWorkspaceCall<T=unknown>(action:string,organizationId:string,extra:Record<string,unknown>={}):Promise<T>{
 const r=await supabase.functions.invoke("fiscal-read",{body:{...extra,action,organizationId}});
 if(r.error||!r.data||r.data.data===undefined){
  let code="";try{const response=(r.error as {context?:Response}|null)?.context;const detail=response?await response.json():r.data;code=typeof detail?.error==="string"?detail.error:"";}catch{/* no raw provider data */}
  throw Error(messages[code]||"Não foi possível concluir a operação fiscal. Confira o estado atual antes de tentar novamente.");
 }
 return r.data.data as T;
}
