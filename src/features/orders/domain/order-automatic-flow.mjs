const norm=value=>String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase();
export function classifyOrderRegion(city,state,municipalities=[],companyCity="",companyState=""){
 if(!norm(city)||!norm(state))return null;
 const key=norm(state)+"|"+norm(city);
 const selected=municipalities.length?municipalities:companyCity&&companyState?[companyState+"|"+companyCity]:[];
 if(!selected.length)return null;
 return selected.some(entry=>norm(entry)===key)?"capital":"interior";
}
export function initialAutomaticSituation(form,settings){
 if(form.order_type==="internal" && !form.equipment_provisional_fields?.includes("receipt"))return {key:"assessment",label:"Aguardando avaliação"};
 if(form.order_type==="external"&&form.order_intake_mode==="pickup"){
  const region=classifyOrderRegion(form.service_city,form.service_state,settings?.capital_municipalities||[],settings?.company_city,settings?.company_state);
  return region==="capital"?{key:"pickup_capital",label:"Aguardando coleta — Capital"}:region==="interior"?{key:"pickup_interior",label:"Aguardando coleta — Interior"}:{key:null,label:"Aguardando definição do endereço"};
 }
 if(form.order_type==="external"&&form.order_intake_mode==="onsite")return {key:"visit",label:"Aguardando atendimento em domicílio"};
 return {key:"receipt",label:"Aguardando recebimento"};
}
