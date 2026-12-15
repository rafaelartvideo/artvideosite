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
 if(form.order_type==="external"&&!form.order_intake_mode)return {key:null,label:"Selecione a forma de atendimento"};
 if(form.order_type==="external"&&form.order_intake_mode==="pickup"){
  const region=classifyOrderRegion(form.service_city,form.service_state,settings?.capital_municipalities||[],settings?.company_city,settings?.company_state);
  return region==="capital"?{key:"pickup_capital",label:"Aguardando coleta — Capital"}:region==="interior"?{key:"pickup_interior",label:"Aguardando coleta — Interior"}:{key:null,label:"Aguardando definição do endereço"};
 }
 if(form.order_type==="external"&&form.order_intake_mode==="onsite")return {key:"visit",label:"Aguardando atendimento em domicílio"};
 return {key:"receipt",label:"Aguardando recebimento"};
}

/** Endereço de atendimento é necessário apenas quando a equipe vai ao local. */
export function orderNeedsServiceAddress(form){return form.order_type==="external" && form.order_intake_mode!=="dropoff" && form.order_intake_mode!=="store";}
export function completeServiceAddress(address){return Boolean(address && ["zip_code","state","city","street","number"].every(key=>String(address[key]??"").trim()) && String(address.zip_code).replace(/\D/g,"").length===8);}
export function pickupPeriod(form){
 const parts=[form.pickup_start_date,form.pickup_start_time,form.pickup_end_date,form.pickup_end_time].map(value=>String(value||""));
 const requested=parts.some(Boolean);
 const valid=parts.every(Boolean) && /^\d{4}-\d{2}-\d{2}$/.test(parts[0]) && /^\d{4}-\d{2}-\d{2}$/.test(parts[2]) && /^\d{2}:\d{2}$/.test(parts[1]) && /^\d{2}:\d{2}$/.test(parts[3]);
 return {requested,start:valid?parts[0]+"T"+parts[1]:"",end:valid?parts[2]+"T"+parts[3]:""};
}
