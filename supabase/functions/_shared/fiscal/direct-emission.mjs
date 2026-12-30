// Ciclo de emissão da NFC-e (65) e do CT-e (57). Cada documento tem registro
// próprio; a chave de idempotência é gravada antes de transmitir e um resultado
// incerto nunca é repetido com outra chave.
import {clientSearchTerm} from "./fiscal-parties.mjs";
import {summarizeEmissionBootstrap} from "./emission-diagnostics.mjs";
import {exactSnapshot,normalizeNfeProfiles} from "./nfe-admin-service.mjs";
import {safeFiscalValidationMessage} from "./fiscontrole-provider.mjs";
import {verifiedFiscalFile,readStoredEmission} from "./fiscal-api-contract.mjs";
import {fiscalEventPermission} from "./granular-permissions.mjs";
import {buildCancelEvent,buildCteCommercial,buildCteCorrection,buildNfceCommercial} from "./direct-payloads.mjs";
import {assertSource,listSources,loadSource,sourceAccess} from "./direct-sources.mjs";
import {buildCtePreparation,buildNfcePreparation,cteFormDefinition,cteSavedFields,directForm,nfceFormDefinition,providerVersion} from "./direct-forms.mjs";

export const directActions=["direct_readiness","direct_service_status","direct_preparation","direct_prepare","nfce_csc_save","direct_list","direct_sources","direct_source","direct_preview","direct_create","direct_save","direct_validate","direct_issue","direct_process","direct_check","direct_reconcile","direct_download","direct_discard","direct_event_send","direct_event_process"];
export const directSettingsActions=["direct_preparation","direct_prepare","nfce_csc_save"];
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLE="fiscal_direct_documents";
// O provedor documenta a rota, não o formato da resposta: passam só valores simples
// (até um nível), sem nada que pareça segredo ou chave.
export function serviceStatusFields(raw){
 const plain=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 if(!plain(raw))return [];
 const entries=Object.entries(raw).flatMap(([key,value])=>plain(value)?Object.entries(value).map(([sub,v])=>[key+"."+sub,v]):[[key,value]]);
 return entries.filter(([key,value])=>/^[a-z0-9_.]{1,60}$/i.test(key)&&!/token|secret|password|senha|csc|key|chave|cert|authorization/i.test(key)&&["string","number","boolean"].includes(typeof value))
  .map(([key,value])=>({key,value:String(value).replace(/[\p{Cc}\p{Cf}]/gu," ").trim().slice(0,300)})).filter(f=>f.value).slice(0,12);
}
const fail=code=>{throw Error(code)};
const rows=r=>{if(r.error)fail("FISCAL_DIRECT_PERSISTENCE_UNAVAILABLE");return r.data};
const ident=v=>typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v)||Number.isSafeInteger(v)&&v>0;
const unwrap=raw=>raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
const unassigned=v=>v===null||v===undefined||v===""||v===0;
const EDITABLE=["draft","validated","validation_rejected","validation_unknown","create_rejected"];
// Descartar é local: nunca transmite, por isso serve de saída para uma alteração incerta.
const DISCARDABLE=["draft","validated","validation_rejected","validation_unknown","create_rejected","create_uncertain","edit_uncertain"];

// A alteração entrou? Pelo conteúdo; sem ele, pela revisão que avançou; o CT-e
// não devolve nenhum dos dois, então vale a confirmação da própria gravação.
function editApplied(detail,commercial,revision,confirmed=false){
 if(detail.commercial!==null)return exactSnapshot(commercial,detail.commercial);
 if(detail.revision!==null&&revision!==null)return detail.revision>revision;
 return confirmed;
}
export function directIssuePermission(model){return model==="65"?"fiscal.issue.product":"fiscal.issue.service";}

