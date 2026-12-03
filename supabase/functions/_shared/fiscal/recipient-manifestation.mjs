// Service credential contract is intentionally separate from the session
// token. No credentials or raw provider response are returned or logged.
const fail=code=>{throw Error(code)};
const codes=new Set([210200,210210,210220,210240]);
export const manifestationActions=["manifestation_status","manifestation_preview","manifestation_send"];
export function validNfeKey(key){
 if(typeof key!=="string"||!/^\d{44}$/.test(key)||key.slice(20,22)!=="55")return false;
 const rem=[...key.slice(0,43)].reverse().reduce((s,n,i)=>s+Number(n)*(2+i%8),0)%11;
 return Number(key[43])===(rem<2?0:11-rem);
}
export function buildManifestation({cnpj,key,manifestation,justification=""}){
 if(typeof cnpj!=="string"||!/^\d{14}$/.test(cnpj)||!validNfeKey(key)||!codes.has(manifestation)||typeof justification!=="string")fail("INVALID_MANIFESTATION");
 const text=justification.trim();
 if(/[\p{Cc}\p{Cf}]/u.test(text)||manifestation===210240&&(text.length<15||text.length>255)||manifestation!==210240&&text!=="")fail("INVALID_MANIFESTATION");
 return {cnpj,chaves:[key],manifestacao:manifestation,justificativa:text};
}
export function serviceCredentials(value){
 if(typeof value!=="string"||value.length>8192)return null;
 try{
  const x=JSON.parse(value);
  if(!x||typeof x!=="object"||Array.isArray(x)||!Object.keys(x).every(k=>["dominio","senha"].includes(k))||typeof x.dominio!=="string"||!x.dominio.trim()||x.dominio.length>250||typeof x.senha!=="string"||!x.senha||x.senha.length>4096)return null;
  return {dominio:x.dominio,senha:x.senha};
 }catch{return null}
}
export async function submitManifestation(credentials,payload,fetchImpl=globalThis.fetch){
 if(!credentials?.dominio||!credentials?.senha||!Array.isArray(payload?.chaves)||payload.chaves.length!==1)fail("FISCAL_MANIFESTATION_SECRET_REQUIRED");
 const body=buildManifestation({cnpj:payload.cnpj,key:payload.chaves[0],manifestation:payload.manifestacao,justification:payload.justificativa});
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
 try{
  const response=await fetchImpl("https://www.fiscontrole.com.br/app/api/v1/listadfe/nfe/manifestar",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...body,...credentials}),signal:controller.signal,redirect:"error"});
  // The supplied contract does not specify the shape of per-key authorization
  // evidence. Do not claim fiscal authorization from HTTP status alone.
  return {state:response.ok?"submitted_unverified":"uncertain",provider_http:response.status};
 }catch{return {state:"uncertain",provider_http:0}}
 finally{clearTimeout(timer)}
}
export async function verifyRecipient(provider,document,cnpj){
 if(document.document_type!=="nfe"||!validNfeKey(document.fiscal_key)||!Number.isSafeInteger(Number(document.provider_id))||Number(document.provider_id)<=0)fail("FISCAL_MANIFESTATION_RECIPIENT_UNVERIFIED");
 const id=Number(document.provider_id),response=await provider.listDocuments({type:"nfe",cnpj,cursor:id-1,limit:1,filters:{ator:"DEST"}});
 if(response?.escopo!=="xmls_armazenados"||!Array.isArray(response?.data)||response.data.length!==1||response.paginacao?.quantidade!==1||response.paginacao?.ultimo_id!==id||response.data[0].id!==id||response.data[0].tipo!=="nfe"||response.data[0].chave!==document.fiscal_key)fail("FISCAL_MANIFESTATION_RECIPIENT_UNVERIFIED");
 return true;
}
export function mergeManifestationHistory(local=[],evidence=[]){
 const confirmed=new Map(evidence.filter(r=>r.state==="authorized").map(r=>[r.manifestation,r]));
 const merged=local.map(r=>confirmed.has(r.manifestation)?{...r,state:"authorized",protocol:confirmed.get(r.manifestation).protocol,source:"sefaz",updated_at:confirmed.get(r.manifestation).updated_at}:r);
 for(const event of evidence){
  if(event.state==="authorized"&&merged.some(r=>r.manifestation===event.manifestation&&r.state==="authorized"))continue;
  if(event.state!=="authorized"&&confirmed.has(event.manifestation))continue;
  merged.push(event);
 }
 return merged.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
}
export function canSendManifestation(history,kind){
 return codes.has(kind)&&!history.some(r=>r.manifestation===kind||r.manifestation!==210210||r.state!=="authorized");
}
export async function handleManifestation({admin,provider,binding,account,body,actorId,resolveManifestationCredentials,resolveManifestationEvidence}){
 const b=binding,scope=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
 const result=r=>{if(r.error)fail("FISCAL_WORKSPACE_PERSISTENCE_FAILED");return r.data};
 if(typeof body.documentId!=="string"||!(/^[0-9a-f-]{36}$/i.test(body.documentId)))fail("INVALID_DOCUMENT");
 const document=result(await scope(admin.from("fiscal_captured_documents").select("id,document_type,provider_id,fiscal_key,fiscal_direction")).eq("id",body.documentId).maybeSingle());
 if(!document||document.document_type!=="nfe"||!["received","both"].includes(document.fiscal_direction)||!validNfeKey(document.fiscal_key))fail("FISCAL_ACCESS_DENIED");
 const fields="id,manifestation,state,provider_http,created_at,updated_at";
 const table=()=>admin.from("fiscal_recipient_manifestations");
 const history=async()=>{const local=result(await scope(table().select(fields)).eq("fiscal_key",document.fiscal_key).order("created_at",{ascending:false}));const evidence=typeof resolveManifestationEvidence==="function"?await resolveManifestationEvidence([document.fiscal_key]):{};return mergeManifestationHistory(local,evidence[document.fiscal_key]??[]);};
 const credentials=typeof resolveManifestationCredentials==="function"?await resolveManifestationCredentials():null;
 if(body.action==="manifestation_status")return {configured:!!credentials,history:await history()};
 const payload=buildManifestation({cnpj:b.cnpj,key:document.fiscal_key,manifestation:body.reasonCode,justification:body.eventText??""});
 await verifyRecipient(provider,document,b.cnpj);
 if(body.action==="manifestation_preview"){const rows=await history();return {configured:!!credentials,recipientVerified:true,manifestation:payload.manifestacao,fiscalKey:document.fiscal_key,history:rows,canSend:canSendManifestation(rows,payload.manifestacao)};}
 if(body.confirm!==true||body.attest!==true)fail("CONFIRMATION_REQUIRED");
 if(!credentials)fail("FISCAL_MANIFESTATION_SECRET_REQUIRED");
 const rows=await history();
 if(!canSendManifestation(rows,payload.manifestacao))fail("FISCAL_MANIFESTATION_REVIEW_REQUIRED");
 // Unique key and final-event constraint protect against races. Never retry
 // a potentially transmitted request automatically.
 const inserted=await table().insert({binding_id:b.id,organization_id:b.organization_id,account_id:b.account_id,cnpj:b.cnpj,document_id:document.id,fiscal_key:document.fiscal_key,manifestation:payload.manifestacao,justification:payload.justificativa,state:"sending",session_revision:account.session_revision,created_by:actorId}).select(fields).single();
 if(inserted.error?.code==="23505")fail("FISCAL_MANIFESTATION_REVIEW_REQUIRED");
 const row=result(inserted);
 const patch=await submitManifestation(credentials,payload);
 const saved=result(await scope(table().update({...patch,updated_at:new Date().toISOString()})).eq("id",row.id).eq("state","sending").select(fields).maybeSingle());
 if(!saved)fail("FISCAL_MANIFESTATION_REVIEW_REQUIRED");
 return saved;
}
