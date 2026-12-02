// Documented Fiscontrole /event contract; only NF-e homologation. Fail
// closed on unknown response envelopes and never repeat an ambiguous write.
import {readStoredEmission,verifiedFiscalFile} from "./fiscal-api-contract.mjs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KINDS=["cancel","correct"];
const states=["prepared","queued","pending","processing","awaiting_confirmation","authorized","rejected"];
const fail=code=>{throw Error(code)};
const sequence=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0&&v<10000?v:typeof v==="string"&&/^[1-9]\d{0,3}$/.test(v)?Number(v):null;
const protocol=v=>typeof v==="string"&&/^\d{10,30}$/.test(v)?v:null;
const official=v=>(typeof v==="string"||typeof v==="number")&&/^\d{1,8}$/.test(String(v))?String(v):null;
const result=r=>{if(r.error)fail("FISCAL_EVENT_PERSISTENCE_FAILED");return r.data};
export function eventPayload(id,kind,text,attest,confirm){
 if(typeof id!=="string"||!UUID.test(id)||!KINDS.includes(kind)||attest!==true||confirm!==true)fail("CONFIRMATION_REQUIRED");
 if(typeof text!=="string"||/[\p{Cc}\p{Cf}]/u.test(text))fail("FISCAL_EVENT_TEXT_INVALID");
 const trimmed=text.trim();
 if(trimmed.length<15||trimmed.length>(kind==="cancel"?255:1000))fail("FISCAL_EVENT_TEXT_INVALID");
 return {id,kind,event:{text:trimmed,...(kind==="cancel"?{operation_not_completed:true}:{fiscal_review_confirmed:true})}};
}
export function projectEventDetail(raw,operation,companyId,environment=2){
 // Current provider detail identifies the note with these documented fields.
 if(raw?.id!==operation.remote_id||Number(raw?.company_id)!==companyId||Number(raw?.environment)!==environment||String(raw?.model)!=="55")fail("FISCAL_EVENT_CONTEXT_UNVERIFIED");
 if(environment===1&&(raw.access_key!==operation.access_key||String(raw.series)!==String(operation.payload?.series)||raw.protocol!==operation.protocol))fail("FISCAL_EVENT_CONTEXT_UNVERIFIED");
 const available=Array.isArray(raw.available_events)?raw.available_events.flatMap(e=>{
   if(typeof e==="string"&&KINDS.includes(e))return [e];
   if(e&&KINDS.includes(e.kind)&&[e.available,e.allowed,e.enabled].includes(true)&&![e.available,e.allowed,e.enabled].includes(false))return [e.kind];
   return [];
 }):[];
 if(raw.state==="authorized"&&operation.protocol&&raw.protocol!==operation.protocol)fail("FISCAL_EVENT_CONTEXT_UNVERIFIED");
 const events=Array.isArray(raw.events)?raw.events.map(e=>{
   const seq=sequence(e?.sequence),kind=e?.kind,state=e?.state;
   if(!seq||!KINDS.includes(kind)||!states.includes(state))return null;
   return {sequence:seq,kind,state,officialCode:official(e.official_code??e.code),protocol:protocol(e.protocol),key:typeof e.idempotency_key==="string"&&UUID.test(e.idempotency_key)?e.idempotency_key:null};
 }):null;
 return {documentState:["authorized","cancelled","canceled","rejected"].includes(raw.state)?raw.state:null,available:[...new Set(available)],events:events?.filter(Boolean)??[],eventsRecognized:events!==null&&events.every(Boolean)};
}
export function classifyEvent(detail,row){
 const matches=detail.events.filter(e=>e.kind===row.kind&&(row.remote_sequence?e.sequence===row.remote_sequence:e.key===row.idempotency_key));
 if(matches.length!==1)return null;
 const e=matches[0];
 if(e.state==="authorized"&&e.protocol&&e.officialCode)return {state:"authorized",remote_sequence:e.sequence,protocol:e.protocol,official_code:e.officialCode};
 if(e.state==="rejected"&&e.officialCode)return {state:"rejected",remote_sequence:e.sequence,protocol:null,official_code:e.officialCode};
 if(["queued","pending","prepared"].includes(e.state))return {state:"queued",remote_sequence:e.sequence};
 return null;
}
export async function handleNfeEvent({admin,provider,scope,operation,companyId,body,actorId,environment=2,eventPermitted=()=>true}){
 if(![1,2].includes(environment)||operation.model!=="55"||operation.environment!==environment||!(operation.state==="authorized"||environment===1&&operation.state==="cancelled"&&["nfe_event_status","nfe_event_check","nfe_event_download"].includes(body.action))||!operation.protocol||!UUID.test(operation.remote_id||""))fail("DOCUMENT_NOT_AUTHORIZED");
 const fields="id,kind,event_text,state,remote_sequence,official_code,protocol,created_at,updated_at";
 const table=()=>admin.from(environment===1?"fiscal_goods_production_events":"fiscal_homologation_events");
 const scoped=q=>q.eq("organization_id",scope.organization_id).eq("binding_id",scope.binding_id).eq("operation_id",operation.id).eq("environment",environment);
 const call=(operationName,payload,extra={})=>provider.emission({operation:operationName,company:companyId,environment,payload,...extra});
 const detail=async()=>{const raw=await call("detail",{id:operation.remote_id});return projectEventDetail(raw?.document??raw?.note??raw?.data??raw,operation,companyId,environment);};
 const list=async()=>result(await scoped(table().select(fields)).order("created_at",{ascending:false}).limit(50));
 const now=()=>new Date().toISOString();
 const finish=async(row,expected,patch)=>{
   const updated=result(await scoped(table().update({...patch,updated_at:now(),updated_by:actorId})).eq("id",row.id).eq("state",expected).select(fields).maybeSingle());
   if(!updated)fail("FISCAL_EVENT_STATE_CONFLICT");
   return updated;
 };
 if(body.action==="nfe_event_status"){
   const d=await detail();
   if(environment===1&&d.eventsRecognized){
     const pending=result(await scoped(table().select(fields+",idempotency_key")).in("state",["sending","queued","uncertain","processing","awaiting_confirmation"]).limit(50));
     for(const row of pending){
       if(["sending","processing"].includes(row.state)&&Date.now()-Date.parse(row.updated_at)<120000)continue;
       const patch=classifyEvent(d,row);
       if(!patch||patch.state==="queued"&&(!["sending","uncertain"].includes(row.state)))continue;
       const updated=await scoped(table().update({...patch,updated_at:now(),updated_by:actorId})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).select("id").maybeSingle();
       if(updated.error)fail("FISCAL_EVENT_PERSISTENCE_FAILED");
     }
   }
   return {documentState:d.documentState,available:d.documentState==="authorized"&&d.eventsRecognized?d.available.filter(eventPermitted):[],eventsRecognized:d.eventsRecognized,remoteEvents:d.events.map(({key,...e})=>e),localEvents:await list()};
 }
 if(body.action==="nfe_event_prepare"){
   if(!eventPermitted(body.kind))fail("FISCAL_ACCESS_DENIED");
   const payload=eventPayload(operation.remote_id,body.kind,body.eventText,body.attest,body.confirm);
   const d=await detail();
   if(!d.eventsRecognized||d.documentState!=="authorized"||!d.available.includes(payload.kind))fail("FISCAL_EVENT_NOT_AVAILABLE");
   const open=result(await scoped(table().select("id")).not("state","in","(authorized,rejected,discarded)").maybeSingle());
   if(open)fail("FISCAL_EVENT_ALREADY_OPEN");
   const inserted=await table().insert({organization_id:scope.organization_id,binding_id:scope.binding_id,operation_id:operation.id,environment,kind:payload.kind,event_text:payload.event.text,created_by:actorId,updated_by:actorId}).select(fields).single();
   if(inserted.error?.code==="23505")fail("FISCAL_EVENT_ALREADY_OPEN");
   return result(inserted);
 }
 if(typeof body.eventId!=="string"||!UUID.test(body.eventId))fail("INVALID_EVENT_ID");
 const row=result(await scoped(table().select("*")).eq("id",body.eventId).maybeSingle());
 if(!row)fail("FISCAL_EVENT_NOT_FOUND");
 if(["nfe_event_send","nfe_event_process","nfe_event_discard"].includes(body.action)&&!eventPermitted(row.kind))fail("FISCAL_ACCESS_DENIED");
 if(body.action==="nfe_event_download"){
   if(row.state!=="authorized"||!row.remote_sequence||!row.protocol||!row.official_code)fail("FISCAL_EVENT_NOT_AVAILABLE");
   const d=await detail(),matched=classifyEvent(d,row);
   if(!d.eventsRecognized||matched?.state!=="authorized"||matched.protocol!==row.protocol||matched.official_code!==row.official_code)fail("FISCAL_EVENT_CONTEXT_UNVERIFIED");
   const file=await readStoredEmission(provider,{company:companyId,environment,id:operation.remote_id,kind:"event",sequence:row.remote_sequence});
   return verifiedFiscalFile(file,"event","nfe-"+row.kind+"-"+operation.remote_id+"-"+row.remote_sequence+".xml");
 }
 if(body.action==="nfe_event_discard"){
   if(body.confirm!==true||row.state!=="prepared")fail("FISCAL_EVENT_STATE_CONFLICT");
   return finish(row,"prepared",{state:"discarded"});
 }
 if(body.action==="nfe_event_check"){
   if(["prepared","discarded"].includes(row.state))fail("FISCAL_EVENT_STATE_CONFLICT");
   if(["authorized","rejected"].includes(row.state))return result(await scoped(table().select(fields)).eq("id",row.id).single());
   const d=await detail(),patch=classifyEvent(d,row);
   if(!patch||!d.eventsRecognized)fail("FISCAL_EVENT_RESULT_UNCERTAIN");
   // Don't convert a processing/awaiting event back to queued simply because
   // the provider still reports it as pending.
   if(patch.state==="queued"&&!["sending","uncertain","queued"].includes(row.state))fail("FISCAL_EVENT_RESULT_UNCERTAIN");
   return finish(row,row.state,patch);
 }
 if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
 if(body.action==="nfe_event_send"){
   if(row.state!=="prepared")fail("FISCAL_EVENT_STATE_CONFLICT");
   const d=await detail();
   if(!d.eventsRecognized||d.documentState!=="authorized"||!d.available.includes(row.kind))fail("FISCAL_EVENT_NOT_AVAILABLE");
   await finish(row,"prepared",{state:"sending"});
   try{
     const payload=eventPayload(operation.remote_id,row.kind,row.event_text,true,true);
     const remote=await call("event",payload,{confirm:true,key:row.idempotency_key});
     const e=remote?.event??remote;
     const seq=e?.kind===row.kind?sequence(e.sequence):null;
     if(!seq)return finish(row,"sending",{state:"uncertain"});
     return finish(row,"sending",{state:"queued",remote_sequence:seq});
   }catch(error){
     await finish(row,"sending",{state:"uncertain"}).catch(()=>{});
     throw error;
   }
 }
 if(body.action==="nfe_event_process"){
   if(row.state!=="queued"||!row.remote_sequence)fail("FISCAL_EVENT_STATE_CONFLICT");
   const d=await detail();
   const pending=d.events.filter(e=>!["authorized","rejected"].includes(e.state));
   if(!d.eventsRecognized||d.documentState!=="authorized"||pending.length!==1||pending[0].kind!==row.kind||pending[0].sequence!==row.remote_sequence||!["queued","pending","prepared"].includes(pending[0].state))fail("FISCAL_EVENT_QUEUE_UNVERIFIED");
   await finish(row,"queued",{state:"processing"});
   try{
     await call("process_pending",{id:operation.remote_id},{confirm:true});
     return finish(row,"processing",{state:"awaiting_confirmation"});
   }catch(error){
     await finish(row,"processing",{state:"awaiting_confirmation"}).catch(()=>{});
     throw error;
   }
 }
 fail("INVALID_ACTION");
}