// Só o que a tela precisa: nada de chaves de idempotência nem escopo interno.
// Sem permissão de rascunho a lista traz só o nome: nada de documento, endereço ou contato.
export function presentDirect(row,{full=true}={}){
 const payload=row.event_payload?.event;
 return {id:row.id,model:row.model,environment:row.environment,state:row.state,series:row.series,commercial:full?row.commercial:{customer:{name:row.commercial?.customer?.name??null}},totalCents:Number(row.total_cents),
  profileId:row.profile_id,profileVersion:row.profile_version,number:row.official_number??null,accessKey:row.access_key??null,protocol:row.protocol??null,
  errorCode:row.error_code??null,message:row.provider_message??null,event:row.event_kind?{kind:row.event_kind,state:row.event_state,text:full?payload?.text??payload?.corrections?.map(c=>c.field+": "+c.value).join("; ")??null:null}:null,
  authorizedAt:row.authorized_at??null,createdAt:row.created_at,updatedAt:row.updated_at,sourceType:row.source_type??null,sourceId:row.source_id??null};
}

// A chave precisa ser do próprio documento: CNPJ, modelo, série, número e dígito.
function keyMatches(key,row,number){
 if(!/^\d{44}$/.test(key)||key.slice(6,20)!==row.cnpj||key.slice(20,22)!==row.model||Number(key.slice(22,25))!==Number(row.series))return false;
 const rem=[...key.slice(0,43)].reverse().reduce((sum,v,i)=>sum+Number(v)*(2+i%8),0)%11;
 return Number(key[43])===(rem<2?0:11-rem)&&Number(key.slice(25,34))>0&&(number===null||Number(number)===Number(key.slice(25,34)));
}

// Lê a situação oficial. Autorizada exige protocolo e a chave do documento.
export function projectDirectDetail(raw,row,company){
 const d=unwrap(raw);
 if(!d||typeof d!=="object")return null;
 // A consulta da NFC-e identifica o documento por completo; a do CT-e pode omitir.
 const same=(value,expected)=>value===undefined?row.model==="57":String(value)===String(expected);
 if(!same(d.id,row.remote_id)||!same(d.company_id,company)||!same(d.environment,row.environment)||!same(d.model,row.model))return null;
 const state=String(d.state??""),key=String(d.access_key??d.key??"").replace(/^(?:NFe|CTe)/,""),protocol=String(d.protocol??"");
 const number=unassigned(d.number)?null:String(d.number);
 const proven=/^\d{10,30}$/.test(protocol)&&keyMatches(key,row,number);
 const message=typeof d.answer?.message==="string"?d.answer.message:typeof d.answer==="string"?d.answer:null;
 return {state,revision:Number.isSafeInteger(d.revision)?d.revision:null,number:proven?String(Number(key.slice(25,34))):number,accessKey:proven?key:null,protocol:proven?protocol:null,proven,
  commercial:d.commercial&&typeof d.commercial==="object"?d.commercial:null,series:d.series??null,profileId:d.profile_id??null,profileVersion:d.profile_version??null,
  events:Array.isArray(d.events)?d.events:[],message:message?safeFiscalValidationMessage({error:message},{},null):null,
  unnumbered:["protocol","access_key","key"].every(k=>unassigned(d[k]))&&(state!=="draft"||unassigned(d.number))};
}

// O rascunho remoto é o que o CRM mostra? O conteúdo é a prova; quando o CT-e
// não o devolve, resta a revisão.
export function sameDraft(detail,row,{profile=false}={}){
 if(detail.series!==null&&Number(detail.series)!==Number(row.series))return false;
 if(profile&&(detail.profileId!==null&&String(detail.profileId)!==String(row.profile_id)||detail.profileVersion!==null&&String(detail.profileVersion)!==String(row.profile_version)))return false;
 if(detail.commercial!==null)return exactSnapshot(row.commercial,detail.commercial);
 return row.model==="57"&&(detail.revision===null||row.remote_revision===null||detail.revision===row.remote_revision);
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
 else if(detail.state==="validation_rejected"&&!row.issue_requested_at&&["validating","validation_unknown"].includes(row.state))Object.assign(patch,{state:"validation_rejected",error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:detail.message});
 else if(row.issue_requested_at){
  const map={queued:"queued",processing:"processing",pending:"processing",sending:"processing",uncertain:"issue_uncertain"};
  if(map[detail.state])patch.state=map[detail.state];
 }else if(detail.state==="validated"&&["validating","validation_unknown","draft"].includes(row.state)&&sameDraft(detail,row,{profile:true}))Object.assign(patch,{state:"validated",error_code:null,...(detail.revision===null?{}:{remote_revision:detail.revision})});
 return Object.keys(patch).length?patch:null;
}

