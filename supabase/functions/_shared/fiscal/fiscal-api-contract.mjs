import {consolidateNfseItems} from "./nfse-consolidation.mjs";
import {withAdditionalInformation} from "./additional-information.mjs";
import {alignContacts} from "./customer-contacts.mjs";
// Read-only stored-document fallback. Never use panel results to authorize
// a new issue, process_pending, or an event. No credentials or raw errors escape.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=code=>{throw Error(code)};
export async function readStoredEmission(provider,{company,environment,id,kind,sequence}){
 if(!Number.isSafeInteger(company)||company<=0||![1,2].includes(environment)||!UUID.test(id||""))fail("INVALID_OPERATION");
 const file=kind!==undefined;
 if(file&&!["authorized","pdf","event"].includes(kind)||kind==="event"&&(!Number.isSafeInteger(sequence)||sequence<1||sequence>9999)||kind!=="event"&&sequence!==undefined)fail("INVALID_FILE_KIND");
 const payload=file?{id,kind,...(kind==="event"?{sequence}:{})}:{id};
 const operation=file?"download":"detail";
 try{return await provider.emission({operation,company,environment,payload});}
 catch(error){
   // Only documented temporary transport failures or missing stored files.
   // Authentication, authorization, conflicts, and malformed data must fail.
   if(error?.name!=="FiscalProviderError"||!([0,408,429,503].includes(error.status)||file&&error.status===404))throw error;
   return provider.emission({operation:file?"panel_download":"panel_detail",company,environment,payload});
 }
}
export async function verifiedFiscalFile(file,kind,filename){
 if(!["authorized","pdf","event"].includes(kind)||typeof filename!=="string"||!/^[A-Za-z0-9_.-]{1,160}$/.test(filename))fail("INVALID_FILE_KIND");
 if(typeof file?.content_base64!=="string"||file.content_base64.length>14*1024*1024||typeof file.checksum!=="string"||!/^[a-f0-9]{64}$/i.test(file.checksum)||(kind==="pdf"?file.mime!=="application/pdf":!["application/xml","text/xml"].includes(file.mime)))fail("FILE_RESPONSE_UNRECOGNIZED");
 let bytes;try{bytes=Uint8Array.from(atob(file.content_base64),c=>c.charCodeAt(0));}catch{fail("FILE_RESPONSE_UNRECOGNIZED")}
 if(!bytes.length||bytes.length>10*1024*1024)fail("FILE_RESPONSE_UNRECOGNIZED");
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(digest!==file.checksum.toLowerCase())fail("FILE_CHECKSUM_MISMATCH");
 if(kind==="pdf"){
   if(String.fromCharCode(...bytes.slice(0,5))!=="%PDF-")fail("FILE_RESPONSE_UNRECOGNIZED");
 }else{
   // Keep original signed bytes; only inspect the initial text. Do not parse
   // entities or rewrite the XML (which would invalidate its signature).
   const prefix=new TextDecoder().decode(bytes.slice(0,4096)).trimStart();
   if(!prefix.startsWith("<")||/^<(?:!doctype|html|head|body|script)\b/i.test(prefix)||/<!DOCTYPE|<!ENTITY/i.test(prefix))fail("FILE_RESPONSE_UNRECOGNIZED");
 }
 return {contentBase64:file.content_base64,mime:file.mime,filename};
}
const taxNames=new Set(["ncm","cest","orig","origin","origem","cfop","cst","csosn","cst_icms","csosn_icms","icms_cst","cst_pis","pis_cst","cst_cofins","cofins_cst","cst_ipi","ipi_cst","ibs_cst","cbs_cst","cclasstrib","ibs_class","cbs_class","icms_rate","ipi_rate","pis_rate","cofins_rate","ibs_rate","cbs_rate","iss_rate","iss_retained","cnbs","ctribnac","service_code","codigo_cnae","item_lista_servico","codigo_tributacao_municipio","gtin","ean","cean","ceantrib","ucom","utrib","unit","unidade_tributavel","regime","regime_especial"]);
export function projectTaxFields(value){
 if(!value||typeof value!=="object"||Array.isArray(value))return {};
 return Object.fromEntries(Object.entries(value).filter(([k,v])=>taxNames.has(k.toLowerCase())&&(typeof v==="boolean"||typeof v==="number"&&Number.isFinite(v)&&Math.abs(v)<1e12||typeof v==="string"&&/^[A-Za-z0-9_. ,\/-]{1,40}$/.test(v))).slice(0,80));
}
// Keep provider field names and types, without inventing classifications,
// assuming tax values, or exposing arbitrary data from the catalog.
export function projectCatalogTaxData(profiles){
 if(!Array.isArray(profiles))return [];
 const identifier=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)||Number.isSafeInteger(v)&&v>0;
 const modelOf=v=>({nfe:"55",nfce:"65",nfse:"NFSE","55":"55","65":"65"})[String(v??"").toLowerCase()];
 const codeFor=v=>{
   if(typeof v==="string"||typeof v==="number")return identifier(v)?String(v):null;
   const a=[v?.catalog_code,v?.catalogCode,v?.code,v?.codigo,v?.cProd,v?.product_code,v?.internal_code,v?.codigo_interno].filter(identifier).map(String);
   return new Set(a).size===1?a[0]:null;
 };
 return profiles.slice(0,200).flatMap(p=>{
   const id=p?.id??p?.profile_id,version=p?.version??p?.profile_version,model=modelOf(p?.model??p?.modelo);
   if(!identifier(id)||!identifier(version)||!model)return [];
   const products=Array.isArray(p.products)?p.products:p.products&&typeof p.products==="object"?Object.values(p.products):[];
   const base={id,version,model,profileFields:projectTaxFields(p)};
   if(model==="NFSE")return [{...base,catalogCode:null,serviceFields:projectTaxFields(p.service)}];
   return (products.length?products:[p]).slice(0,300).flatMap(item=>{
     const catalogCode=codeFor(item);return catalogCode?[{...base,catalogCode,productFields:projectTaxFields(item)}]:[];
   });
 }).slice(0,1000);
}
export function catalogCoverage(raw,bootstrapProfiles,company,cnpj,environment){
 // Catalog may be a standalone collection or a documented catalog envelope.
 // A missing identity is reported, never used as an authorization to write.
 const contexts=[raw?.company,raw?.issuer,raw?.catalog?.company].filter(v=>v&&typeof v==="object");
 const explicit=contexts.some(v=>Number(v.id??v.company_id)===company&&String(v.cnpj??v.tax_id??"").replace(/\D/g,"")===cnpj);
 const mismatch=contexts.some(v=>{const id=v.id??v.company_id,c=v.cnpj??v.tax_id;return id!=null&&Number(id)!==company||c!=null&&String(c).replace(/\D/g,"")!==cnpj;})||raw?.environment!=null&&Number(raw.environment)!==environment;
 if(mismatch)fail("EMITTER_ID_MISMATCH");
 const profiles=Array.isArray(raw?.profiles)?raw.profiles:Array.isArray(raw?.catalog?.profiles)?raw.catalog.profiles:null;
 const keys=rows=>new Set(rows.map(x=>JSON.stringify([x.model,x.id,x.version,x.catalogCode])));
 const rows=projectCatalogTaxData(profiles),current=keys(bootstrapProfiles),remote=keys(rows);
 return {recognized:profiles!==null,identity:explicit?"confirmed":"unverified",profileCount:profiles?.length??null,normalizedCount:rows.length,matchesBootstrap:profiles!==null&&current.size===remote.size&&[...current].every(k=>remote.has(k)),catalogFields:raw&&typeof raw==="object"?Object.keys(raw).filter(k=>/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k)&&!/token|password|senha|secret|csc|credential|certificate/i.test(k)).slice(0,25):[]};
}

