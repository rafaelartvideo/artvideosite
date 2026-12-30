// Monta os dados comerciais da NFC-e e do CT-e a partir da tela, validando tudo
// no servidor. Nenhum valor tributário é calculado ou presumido aqui.
import {normalizeContactEmail,normalizeContactPhone} from "./customer-contacts.mjs";
import {normalizeFiscalPayments,validFiscalMunicipality} from "./nfe-homologation.mjs";
import {withAdditionalInformation} from "./additional-information.mjs";

const fail=code=>{throw Error(code)};
const isObject=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
const UNSAFE=/[<>\p{Cc}\p{Cf}]/u;
const text=(v,max,code="INVALID_FIELD")=>{if(typeof v!=="string"||!v.trim()||v.trim().length>max||UNSAFE.test(v))fail(code);return v.trim();};
const optional=(v,max,code)=>v===undefined||v===null||v===""?"":text(v,max,code);
const digits=(v,pattern,code="INVALID_FIELD")=>{const d=String(v??"").replace(/[.\-/\s]/g,"");if(!pattern.test(d))fail(code);return d;};
const oneOf=(v,list,code="INVALID_FIELD")=>{if(!list.includes(v))fail(code);return v;};
const TAX_ID=/^(?:\d{11}|[0-9A-Z]{12}\d{2})$/;
const KEY=/^\d{44}$/;

export function cents(value){
 const m=typeof value==="string"&&/^(\d{1,11})(?:\.(\d{1,2}))?$/.exec(value);
 return m?Number(m[1])*100+Number((m[2]??"").padEnd(2,"0")):null;
}
export const money=v=>Math.floor(v/100)+"."+String(v%100).padStart(2,"0");
const amount=(v,code="INVALID_AMOUNT",{zero=false}={})=>{const c=cents(v);if(c===null||!zero&&c<=0)fail(code);return c;};

function address(input,{foreign=false}={}){
 if(!isObject(input))fail("FISCAL_DIRECT_ADDRESS_INVALID");
 const base={street:text(input.street,60,"FISCAL_DIRECT_ADDRESS_INVALID"),number:text(input.number,30,"FISCAL_DIRECT_ADDRESS_INVALID"),district:text(input.district,60,"FISCAL_DIRECT_ADDRESS_INVALID")};
 if(input.complement)base.complement=text(input.complement,60,"FISCAL_DIRECT_ADDRESS_INVALID");
 if(foreign)return {...base,foreign:true,country_code:digits(input.country_code,/^\d{3,4}$/,"FISCAL_DIRECT_ADDRESS_INVALID"),country:text(input.country,60,"FISCAL_DIRECT_ADDRESS_INVALID")};
 const uf=String(input.uf??"").toUpperCase(),municipality=String(input.municipality??"");
 if(!validFiscalMunicipality(uf,municipality))fail("FISCAL_DIRECT_ADDRESS_INVALID");
 return {...base,city:text(input.city,60,"FISCAL_DIRECT_ADDRESS_INVALID"),uf,municipality,postal_code:digits(input.postal_code,/^\d{8}$/,"FISCAL_DIRECT_ADDRESS_INVALID")};
}

export function buildNfceCommercial(input){
 if(!isObject(input))fail("INVALID_FIELD");
 const customer={name:text(input.customer?.name,60,"FISCAL_DIRECT_RECIPIENT_REQUIRED"),tax_id:digits(input.customer?.tax_id,TAX_ID,"FISCAL_DIRECT_RECIPIENT_REQUIRED"),ie_indicator:9,address:address(input.customer?.address)};
 if(!Array.isArray(input.items)||!input.items.length||input.items.length>10)fail("FISCAL_DIRECT_ITEMS_INVALID");
 let total=0;
 const items=input.items.map(i=>{
  const quantity=String(i?.quantity??""),unit=amount(i?.unit_price),discount=amount(i?.discount??"0","INVALID_AMOUNT",{zero:true});
  if(!/^[1-9]\d{0,3}$/.test(quantity)||discount>=unit*Number(quantity)||!Number.isSafeInteger(unit*Number(quantity)))fail("INVALID_AMOUNT");
  total+=unit*Number(quantity)-discount;
  return {catalog_code:text(i.catalog_code,80,"FISCAL_DIRECT_ITEMS_INVALID"),description:text(i.description,120,"FISCAL_DIRECT_ITEMS_INVALID"),quantity,unit_price:money(unit),discount:money(discount)};
 });
 if(total<=0||total>99999999999)fail("INVALID_AMOUNT");
 const payments=normalizeFiscalPayments(input.payments,BigInt(total));
 if(payments.some(p=>p.type==="90"))fail("FISCAL_PAYMENT_REVIEW_REQUIRED");
 const commercial=withAdditionalInformation({customer,items,payments},input.additional_information,"65");
 return {commercial,totalCents:total};
}