function eventOutcome(row,detail){
 if(!row.event_kind||!["sending","queued","uncertain"].includes(row.event_state))return null;
 // Cancelamento confirmado no próprio documento encerra o pedido.
 if(row.event_kind==="cancel"&&detail.state==="cancelled"&&(row.access_key||detail.proven))return {event_state:"authorized"};
 const sameKind=detail.events.filter(e=>e?.kind===row.event_kind);
 let matches=sameKind.filter(e=>e.idempotency_key===row.event_key);
 // Sem chave no retorno, só vale o registro que não existia quando o pedido saiu.
 if(!matches.length){
  const known=row.event_payload?.knownSequences??[];
  matches=sameKind.filter(e=>e.idempotency_key===undefined&&Number.isSafeInteger(Number(e.sequence))&&!known.includes(Number(e.sequence)));
 }
 if(matches.length!==1)return null;
 const [event]=matches;
 if(event.state==="rejected")return {event_state:"rejected"};
 // O documento só muda para cancelado pela situação dele, nunca pelo evento.
 // O cancelamento continua pendente até o próprio documento constar cancelado.
 if(row.event_kind==="cancel"||event.state!=="authorized"||!/^\d{10,30}$/.test(String(event.protocol??""))||!/^\d{1,8}$/.test(String(event.official_code??event.code??"")))return null;
 return {event_state:"authorized"};
}

