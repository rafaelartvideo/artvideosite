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
