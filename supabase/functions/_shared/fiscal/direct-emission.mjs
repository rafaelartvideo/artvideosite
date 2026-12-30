// Ciclo de emissão da NFC-e (65) e do CT-e (57). Cada documento tem registro
// próprio; a chave de idempotência é gravada antes de transmitir e um resultado
// incerto nunca é repetido com outra chave.
import {summarizeEmissionBootstrap} from "./emission-diagnostics.mjs";
import {normalizeNfeProfiles} from "./nfe-admin-service.mjs";
import {verifiedFiscalFile,readStoredEmission} from "./fiscal-api-contract.mjs";
import {fiscalEventPermission} from "./granular-permissions.mjs";
import {buildCancelEvent,buildCteCommercial,buildCteCorrection,buildNfceCommercial} from "./direct-payloads.mjs";
import {assertSource,listSources,loadSource,sourceAccess} from "./direct-sources.mjs";
import {buildCtePreparation,buildNfcePreparation,cteFormDefinition,cteSavedFields,directForm,nfceFormDefinition,providerVersion} from "./direct-forms.mjs";

export const directActions=["direct_readiness","direct_preparation","direct_prepare","nfce_csc_save","direct_list","direct_sources","direct_source","direct_preview","direct_create","direct_save","direct_validate","direct_issue","direct_process","direct_check","direct_reconcile","direct_download","direct_discard","direct_event_send","direct_event_process"];
export const directSettingsActions=["direct_preparation","direct_prepare","nfce_csc_save"];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLE="fiscal_direct_documents";
const fail=code=>{throw Error(code)};
const rows=r=>{if(r.error)fail("FISCAL_DIRECT_PERSISTENCE_UNAVAILABLE");return r.data};
const ident=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)||Number.isSafeInteger(v)&&v>0;
const unwrap=raw=>raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
const unassigned=v=>v===null||v===undefined||v===""||v===0;
const EDITABLE=["draft","validated","validation_rejected","validation_unknown","create_rejected"];
const DISCARDABLE=["draft","validated","validation_rejected","validation_unknown","create_rejected","create_uncertain"];

export function directIssuePermission(model){return model==="65"?"fiscal.issue.product":"fiscal.issue.service";}

// Só o que a tela precisa: nada de chaves de idempotência nem escopo interno.
export function presentDirect(row){
 return {id:row.id,model:row.model,environment:row.environment,state:row.state,series:row.series,commercial:row.commercial,totalCents:Number(row.total_cents),
  profileId:row.profile_id,profileVersion:row.profile_version,number:row.official_number??null,accessKey:row.access_key??null,protocol:row.protocol??null,
  errorCode:row.error_code??null,message:row.provider_message??null,event:row.event_kind?{kind:row.event_kind,state:row.event_state}:null,
  authorizedAt:row.authorized_at??null,createdAt:row.created_at,updatedAt:row.updated_at,sourceType:row.source_type??null,sourceId:row.source_id??null};
}

// Lê a situação oficial. Autorizada exige protocolo e chave de 44 dígitos.
export function projectDirectDetail(raw,row,company){
 const d=unwrap(raw);
 if(!d||typeof d!=="object"||d.id!==undefined&&d.id!==row.remote_id)return null;
 if(d.company_id!==undefined&&Number(d.company_id)!==company||d.environment!==undefined&&Number(d.environment)!==row.environment||d.model!==undefined&&String(d.model)!==row.model)return null;
 const state=String(d.state??""),key=String(d.access_key??d.key??"").replace(/^(?:NFe|CTe)/,""),protocol=String(d.protocol??"");
 const number=unassigned(d.number)?null:String(d.number);
 const proven=/^\d{44}$/.test(key)&&/^\d{10,30}$/.test(protocol)&&!!number;
 const message=typeof d.answer?.message==="string"?d.answer.message:typeof d.answer==="string"?d.answer:null;
 return {state,revision:Number.isSafeInteger(d.revision)?d.revision:null,number,accessKey:proven?key:null,protocol:proven?protocol:null,proven,
  events:Array.isArray(d.events)?d.events:[],message:message?message.replace(/[\p{Cc}\p{Cf}]/gu," ").slice(0,300):null,
  unnumbered:["protocol","access_key","key"].every(k=>unassigned(d[k]))&&(state!=="draft"||unassigned(d.number))};
}

