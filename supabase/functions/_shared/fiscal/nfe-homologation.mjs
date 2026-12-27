import {withAdditionalInformation} from "./additional-information.mjs";
// Homologation only. Pure contract builder; never accept an arbitrary provider payload.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reject=code=>{throw new Error(code)};
function str(value,max){if(typeof value!=="string"||!value.trim()||value.trim().length>max)reject("INVALID_FIELD");return value.trim();}
function digits(value,pattern){const s=str(value,40).replace(/\D/g,"");if(!pattern.test(s))reject("INVALID_FIELD");return s;}
function cents(value){if(typeof value!=="string"||!/^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(value))reject("INVALID_AMOUNT");const [whole,fraction=""]=value.split(".");return BigInt(whole)*100n+BigInt(fraction.padEnd(2,"0"));}
function decimal(n){return (n/100n).toString()+"."+(n%100n).toString().padStart(2,"0");}
function identifier(v){if(typeof v==="number"&&Number.isSafeInteger(v)&&v>0)return v;if(typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v))return v;reject("INVALID_PROFILE");}
const ibgeUf={RO:"11",AC:"12",AM:"13",RR:"14",PA:"15",AP:"16",TO:"17",MA:"21",PI:"22",CE:"23",RN:"24",PB:"25",PE:"26",AL:"27",SE:"28",BA:"29",MG:"31",ES:"32",RJ:"33",SP:"35",PR:"41",SC:"42",RS:"43",MS:"50",MT:"51",GO:"52",DF:"53"};
export function validFiscalMunicipality(uf,municipality){
 return typeof uf==="string"&&Object.hasOwn(ibgeUf,uf)&&typeof municipality==="string"&&/^\d{7}$/.test(municipality)&&municipality.startsWith(ibgeUf[uf]);
}
export function buildHomologationNfe(input,profile,series,{production=false}={}){
  if(!input||!profile||String(profile.model)!=="55")reject("INVALID_PROFILE");
  if(!/^\d{1,3}$/.test(String(series)))reject("INVALID_SERIES");
  const id=identifier(profile.id),version=identifier(profile.version),catalogCode=String(identifier(profile.catalogCode));
  const customer=input.customer,address=customer?.address;
  const state=str(address?.uf,2).toUpperCase();
  if(!production&&state!=="SE")reject("PILOT_ONLY_INTRASTATE_SE");
  if(!validFiscalMunicipality(state,address?.municipality))reject("INVALID_FIELD");
  // Initial pilot uses one item, one cash payment, non-contributing consumer.
  // No guessed tax fields: provider applies the selected reviewed profile.
  const amount=cents(input.unitPrice),discount=cents(input.discount??"0");
  if(amount<=0n||discount>=amount)reject("INVALID_AMOUNT");
  const commercial={
    customer:{tax_id:digits(customer?.tax_id,/^(?:\d{11}|\d{14})$/),name:str(customer?.name,120),ie_indicator:9,address:{
      street:str(address?.street,120),number:str(address?.number,30),district:str(address?.district,80),city:str(address?.city,80),uf:state,
      municipality:digits(address?.municipality,/^\d{7}$/),postal_code:digits(address?.postal_code,/^\d{8}$/)
    }},
    items:[{catalog_code:catalogCode,description:str(input.description,120),quantity:"1",unit_price:decimal(amount),discount:decimal(discount)}],
    payment:{type:"01",amount:decimal(amount-discount)}
  };
  return {model:"55",series:String(series),commercial:withAdditionalInformation(commercial,input.additional_information,"55"),profileId:id,profileVersion:version};
}
export function assertProviderDraft(data){
  if(typeof data?.id!=="string"||!uuid.test(data.id)||!Number.isSafeInteger(data.revision)||data.revision<0)reject("DRAFT_RESPONSE_UNRECOGNIZED");
  return {id:data.id,revision:data.revision};
}
// Keep the diagnostic useful even if the provider introduces a different
// envelope. Log types, recognized state/boolean indicators and error counts,
// never fiscal/customer payloads, XML or arbitrary error messages.
export function describeValidationResponse(data){
  const knownStates=new Set(["draft","created","prepared","validated","valid","invalid","rejected","pending","ready","success","error","failed","authorized","queued","processing","ok","approved","not_validated","validation_failed"]);
  const fields=["valid","validated","is_valid","isValid","is_validated","validation_ok","success","ok","can_issue","ready_to_issue","status","state","validation_status","validation_state","errors","warnings","issues","pending","problems","revision"];
  const wrappers=["data","document","note","validation","result","diagnosis","validation_result","validationResult"];
  function inspect(value,depth=0){
    if(value===null||typeof value!=="object"||Array.isArray(value))return {type:value===null?"null":Array.isArray(value)?"array":typeof value};
    const out={keys:Object.keys(value).filter(k=>/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(k)).slice(0,45),signals:{}};
    for(const key of fields){
      if(!Object.hasOwn(value,key))continue;
      const v=value[key];
      out.signals[key]=typeof v==="boolean"?v:Array.isArray(v)?{type:"array",count:v.length}:typeof v==="string"&&knownStates.has(v.toLowerCase())?v.toLowerCase():v===null?null:typeof v==="object"?{type:"object",count:Object.keys(v).length}:typeof v;
    }
    if(depth<2)for(const key of wrappers)if(Object.hasOwn(value,key))out[key]=inspect(value[key],depth+1);
    return out;
  }
  return inspect(data);
}
export function classifyValidation(data){
  // The docs do not specify a full validation response schema. Do not equate
  // success of the HTTP request to success of local fiscal validation.
  // Fiscontrole /validate returns a document with state:"validated" (confirmed in homologation).
  if(data?.valid===false||data?.validated===false||[data?.status,data?.state].some(s=>["invalid","rejected","failed","validation_failed"].includes(s))||Array.isArray(data?.errors)&&data.errors.length>0)return "validation_rejected";
  if(data?.errors!=null&&!Array.isArray(data.errors))return "validation_unknown";
  if(data?.state!=null&&data.state!=="validated")return "validation_unknown";
  if((data?.valid===true||data?.validated===true||data?.status==="validated"||data?.state==="validated")&&(!Array.isArray(data?.errors)||!data.errors.length))return "validated";
  return "validation_unknown";
}
export function classifyDetail(data){
  const state=data?.state??data?.status;
  const protocol=typeof data?.protocol==="string"&&/^\d{10,30}$/.test(data.protocol)?data.protocol:null;
  if(state==="authorized"&&protocol)return {state:"authorized",protocol};
  if(state==="rejected")return {state:"rejected",protocol:null};
  return {state:"awaiting_confirmation",protocol:null};
}
// The repository must implement a durable atomic compare-and-swap claim.
// Persist before each external call, never retry /create automatically.
export function createNfeHomologationService({repository,provider,companyId}){
  if(!Number.isSafeInteger(companyId)||companyId<=0)reject("ISSUER_NOT_VERIFIED");
  const call=(operation,payload,extras={})=>provider.emission({operation,company:companyId,environment:2,payload,...extras});
  async function step(id,allowed,claimed,action,failed){
    const row=await repository.claim(id,allowed,claimed);
    if(!row)reject("OPERATION_CONFLICT");
    try{
      const patch=await action(row);
      const result=await repository.finish(id,claimed,patch);
      if(!result)reject("OPERATION_PERSISTENCE_FAILED");
      return result;
    }catch(error){
      // If even persistence fails, the claimed state remains locked, requiring
      // reconciliation. Never restore an earlier state and send again blindly.
      try{await repository.finish(id,claimed,{state:failed,error_code:"FISCAL_RESULT_UNCERTAIN"});}catch{/* preserve claim */}
      throw error;
    }
  }
  return Object.freeze({
    create:id=>step(id,["prepared"],"creating",async row=>{
      const d=assertProviderDraft(await call("create",row.payload));
      return {state:"draft",remote_id:d.id,remote_revision:d.revision,error_code:null};
    },"create_uncertain"),
    retryCreate:id=>step(id,["create_uncertain"],"creating",async row=>{
      if(row.remote_id)reject("OPERATION_CONFLICT");
      const d=assertProviderDraft(await call("create",row.payload));
      return {state:"draft",remote_id:d.id,remote_revision:d.revision,error_code:null};
    },"create_uncertain"),
    validate:(id,confirm=false)=>step(id,confirm===true?["draft","validation_unknown"]:["draft"],"validating",async row=>{
      if(!uuid.test(row.remote_id??"")||row.protocol)reject("INVALID_OPERATION_ID");
      const result=await call("validate",{id:row.remote_id,profile_id:row.profile_id,profile_version:row.profile_version});
      const identityMatches=result&&typeof result==="object"&&!Array.isArray(result)&&
        (result.id===undefined||result.id===row.remote_id)&&
        (result.company_id===undefined||String(result.company_id)===String(companyId))&&
        (result.environment===undefined||String(result.environment)==="2")&&
        (result.model===undefined||String(result.model)==="55")&&
        (result.series===undefined||String(result.series)===String(row.payload?.series))&&
        (result.profile_id===undefined||String(result.profile_id)===String(row.profile_id))&&
        (result.profile_version===undefined||String(result.profile_version)===String(row.profile_version));
      const revisionMatches=result?.revision===undefined||(Number.isSafeInteger(result.revision)&&result.revision>=(row.remote_revision??0));
      const state=identityMatches&&revisionMatches?classifyValidation(result):"validation_unknown";
      console.info(JSON.stringify({event:"nfe_validation_response",operationId:id,state,identityMatches:!!identityMatches,revisionMatches,response:describeValidationResponse(result)}));
      return {state,error_code:state==="validation_unknown"?"VALIDATION_RESPONSE_UNRECOGNIZED":null,...(state==="validated"&&Number.isSafeInteger(result.revision)?{remote_revision:result.revision}:{})};
    },"validation_unknown"),
    issue:(id,confirm)=>{if(confirm!==true)reject("CONFIRMATION_REQUIRED");return step(id,["validated"],"issuing",async row=>{
      if(!uuid.test(row.issue_key)||!uuid.test(row.remote_id))reject("INVALID_OPERATION_ID");
      await call("issue",{id:row.remote_id},{confirm:true,key:row.issue_key});
      return {state:"queued",error_code:null};
    },"issue_uncertain");},
    process:(id,confirm)=>{if(confirm!==true)reject("CONFIRMATION_REQUIRED");return step(id,["queued"],"processing",async row=>{
      await call("process_pending",{id:row.remote_id},{confirm:true});
      return {state:"awaiting_confirmation",error_code:null};
    },"awaiting_confirmation");},
    detail:id=>step(id,["awaiting_confirmation","issue_uncertain","queued"],"checking",async row=>{
      const result=classifyDetail(await call("detail",{id:row.remote_id}));
      return {state:result.state,protocol:result.protocol,error_code:null};
    },"awaiting_confirmation")
  });
}