export const CTE_TYPES=["0","1","3"];
export const CTE_SERVICES=["0","1","2","3","4"];
export const CTE_MODALS=["01","02","03","04","05","06"];
export const CTE_UNITS=["00","01","02","03","04","05"];
export const CTE_ROLES={"0":"sender","1":"shipper","2":"receiver","3":"recipient","4":"taker"};
const PARTIES=["sender","recipient","shipper","receiver","taker"];

function party(input){
 if(!isObject(input))fail("FISCAL_DIRECT_PARTY_INVALID");
 const foreign=input.address?.foreign===true;
 const indicator=oneOf(String(input.ie_indicator??""),["1","2","9"],"FISCAL_DIRECT_PARTY_INVALID");
 const out={name:text(input.name,60,"FISCAL_DIRECT_PARTY_INVALID"),tax_id:foreign&&!input.tax_id?"":digits(input.tax_id,TAX_ID,"FISCAL_DIRECT_PARTY_INVALID"),ie_indicator:indicator};
 if(indicator==="1")out.ie=digits(input.ie,/^\d{2,14}$/,"FISCAL_DIRECT_PARTY_IE_REQUIRED");
 const email=normalizeContactEmail(input.email),phone=normalizeContactPhone(input.phone);
 if(email===null)fail("INVALID_CUSTOMER_EMAIL");
 if(phone===null)fail("INVALID_CUSTOMER_PHONE");
 if(email)out.email=email;
 if(phone)out.phone=phone;
 out.address=address(input.address,{foreign});
 if(!out.tax_id)delete out.tax_id;
 return out;
}
function place(input){
 const uf=String(input?.uf??"").toUpperCase(),municipality=String(input?.municipality??"");
 if(!validFiscalMunicipality(uf,municipality))fail("FISCAL_DIRECT_PLACE_INVALID");
 return {uf,municipality,city:text(input.city,60,"FISCAL_DIRECT_PLACE_INVALID")};
}
const keys=(list,code)=>{if(!Array.isArray(list)||!list.length||list.length>50)fail(code);const out=list.map(v=>digits(typeof v==="string"?v:v?.key,KEY,code));if(new Set(out).size!==out.length)fail(code);return out;};

function cteDocuments(input){
 const kind=oneOf(input?.kind,["nfe","dce","other"],"FISCAL_DIRECT_DOCUMENTS_INVALID");
 if(kind!=="other")return {kind,items:keys(input.items,"FISCAL_DIRECT_DOCUMENTS_INVALID").map(key=>({key}))};
 if(!Array.isArray(input.items)||!input.items.length||input.items.length>50)fail("FISCAL_DIRECT_DOCUMENTS_INVALID");
 return {kind,items:input.items.map(i=>({type:oneOf(i?.type,["00","10","59","65","99"],"FISCAL_DIRECT_DOCUMENTS_INVALID"),number:text(i?.number,20,"FISCAL_DIRECT_DOCUMENTS_INVALID")}))};
}