// Production recovery is read-only at the provider: never recreate a draft
// merely because /create returned a timeout or an unrecognized response.
function recoverySnapshot(expected,actual){
 if(expected===null||typeof expected!=="object")return expected===actual;
 if(Array.isArray(expected))return Array.isArray(actual)&&expected.length===actual.length&&expected.every((v,i)=>recoverySnapshot(v,actual[i]));
 return !!actual&&typeof actual==="object"&&!Array.isArray(actual)&&Object.keys(expected).length===Object.keys(actual).length&&Object.entries(expected).every(([k,v])=>Object.hasOwn(actual,k)&&recoverySnapshot(v,actual[k]));
}
export function productionRecoveryCandidates(raw,row,company){
 const lists=[raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
 const start=Date.parse(row.created_at),end=Date.parse(row.updated_at);
 if(lists.length!==1||!Number.isFinite(start)||!Number.isFinite(end)||end<start)return {recognized:false,candidates:[],truncated:false};
 const possible=lists[0].slice(0,100).filter(d=>{
  const time=Date.parse(d?.created_at);
  return UUID.test(d?.id||"")&&["draft","created"].includes(d.state??d.status)&&String(d.model).toUpperCase()===row.payload.model&&String(d.series)===String(row.payload.series)&&Number(d.environment)===1&&Number(d.company_id??d.company)===company&&Number.isFinite(time)&&time>=start-14*3600000&&time<=end+14*3600000;
 });
 const ids=new Set();
 return {recognized:true,truncated:lists[0].length>=100||raw?.has_more===true||raw?.pagination?.has_more===true||raw?.paginacao?.tem_mais===true,candidates:possible.filter(d=>!ids.has(d.id)&&ids.add(d.id)).map(d=>({id:d.id,state:d.state??d.status,series:String(d.series),createdAt:d.created_at}))};
}
export function matchProductionRecovery(raw,row,remoteId,company){
 const doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!doc||!UUID.test(remoteId||"")||doc.id!==remoteId||Number(doc.company_id??doc.company)!==company||Number(doc.environment)!==1||String(doc.model).toUpperCase()!==row.payload.model||String(doc.series)!==String(row.payload.series)||!["draft","created"].includes(doc.state??doc.status)||!Number.isSafeInteger(doc.revision)||doc.revision<0)return null;
 if(!["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(doc,k)&&(doc[k]==null||doc[k]===""||doc[k]===0)))return null;
 if(doc.profile_id!=null&&String(doc.profile_id)!==String(row.profile_id)||doc.profile_version!=null&&String(doc.profile_version)!==String(row.profile_version))return null;
 if(!recoverySnapshot(...alignContacts(row.payload.commercial,doc.commercial)))return null;
 const candidates=productionRecoveryCandidates([doc],row,company);
 if(!candidates.candidates.some(x=>x.id===remoteId))return null;
 if(!Array.isArray(doc.events)||doc.events.length)return null;
 return {remote_id:remoteId,remote_revision:doc.revision,state:"draft",error_code:null};
}
// A pending event must never be transmitted via a note recovery command.
// Only a fresh live detail with an explicitly queued note is sufficient.
export function canProcessQueuedNote(raw,row,company){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 return !!d&&d.id===row.remote_id&&Number(d.company_id)===company&&Number(d.environment)===1&&String(d.model).toUpperCase()===row.payload.model&&String(d.series)===String(row.payload.series)&&String(d.profile_id)===String(row.profile_id)&&String(d.profile_version)===String(row.profile_version)&&(!row.payload.item_profiles||recoverySnapshot(row.payload.item_profiles,d.item_profiles))&&d.state==="queued"&&Number.isSafeInteger(d.revision)&&d.revision>=(row.remote_revision??0)&&Array.isArray(d.events)&&d.events.every(e=>["authorized","rejected"].includes(e?.state))&&!d.access_key&&!d.protocol&&recoverySnapshot(row.payload.commercial,d.commercial);
}

// The provider's /save changes only the commercial snapshot of an existing,
// unnumbered draft. Never rewrite a fiscal identity or a reserved document.
export function inspectEditableDraft(raw,row,company,payload=row.payload){
 const doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!doc||doc.id!==row.remote_id||Number(doc.company_id)!==company||Number(doc.environment)!==1||String(doc.model).toUpperCase()!==payload.model||String(doc.series)!==String(payload.series)||doc.state!=="draft"||!Number.isSafeInteger(doc.revision)||doc.revision<row.remote_revision)return null;
 if(!["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(doc,k)&&(doc[k]==null||doc[k]===""||doc[k]===0)))return null;
 if(!Array.isArray(doc.events)||doc.events.length)return null;
 if(doc.profile_id!=null&&String(doc.profile_id)!==String(row.profile_id)||doc.profile_version!=null&&String(doc.profile_version)!==String(row.profile_version))return null;
 return recoverySnapshot(...alignContacts(payload.commercial,doc.commercial))?{revision:doc.revision}:null;
}
export function buildNfseDescriptionRepair(row,input){
 const old=row?.payload?.commercial;
 if(row?.payload?.model!=="NFSE"||!["draft","validation_rejected"].includes(row.state)||old?.items?.length!==1||typeof input?.description!=="string"||typeof input?.additional_information!=="string")fail("INVALID_FIELD");
 const raw=input.description;
 if(raw.length>2000||/[<>]|\p{Extended_Pictographic}|\p{Cf}|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(raw))fail("INVALID_FIELD");
 const description=raw.normalize("NFC").replace(/\s+/gu," ").trim();
 if(!description||[...description].length>500)fail("INVALID_FIELD");
 const items=[{...old.items[0],description}];
 return {...row.payload,commercial:withAdditionalInformation({...old,items},input.additional_information,"NFSE",{aracaju:old.service_location==="2800308",items})};
}
export function draftSaveAllowed(row,payload,profileId,profileVersion,consolidateServices=false,repairDescription=false){
 let repair=false;
 if(repairDescription){
  if(consolidateServices||row?.issue_requested_at||row?.rps_number||row?.pending_save_payload)return false;
  try{repair=recoverySnapshot(buildNfseDescriptionRepair(row,{description:payload.commercial.items[0].description,additional_information:payload.commercial.additional_information??""}),payload)}catch{return false;}
  if(!repair)return false;
 }
 if(consolidateServices&&["draft","validation_rejected"].includes(row?.state)&&row.payload?.model==="NFSE"&&row.payload.commercial.items?.length>1){
  try{repair=recoverySnapshot({...row.payload.commercial,items:consolidateNfseItems(row.payload.commercial.items)},payload.commercial)}catch{return false;}
 }
 return !!row&&(row.state==="draft"||repair)&&(!consolidateServices||repair)&&!row.cancel_state&&!row.issue_requested_at&&!row.official_number&&!row.access_key&&!row.protocol&&UUID.test(row.remote_id||"")&&Number.isSafeInteger(row.remote_revision)&&row.remote_revision>=0&&row.payload.model===payload.model&&String(row.payload.series)===String(payload.series)&&String(row.profile_id)===String(profileId)&&String(row.profile_version)===String(profileVersion)&&(repair||recoverySnapshot(row.payload.commercial.items,payload.commercial.items))&&recoverySnapshot(row.payload.commercial.payment,payload.commercial.payment)&&recoverySnapshot(row.payload.commercial.payments,payload.commercial.payments)&&recoverySnapshot(row.payload.item_profiles,payload.item_profiles)&&recoverySnapshot(row.payload.commercial.service_selection,payload.commercial.service_selection)&&recoverySnapshot(row.payload.commercial.service_location,payload.commercial.service_location);
}
export async function reviseProductionDraft({provider,company,row,payload,profileId,profileVersion,body,fingerprint,transition,current}){
 const fail=code=>{throw Error(code)};
 if(!draftSaveAllowed(row,payload,profileId,profileVersion,body.consolidateServices===true,body.repairDescription===true))fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
 const remote=inspectEditableDraft(await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}}),row,company);
 if(!remote||remote.revision!==row.remote_revision)fail("FISCAL_DRAFT_EDIT_CONFLICT");
 if(body.action.endsWith("_preview"))return {payload,profileVersion,fingerprint,revision:remote.revision};
 if(body.confirm!==true||body.requestKey!==fingerprint||body.expectedVersion!==remote.revision)fail("CONFIRMATION_REQUIRED");
 if(recoverySnapshot(row.payload.commercial,payload.commercial))return current();
 const claim=await transition(row,{state:"editing",pending_save_payload:payload,error_code:null});
 // A local claim precedes the external write. A timeout never triggers a
 // second /save; reconciliation only accepts a newer, matching draft.
 try{await provider.emission({operation:"save",company,environment:1,payload:{id:row.remote_id,revision:remote.revision,commercial:payload.commercial}})}catch{}
 let detail;
 try{detail=inspectEditableDraft(await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}}),row,company,payload)}catch{}
 if(detail&&detail.revision>remote.revision)return transition(claim,{state:"draft",payload,pending_save_payload:null,remote_revision:detail.revision,error_code:null});
 return transition(claim,{state:"edit_uncertain",error_code:"FISCAL_DRAFT_EDIT_UNCERTAIN"});
}
export async function checkProductionDraftSave({provider,company,row,transition,current}){
 if(!row?.pending_save_payload||!["editing","edit_uncertain"].includes(row.state)||row.state==="editing"&&Date.now()-Date.parse(row.updated_at)<120000)return current();
 let detail;try{detail=inspectEditableDraft(await provider.emission({operation:"detail",company,environment:1,payload:{id:row.remote_id}}),row,company,row.pending_save_payload)}catch{}
 if(detail&&detail.revision>row.remote_revision)return transition(row,{state:"draft",payload:row.pending_save_payload,pending_save_payload:null,remote_revision:detail.revision,error_code:null});
 if(row.state==="editing")return transition(row,{state:"edit_uncertain",error_code:"FISCAL_DRAFT_EDIT_UNCERTAIN"});
 return current();
}