export async function handleDirectEmission({admin,acting,binding:b,account,body,actorId,permitted,allowWrites,allowProduction=false,session,partner,resolveLinks,now=()=>new Date()}){
 const action=body.action,model=String(body.model??""),environment=body.environment;
 const issuer=rows(await admin.from("fiscal_homologation_issuers").select("external_company_id,session_revision,identity_source").eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",b.account_id).eq("cnpj",b.cnpj).maybeSingle());
 const company=Number(issuer?.external_company_id);
 if(!issuer||issuer.session_revision!==account.session_revision||!Number.isSafeInteger(company)||company<1)fail("EMITTER_BINDING_REQUIRED");
 const scope={organization_id:b.organization_id,binding_id:b.id,account_id:b.account_id,cnpj:b.cnpj};
 const scoped=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",b.account_id).eq("cnpj",b.cnpj);
 const table=()=>admin.from(TABLE);
 const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Maceio",year:"numeric",month:"2-digit",day:"2-digit"}).format(now());

 let row=null;
 if(body.documentId!==undefined){
  if(directSettingsActions.includes(action))fail("INVALID_FIELD");
  if(!UUID.test(body.documentId))fail("OPERATION_NOT_AVAILABLE");
  row=rows(await scoped(table().select("*")).eq("id",body.documentId).maybeSingle());
  if(!row||row.external_company_id!==company)fail("OPERATION_NOT_AVAILABLE");
  // Sessão renovada: o transmitido segue consultável; rascunho antigo não é alterado nem transmitido.
  if(row.session_revision!==account.session_revision&&!row.issue_requested_at&&["direct_save","direct_validate","direct_issue"].includes(action))fail("OPERATION_NOT_AVAILABLE");
 }
 const docModel=row?.model??model,env=row?.environment??environment;
 if(!["65","57"].includes(docModel))fail("INVALID_MODEL");
 if(![1,2].includes(env))fail("INVALID_FIELD");
 const writes=!["direct_readiness","direct_service_status","direct_preparation","direct_list","direct_sources","direct_source","direct_preview","direct_check","direct_download"].includes(action);
 if(writes&&env===2&&!allowWrites)fail("NFE_HOMOLOGATION_DISABLED");
 const provider=flags=>session(flags);
 const call=async(operation,payload={},options={},flags)=>(await provider(flags)).emission({operation,company,environment:env,payload,...options});
 const verifyInventory=async()=>{
  const inventory=await (await provider()).listCompanies();
  if(!Array.isArray(inventory?.empresas)||inventory.empresas.filter(c=>String(c?.cnpj??"").replace(/\D/g,"")===b.cnpj).length!==1)fail("CNPJ_NOT_AUTHORIZED_BY_PROVIDER");
  // Emitente confirmado pelo painel só vale em conta de uma única empresa.
  if(issuer.identity_source==="single_company_panel"&&(inventory.empresas.length!==1||rows(await admin.from("fiscal_account_cnpjs").select("cnpj").eq("account_id",b.account_id)).length!==1))fail("EMITTER_IDENTITY_UNVERIFIED");
 };
 const identity=raw=>{
  const diag=summarizeEmissionBootstrap(raw,b.cnpj,company);
  if(diag.identity==="mismatch")fail("EMITTER_ID_MISMATCH");
  if(diag.identity!=="confirmed"&&issuer.identity_source!=="single_company_panel")fail("EMITTER_IDENTITY_UNVERIFIED");
  return diag;
 };
 // Produção é liberada por modelo.
 const productionAllowed=allowProduction===true||allowProduction?.[docModel]===true;
 const productionIssueEnabled=env!==1||productionAllowed;

 // Prontidão: o que o provedor libera agora para esta empresa e ambiente.
 async function readiness(){
  if(docModel==="65"){
   const raw=await call("bootstrap");
   const diag=identity(raw);
   const diagnosis=diag.models?.["65"]??diag.models?.nfce??null;
   const series=(diagnosis?.series??[]).map(s=>String(s?.series??"")).filter(s=>/^\d{1,3}$/.test(s));
   const profiles=normalizeNfeProfiles(raw?.catalog?.profiles,"65").map(p=>({id:p.id,version:p.version,catalogCode:p.catalogCode,label:p.label||p.description||p.catalogCode}));
   const ready=diagnosis?.available===true&&diagnosis?.status==="ready"&&profiles.length>0&&series.length===1;
   const issues=(Array.isArray(diagnosis?.issues)?diagnosis.issues:[]).map(i=>typeof i==="string"?i:i?.message??i?.label).filter(v=>typeof v==="string").slice(0,20);
   return {ready,issues,series,profiles,treatments:[],correctionFields:[],productionIssueEnabled};
  }
  identity(await call("bootstrap"));
  const raw=await call("cte_start");
  const profile=raw?.profile&&ident(raw.profile.id)&&ident(raw.profile.version)?raw.profile:null;
  const treatments=(Array.isArray(profile?.treatments)?profile.treatments:[]).filter(t=>ident(t?.id)).map(t=>({id:String(t.id),label:String(t.label??t.id).slice(0,80),appliesTo:t.applies_to??"any",cst:t.cst??null,rate:t.rate??null}));
  const issues=(Array.isArray(raw?.issues)?raw.issues:[]).map(i=>typeof i==="string"?i:i?.message??i?.label).filter(v=>typeof v==="string").slice(0,20);
  const ready=raw?.ready===true&&!!profile&&treatments.length>0&&/^\d{1,3}$/.test(String(profile.series));
  return {ready,issues,series:profile?[String(profile.series)]:[],profiles:profile?[{id:profile.id,version:profile.version,catalogCode:null,label:"Preparação do CT-e"}]:[],treatments,
   correctionFields:(Array.isArray(raw?.correction_fields)?raw.correction_fields:[]).slice(0,100),productionIssueEnabled};
 }
 if(action==="direct_readiness"){await verifyInventory();return readiness();}
 // Situação do serviço da SEFAZ para o CT-e (a consulta consome cota: só a pedido).
 if(action==="direct_service_status"){
  if(docModel!=="57")fail("INVALID_MODEL");
  await verifyInventory();
  identity(await call("bootstrap"));
  return {fields:serviceStatusFields(await call("cte_status")),checkedAt:new Date().toISOString()};
 }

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
  const client=clientSearchTerm(body.client);
  const source=client?admin.rpc("fiscal_client_direct",{p_org:b.organization_id,p_term:client}).select("*"):table().select("*");
  const list=rows(await scoped(source).eq("model",docModel).eq("environment",env).eq("external_company_id",company).neq("state","discarded").order("created_at",{ascending:false}).range((page-1)*20,page*20));
  const full=permitted("fiscal.drafts.manage");
  return {rows:list.slice(0,20).map(r=>presentDirect(r,{full})),hasMore:list.length>20,page};
 }

 if(action==="direct_sources"||action==="direct_source"){
  if(docModel!=="65")fail("INVALID_MODEL");
  const type=sourceAccess(body.sourceKind,permitted);
  if(action==="direct_sources")return listSources({acting,admin,organizationId:b.organization_id,type,search:body.search});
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
 async function checkedSale(totalCents,commercial){
  const type=row?row.source_type:body.sourceKind,id=row?row.source_id:body.sourceId;
  if(!type&&!id)return {type:null,id:null};
  if(docModel!=="65")fail("FISCAL_SALE_REVIEW_REQUIRED");
  sourceAccess(type,permitted);
  return {type,id:await assertSource({acting,admin,organizationId:b.organization_id,type,id,totalCents,items:commercial.items})};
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
  const source=await checkedSale(totalCents,commercial);
  const requestKey=await fingerprint([body.draftId,docModel,env,commercial,selection.profile.id,selection.profile.version,selection.series,source.id]);
  if(action==="direct_preview")return {commercial,totalCents,series:selection.series,fingerprint:requestKey};
  if(body.confirm!==true||body.requestKey!==requestKey)fail("CONFIRMATION_REQUIRED");
  const insert=await table().insert({...scope,external_company_id:company,session_revision:account.session_revision,environment:env,model:docModel,source_type:source.type,source_id:source.id,series:selection.series,commercial,total_cents:totalCents,profile_id:selection.profile.id,profile_version:selection.profile.version,request_key:requestKey,state:"creating",created_by:actorId,updated_by:actorId}).select("*").single();
  if(insert.error?.code==="23505")fail(String(insert.error.message??"").includes("FISCAL_SALE_ALREADY_INVOICED")?"FISCAL_SALE_ALREADY_INVOICED":"FISCAL_DRAFT_ALREADY_LINKED");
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
  await checkedSale(totalCents,commercial);
  const next={commercial,total_cents:totalCents,profile_id:selection.profile.id,profile_version:selection.profile.version};
  if(!row.remote_id){
   if(row.state!=="create_rejected")fail("FISCAL_DRAFT_EDIT_UNAVAILABLE");
   return presentDirect(await createRemote(await move(row,{...next,series:selection.series,state:"creating"})));
  }
  if(selection.series!==row.series)fail("PROFILE_OR_SERIES_UNVERIFIED");
  const before=await detailOf(row);
  if(!before||!before.unnumbered||!["draft","validated","validation_rejected"].includes(before.state)||!sameDraft(before,row))fail("FISCAL_DRAFT_EDIT_CONFLICT");
  const revision=before.revision??row.remote_revision;
  const claim=await move(row,{state:"editing",pending_commercial:next,error_code:null});
  let saved=null;
  try{saved=unwrap(await call("save",{id:row.remote_id,revision,commercial},{},{write:true}))??{};}
  catch(error){
   // Recusa definida: nada mudou no provedor. Os demais casos a releitura decide.
   if(providerFailure(error)&&error.status===422)return presentDirect(await move(claim,{state:"draft",pending_commercial:null,error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:messageOf(error)}));
  }
  let after=null;try{after=await detailOf(claim);}catch{/* fica incerto */}
  if(after&&editApplied(after,commercial,revision,!!saved))return presentDirect(await move(claim,{...next,state:"draft",pending_commercial:null,remote_revision:after.revision??(Number.isSafeInteger(saved?.revision)?saved.revision:revision),provider_message:null}));
  return presentDirect(await move(claim,{state:"edit_uncertain",error_code:"FISCAL_DRAFT_EDIT_UNCERTAIN"}));
 }

 if(action==="direct_validate"){
  if(!["draft","validation_rejected","validation_unknown"].includes(row.state))fail("OPERATION_CONFLICT");
  await verifyInventory();
  await checkedSelection(row.commercial);
  await checkedSale(Number(row.total_cents),row.commercial);
  const before=await detailOf(row);
  if(!before||!before.unnumbered||!["draft","validated","validation_rejected"].includes(before.state)||!sameDraft(before,row))fail("FISCAL_DRAFT_EDIT_CONFLICT");
  const claim=await move(row,{state:"validating",error_code:null,provider_message:null});
  try{await call("validate",{id:row.remote_id,profile_id:row.profile_id,profile_version:row.profile_version},{},{write:true});}
  catch(error){
   return presentDirect(await move(claim,providerFailure(error)&&error.status===422?{state:"validation_rejected",error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED",provider_message:messageOf(error)}:{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"}));
  }
  const detail=await detailOf(claim).catch(()=>null);
  // A validação pode avançar a revisão; o conteúdo e o perfil precisam ser os mesmos.
  if(detail?.state==="validated"&&detail.unnumbered&&sameDraft({...detail,revision:null},claim,{profile:true}))return presentDirect(await move(claim,{state:"validated",remote_revision:detail.revision??claim.remote_revision}));
  return presentDirect(await move(claim,{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"}));
 }

 if(action==="direct_issue"){
  if(!permitted(directIssuePermission(docModel)))fail("FISCAL_ACCESS_DENIED");
  if(body.confirm!==true)fail("CONFIRMATION_REQUIRED");
  if(!productionIssueEnabled)fail("FISCAL_DIRECT_PRODUCTION_DISABLED");
  if(!["validated","issue_uncertain"].includes(row.state))fail("OPERATION_CONFLICT");
  // Confirma o que foi exibido: outra gravação no meio invalida a confirmação.
  if(body.expectedUpdatedAt!==row.updated_at)fail("OPERATION_CONFLICT");
  await verifyInventory();
  const first=row.state==="validated";
  let current=row;
  if(first)await checkedSelection(row.commercial);
  else{
   // Resultado incerto: consulta antes e só repete se nada andou no provedor.
   current=await sync(row);
   if(current.state!=="issue_uncertain")return presentDirect(current);
  }
  await checkedSale(Number(current.total_cents),current.commercial);
  const detail=await detailOf(current);
  if(!detail||detail.state!=="validated"||!detail.unnumbered||!sameDraft(detail,current,{profile:true}))fail("FISCAL_DRAFT_EDIT_CONFLICT");
  // A marca de transmissão e a chave ficam gravadas antes da chamada.
  const claim=await move(current,{state:"issuing",issue_requested_at:current.issue_requested_at??now().toISOString(),error_code:null});
  try{await call("issue",{id:current.remote_id},{confirm:true,key:current.issue_key},{write:true});}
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
  const stale=Date.parse(row.updated_at)<now().getTime()-120000;
  if(row.state==="edit_uncertain"||row.state==="editing"){
   if(row.state==="editing"&&!stale)return presentDirect(row);
   const detail=await detailOf(row);
   if(!detail)fail("FISCAL_DIRECT_DOCUMENT_UNVERIFIED");
   const next=row.pending_commercial;
   if(next&&editApplied(detail,next.commercial,row.remote_revision))return presentDirect(await move(row,{...next,state:"draft",remote_revision:detail.revision??row.remote_revision,pending_commercial:null,error_code:null}));
   // Sem prova de que a alteração entrou, continua incerto: ela ainda pode chegar.
   return presentDirect(await move(row,{state:"edit_uncertain",error_code:"FISCAL_DRAFT_EDIT_UNCERTAIN"}));
  }
  // Chamada interrompida no meio: vira resultado incerto e volta a poder ser tratada.
  const interrupted={creating:{state:"create_uncertain"},validating:{state:"validation_unknown"},issuing:{state:"issue_uncertain"}}[row.state];
  let current=row;
  if(stale&&(interrupted||row.event_state==="sending"))current=await move(row,{...interrupted,...(row.event_state==="sending"?{event_state:"uncertain"}:{}),error_code:"FISCAL_RESULT_UNCERTAIN"});
  return presentDirect(await sync(current));
 }

 if(action==="direct_reconcile"){
  if(!permitted(directIssuePermission(docModel)))fail("FISCAL_ACCESS_DENIED");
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
   stored={event,knownSequences:detail.events.map(e=>Number(e?.sequence)).filter(Number.isSafeInteger)};
  }
  const claim=await move(row,{event_kind:kind,event_payload:stored,event_state:"sending",event_key:retrying?row.event_key:crypto.randomUUID()});
  try{await call(docModel==="57"?"cte_event":"event",{id:row.remote_id,kind,event:stored.event},{confirm:true,key:claim.event_key},{write:true});}
  catch(error){
   // No reenvio um 4xx não desmente o primeiro envio: segue incerto.
   return presentDirect(await move(claim,!retrying&&providerFailure(error)&&error.status>=400&&error.status<500&&![408,409,429].includes(error.status)?{event_state:"rejected",provider_message:messageOf(error)}:{event_state:"uncertain"}));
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
