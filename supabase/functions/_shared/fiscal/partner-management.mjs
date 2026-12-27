import {projectGoodsPreparation,projectNfseReview,buildGoodsPreparationPayload,buildNfsePreparationPayload} from "./nfe-admin-service.mjs";
// Management access is scoped to a separately authorized partner credential.
const allowed=["partner_catalog_search","partner_profile_list","partner_series_list","partner_classifications"];
export const partnerActions=["partner_status",...allowed,"partner_profile_options","partner_profile_save","partner_product_create","partner_product_update","partner_product_archive","partner_catalog_archive"];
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
 if(["partner_profile_options","partner_profile_save"].includes(action)){if(!["55","NFSE"].includes(b.model))fail("INVALID_MODEL");if(action==="partner_profile_save"&&(b.confirm!==true||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0||!b.fields||typeof b.fields!=="object"||Array.isArray(b.fields)))fail("CONFIRMATION_REQUIRED");return {model:b.model};}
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
const nfseDeclarations=["municipal_habilitation_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"];
function checkedProfileReview(raw,model,environment,cnpj){
 if(!/^\d{14}$/.test(cnpj??"")||String(raw?.company?.cnpj??"").replace(/\D/g,"")!==cnpj||raw?.environment!==environment||[raw?.model,raw?.fields?.model].some(v=>v!=null&&String(v)!==model))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 const review=model==="55"?projectGoodsPreparation(raw,"55",environment):projectNfseReview(raw,environment);
 if(!review)fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 const declarations=model==="NFSE"?nfseDeclarations:review.declarations??[];
 const sections=review.sections.map(s=>({title:s.title,fields:s.fields.map(f=>({name:f.name,label:f.label,value:f.value,required:f.required,locked:f.locked===true||["series","next_number","model","profile_id","profile_version","fiscal_version"].includes(f.name),declaration:declarations.includes(f.name)}))}));
 const fields=sections.flatMap(s=>s.fields);
 const recognized=Object.keys(raw.fields).every(k=>fields.some(f=>f.name===k))&&fields.every(f=>f.value!==null)&&declarations.every(k=>fields.some(f=>f.name===k&&typeof f.value==="boolean"));
 return {sections,version:review.expectedVersion,readOnly:!(review.canPrepare&&recognized&&review.expectedVersion!==null),declarations};
}
export async function handlePartnerManagement({action,body,company,environment,provider,cnpj}){
 const payload=partnerPayload(action,body);
 if(!provider)return action==="partner_status"?{configured:false,operations:[]}:fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
 const caps=await provider.emission({operation:"partner_capabilities",company,environment});
 const operations=[...allowed,"partner_catalog_save","partner_profile_options","partner_profile_save","partner_draft_delete"].filter(op=>partnerCapability(caps,op));
 if(action==="partner_status")return {configured:true,operations};
 if(action==="partner_profile_save"){
  if(!operations.includes("partner_profile_save")||!operations.includes("partner_profile_options"))fail("FISCAL_PARTNER_OPERATION_UNAVAILABLE");
  const before=await provider.emission({operation:"partner_profile_options",company,environment,payload});
  const review=checkedProfileReview(before,payload.model,environment,cnpj);
  if(review.readOnly)fail("FISCAL_PARTNER_PROFILE_SCHEMA_UNVERIFIED");
  if(review.version!==body.expectedVersion)fail("FISCAL_PARTNER_PROFILE_REVISION_CHANGED");
  const fields=review.sections.flatMap(s=>s.fields);
  if(Object.keys(body.fields).length!==fields.length||fields.some(f=>!Object.hasOwn(body.fields,f.name)||f.locked&&body.fields[f.name]!==f.value||f.declaration&&body.fields[f.name]!==true))fail("INVALID_FIELD");
  const prepared=payload.model==="55"?buildGoodsPreparationPayload(before,"55",body.fields,body.expectedVersion,true,environment):buildNfsePreparationPayload(before,body.fields,body.expectedVersion,true,environment);
  try{await provider.emission({operation:"partner_profile_save",company,environment,payload:prepared,confirm:true});}catch{fail("FISCAL_PARTNER_PROFILE_SAVE_UNCERTAIN");}
  try{
   const after=await provider.emission({operation:"partner_profile_options",company,environment,payload});
   const verified=checkedProfileReview(after,payload.model,environment,cnpj);
   if(verified.version===null||verified.version<=body.expectedVersion||!Object.entries(prepared.fields).filter(([k])=>!["next_number","profile_version","fiscal_version"].includes(k)).every(([k,v])=>after.fields?.[k]===v))fail("FISCAL_PARTNER_PROFILE_SAVE_UNCERTAIN");
   return {...verified,saved:true};
  }catch{fail("FISCAL_PARTNER_PROFILE_SAVE_UNCERTAIN");}
 }
 const writing=["partner_product_create","partner_product_update","partner_product_archive","partner_catalog_archive"].includes(action);
 const op=writing?"partner_catalog_save":action;
 if(!operations.includes(op))fail("FISCAL_PARTNER_OPERATION_UNAVAILABLE");
 const raw=await provider.emission({operation:op,company,environment,payload,confirm:writing});
 if(writing){
  const accepted=entry(raw?.entry??raw);
  const id=payload.id??accepted.id;
  const query=payload.data.catalog_code??(typeof accepted.code==="string"?accepted.code:typeof accepted.label==="string"?accepted.label:String(id??""));
  // Read back the same record after saving, never repeat a mutation to obtain confirmation.
  // Search may be truncated, so absence is NOT proof of failure or archival.
  let verified=null;
  if(operations.includes("partner_catalog_search")&&validRecordId(id)&&query.length<=80){
   try{
    const found=await provider.emission({operation:"partner_catalog_search",company,environment,payload:{kind:payload.kind,query,archived:true}});
    const matches=Array.isArray(found?.entries)?found.entries.filter(e=>String(e.id)===String(id)):[];
    if(matches.length===1){
     const row=payload.kind==="55"?productEntry(matches[0]):catalogEntry(matches[0]);
     if(payload.data.active===false?row.active===false:row.product&&Object.entries(payload.data).every(([k,v])=>row.product[k]===v))verified=row;
    }
   }catch{/* The mutation may have succeeded; leave its verification inconclusive. */}
  }
  return {accepted:true,verified:!!verified,entry:verified??accepted};
 }
 if(action==="partner_profile_options"){
  const review=checkedProfileReview(raw,payload.model,environment,cnpj);
  return {...review,readOnly:review.readOnly||!operations.includes("partner_profile_save")};
 }
 const key=action==="partner_profile_list"?"profiles":action==="partner_series_list"?"series":"entries";
 if(!Array.isArray(raw?.[key]))fail("FISCAL_PARTNER_RESPONSE_UNRECOGNIZED");
 return {entries:raw[key].slice(0,100).map(action==="partner_catalog_search"?(payload.kind==="55"?productEntry:catalogEntry):action==="partner_classifications"?classificationEntry:action==="partner_profile_list"?profileEntry:entry),...(action==="partner_classifications"?{source:clean(raw.source,500)||null,version:scalar(raw.version)}:{}),nextOffset:Number.isSafeInteger(raw.next_offset)?raw.next_offset:null};
}
