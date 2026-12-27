// Independent, read-only App 1.4.4 protocol. Never mix its cursor with v2 IDs.
const fail=code=>{throw Error(code)};
const MAX_RESPONSE=16*1024*1024,MAX_XML=10*1024*1024,MAX_TOTAL=16*1024*1024;
const TYPES={nfe:"NFE",nfce:"NFCE",cte:"CTE",nfse:"NFSE",eventonfe:"EVENTONFE",eventocte:"EVENTOCTE"};
export function batchRequest(type,cnpj,cursor){
 if(!Object.hasOwn(TYPES,type)||typeof cnpj!=="string"||!/^\d{14}$/.test(cnpj)||!Number.isSafeInteger(cursor)||cursor<0)fail("INVALID_FILTER");
 return {dfe:TYPES[type],ultima:{[cnpj]:cursor},protocolo:"2"};
}
async function boundedBytes(stream,limit){
 if(!stream)fail("FISCAL_BATCH_RESPONSE_INVALID");
 const reader=stream.getReader(),chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)fail("FISCAL_BATCH_TOO_LARGE");chunks.push(value)}}catch(e){await reader.cancel().catch(()=>{});throw e}finally{reader.releaseLock()}
 const out=new Uint8Array(size);let offset=0;for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.byteLength}return out;
}
export async function projectBatch(raw,cnpj,cursor){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))fail("FISCAL_BATCH_RESPONSE_INVALID");
 if(!Object.hasOwn(raw,cnpj))fail("FISCAL_BATCH_SCOPE_UNVERIFIED");
 // Never expose data from other companies returned by this contract.
 const row=raw[cnpj];
 if(!row||!Array.isArray(row.dfes)||row.dfes.length>100||!Number.isSafeInteger(row.codigo)||row.codigo<cursor||row.dfes.length&&row.codigo<=cursor||!row.dfes.length&&row.codigo!==cursor||row.error||row.erro)fail("FISCAL_BATCH_RESPONSE_INVALID");
 const files=[],keys=new Set();let total=0;
 for(const file of row.dfes){
  if(typeof file?.chave!=="string"||!/^[A-Za-z0-9_-]{1,200}$/.test(file.chave)||keys.has(file.chave)||typeof file.data!=="string"||file.data.length>MAX_RESPONSE||!/^[A-Za-z0-9+/]+={0,2}$/.test(file.data)||file.data.length%4!==0)fail("FISCAL_BATCH_RESPONSE_INVALID");
  keys.add(file.chave);
  let xml;try{
   const compressed=Uint8Array.from(atob(file.data),c=>c.charCodeAt(0));
   if(compressed[0]!==31||compressed[1]!==139)fail("FISCAL_BATCH_RESPONSE_INVALID");
   xml=await boundedBytes(new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip")),Math.min(MAX_XML,MAX_TOTAL-total));
  }catch(e){if(e?.message==="FISCAL_BATCH_TOO_LARGE")throw e;fail("FISCAL_BATCH_RESPONSE_INVALID")}
  total+=xml.byteLength;
  const prefix=new TextDecoder().decode(xml.slice(0,4096)).trimStart();
  if(!xml.length||!prefix.startsWith("<")||/^<(?:!doctype|html|head|body|script)\b/i.test(prefix)||/<!DOCTYPE|<!ENTITY/i.test(prefix))fail("FISCAL_BATCH_RESPONSE_INVALID");
  const sha256=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",xml)),b=>b.toString(16).padStart(2,"0")).join("");
  // Keep gzip bytes, including exact original XML. Hash is local integrity,
  // not evidence of provider signature or current authorization.
  files.push({identifier:file.chave,contentBase64Gzip:file.data,xmlBytes:xml.byteLength,sha256});
 }
 return {protocol:"2",scope:"stored_xmls",cursor,nextCursor:row.codigo,files,requiresPersistBeforeAdvance:true};
}
export async function downloadFiscalBatch({token,type,cnpj,cursor,fetchImpl=globalThis.fetch}){
 if(typeof token!=="string"||!token||/\s/.test(token))fail("FISCAL_SECRET_UNAVAILABLE");
 const payload=batchRequest(type,cnpj,cursor),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetchImpl("https://www.fiscontrole.com.br/app/api/v1/downloader",{method:"POST",headers:{"Content-Type":"application/json",Authorization:token},body:JSON.stringify(payload),redirect:"error",signal:controller.signal});
  if(response.headers.get("X-Fiscontrole-Sync-Skipped"))fail("FISCAL_BATCH_PERMISSION_SKIPPED");
  if(!response.ok)fail("FISCAL_BATCH_PROVIDER_UNAVAILABLE");
  const bytes=await boundedBytes(response.body,MAX_RESPONSE);
  let raw;try{raw=JSON.parse(new TextDecoder().decode(bytes))}catch{fail("FISCAL_BATCH_RESPONSE_INVALID")}
  return await projectBatch(raw,cnpj,cursor);
 }catch(e){if(/^FISCAL_BATCH_[A-Z_]+$/.test(e?.message||""))throw e;fail("FISCAL_BATCH_PROVIDER_UNAVAILABLE")}finally{clearTimeout(timer)}
}