// Traduz a situação remota sem nunca rebaixar uma autorização confirmada.
export function nextDirectState(row,detail){
 if(row.state==="cancelled")return null;
 const patch={};
 if(detail.state==="authorized"){
  if(!detail.proven)return null;
  if(row.access_key&&row.access_key!==detail.accessKey)return null;
  Object.assign(patch,{state:"authorized",official_number:detail.number,access_key:detail.accessKey,protocol:detail.protocol,error_code:null,provider_message:null});
 }else if(detail.state==="cancelled"){
  if(!row.access_key&&!detail.proven)return null;
  Object.assign(patch,{state:"cancelled",official_number:row.official_number??detail.number,access_key:row.access_key??detail.accessKey,protocol:row.protocol??detail.protocol,error_code:null});
 }else if(row.state==="authorized")return null;
 else if(detail.state==="rejected")Object.assign(patch,{state:"rejected",provider_message:detail.message});
 else if(row.issue_requested_at){
  const map={queued:"queued",processing:"processing",pending:"processing",sending:"processing",uncertain:"issue_uncertain"};
  if(map[detail.state])patch.state=map[detail.state];
 }else if(detail.state==="validated"&&["validating","validation_unknown","draft"].includes(row.state)&&detail.revision===row.remote_revision)Object.assign(patch,{state:"validated",error_code:null});
 return Object.keys(patch).length?patch:null;
}

function eventOutcome(row,detail){
 if(!row.event_kind||!["sending","queued","uncertain"].includes(row.event_state))return null;
 const matches=detail.events.filter(e=>e?.kind===row.event_kind);
 const event=matches.find(e=>e.idempotency_key===row.event_key)??matches.sort((a,b)=>Number(b.sequence??0)-Number(a.sequence??0))[0];
 if(!event||!["authorized","rejected"].includes(event.state))return null;
 // Um evento anterior autorizado não confirma o pedido novo.
 if(event.idempotency_key===undefined&&row.event_kind==="correct"&&matches.filter(e=>e.state==="authorized").length<=Number(row.event_payload?.previousAuthorized??0)&&event.state==="authorized")return null;
 return {event_state:event.state,...(event.state==="authorized"&&row.event_kind==="cancel"?{state:"cancelled"}:{})};
}

