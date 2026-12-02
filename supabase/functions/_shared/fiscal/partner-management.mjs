// Management access is scoped to a separately authorized partner credential.
const allowed=["partner_catalog_search","partner_profile_list","partner_series_list","partner_classifications"];
export const partnerActions=["partner_status",...allowed,"partner_product_create"];
const fail=code=>{throw Error(code)};
const clean=(v,max)=>typeof v==="string"&&v.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(v)?v.trim():"";
export function partnerCapability(raw,op){const a=raw?.operations;return Array.isArray(a)?a.some(x=>x===op||x?.name===op&&x.available===true):a?.[op]===true||a?.[op]?.available===true;}
export function partnerPayload(action,b){
 if(["partner_status","partner_profile_list","partner_series_list"].includes(action))return {};
 if(action==="partner_catalog_search"||action==="partner_classifications"){
  const kinds=action==="partner_catalog_search"?["55","NFSE","customer"]:["NCM","CFOP","NBS","SERVICE","ICMS","CSOSN","PIS","COFINS"];
  if(!kinds.includes(b.kind)||typeof b.query!=="string"||b.query.length>80||/[\p{Cc}\p{Cf}]/u.test(b.query))fail("INVALID_FIELD");
  if(action==="partner_catalog_search"){if(b.archived!==undefined&&typeof b.archived!=="boolean")fail("INVALID_FIELD");return {kind:b.kind,query:b.query.trim(),archived:b.archived===true};}
  if(!Number.isSafeInteger(b.offset)||b.offset<0)fail("INVALID_FIELD");return {kind:b.kind,query:b.query.trim(),offset:b.offset};
 }
 if(action==="partner_product_create"){
  const d=b.product;if(b.confirm!==true||!d||typeof d!=="object"||Array.isArray(d))fail("CONFIRMATION_REQUIRED");
  const {catalog_code,description,quantity,unit_price,discount,unit}=d;
  if(typeof catalog_code!=="string"||! /^[A-Za-z0-9_.-]{1,80}$/.test(catalog_code)||!clean(description,120)||typeof quantity!=="string"||! /^[1-9]\d{0,3}$/.test(quantity)||![unit_price,discount].every(v=>typeof v==="string"&&/^\d{1,9}\.\d{2}$/.test(v))||Number(unit_price)<=0||Number(discount)>=Number(quantity)*Number(unit_price)||typeof unit!=="string"||! /^[A-Za-z0-9]{1,6}$/.test(unit))fail("INVALID_FIELD");
  return {kind:"55",confirmed:true,data:{catalog_code,description:description.trim(),quantity,unit_price,discount,unit}};
 }fail("INVALID_OPERATION");
}
const scalar=v=>typeof v==="number"&&Number.isSafeInteger(v)?v:clean(v,240)||null;
const entry=e=>({id:scalar(e?.id),code:scalar(e?.catalog_code??e?.code),label:scalar(e?.label??e?.description??e?.name),version:scalar(e?.version),model:scalar(e?.model),series:scalar(e?.series),active:typeof e?.active==="boolean"?e.active:null});
export async function handlePartnerManagement({action,body,company,environment,provider}){
 const payload=partnerPayload(action,body);
 if(!provider)return action==="partner_status"?{configured:false,operations:[]}:fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
 const caps=await provider.emission({operation:"partner_capabilities",company,environment});
 const operations=[...allowed,"partner_catalog_save","partner_profile_options","partner_profile_save","partner_draft_delete"].filter(op=>partnerCapability(caps,op));
 if(action==="partner_status")return {configured:true,operations};
 const op=action==="partner_product_create"?"partner_catalog_save":action;
 if(!operations.includes(op))fail("FISCAL_PARTNER_OPERATION_UNAVAILABLE");
 const raw=await provider.emission({operation:op,company,environment,payload,confirm:action==="partner_product_create"});
 if(action==="partner_product_create")return {accepted:true,entry:entry(raw?.entry??raw)};
 const key=action==="partner_profile_list"?"profiles":action==="partner_series_list"?"series":"entries";
 if(!Array.isArray(raw?.[key]))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 return {entries:raw[key].slice(0,100).map(entry),nextOffset:Number.isSafeInteger(raw.next_offset)?raw.next_offset:null};
}
