import {projectGoodsPreparation,projectNfseReview} from "./nfe-admin-service.mjs";
// Management access is scoped to a separately authorized partner credential.
const allowed=["partner_catalog_search","partner_profile_list","partner_series_list","partner_classifications"];
export const partnerActions=["partner_status",...allowed,"partner_profile_options","partner_product_create","partner_product_update","partner_product_archive","partner_catalog_archive"];
const fail=code=>{throw Error(code)};
const clean=(v,max)=>typeof v==="string"&&v.length<=max&&!/[\p{Cc}\p{Cf}]/u.test(v)?v.trim():"";
export function partnerCapability(raw,op){const a=raw?.operations;return Array.isArray(a)?a.some(x=>x===op||x?.name===op&&x.available===true):a?.[op]===true||a?.[op]?.available===true;}
export function partnerPayload(action,b){
 if(["partner_status","partner_profile_list","partner_series_list"].includes(action))return {};
 if(action==="partner_catalog_search"||action==="partner_classifications"){
  const kinds=action==="partner_catalog_search"?["55","NFSE","customer"]:["NCM","CEST","CFOP","NBS","SERVICE","ICMS","CSOSN","PIS","COFINS","IPI","IBSCBS"];
  if(!kinds.includes(b.kind)||typeof b.query!=="string"||b.query.length>80||/[\p{Cc}\p{Cf}]/u.test(b.query))fail("INVALID_FIELD");
  if(action==="partner_catalog_search"){if(b.archived!==undefined&&typeof b.archived!=="boolean")fail("INVALID_FIELD");return {kind:b.kind,query:b.query.trim(),archived:b.archived===true};}
  if(!Number.isSafeInteger(b.offset)||b.offset<0)fail("INVALID_FIELD");return {kind:b.kind,query:b.query.trim(),offset:b.offset};
 }
 if(action==="partner_profile_options"){if(!["55","NFSE"].includes(b.model))fail("INVALID_MODEL");return {model:b.model};}
 if(["partner_product_archive","partner_catalog_archive"].includes(action)){const kind=action==="partner_product_archive"?"55":b.kind;if(!["55","NFSE","customer"].includes(kind)||b.confirm!==true||!validRecordId(b.id)||!validRevision(b.expectedUpdatedAt))fail("CONFIRMATION_REQUIRED");return {kind,id:b.id,expected_updated_at:b.expectedUpdatedAt,confirmed:true,data:{active:false}};}
 if(["partner_product_create","partner_product_update"].includes(action)){
  const d=b.product;if(b.confirm!==true||!d||typeof d!=="object"||Array.isArray(d))fail("CONFIRMATION_REQUIRED");
  const {catalog_code,description,quantity,unit_price,discount,unit}=d;
  if(typeof catalog_code!=="string"||! /^[A-Za-z0-9_.-]{1,80}$/.test(catalog_code)||!clean(description,120)||typeof quantity!=="string"||! /^[1-9]\d{0,3}$/.test(quantity)||![unit_price,discount].every(v=>typeof v==="string"&&/^\d{1,9}\.\d{2}$/.test(v))||Number(unit_price)<=0||Number(discount)>=Number(quantity)*Number(unit_price)||typeof unit!=="string"||! /^[A-Za-z0-9]{1,6}$/.test(unit))fail("INVALID_FIELD");
  if(action==="partner_product_update"&&(!validRecordId(b.id)||!validRevision(b.expectedUpdatedAt)))fail("INVALID_FIELD");
  return {kind:"55",confirmed:true,...(action==="partner_product_update"?{id:b.id,expected_updated_at:b.expectedUpdatedAt}:{}),data:{catalog_code,description:description.trim(),quantity,unit_price,discount,unit}};
 }fail("INVALID_OPERATION");
}
const validRecordId=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,100}$/.test(v)||Number.isSafeInteger(v)&&v>0;
const validRevision=v=>typeof v==="string"&&v.length<=64&&/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/.test(v)&&Number.isFinite(Date.parse(v));
const scalar=v=>typeof v==="number"&&Number.isSafeInteger(v)?v:clean(v,240)||null;
const entry=e=>({id:scalar(e?.id),code:scalar(e?.catalog_code??e?.code),label:scalar(e?.label??e?.description??e?.name),version:scalar(e?.version),model:scalar(e?.model),series:scalar(e?.series),active:typeof e?.active==="boolean"?e.active:null});
// Prefer a descriptive value over aliases that merely repeat the code.
export function classificationEntry(e){
 const base=entry(e);
 const code=base.code??scalar(e?.codigo??e?.ncm_code??e?.cest_code);
 const normal=v=>String(v??"").replace(/[.\s-]/g,"");
 const label=[e?.name,e?.description,e?.descricao,e?.label,e?.title,e?.text,e?.descricao_ncm,e?.descricao_cest,e?.data?.name,e?.data?.description,e?.data?.descricao].map(v=>clean(v,2000)).find(v=>v&&normal(v)!==normal(code))??null;
 return {...base,code,label,ncm:scalar(e?.ncm),status:scalar(e?.status),operation:scalar(e?.operation),cClassTrib:scalar(e?.cClassTrib??e?.cclassTrib??e?.cclass_trib)};
}
function catalogEntry(e){const base=entry(e),revision=e?.updated_at;return validRecordId(e?.id)&&validRevision(revision)?{...base,updatedAt:revision}:base;}
function profileEntry(e){return {...entry(e),validFrom:scalar(e?.valid_from),validUntil:scalar(e?.valid_until),responsible:scalar(e?.responsible)};}
function productEntry(e){
 const base=catalogEntry(e),d=e?.data&&typeof e.data==="object"?e.data:e;
 const product={catalog_code:d?.catalog_code,description:d?.description,quantity:d?.quantity,unit_price:d?.unit_price,discount:d?.discount,unit:d?.unit};
 const revision=e?.updated_at;
 try{partnerPayload("partner_product_update",{confirm:true,id:e?.id,expectedUpdatedAt:revision,product});return {...base,product,updatedAt:revision};}catch{return base;}
}
export async function handlePartnerManagement({action,body,company,environment,provider,cnpj}){
 const payload=partnerPayload(action,body);
 if(!provider)return action==="partner_status"?{configured:false,operations:[]}:fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
 const caps=await provider.emission({operation:"partner_capabilities",company,environment});
 const operations=[...allowed,"partner_catalog_save","partner_profile_options","partner_profile_save","partner_draft_delete"].filter(op=>partnerCapability(caps,op));
 if(action==="partner_status")return {configured:true,operations};
 const writing=["partner_product_create","partner_product_update","partner_product_archive","partner_catalog_archive"].includes(action);
 const op=writing?"partner_catalog_save":action;
 if(!operations.includes(op))fail("FISCAL_PARTNER_OPERATION_UNAVAILABLE");
 const raw=await provider.emission({operation:op,company,environment,payload,confirm:writing});
 if(writing)return {accepted:true,entry:entry(raw?.entry??raw)};
 if(action==="partner_profile_options"){
  if(typeof cnpj!=="string"||String(raw?.company?.cnpj??"").replace(/\D/g,"")!==cnpj||raw?.environment!==environment)fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
  const review=payload.model==="55"?projectGoodsPreparation(raw,"55",environment):projectNfseReview(raw,environment);
  if(!review)fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
  return {sections:review.sections.map(s=>({title:s.title,fields:s.fields.map(f=>({name:f.name,label:f.label,value:f.value,required:f.required,locked:f.locked===true||["series","next_number"].includes(f.name)}))})),version:review.expectedVersion,readOnly:true};
 }
 const key=action==="partner_profile_list"?"profiles":action==="partner_series_list"?"series":"entries";
 if(!Array.isArray(raw?.[key]))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 return {entries:raw[key].slice(0,100).map(action==="partner_catalog_search"?(payload.kind==="55"?productEntry:catalogEntry):action==="partner_classifications"?classificationEntry:action==="partner_profile_list"?profileEntry:entry),...(action==="partner_classifications"?{source:clean(raw.source,500)||null,version:scalar(raw.version)}:{}),nextOffset:Number.isSafeInteger(raw.next_offset)?raw.next_offset:null};
}