export async function handleDirectEmission({admin,acting,binding:b,account,body,actorId,permitted,allowWrites,session,partner,resolveLinks,now=()=>new Date()}){
 const action=body.action,model=String(body.model??""),environment=body.environment;
 const issuer=rows(await admin.from("fiscal_homologation_issuers").select("external_company_id,session_revision").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
 const company=Number(issuer?.external_company_id);
 if(!issuer||issuer.session_revision!==account.session_revision||!Number.isSafeInteger(company)||company<1)fail("EMITTER_BINDING_REQUIRED");
 const scope={organization_id:b.organization_id,binding_id:b.id,account_id:b.account_id,cnpj:b.cnpj};
 const scoped=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
 const table=()=>admin.from(TABLE);
 const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(now());

 let row=null;
 if(body.documentId!==undefined){
  if(!UUID.test(body.documentId))fail("OPERATION_NOT_AVAILABLE");
  row=rows(await scoped(table().select("*")).eq("id",body.documentId).maybeSingle());
  if(!row||row.external_company_id!==company||row.session_revision!==account.session_revision)fail("OPERATION_NOT_AVAILABLE");
 }
 const docModel=row?.model??model,env=row?.environment??environment;
 if(!["65","57"].includes(docModel))fail("INVALID_MODEL");
 if(![1,2].includes(env))fail("INVALID_FIELD");
 const writes=!["direct_readiness","direct_preparation","direct_list","direct_sources","direct_source","direct_preview","direct_check","direct_download"].includes(action);
 if(writes&&env===2&&!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
 const provider=flags=>session(flags);
 const call=async(operation,payload={},options={},flags)=>(await provider(flags)).emission({operation,company,environment:env,payload,...options});
 const verifyInventory=async()=>{
  const inventory=await (await provider()).listCompanies();
  if(!Array.isArray(inventory?.empresas)||inventory.empresas.filter(c=>String(c?.cnpj??"").replace(/\D/g,"")===b.cnpj).length!==1)fail("CNPJ_NOT_AUTHORIZED_BY_PROVIDER");
 };

 // Prontidão: o que o provedor libera agora para esta empresa e ambiente.
 async function readiness(){
  if(docModel==="65"){
   const raw=await call("bootstrap");
   const diag=summarizeEmissionBootstrap(raw,b.cnpj,company);
   if(diag.identity==="mismatch")fail("EMITTER_ID_MISMATCH");
   const diagnosis=diag.models?.["65"]??diag.models?.nfce??null;
   const series=(diagnosis?.series??[]).map(s=>String(s?.series??"")).filter(s=>/^\d{1,3}$/.test(s));
   const profiles=normalizeNfeProfiles(raw?.catalog?.profiles,"65").map(p=>({id:p.id,version:p.version,catalogCode:p.catalogCode,label:p.label||p.description||p.catalogCode}));
   const ready=diagnosis?.available===true&&diagnosis?.status==="ready"&&profiles.length>0&&series.length===1;
   const issues=(Array.isArray(diagnosis?.issues)?diagnosis.issues:[]).map(i=>typeof i==="string"?i:i?.message??i?.label).filter(v=>typeof v==="string").slice(0,20);
   return {ready,issues,series,profiles,treatments:[],correctionFields:[]};
  }
  const raw=await call("cte_start");
  const profile=raw?.profile&&ident(raw.profile.id)&&ident(raw.profile.version)?raw.profile:null;
  const treatments=(Array.isArray(profile?.treatments)?profile.treatments:[]).filter(t=>ident(t?.id)).map(t=>({id:String(t.id),label:String(t.label??t.id).slice(0,80),appliesTo:t.applies_to??"any",cst:t.cst??null,rate:t.rate??null}));
  const issues=(Array.isArray(raw?.issues)?raw.issues:[]).map(i=>typeof i==="string"?i:i?.message??i?.label).filter(v=>typeof v==="string").slice(0,20);
  const ready=raw?.ready===true&&!!profile&&treatments.length>0&&/^\d{1,3}$/.test(String(profile.series));
  return {ready,issues,series:profile?[String(profile.series)]:[],profiles:profile?[{id:profile.id,version:profile.version,catalogCode:null,label:"Preparação do CT-e"}]:[],treatments,
   correctionFields:(Array.isArray(raw?.correction_fields)?raw.correction_fields:[]).slice(0,100)};
 }
 if(action==="direct_readiness"){await verifyInventory();return readiness();}

 // Preparação fiscal.
 async function preparationSource(){
  if(docModel==="65"){
   const client=await partner();
   if(!client)fail("FISCAL_PARTNER_CREDENTIAL_REQUIRED");
   const [options,current]=await Promise.all([call("nfe_preparation_options"),client.emission({operation:"partner_profile_options",company,environment:env,payload:{model:"65"}})]);
   return {definition:nfceFormDefinition(options),version:providerVersion(current),saved:current?.fields??{}};
  }
  const current=await call("cte_preparation_options");
  return {definition:cteFormDefinition(),version:providerVersion(current),saved:cteSavedFields(current)};
 }
 if(action==="direct_preparation"){
  const source=await preparationSource();
  return {form:directForm(docModel,{...source,today:today()})};
 }
 if(action==="direct_prepare"){
  await verifyInventory();
  const source=await preparationSource();
  if(!source.definition||source.version===null)fail("FISCAL_DIRECT_PREPARATION_UNAVAILABLE");
  const build=docModel==="65"?buildNfcePreparation:buildCtePreparation;
  const payload=build({definition:source.definition,answers:body.fields,expectedVersion:body.expectedVersion,version:source.version,confirm:body.confirm,today:today()});
  try{
   if(docModel==="65")await (await partner({write:true})).emission({operation:"partner_profile_save",company,environment:env,payload,confirm:true});
   else await call("cte_prepare",payload,{confirm:true},{write:true});
  }catch(error){
   if(error?.name!=="FiscalProviderError"||error.uncertain)fail("FISCAL_DIRECT_PREPARATION_UNCERTAIN");
   throw error;
  }
  const after=await preparationSource();
  if(!(after.version>source.version))fail("FISCAL_DIRECT_PREPARATION_UNCERTAIN");
  return {saved:true,form:directForm(docModel,{...after,today:today()})};
 }
 if(action==="nfce_csc_save"){
  if(docModel!=="65")fail("INVALID_MODEL");
  const csc=typeof body.csc==="string"?body.csc.trim():"",cscId=String(body.cscId??"").trim();
  if(body.confirm!==true||!/^\d{1,6}$/.test(cscId)||!/^[A-Za-z0-9-]{8,64}$/.test(csc))fail("FISCAL_CSC_INVALID");
  await verifyInventory();
  // O CSC segue direto ao provedor: não é gravado, devolvido nem registrado aqui.
  try{await call("company_csc",{csc_id:cscId,csc},{confirm:true},{write:true});}
  catch(error){fail(error?.status===402?"FISCAL_PROVIDER_BILLING_REQUIRED":error?.status===422?"FISCAL_CSC_INVALID":"FISCAL_CSC_NOT_CONFIRMED");}
  return {saved:true,environment:env,cscId};
 }

 if(action==="direct_list"){
  const page=Number.isSafeInteger(body.page)&&body.page>0&&body.page<=1000?body.page:1;
  const list=rows(await scoped(table().select("*")).eq("model",docModel).eq("environment",env).eq("external_company_id",company).neq("state","discarded").order("created_at",{ascending:false}).range((page-1)*20,page*20));
  return {rows:list.slice(0,20).map(presentDirect),hasMore:list.length>20,page};
 }

 if(action==="direct_sources"||action==="direct_source"){
  if(docModel!=="65")fail("INVALID_MODEL");
  const type=sourceAccess(body.sourceKind,permitted);
  if(action==="direct_sources")return listSources({acting,organizationId:b.organization_id,type,search:body.search});
  return loadSource({acting,admin,organizationId:b.organization_id,type,id:body.sourceId,resolveLinks,environment:env});
 }
 const prepared=()=>docModel==="65"?buildNfceCommercial(body.commercial):buildCteCommercial(body.commercial);
 async function checkedSelection(commercial){
  const data=await readiness();
  if(!data.ready)fail("MODEL_NOT_READY");
  const profile=data.profiles.find(p=>String(p.id)===String(body.profileId??row?.profile_id)&&String(p.version)===String(body.profileVersion??row?.profile_version));
  if(!profile)fail("PROFILE_OR_SERIES_UNVERIFIED");
  if(docModel==="65"&&commercial.items.some(item=>!data.profiles.some(p=>p.catalogCode===item.catalog_code&&String(p.id)===String(profile.id))))fail("PROFILE_OR_SERIES_UNVERIFIED");
  if(docModel==="57"&&!data.treatments.some(t=>t.id===commercial.treatment))fail("FISCAL_DIRECT_TREATMENT_REQUIRED");
  return {data,profile,series:data.series[0]};
 }
 // A venda de origem é conferida de novo a cada gravação e antes de transmitir.
 async function checkedSale(totalCents){
  const type=row?row.source_type:body.sourceKind,id=row?row.source_id:body.sourceId;
  if(!type&&!id)return {type:null,id:null};
  if(docModel!=="65")fail("FISCAL_SALE_REVIEW_REQUIRED");
  sourceAccess(type,permitted);
  return {type,id:await assertSource({acting,admin,organizationId:b.organization_id,type,id,totalCents})};
 }
 const fingerprint=async parts=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(parts)))),x=>x.toString(16).padStart(2,"0")).join("");

 // Mudança de estado só a partir do registro lido (controle de concorrência).
 async function move(current,patch){
  const done=rows(await table().update({...patch,updated_at:now().toISOString(),updated_by:actorId}).eq("id",current.id).eq("state",current.state).eq("updated_at",current.updated_at).select("*").maybeSingle());
  if(!done)fail("OPERATION_CONFLICT");
  return done;
 }
 const detailOperation=docModel==="57"?"cte_detail":"detail";
 async function detailOf(current){return projectDirectDetail(await call(detailOperation,{id:current.remote_id}),current,company);}
 async function sync(current){
  if(!current.remote_id)return current;
  const detail=await detailOf(current);
  if(!detail)fail("FISCAL_DIRECT_DOCUMENT_UNVERIFIED");
  const patch={...nextDirectState(current,detail),...eventOutcome(current,detail)};
  if(patch.state==="authorized"&&!current.authorized_at)patch.authorized_at=now().toISOString();
  return Object.keys(patch).length?move(current,patch):current;
 }
 const providerFailure=error=>error?.name==="FiscalProviderError"&&!error.uncertain;
 const messageOf=error=>typeof error?.validationMessage==="string"?error.validationMessage.slice(0,300):null;

 async function createRemote(claim){
  try{
   const d=unwrap(await call("create",{model:docModel,series:claim.series,commercial:claim.commercial},{},{write:true}));
   if(!d||!UUID.test(d.id??""))return move(claim,{state:"create_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"});
   return move(claim,{state:"draft",remote_id:d.id,remote_revision:Number.isSafeInteger(d.revision)?d.revision:null,error_code:null,provider_message:null});
  }catch(error){
   if(error?.message==="OPERATION_CONFLICT")throw error;
   return move(claim,providerFailure(error)&&error.status===422?{state:"create_rejected",error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:messageOf(error)}:{state:"create_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"});
  }
 }

 if(action==="direct_preview"||action==="direct_create"){
  // Identificador da tela: separa um clique repetido de uma venda igual feita depois.
  if(!UUID.test(body.draftId??""))fail("INVALID_FIELD");
  const {commercial,totalCents}=prepared();
  await verifyInventory();
  const selection=await checkedSelection(commercial);
  const source=await checkedSale(totalCents);
  const requestKey=await fingerprint([body.draftId,docModel,env,commercial,selection.profile.id,selection.profile.version,selection.series,source.id]);
  if(action==="direct_preview")return {commercial,totalCents,series:selection.series,fingerprint:requestKey};
  if(body.confirm!==true||body.requestKey!==requestKey)fail("CONFIRMATION_REQUIRED");
  const insert=await table().insert({...scope,external_company_id:company,session_revision:account.session_revision,environment:env,model:docModel,source_type:source.type,source_id:source.id,series:selection.series,commercial,total_cents:totalCents,profile_id:selection.profile.id,profile_version:selection.profile.version,request_key:requestKey,state:"creating",created_by:actorId,updated_by:actorId}).select("*").single();
  if(insert.error?.code==="23505")fail("FISCAL_DRAFT_ALREADY_LINKED");
  return presentDirect(await createRemote(rows(insert)));
 }
 if(!row)fail("OPERATION_NOT_AVAILABLE");

 if(action==="direct_save"){
  if(!EDITABLE.includes(row.state)||row.issue_requested_at)fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(body.expectedUpdatedAt!==row.updated_at)fail("OPERATION_CONFLICT");
  const {commercial,totalCents}=prepared();
  await verifyInventory();
  const selection=await checkedSelection(commercial);
  await checkedSale(totalCents);
  const next={commercial,total_cents:totalCents,profile_id:selection.profile.id,profile_version:selection.profile.version};
  if(!row.remote_id){
   if(row.state!=="create_rejected")fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
   return presentDirect(await createRemote(await move(row,{...next,series:selection.series,state:"creating"})));
  }
  if(selection.series!==row.series)fail("PROFILE_OR_SERIES_UNVERIFIED");
  const before=await detailOf(row);
  if(!before||!before.unnumbered||!["draft","validated"].includes(before.state)||before.revision!==row.remote_revision)fail("FISCAL_DRAFT_EDIT_CONFLICT");
  const claim=await move(row,{state:"editing",pending_commercial:commercial,error_code:null});
  try{await call("save",{id:row.remote_id,revision:row.remote_revision,commercial},{},{write:true});}catch{/* A releitura decide. */}
  let after=null;try{after=await detailOf(claim);}catch{/* fica incerto */}
  if(after&&after.revision!==null&&after.revision>row.remote_revision)return presentDirect(await move(claim,{...next,state:"draft",pending_commercial:null,remote_revision:after.revision,provider_message:null}));
  return presentDirect(await move(claim,{state:"edit_uncertain",error_code:"FISCAL_DRAFT_EDIT_UNCERTAIN"}));
 }

 if(action==="direct_validate"){
  if(!["draft","validation_rejected","validation_unknown"].includes(row.state))fail("OPERATION_CONFLICT");
  await verifyInventory();
  await checkedSelection(row.commercial);
  const claim=await move(row,{state:"validating",error_code:null,provider_message:null});
  try{await call("validate",{id:row.remote_id,profile_id:row.profile_id,profile_version:row.profile_version},{},{write:true});}
  catch(error){
   return presentDirect(await move(claim,providerFailure(error)&&error.status===422?{state:"validation_rejected",error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:messageOf(error)}:{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"}));
  }
  const detail=await detailOf(claim).catch(()=>null);
  if(detail?.state==="validated"&&detail.unnumbered)return presentDirect(await move(claim,{state:"validated",remote_revision:detail.revision}));
  return presentDirect(await move(claim,{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"}));
 }

 if(action==="direct_issue"){
  if(!permitted(directIssuePermission(docModel)))fail("FISCAL_ACCESS_DENIED");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(!["validated","issue_uncertain"].includes(row.state))fail("OPERATION_CONFLICT");
  await verifyInventory();
  const first=row.state==="validated";
  if(first){
   await checkedSelection(row.commercial);
   await checkedSale(Number(row.total_cents));
   const detail=await detailOf(row);
   if(!detail||detail.state!=="validated"||!detail.unnumbered||detail.revision!==row.remote_revision)fail("FISCAL_DRAFT_EDIT_CONFLICT");
  }
  // A marca de transmissão e a chave ficam gravadas antes da chamada.
  const claim=await move(row,{state:"issuing",issue_requested_at:row.issue_requested_at??now().toISOString(),error_code:null});
  try{await call("issue",{id:row.remote_id},{confirm:true,key:row.issue_key},{write:true});}
  catch(error){
   if(first&&providerFailure(error)&&error.status>=400&&error.status<500&&![408,409,429].includes(error.status))return presentDirect(await move(claim,{state:"validated",issue_requested_at:null,error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:messageOf(error)}));
   return presentDirect(await move(claim,{state:"issue_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"}));
  }
  return presentDirect(await move(claim,{state:"queued"}));
 }

 if(action==="direct_process"){
  if(!permitted(directIssuePermission(docModel)))fail("FISCAL_ACCESS_DENIED");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(!["queued","processing","issue_uncertain"].includes(row.state))fail("OPERATION_CONFLICT");
  await verifyInventory();
  try{await call("process_pending",{id:row.remote_id},{confirm:true},{write:true});}catch{/* A consulta decide. */}
  return presentDirect(await sync(row));
 }

 if(action==="direct_check"){
  if(row.state==="edit_uncertain"||row.state==="editing"){
   const detail=await detailOf(row);
   if(!detail||detail.revision===null)fail("FISCAL_DIRECT_DOCUMENT_UNVERIFIED");
   const applied=detail.revision>row.remote_revision;
   return presentDirect(await move(row,{state:"draft",remote_revision:detail.revision,pending_commercial:null,error_code:null,...(applied&&row.pending_commercial?{commercial:row.pending_commercial}:{})}));
  }
  // Chamada interrompida no meio: vira resultado incerto e volta a poder ser tratada.
  const stale=Date.parse(row.updated_at)<now().getTime()-120000;
  const interrupted={creating:{state:"create_uncertain"},validating:{state:"validation_unknown"},issuing:{state:"issue_uncertain"}}[row.state];
  let current=row;
  if(stale&&(interrupted||row.event_state==="sending"))current=await move(row,{...interrupted,...(row.event_state==="sending"?{event_state:"uncertain"}:{}),error_code:"FISCAL_RESULT_UNCERTAIN"});
  return presentDirect(await sync(current));
 }

 if(action==="direct_reconcile"){
  if(docModel!=="57"||body.confirm!==true||row.state!=="issue_uncertain")fail("OPERATION_CONFLICT");
  await verifyInventory();
  // Consulta a chave já gerada; não cria nem transmite outro documento.
  try{await call("cte_reconcile",{id:row.remote_id},{confirm:true},{write:true});await call("process_pending",{id:row.remote_id},{confirm:true},{write:true});}catch{/* A consulta decide. */}
  return presentDirect(await sync(row));
 }

 if(action==="direct_download"){
  if(!["authorized","pdf","event"].includes(body.kind)||!["authorized","cancelled"].includes(row.state))fail("DOCUMENT_NOT_AUTHORIZED");
  let sequence;
  if(body.kind==="event"){
   const detail=await detailOf(row);
   const event=detail?.events.filter(e=>e?.state==="authorized").sort((x,y)=>Number(y.sequence??0)-Number(x.sequence??0))[0];
   sequence=Number(event?.sequence);
   if(!Number.isSafeInteger(sequence)||sequence<1)fail("FISCAL_EVENT_NOT_AVAILABLE");
  }
  const file=await readStoredEmission(await provider(),{company,environment:env,id:row.remote_id,kind:body.kind,sequence});
  return verifiedFiscalFile(file,body.kind,(docModel==="65"?"nfce-":"cte-")+row.official_number+(body.kind==="pdf"?".pdf":body.kind==="event"?"-evento.xml":".xml"));
 }

 if(action==="direct_discard"){
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(!DISCARDABLE.includes(row.state)||row.issue_requested_at||row.official_number&&row.state!=="create_uncertain")fail("OPERATION_CONFLICT");
  return presentDirect(await move(row,{state:"discarded"}));
 }

 if(action==="direct_event_send"){
  const kind=body.kind;
  const permission=fiscalEventPermission(kind);
  if(!permission||!permitted(permission))fail("FISCAL_ACCESS_DENIED");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(row.state!=="authorized"||kind==="correct"&&docModel!=="57")fail("FISCAL_EVENT_NOT_AVAILABLE");
  if(["sending","queued"].includes(row.event_state))fail("FISCAL_EVENT_PENDING");
  await verifyInventory();
  const retrying=row.event_state==="uncertain";
  if(retrying&&row.event_kind!==kind)fail("FISCAL_EVENT_PENDING");
  const detail=await detailOf(row);
  if(!detail||detail.state!=="authorized")fail("FISCAL_EVENT_NOT_AVAILABLE");
  let stored=row.event_payload;
  if(!retrying){
   if(detail.events.some(e=>e&&!["authorized","rejected"].includes(e.state)))fail("FISCAL_EVENT_PENDING");
   const corrected=detail.events.filter(e=>e?.kind==="correct"&&e.state==="authorized").length;
   // O CT-e só pode ser cancelado em até 7 dias e sem carta de correção.
   if(docModel==="57"&&kind==="cancel"&&(corrected||row.authorized_at&&now()-new Date(row.authorized_at)>7*86400000))fail("FISCAL_EVENT_NOT_AVAILABLE");
   const event=kind==="cancel"?buildCancelEvent(body):buildCteCorrection(body,(await readiness()).correctionFields);
   stored={event,previousAuthorized:corrected};
  }
  const claim=await move(row,{event_kind:kind,event_payload:stored,event_state:"sending",event_key:retrying?row.event_key:crypto.randomUUID()});
  try{await call(docModel==="57"?"cte_event":"event",{id:row.remote_id,kind,event:stored.event},{confirm:true,key:claim.event_key},{write:true});}
  catch(error){
   return presentDirect(await move(claim,providerFailure(error)&&error.status>=400&&error.status<500&&![408,409,429].includes(error.status)?{event_state:"rejected",provider_message:messageOf(error)}:{event_state:"uncertain"}));
  }
  return presentDirect(await move(claim,{event_state:"queued"}));
 }

 if(action==="direct_event_process"){
  const permission=fiscalEventPermission(row.event_kind);
  if(!permission||!permitted(permission))fail("FISCAL_ACCESS_DENIED");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(!["queued","uncertain"].includes(row.event_state))fail("FISCAL_EVENT_NOT_AVAILABLE");
  await verifyInventory();
  try{await call("process_pending",{id:row.remote_id},{confirm:true},{write:true});}catch{/* A consulta decide. */}
  return presentDirect(await sync(row));
 }
 fail("INVALID_OPERATION");
}