export function normalizeFiscalPayments(payments,total){
 if(!Array.isArray(payments)||payments.length<1||payments.length>10)reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const normalized=payments.map(p=>{
   if(!["01","03","04","15","17","90"].includes(p?.type))reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
   const amount=cents(p.amount);if(p.type!=="90"&&amount<=0n)reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
   return {type:p.type,amount:decimal(amount)};
 });
 if(normalized.some(p=>p.type==="90")){
   if(normalized.length!==1||normalized[0].amount!=="0.00")reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
 }else if(normalized.reduce((n,p)=>n+cents(p.amount),0n)!==total)reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
 return normalized;
}
export function buildProductionNfe(input,profiles,profileId,profileVersion,series){
 if(!input||!Array.isArray(profiles))reject("INVALID_PROFILE");
 const items=input.items;
 const primary=profiles.find(p=>p.id===profileId&&p.version===profileVersion&&p.model==="55"&&String(p.catalogCode)===String(items?.[0]?.catalog_code));
 if(!primary||!Array.isArray(items)||!items.length||items.length>100)reject("INVALID_PROFILE");
 const requested=input.item_profiles;
 if(requested!==undefined&&(!requested||typeof requested!=="object"||Array.isArray(requested)||Object.keys(requested).length>10||Object.keys(requested).some(k=>!items.some(i=>String(i.catalog_code)===k))))reject("INVALID_PROFILE");
 const itemProfiles=Object.create(null);
 const normalized=items.map(item=>{
   const code=String(identifier(item.catalog_code));
   const ref=requested&&Object.hasOwn(requested,code)?requested[code]:{id:profileId,version:profileVersion};
   if(!ref||profiles.filter(p=>p.id===ref.id&&p.version===ref.version&&p.model==="55"&&String(p.catalogCode)===code).length!==1)reject("INVALID_PROFILE");
   if(ref.id!==profileId||ref.version!==profileVersion)itemProfiles[code]={id:identifier(ref.id),version:identifier(ref.version)};
   if(typeof item.quantity!=="string"||!/^[1-9]\d{0,4}$/.test(item.quantity)||Number(item.quantity)>10000)reject("INVALID_AMOUNT");
   const unit=cents(item.unit_price),discount=cents(item.discount),gross=unit*BigInt(item.quantity);
   if(unit<=0n||discount>=gross)reject("INVALID_AMOUNT");
   return {row:{catalog_code:code,description:str(item.description,120),quantity:item.quantity,unit_price:decimal(unit),discount:decimal(discount)},gross,discount};
 });
 const gross=normalized.reduce((a,i)=>a+i.gross,0n),discount=normalized.reduce((a,i)=>a+i.discount,0n);
 const base=buildHomologationNfe({customer:input.customer,description:normalized[0].row.description,unitPrice:decimal(gross),discount:decimal(discount)},primary,series,{production:true});
 const {payment,...commercial}=base.commercial;
 if(input.payments!==undefined&&input.payment!==undefined)reject("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const payments=input.payments===undefined?{payment}:{payments:normalizeFiscalPayments(input.payments,gross-discount)};
 return {...base,commercial:withAdditionalInformation({...commercial,items:normalized.map(i=>i.row),...payments},input.additional_information,"55"),...(Object.keys(itemProfiles).length?{item_profiles:itemProfiles}:{})};
}