export function buildCteCommercial(input){
 if(!isObject(input))fail("INVALID_FIELD");
 const type=oneOf(input.type,CTE_TYPES),service=oneOf(input.service,CTE_SERVICES),modal=oneOf(input.modal,CTE_MODALS);
 const takerRole=oneOf(input.taker_role,Object.keys(CTE_ROLES),"FISCAL_DIRECT_TAKER_INVALID");
 const parties={};
 for(const role of PARTIES){
  const value=input.parties?.[role];
  const required=role==="sender"||role==="recipient"||CTE_ROLES[takerRole]===role;
  if(!value){if(required)fail("FISCAL_DIRECT_PARTY_INVALID");continue;}
  if(role==="taker"&&takerRole!=="4")continue;
  parties[role]=party(value);
 }
 const taker=parties[CTE_ROLES[takerRole]];
 if(!taker.tax_id)fail("FISCAL_DIRECT_TAKER_INVALID");
 const total=amount(input.amount?.total),receive=amount(input.amount?.receive,"INVALID_AMOUNT",{zero:true});
 if(!Array.isArray(input.amount?.components)||!input.amount.components.length||input.amount.components.length>20)fail("FISCAL_DIRECT_COMPONENTS_MISMATCH");
 const components=input.amount.components.map(c=>({name:text(c?.name,15,"FISCAL_DIRECT_COMPONENTS_MISMATCH"),value:money(amount(c?.value))}));
 if(components.reduce((n,c)=>n+cents(c.value),0)!==total||receive>total)fail("FISCAL_DIRECT_COMPONENTS_MISMATCH");
 const measures=input.cargo?.measures;
 if(!Array.isArray(measures)||!measures.length||measures.length>10)fail("FISCAL_DIRECT_CARGO_INVALID");
 const cargo={value:money(amount(input.cargo.value,"FISCAL_DIRECT_CARGO_INVALID")),product:text(input.cargo.product,60,"FISCAL_DIRECT_CARGO_INVALID"),
  measures:measures.map(m=>{const quantity=String(m?.quantity??"");if(!/^(?:0|[1-9]\d{0,10})(?:\.\d{1,4})?$/.test(quantity)||Number(quantity)<=0)fail("FISCAL_DIRECT_CARGO_INVALID");return {unit:oneOf(m.unit,CTE_UNITS,"FISCAL_DIRECT_CARGO_INVALID"),kind:text(m.kind,20,"FISCAL_DIRECT_CARGO_INVALID"),quantity};})};
 const out={customer:{name:taker.name,tax_id:taker.tax_id},type,service,modal,origin:place(input.origin),destination:place(input.destination),taker_role:takerRole,parties,
  amount:{total:money(total),receive:money(receive),components},treatment:text(input.treatment,80,"FISCAL_DIRECT_TREATMENT_REQUIRED"),cargo,documents:cteDocuments(input.documents)};
 // Complemento e substituição apontam para o CT-e original.
 if(type==="1")out.complement_keys=keys(input.complement_keys,"FISCAL_DIRECT_REFERENCE_INVALID").slice(0,1);
 if(type==="3")out.substitute={key:digits(input.substitute?.key,KEY,"FISCAL_DIRECT_REFERENCE_INVALID"),change_taker:input.substitute?.change_taker===true};
 if(["1","2","3"].includes(service))out.previous={tax_id:digits(input.previous?.tax_id,TAX_ID,"FISCAL_DIRECT_REFERENCE_INVALID"),name:text(input.previous?.name,60,"FISCAL_DIRECT_REFERENCE_INVALID"),keys:keys(input.previous?.keys,"FISCAL_DIRECT_REFERENCE_INVALID")};
 if(service==="4")out.multimodal_keys=keys(input.multimodal_keys,"FISCAL_DIRECT_REFERENCE_INVALID");
 // Os modais fora do rodoviário usam os nomes do leiaute oficial, informados pelo usuário.
 if(modal!=="01"&&input.modal_data!==undefined){
  const entries=Object.entries(isObject(input.modal_data)?input.modal_data:{});
  if(!entries.length||entries.length>30||entries.some(([k])=>!/^[A-Za-z][A-Za-z0-9_]{0,29}$/.test(k)))fail("FISCAL_DIRECT_MODAL_DATA_INVALID");
  out.modal_data=Object.fromEntries(entries.map(([k,v])=>[k,text(v,60,"FISCAL_DIRECT_MODAL_DATA_INVALID")]));
 }
 if(Array.isArray(input.authorized_ids)&&input.authorized_ids.length){
  if(input.authorized_ids.length>10)fail("INVALID_FIELD");
  out.authorized_ids=input.authorized_ids.map(v=>digits(v,TAX_ID));
 }
 const notes=optional(input.notes,2000,"FISCAL_ADDITIONAL_INFORMATION_INVALID");
 if(notes)out.notes=notes.replace(/\s+/gu," ");
 return {commercial:out,totalCents:total};
}

export function buildCancelEvent(body){
 const value=typeof body.eventText==="string"?body.eventText.trim():"";
 const size=new TextEncoder().encode(value).length;
 if(body.attest!==true||size<15||size>255||/[\p{Cc}\p{Cf}]/u.test(value))fail("FISCAL_DIRECT_EVENT_INVALID");
 return {text:value,operation_not_completed:true};
}
// A carta do CT-e é estruturada: só os campos que o provedor libera, e cada
// correção substitui a anterior.
export function buildCteCorrection(body,allowed){
 const fields=new Set((Array.isArray(allowed)?allowed:[]).map(f=>typeof f==="string"?f:f?.field??f?.name).filter(v=>typeof v==="string"));
 const list=body.corrections;
 if(body.attest!==true||!fields.size||!Array.isArray(list)||!list.length||list.length>20)fail("FISCAL_DIRECT_EVENT_INVALID");
 const corrections=list.map(c=>{if(!fields.has(c?.field))fail("FISCAL_DIRECT_EVENT_INVALID");return {field:c.field,value:text(c.value,500,"FISCAL_DIRECT_EVENT_INVALID")};});
 if(new Set(corrections.map(c=>c.field)).size!==corrections.length)fail("FISCAL_DIRECT_EVENT_INVALID");
 return {corrections,fiscal_review_confirmed:true};
}
