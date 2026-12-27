import {consolidateNfseItems} from "./nfse-consolidation.mjs";
import {unsentRetryEvidence} from "./safe-unsent-retry.mjs";
import {canReconcileAracaju} from "./nfse-reconciliation.mjs";
import {withAdditionalInformation} from "./additional-information.mjs";
import {buildHomologationNfe,buildProductionNfe,createNfeHomologationService,assertProviderDraft,classifyValidation,describeValidationResponse} from "./nfe-homologation.mjs";
import {summarizeEmissionBootstrap} from "./emission-diagnostics.mjs";
import {handleNfeEvent} from "./nfe-events.mjs";
import {readStoredEmission,verifiedFiscalFile,projectCatalogTaxData,catalogCoverage,productionRecoveryCandidates,matchProductionRecovery,canProcessQueuedNote,reviseProductionDraft,checkProductionDraftSave,inspectEditableDraft,buildNfseDescriptionRepair} from "./fiscal-api-contract.mjs";
const uuid=/^[0-9a-f-]{36}$/i;
const select="id,binding_id,organization_id,account_id,cnpj,external_company_id,session_revision,state,remote_id,remote_revision,protocol,error_code,created_at,updated_at,order_draft_id";
const reject=code=>{throw new Error(code)};
function result(r){if(r.error)reject("FISCAL_PERSISTENCE_FAILED");return r.data;}
function integer(v){const n=Number(v);return Number.isSafeInteger(n)&&n>0?n:null;}
function norm(v){return typeof v==="string"?v.replace(/\D/g,""):"";}
const validIdentifier=v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0||typeof v==="string"&&/^[A-Za-z0-9_.-]{1,80}$/.test(v);
const labelText=v=>typeof v==="string"?v.replace(/[\p{Cc}\p{Cf}]/gu," ").trim().slice(0,160):"";
function productCode(product){
  if(typeof product==="string"||typeof product==="number")return validIdentifier(product)?String(product):null;
  if(!product||typeof product!=="object"||Array.isArray(product))return null;
  // Use an explicit catalog/commercial code; never substitute a database ID,
  // NCM or GTIN for the catalog_code expected by the provider.
  const values=[product.catalog_code,product.catalogCode,product.code,product.codigo,product.cProd,product.product_code,product.internal_code,product.codigo_interno].filter(validIdentifier).map(String);
  return new Set(values).size===1?values[0]:null;
}
export function normalizeNfeProfiles(profiles,expectedModel="55"){
  if(!Array.isArray(profiles))return [];
  const output=[];
  for(const p of profiles){
    const id=p?.id??p?.profile_id,version=p?.version??p?.profile_version,model=p?.model??p?.modelo;
    if(!validIdentifier(id)||!validIdentifier(version)||!(expectedModel==="55"?["55","nfe"]:expectedModel==="65"?["65","nfce"]:[]).includes(String(model).toLowerCase()))continue;
    // Preserve the direct contract for older responses, plus the product list
    // returned by the current bootstrap. Do not turn arbitrary object keys into codes.
    const list=Array.isArray(p.products)?p.products:p.products&&typeof p.products==="object"?Object.values(p.products):[];
    const products=list.length?list:[p];
    for(const item of products){
      const code=productCode(item);
      if(!code)continue;
      const label=labelText(p.label);
      const description=labelText(item?.description??item?.descricao??item?.name??item?.label);
      const entry={id,version,model:expectedModel,catalogCode:code,label,description};
      if(!output.some(x=>x.id===id&&x.version===version&&x.catalogCode===code))output.push(entry);
    }
  }
  return output;
}
export function describeNfeProductSchema(profiles){
  if(!Array.isArray(profiles))return [];
  return profiles.slice(0,20).map(p=>{
    const list=Array.isArray(p?.products)?p.products:p?.products&&typeof p.products==="object"?Object.values(p.products):[];
    return {model:String(p?.model??"").slice(0,10),count:list.length,productFields:[...new Set(list.slice(0,10).flatMap(x=>x&&typeof x==="object"&&!Array.isArray(x)?Object.keys(x).filter(k=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)):[]))].slice(0,50)};
  });
}
export function selectNfeProfile(profiles,id,version,code){
  const matches=profiles.filter(p=>p.id===id&&p.version===version&&(code===undefined||String(p.catalogCode)===String(code)));
  return matches.length===1?matches[0]:null;
}
const fullUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function summarizeRemoteDrafts(raw){
  const arrays=[raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
  if(arrays.length!==1)return {recognized:false,fields:raw&&typeof raw==="object"?Object.keys(raw).filter(k=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)).slice(0,30):[],drafts:[]};
  const drafts=[];
  for(const row of arrays[0].slice(0,100)){
    const id=row?.id;
    if(typeof id!=="string"||!fullUuid.test(id))continue;
    const state=String(row.state??row.status??"");
    if(!["draft","created","prepared","validated"].includes(state))continue;
    if(row.model!==undefined&&String(row.model)!=="55")continue;
    if(row.environment!==undefined&&Number(row.environment)!==2)continue;
    const date=typeof row.created_at==="string"&&Number.isFinite(Date.parse(row.created_at))?row.created_at:null;
    drafts.push({id,state,createdAt:date,series:/^\d{1,3}$/.test(String(row.series??""))?String(row.series):null});
  }
  return {recognized:true,fields:[...new Set(arrays[0].slice(0,5).flatMap(x=>x&&typeof x==="object"?Object.keys(x).filter(k=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(k)):[]))].slice(0,50),drafts};
}
// Only a manually reviewed, completely old recognized list permits an explicit retry.
// The provider list alone is not proof of absence: the operator must also have
// verified the homologation panel. Never retry automatically.
export function recoveryRetryAllowed(raw, createdAt) {
  const rows = [raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
  const earliest=Date.parse(createdAt)-14*60*60*1000;
  if(rows.length!==1||!Number.isFinite(earliest)||rows[0].length>=100)return false;
  if(raw?.has_more===true||raw?.pagination?.has_more===true||raw?.paginacao?.tem_mais===true)return false;
  return rows[0].every(row=>row&&typeof row==="object"&&typeof row.id==="string"&&fullUuid.test(row.id)&&typeof row.created_at==="string"&&Number.isFinite(Date.parse(row.created_at))&&Date.parse(row.created_at)<earliest);
}
// Only compare the types/presence of submitted commercial keys. Historical
// drafts may be normalized differently by the provider, so this is diagnostic
// evidence, not permission to replace values or a statement of required fields.
export function compareCommercialSchema(raw,expected){
  const arrays=[raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
  if(arrays.length!==1)return {available:false,differences:[]};
  const row=arrays[0].find(x=>x&&typeof x==="object"&&String(x.model)==="55"&&(x.environment===undefined||Number(x.environment)===2)&&String(x.series)===String(expected.series)&&x.commercial&&typeof x.commercial==="object"&&!Array.isArray(x.commercial));
  if(!row)return {available:false,differences:[]};
  const differences=[];
  const type=v=>v===null?"null":Array.isArray(v)?"array":typeof v;
  function compare(a,b,path,depth){
    if(depth>8||differences.length>=40)return;
    const ta=type(a),tb=type(b);
    if(ta!==tb){differences.push({field:path,crmType:ta,providerType:tb});return;}
    if(ta==="array"){if(a.length&&b.length)compare(a[0],b[0],path+"[]",depth+1);return;}
    if(ta==="object")for(const k of Object.keys(a)){
      const next=path+"."+k;
      if(!Object.hasOwn(b,k)){differences.push({field:next,crmType:type(a[k]),providerType:"missing"});continue;}
      compare(a[k],b[k],next,depth+1);
    }
  }
  compare(expected.commercial,row.commercial,"commercial",0);
  return {available:true,differences:differences.slice(0,40)};
}
// Preparation options have no complete published response schema. Inspect
// only bounded field names, types and known readiness flags; never send raw
// provider configuration (which may contain municipal credentials) to clients.
// This is an administrator-only projection of the actual provider's saved
// preparation fields. Never return raw company/configuration or log values.
export function projectNfseReview(raw,environment=2){
  const groups=[
    {title:"Empresa",fields:{im:"Inscrição municipal",regime:"Regime tributário",regime_especial:"Regime especial municipal",incentivo_fiscal:"Incentivo fiscal",responsible:"Responsável pela validação"}},
    {title:"Serviço",fields:{service_code:"Código nacional do serviço",service_name:"Nome do serviço",nbs:"NBS",item_lista_servico:"Item da lista municipal",codigo_cnae:"CNAE",codigo_tributacao_municipio:"Código de tributação municipal",iss_rate:"Alíquota do ISS (%)",iss_retained:"ISS retido"}},
    {title:"Tributos federais",fields:{pis_cst:"CST PIS/COFINS",pis_retention:"Retenção PIS/COFINS/CSLL",pis_rate:"Alíquota PIS (%)",cofins_rate:"Alíquota COFINS (%)",irrf_rate:"IRRF (%)",inss_rate:"INSS (%)"}},
    {title:"IBS/CBS",fields:{personal_consumption:"Consumo pessoal",ibs_cst:"CST IBS/CBS",ibs_class:"Classificação tributária IBS/CBS",operation_code:"Indicador da operação"}},
    {title:"Numeração e revisão",fields:{series:"Série RPS",next_number:"Próximo RPS",valid_from:"Vigência inicial",valid_until:"Revisão até",municipal_habilitation_declared:"Credenciamento municipal confirmado",operation_confirmed:"Operação confirmada",fiscal_confirmed:"Revisão fiscal confirmada",numbering_confirmed:"Numeração confirmada"}}
  ];
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||raw.environment!==environment||![1,2].includes(environment)||!raw.fields||typeof raw.fields!=="object"||Array.isArray(raw.fields))return null;
  const safe=v=>{
    if(typeof v==="boolean")return v;
    if(typeof v!=="string"||v.length>240||/[\p{Cc}\p{Cf}]|https?:\/\/|-----BEGIN|\bBearer\s+|\b(?:token|senha|secret|password|private_key)\s*[:=]/iu.test(v))return null;
    return v;
  };
  const definition=Array.isArray(raw.definition?.fields)?raw.definition.fields:[];
  const sections=groups.map(group=>({title:group.title,fields:Object.entries(group.fields).filter(([name])=>Object.hasOwn(raw.fields,name)).map(([name,label])=>{
    const d=definition.find(x=>x?.name===name);
    return {name,label,value:safe(raw.fields[name]),required:d?.required===true};
  })})).filter(g=>g.fields.length);
  if(!sections.length)return null;
  return {sections,expectedVersion:Number.isSafeInteger(raw.expected_version)&&raw.expected_version>=0?raw.expected_version:null,canPrepare:raw.fiscal_admin===true,state:["pending","ready","validated","invalid","missing_configuration","blocked"].includes(raw.state)?raw.state:null};
}
// Candidate write contract inferred from the documented preparation endpoint
// and its versioned read response. Do not treat the response as saved until
// the provider's read-back confirms the exact fields and a newer revision.
export function buildNfsePreparationPayload(raw,changes,expectedVersion,confirm,environment=2){
  const review=projectNfseReview(raw,environment);
  if(confirm!==true||!review?.canPrepare)reject("NFSE_PREPARATION_CONFIRMATION_REQUIRED");
  if(review.expectedVersion===null||expectedVersion!==review.expectedVersion)reject("NFSE_PREPARATION_VERSION_CHANGED");
  if(!changes||typeof changes!=="object"||Array.isArray(changes))reject("NFSE_PREPARATION_INVALID_FIELDS");
  const list=review.sections.flatMap(s=>s.fields);
  const known=new Map(list.map(f=>[f.name,f]));
  if(Object.keys(raw.fields).some(k=>!known.has(k))||Object.keys(changes).some(k=>!known.has(k)))reject("NFSE_PREPARATION_SCHEMA_UNRECOGNIZED");
  const declarations=["municipal_habilitation_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"];
  const fields={};
  for(const f of list){
    const v=Object.hasOwn(changes,f.name)?changes[f.name]:f.value;
    if(declarations.includes(f.name)){
      if(!Object.hasOwn(changes,f.name)||v!==true)reject("NFSE_PREPARATION_CONFIRMATION_REQUIRED");
    }else if(typeof f.value==="boolean"){
      if(typeof v!=="boolean")reject("NFSE_PREPARATION_INVALID_FIELDS");
    }else if(typeof v!=="string"||v.length>240||/[\p{Cc}\p{Cf}]|https?:\/\/|-----BEGIN|\bBearer\s+|\b(?:token|senha|secret|password|private_key)\s*[:=]/iu.test(v)||(f.required&&!v.trim()))reject("NFSE_PREPARATION_INVALID_FIELDS");
    fields[f.name]=v;
  }
  if(declarations.some(k=>fields[k]!==true))reject("NFSE_PREPARATION_CONFIRMATION_REQUIRED");
  if(fields.series!==raw.fields.series||fields.next_number!==raw.fields.next_number)reject("NFSE_PREPARATION_NUMBERING_LOCKED");
  if(!/^\d+$/.test(fields.next_number??"")||!fields.series)reject("NFSE_PREPARATION_INVALID_FIELDS");
  return {model:"NFSE",expected_version:expectedVersion,fields};
}
// Only scalar, explicitly allowed fiscal fields may be projected. Never
// return CSC, credentials, certificates, raw provider configuration or unknown
// structured values. The actual NF-e write contract still requires live testing.
const GOODS_GROUPS=[
 {title:"Empresa",fields:{crt:"Código do regime tributário (CRT)",regime:"Regime tributário",ie:"Inscrição estadual",inscricao_estadual:"Inscrição estadual",responsible:"Responsável pela revisão",model:"Modelo"}},
 {title:"Operação e perfil",fields:{profile_id:"Perfil fiscal",profile_version:"Versão do perfil",label:"Nome do perfil",nature:"Natureza da operação",natureza_operacao:"Natureza da operação",direction:"Tipo de operação",operation_kind:"Tipo de operação",cfop:"CFOP",final_consumer:"Consumidor final",recipient_kind:"Tipo de destinatário",destination_scope:"Destino da operação",payment_policy:"Política de pagamento"}},
 {title:"Produtos",fields:{catalog_code:"Código do catálogo",product_code:"Código do produto",product_name:"Nome do produto",description:"Descrição",ncm:"NCM",cest:"CEST",gtin:"GTIN",origin:"Origem",orig:"Origem",unit:"Unidade comercial",commercial_unit:"Unidade comercial"}},
 {title:"Tributos",fields:{csosn:"CSOSN",icms_code:"Código ICMS / CSOSN",difal:"DIFAL",benefit_code:"Código de benefício fiscal",icms_cst:"CST ICMS",icms_rate:"Alíquota ICMS (%)",icms_st_rate:"Alíquota ICMS-ST (%)",ipi_code:"Código IPI",ipi_cst:"CST IPI",ipi_rate:"Alíquota IPI (%)",pis:"Código PIS",pis_cst:"CST PIS",pis_rate:"Alíquota PIS (%)",cofins:"Código COFINS",cofins_cst:"CST COFINS",cofins_rate:"Alíquota COFINS (%)"}},
 {title:"IBS/CBS",fields:{ibs_cst:"CST IBS/CBS",ibs_class:"Classificação tributária IBS/CBS",ibs_rate:"Alíquota IBS (%)",ibs_uf_rate:"Alíquota IBS estadual (%)",ibs_mun_rate:"Alíquota IBS municipal (%)",ibs_municipal_rate:"Alíquota IBS municipal (%)",cbs_rate:"Alíquota CBS (%)",operation_code:"Indicador da operação"}},
 {title:"Numeração e revisão",fields:{series:"Série",next_number:"Próximo número",fiscal_version:"Versão fiscal",valid_from:"Vigência inicial",valid_until:"Revisão até",credentialing_confirmed:"Credenciamento confirmado",credentialing_declared:"Credenciamento declarado",operation_confirmed:"Operação confirmada",fiscal_confirmed:"Revisão fiscal confirmada",numbering_confirmed:"Numeração confirmada"}}
];
const GOODS_DECLARATIONS=["credentialing_confirmed","credentialing_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"];
const GOODS_REQUIRED_DECLARATIONS=["operation_confirmed","fiscal_confirmed","numbering_confirmed"];
const GOODS_LOCKED=["model","series","next_number","profile_id","profile_version","catalog_code","product_code","fiscal_version"];
function safeGoodsValue(v){
 if(typeof v==="boolean")return v;
 if(typeof v==="number"&&Number.isSafeInteger(v)&&Math.abs(v)<1e12)return v;
 if(typeof v!=="string"||v.length>240||/[\p{Cc}\p{Cf}]|https?:\/\/|-----BEGIN|\bBearer\s+|\b(?:token|senha|secret|password|private_key|csc)\s*[:=]/iu.test(v))return null;
 return v;
}
function goodsModelIdentity(raw,model){
 const signals=[raw?.model,raw?.fields?.model].filter(v=>v!==undefined&&v!==null);
 return {match:signals.length>0&&signals.every(v=>String(v)===model),mismatch:signals.some(v=>String(v)!==model)};
}
export function projectGoodsPreparation(raw,model,environment=2){
 if(!["55","65"].includes(model)||!raw||typeof raw!=="object"||Array.isArray(raw)||raw.environment!==environment||![1,2].includes(environment)||!raw.fields||typeof raw.fields!=="object"||Array.isArray(raw.fields))return null;
 const identity=goodsModelIdentity(raw,model);
 if(identity.mismatch||model==="65"&&!identity.match)return null;
 const definitions=Array.isArray(raw.definition?.fields)?raw.definition.fields:[];
 const sections=GOODS_GROUPS.map(group=>({title:group.title,fields:Object.entries(group.fields).filter(([name])=>Object.hasOwn(raw.fields,name)).map(([name,label])=>{
   const value=safeGoodsValue(raw.fields[name]);
   return {name,label,value,required:definitions.some(d=>d?.name===name&&d.required===true),locked:GOODS_LOCKED.includes(name),declaration:GOODS_DECLARATIONS.includes(name)};
 })})).filter(g=>g.fields.length);
 if(!sections.length)return null;
 const fields=sections.flatMap(s=>s.fields);
 const recognized=Object.keys(raw.fields).every(k=>fields.some(f=>f.name===k))&&fields.every(f=>f.value!==null);
 const declarations=fields.filter(f=>f.declaration).map(f=>f.name);
 const expectedVersion=Number.isSafeInteger(raw.expected_version)&&raw.expected_version>=0?raw.expected_version:null;
 const canPrepare=model==="55"&&!Object.hasOwn(raw,"expanded")&&identity.match&&raw.fiscal_admin===true&&recognized&&expectedVersion!==null&&GOODS_REQUIRED_DECLARATIONS.every(k=>declarations.includes(k))&&declarations.every(k=>typeof raw.fields[k]==="boolean")&&typeof raw.fields.series==="string"&&/^\d{1,3}$/.test(raw.fields.series)&&/^\d+$/.test(String(raw.fields.next_number??""));
 const providerVersion=Number.isSafeInteger(raw.version)&&raw.version>=0?raw.version:null;
 const reviewReason=model==="65"?"nfce_read_only":Object.hasOwn(raw,"expanded")?"expanded_contract":!identity.match?"model_unverified":expectedVersion===null?"revision_unverified":raw.fiscal_admin!==true?"permission_unverified":!recognized?"schema_unrecognized":!canPrepare?"confirmation_required":null;
 return {sections,expectedVersion,providerVersion,providerSaved:typeof raw.saved==="boolean"?raw.saved:null,evidencePresent:typeof raw.fields.evidence==="string"?!!raw.fields.evidence.trim():null,reviewReason,canPrepare,declarations,modelConfirmed:identity.match,schemaRecognized:recognized,state:["pending","ready","validated","invalid","missing_configuration","blocked"].includes(raw.state)?raw.state:null};
}
export function buildGoodsPreparationPayload(raw,model,changes,expectedVersion,confirm,environment=2){
 const review=projectGoodsPreparation(raw,model,environment);
 if(model!=="55"||confirm!==true||!review?.canPrepare)reject("GOODS_PREPARATION_NOT_CONFIRMED");
 if(review.expectedVersion!==expectedVersion)reject("GOODS_PREPARATION_VERSION_CHANGED");
 if(!changes||typeof changes!=="object"||Array.isArray(changes))reject("GOODS_PREPARATION_INVALID_FIELDS");
 const list=review.sections.flatMap(s=>s.fields);
 if(Object.keys(changes).some(k=>!list.some(f=>f.name===k)))reject("GOODS_PREPARATION_INVALID_FIELDS");
 const fields={};
 for(const f of list){
   const v=Object.hasOwn(changes,f.name)?changes[f.name]:f.value;
   if(f.locked&&v!==f.value)reject("GOODS_PREPARATION_LOCKED_FIELD");
   if(f.declaration&&(!Object.hasOwn(changes,f.name)||v!==true))reject("GOODS_PREPARATION_NOT_CONFIRMED");
   if(typeof v!==typeof f.value||safeGoodsValue(v)===null||(f.required&&typeof v==="string"&&!v.trim()))reject("GOODS_PREPARATION_INVALID_FIELDS");
   fields[f.name]=v;
 }
 return {model,expected_version:expectedVersion,fields};
}
// Read-only discovery of the commercial schema from documents already stored
// by the authenticated issuer. Never return a document ID or commercial values.
export async function inspectNfseCommercialSchema(provider,company){
  const matchesModel=v=>String(v??"").toUpperCase()==="NFSE";
  const matchingContext=d=>(d?.company_id==null||Number(d.company_id)===company)&&
    (typeof d?.company!=="number"&&typeof d?.company!=="string"||Number(d.company)===company)&&
    (d?.environment==null||Number(d.environment)===1);
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const formats=c=>({competence:/^\d{4}-\d{2}-\d{2}$/.test(c?.competence??"")?"date":/^\d{4}-\d{2}$/.test(c?.competence??"")?"month":"other",serviceLocation:/^\d{7}$/.test(c?.service_location??"")?"ibge":"other",customerMunicipality:/^\d{7}$/.test(c?.customer?.address?.municipality??"")?"ibge":"other"});
  const commercialOf=d=>{
    let c=d?.commercial;
    if(typeof c==="string"&&c.length<=65536){try{c=JSON.parse(c)}catch{return null}}
    return c&&typeof c==="object"&&!Array.isArray(c)&&Object.keys(c).length?c:null;
  };
  // Output contains field names and types only (no values, even status strings).
  const shape=(v,depth=0)=>{
    if(depth>6)return {type:"truncated"};
    if(v===null)return {type:"null"};
    if(Array.isArray(v))return {type:"array",...(v.length?{item:shape(v[0],depth+1)}:{})};
    if(typeof v!=="object")return {type:typeof v};
    return {type:"object",fields:Object.fromEntries(Object.entries(v).filter(([k])=>/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k)&&!/(password|senha|token|secret|private|certificate|credential|api_key|access_key)/i.test(k)).slice(0,35).map(([k,x])=>[k,shape(x,depth+1)]))};
  };
  try{
    const raw=await provider.emission({operation:"list",company,environment:1});
    const arrays=[raw,raw?.documents,raw?.items,raw?.rows,raw?.notes,raw?.data,raw?.list].filter(Array.isArray);
    if(arrays.length!==1)return {status:"list_schema_unrecognized",listShape:shape(raw)};
    const rows=arrays[0].filter(d=>d&&matchesModel(d.model??d.modelo)&&matchingContext(d)&&typeof d.id==="string"&&uuid.test(d.id));
    if(!rows.length)return {status:"no_nfse_reference",listedCount:arrays[0].length};
    for(const row of rows.slice(0,2)){
      const embedded=commercialOf(row);
      if(embedded)return {status:"reference_found",source:"list",commercial:shape(embedded),formats:formats(embedded)};
      try{
        const rawDetail=await provider.emission({operation:"detail",company,environment:1,payload:{id:row.id}});
        const doc=rawDetail?.document??rawDetail?.note??rawDetail?.data??rawDetail;
        if(doc?.id!==row.id||!matchingContext(doc)||!matchesModel(doc.model??doc.modelo??row.model??row.modelo))continue;
        const commercial=commercialOf(doc);
        if(commercial)return {status:"reference_found",source:"detail",commercial:shape(commercial),formats:formats(commercial)};
      }catch{/* Try at most one other existing document. */}
    }
    return {status:"commercial_not_returned",referencesFound:rows.length};
  }catch(error){return {status:"consultation_failed",providerStatus:error?.name==="FiscalProviderError"?error.status??0:0}}
}
export function describePreparationOptions(raw){
  const signals=new Set(["available","ready","valid","validated","configured","supported","enabled","blocked","required","status","state"]);
  const states=new Set(["ready","missing_configuration","pending","blocked","validated","invalid","unsupported","available","unavailable"]);
  let budget=180;
  function inspect(value,depth=0){
    if(budget--<=0||depth>4)return {type:"truncated"};
    if(value===null)return {type:"null"};
    if(Array.isArray(value))return {type:"array",count:value.length,...(value.length?{item:inspect(value[0],depth+1)}:{})};
    if(typeof value!=="object")return {type:typeof value};
    const fields=Object.entries(value).filter(([key])=>/^[a-zA-Z_][a-zA-Z0-9_]{0,49}$/.test(key)&&!/(password|senha|token|secret|segredo|private|certificate|certificado|credential|credencial|csc|api_key|access_key)/i.test(key)).slice(0,35);
    return {type:"object",fields:Object.fromEntries(fields.map(([key,v])=>[key,signals.has(key)&&(typeof v==="boolean"||typeof v==="string"&&states.has(v))?v:inspect(v,depth+1)]))};
  }
  return inspect(raw);
}
function exactSnapshot(expected,actual){
  if(expected===null||typeof expected!=="object")return expected===actual;
  if(Array.isArray(expected))return Array.isArray(actual)&&actual.length===expected.length&&expected.every((x,i)=>exactSnapshot(x,actual[i]));
  if(!actual||typeof actual!=="object"||Array.isArray(actual))return false;
  // Compare the entire commercial snapshot. Extra remote data is allowed,
  // but missing or modified submitted values require manual investigation.
  return Object.entries(expected).every(([k,v])=>Object.hasOwn(actual,k)&&exactSnapshot(v,actual[k]));
}
export function recoverableDraft(detail,expected,remoteId,companyId){
  const doc=detail?.document??detail?.note??detail;
  if(!doc||doc.id!==remoteId||!fullUuid.test(remoteId)||!Number.isSafeInteger(doc.revision)||doc.revision<0)return null;
  if(!["draft","created"].includes(doc.state??doc.status)||String(doc.model)!=="55"||String(doc.series)!==expected.series)return null;
  if(doc.environment!==undefined&&Number(doc.environment)!==2)return null;
  if(doc.company!==undefined&&Number(doc.company)!==companyId)return null;
  if(doc.company_id!==undefined&&Number(doc.company_id)!==companyId)return null;
  if(!exactSnapshot(expected.commercial,doc.commercial))return null;
  return {remote_id:remoteId,remote_revision:doc.revision,state:"draft",error_code:null};
}
// Entry is only reachable after existing platform operator membership and both
// management permissions have been checked. No tenant may call these actions.
// A successful request alone is not proof of validation. Match the exact
// stored UUID and reject conflicting model, environment, issuer or profile.
export function inspectNfseValidation(raw,previous,company){
 const candidates=[raw?.document,raw?.note,raw?.data?.document,raw?.data?.note,raw?.data,raw].filter(v=>v&&typeof v==="object"&&!Array.isArray(v));
 const doc=candidates.find(v=>v.id===previous.remote_id);
 const contextMatches=v=>(v.environment==null||Number(v.environment)===1)&&
   (v.model==null||String(v.model).toUpperCase()==="NFSE")&&
   (v.company_id==null||Number(v.company_id)===company)&&
   (typeof v.company!=="number"&&typeof v.company!=="string"||Number(v.company)===company)&&
   (v.series==null||String(v.series)===String(previous.payload?.series))&&
   (v.profile_id==null||String(v.profile_id)===String(previous.profile_id))&&
   (v.profile_version==null||String(v.profile_version)===String(previous.profile_version));
 const identity=!!doc&&candidates.every(v=>contextMatches(v)&&(v.id==null||v.id===previous.remote_id))&&
   (doc.revision==null||Number.isSafeInteger(doc.revision)&&doc.revision>=previous.remote_revision);
 const state=identity?classifyValidation(doc):"validation_unknown";
 const remoteState=identity&&["draft","created","prepared","validated","invalid","rejected","failed","validation_failed","authorized","queued","processing"].includes(doc.state??doc.status)?doc.state??doc.status:null;
 const unassigned=v=>v==null||v===""||v===0;
 const retryAllowed=identity&&remoteState==="draft"&&Number.isSafeInteger(doc.revision)&&doc.revision>=previous.remote_revision&&["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(doc,k)&&unassigned(doc[k]));
 return {patch:{state,error_code:state==="validation_unknown"?"VALIDATION_RESPONSE_UNRECOGNIZED":state==="validation_rejected"?"FISCAL_PROVIDER_VALIDATION_REJECTED":null,...(identity&&Number.isSafeInteger(doc.revision)?{remote_revision:doc.revision}:{})},diagnostic:{identityMatched:identity,remoteState,retryAllowed,response:describeValidationResponse(raw)}};
}
// issue_key is allocated at draft creation; issue_requested_at records transmission intent.
export function canRetryRejectedNfse(raw,previous,company){
 if(previous?.state!=="validation_rejected"||previous.issue_requested_at||previous.official_number||previous.access_key||previous.protocol||previous.rps_number||previous.cancel_state||previous.pending_save_payload)return false;
 const draft=inspectEditableDraft(raw,previous,company);
 return !!draft&&draft.revision===previous.remote_revision;
}
// Reconcile only the same, unnumbered standalone document. Accept remote text
// edits only if the complete non-text commercial snapshot remains identical.
export function reconcileStandaloneNfseTexts(raw,row,company){
 if(!row?.standalone_id||!["draft","validation_rejected","validation_unknown","validated"].includes(row.state)||row.issue_requested_at||row.official_number||row.access_key||row.protocol||row.rps_number||row.cancel_state||row.pending_save_payload)return null;
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!d||!["draft","validated"].includes(d.state)||!Number.isSafeInteger(d.revision)||d.revision<row.remote_revision||d.commercial?.items?.length!==1)return null;
 let payload=row.payload;
 try{
   if(d.revision>row.remote_revision)payload=buildNfseDescriptionRepair({...row,state:"draft"},{description:d.commercial.items[0].description,additional_information:d.commercial.additional_information??""});
 }catch{return null;}
 // The standalone operator may have corrected the address in the portal.
 // Accept only street/complement/city edits on a newer revision, never a
 // different tax ID, municipality, postal code, number, district or tax data.
 // The confirmed remote address is presented in the CRM review before issue.
 if(d.revision>row.remote_revision){
   const before=payload.commercial.customer?.address,after=d.commercial.customer?.address;
   if(before&&after&&typeof after==="object"&&!Array.isArray(after)){
     const textOk=(v,max)=>typeof v==="string"&&v.length<=max&&!/[<>]|[\p{Cc}\p{Cf}]/u.test(v);
     if(!textOk(after.street,120)||!after.street.trim())return null;
     for(const key of ["complement","city"])if(Object.hasOwn(after,key)&&!textOk(after[key],120))return null;
     const address={...before};
     for(const key of ["street","complement","city"]){if(Object.hasOwn(after,key))address[key]=after[key];else delete address[key];}
     payload={...payload,commercial:{...payload.commercial,customer:{...payload.commercial.customer,address}}};
   }
 }
 const proof=inspectEditableDraft({...d,state:"draft"},row,company,payload);
 if(!proof||proof.revision!==d.revision)return null;
 if(d.state==="validated"&&!projectNfseIssueDetail(raw,{...row,payload},company)?.canIssue)return null;
 return {state:d.state,remote_revision:d.revision,payload,error_code:null};
}
async function consultNfseValidation(provider,previous,company,{reconcile=false}={}){
 try{
   const raw=await provider.emission({operation:"detail",company,environment:1,payload:{id:previous.remote_id}});
   const inspected=inspectNfseValidation(raw,previous,company);
   if(previous.state==="validation_rejected")inspected.diagnostic.retryAllowed=canRetryRejectedNfse(raw,previous,company);
   if(reconcile&&previous.standalone_id){
     const patch=reconcileStandaloneNfseTexts(raw,previous,company);
     const details=describeNfseIssueDetail(raw,previous,company);
     const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
     const expected=previous.payload?.commercial;
     const actual=d?.commercial;
     const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
     const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
     // Log field names and comparison flags only, never commercial values or PII.
     const keys=["customer","competence","service_location","service_selection","payment","payments","item_profiles"];
     const itemFields=["quantity","unit_price","discount","catalog_code"];
     let textsValid=false;
     try{buildNfseDescriptionRepair({...previous,state:"draft"},{description:actual?.items?.[0]?.description,additional_information:actual?.additional_information??""});textsValid=true;}catch{}
     const comparison={localItemCount:expected?.items?.length??null,remoteItemCount:actual?.items?.length??null,remoteEventCount:Array.isArray(d?.events)?d.events.length:null,unnumberedFieldsPresent:["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(d??{},k)),textsValid,fieldMatches:Object.fromEntries(keys.map(k=>[k,eq(expected?.[k],actual?.[k])])),itemMatches:Object.fromEntries(itemFields.map(k=>[k,eq(expected?.items?.[0]?.[k],actual?.items?.[0]?.[k])])),extraCommercialFields:Object.keys(actual??{}).filter(k=>!Object.hasOwn(expected??{},k)&&k!=="additional_information").filter(k=>/^[a-z_]{1,40}$/.test(k)),missingCommercialFields:Object.keys(expected??{}).filter(k=>!Object.hasOwn(actual??{},k)&&k!=="additional_information").filter(k=>/^[a-z_]{1,40}$/.test(k)),customerMatches:Object.fromEntries(["name","tax_id","address"].map(k=>[k,eq(expected?.customer?.[k],actual?.customer?.[k])])),addressMatches:Object.fromEntries(["street","number","district","municipality","uf","postal_code","complement","city"].map(k=>[k,eq(expected?.customer?.address?.[k],actual?.customer?.address?.[k])]))};
     console.info(JSON.stringify({event:"nfse_standalone_validation_check",operationId:previous.id,...details,reconciled:!!patch,comparison}));
     if(patch)return {patch,diagnostic:{...inspected.diagnostic,retryAllowed:patch.state==="draft",reconciled:true}};
     // A mismatched validated snapshot must not become issuable locally.
     if(inspected.patch.state==="validated")return {...inspected,patch:{state:"validation_unknown",error_code:"FISCAL_DRAFT_EDIT_CONFLICT"},diagnostic:{...inspected.diagnostic,retryAllowed:false}};
   }
   return inspected;
 }catch(e){
   const diagnostic={providerStatus:e?.name==="FiscalProviderError"?e.status??0:0,providerCode:e?.name==="FiscalProviderError"?e.providerCode??null:null};
   if(reconcile)console.info(JSON.stringify({event:"nfse_standalone_validation_check",operationId:previous.id,...diagnostic}));
   return {patch:{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"},diagnostic};
 }
}
// Production NFS-e: never infer municipal authorization from HTTP success.
export function projectNfseIssueDetail(raw,row,company){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!d||d.id!==row.remote_id||Number(d.company_id)!==company||Number(d.environment)!==1||String(d.model).toUpperCase()!=="NFSE"||String(d.series)!==String(row.payload?.series)||String(d.profile_id)!==String(row.profile_id)||String(d.profile_version)!==String(row.profile_version)||!Number.isSafeInteger(d.revision)||d.revision<row.remote_revision)return null;
 const value=v=>typeof v==="string"&&v.trim().length<=100&&/^[A-Za-z0-9.\/_-]+$/.test(v.trim())?v.trim():Number.isSafeInteger(v)&&v>0?String(v):null;
 const protocol=value(d.protocol);
 const key=typeof d.access_key==="string"?d.access_key.trim().replace(/^NFS/,""):null;
 // National NFS-e: 7 municipality + 1 generator + 1 registration kind +
 // 14 federal registration + 13 official invoice number + 4 YYMM + 9 code + DV.
 // Require the actual issuer, a valid numeric key and the authorized provider state.
 const keyValid=!!key&&/^\d{50}$/.test(key)&&/^[12]2$/.test(key.slice(7,9))&&key.slice(9,23)===row.cnpj&&/^(0[1-9]|1[0-2])$/.test(key.slice(38,40))&&!/^0+$/.test(key.slice(23,36))&&(()=>{const rem=[...key.slice(0,49)].reverse().reduce((sum,d,i)=>sum+Number(d)*(2+i%8),0)%11;return Number(key[49])===(rem<2?0:11-rem)})();
 // NFS-e may distinguish the reserved RPS (number) from the official
 // municipal number (official_id). Never label an RPS as the NFS-e number.
 const official=value(d.official_id);
 const numericOfficial=official&&/^\d{1,30}$/.test(official)?official:null;
 const number=keyValid?key.slice(23,36):numericOfficial;
 const state=d.state;
 const allowed=["draft","validated","queued","processing","authorized","rejected","cancelled"];
 if(!allowed.includes(state))return null;
 if(state==="authorized"&&(!number||!keyValid&&!protocol))return null;
 if(state==="authorized"&&keyValid&&numericOfficial&&numericOfficial.replace(/^0+/,"")!==number.replace(/^0+/,""))return null;
 if(["authorized","cancelled"].includes(state)&&row.access_key&&(!keyValid||row.access_key!==key))return null;
 if(state==="cancelled"&&(!row.official_number||!number||number!==row.official_number||!row.access_key&&(!row.protocol||protocol!==row.protocol)))return null;
 const unnumbered=["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(d,k)&&(d[k]==null||d[k]===""||d[k]===0));
 // Verify unchanged commercial values before making the first fiscal request.
 const normalize=v=>Array.isArray(v)?v.map(normalize):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,normalize(v[k])])):v;
 const sameCommercial=JSON.stringify(normalize(d.commercial))===JSON.stringify(normalize(row.payload?.commercial));
 return {state,revision:d.revision,protocol,number:state==="authorized"?number:null,accessKey:state==="authorized"&&keyValid?key:null,rpsNumber:value(d.number),canIssue:state==="validated"&&unnumbered&&sameCommercial};
}
export function describeNfseIssueDetail(raw,row,company){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 const symbolic=v=>typeof v==="string"&&/^[a-zA-Z0-9_-]{1,48}$/.test(v)?v:null;
 const present=v=>v!=null&&v!==""&&v!==0;
 const type=v=>v===null?"null":Array.isArray(v)?"array":typeof v;
 return {identityMatched:d?.id===row.remote_id,companyMatched:Number(d?.company_id)===company,environmentMatched:Number(d?.environment)===1,modelMatched:String(d?.model).toUpperCase()==="NFSE",seriesMatched:String(d?.series)===String(row.payload?.series),profileMatched:String(d?.profile_id)===String(row.profile_id)&&String(d?.profile_version)===String(row.profile_version),revision:Number.isSafeInteger(d?.revision)?d.revision:null,remoteState:symbolic(d?.state),retryUnsent:d?.can_retry_unsent===true,numberType:type(d?.number),officialIdType:type(d?.official_id),officialIdNumeric:typeof d?.official_id==="number"&&Number.isSafeInteger(d.official_id)||typeof d?.official_id==="string"&&/^\d{1,30}$/.test(d.official_id),protocolType:type(d?.protocol),protocolPresent:present(d?.protocol),accessKeyPresent:present(d?.access_key),availableDocumentsType:type(d?.available_documents)};
}
// Recover only a uniquely identified, officially authorized cancellation event.
export function matchedNfseCancellationSequence(events,row){
 if(!Array.isArray(events)||!row)return null;
 const matches=events.filter(e=>e?.kind==="cancel"&&(row.cancel_sequence?Number(e.sequence)===row.cancel_sequence:typeof row.cancel_key==="string"&&!!row.cancel_state&&e.idempotency_key===row.cancel_key));
 if(matches.length!==1||matches[0].state!=="authorized")return null;
 const seq=Number(matches[0].sequence);
 return Number.isSafeInteger(seq)&&seq>0&&seq<10000?seq:null;
}
// Only accept reason codes explicitly advertised by the authenticated provider.
export function nfseCancelOptions(raw){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 const entries=Array.isArray(d?.available_events)?d.available_events:[];
 const allowed=e=>e==="cancel"||e&&typeof e==="object"&&e.kind==="cancel"&&[e.available,e.allowed,e.enabled].includes(true)&&![e.available,e.allowed,e.enabled].includes(false);
 if(!entries.some(allowed)||entries.some(e=>e&&typeof e==="object"&&e.kind==="cancel"&&[e.available,e.allowed,e.enabled].includes(false)))return [];
 // New provider contract: per-note, per-environment options carry the exact
 // municipal codes. Never reuse codes across municipalities or force a blocked event.
 const options=d?.event_options,cancel=options?.cancel;
 let codes;
 if(options!=null){
  if(String(options.model).toUpperCase()!=="NFSE"||Number(options.environment)!==Number(d.environment)||typeof options.provider!=="string"||options.provider!==d.provider||cancel?.supported!==true||cancel?.available!==true||!Array.isArray(cancel.blocking_reasons)||cancel.blocking_reasons.length||!Array.isArray(cancel.reason_codes))return [];
  if(cancel.reason_codes_status==="reference_only_not_enabled")return [];
  codes=cancel.reason_codes.filter(x=>x?.status!=="reference_only_not_enabled"&&x?.reason_codes_status!=="reference_only_not_enabled");
 }else{
  const available=entries.find(e=>typeof e==="object"&&allowed(e));
  codes=Array.isArray(available?.reason_codes)?available.reason_codes:[];
 }
 if(codes.length>100)return [];
 const projected=codes.flatMap(x=>{
  const label=x?.name??x?.label;
  if(!x||typeof x!=="object"||!["string","number"].includes(typeof x.code)||!/^\d{1,8}$/.test(String(x.code))||typeof label!=="string"||!label.trim()||label.length>150||/[\p{Cc}\p{Cf}]/u.test(label))return [];
  const restriction=typeof x.municipal_restriction==="string"&&x.municipal_restriction.length<=500&&!/[\p{Cc}\p{Cf}]/u.test(x.municipal_restriction)?x.municipal_restriction.trim():null;
  return [{code:String(x.code),value:x.code,label:label.trim(),...(restriction?{restriction}:{})}];
 });
 return new Set(projected.map(x=>x.code)).size===projected.length?projected:[];
}

export function nfseCancellationReasons(raw,location){
 const doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 const municipal=String(location??"")==="2800308"&&/webiss/i.test(String(doc?.provider??""));
 return nfseCancelOptions(raw).filter(r=>!municipal||["1","2","4"].includes(r.code)).map(r=>({...r,municipal,requiresOperationNotCompleted:!municipal||r.code==="2"}));
}
export function buildNfseCancelEvent(reason,body){
 const text=typeof body.eventText==="string"?body.eventText.trim():"";
 const bytes=new TextEncoder().encode(text).length;
 if(!reason||body.attest!==true||reason.municipal&&body.municipalRequirementsConfirmed!==true||reason.requiresOperationNotCompleted&&body.operationNotCompleted!==true||bytes<15||bytes>255||/[\p{Cc}\p{Cf}]/u.test(text))reject("FISCAL_EVENT_NOT_AVAILABLE");
 return {text,reason_code:reason.municipal?Number(reason.code):reason.value,...(reason.municipal?{municipal_requirements_confirmed:true}:{}),...(reason.requiresOperationNotCompleted?{operation_not_completed:true}:{})};
}

const goodsFields="id,order_draft_id,state,remote_id,remote_revision,official_number,access_key,protocol,error_code,created_at,updated_at";
export function projectGoodsProductionDetail(raw,row,company){
 const d=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
 if(!d||d.id!==row.remote_id||Number(d.company_id)!==company||Number(d.environment)!==1||String(d.model)!==row.model||String(d.series)!==String(row.payload?.series)||!Number.isSafeInteger(d.revision)||d.revision<(row.remote_revision??0))return null;
 const state=d.state;
 if(!["draft","validated","queued","processing","authorized","rejected","cancelled","failed","validation_rejected"].includes(state))return null;
 const profileMatched=String(d.profile_id)===String(row.profile_id)&&String(d.profile_version)===String(row.profile_version)&&(!row.payload.item_profiles||exactSnapshot(row.payload.item_profiles,d.item_profiles));
 const commercialMatched=exactSnapshot(row.payload.commercial,d.commercial);
 const number=d.number==null?null:String(d.number);
 const protocol=typeof d.protocol==="string"&&/^\d{10,30}$/.test(d.protocol)?d.protocol:null;
 const key=typeof d.access_key==="string"?d.access_key.trim().replace(/^NFe/,""):null;
 const keyValid=!!key&&/^\d{44}$/.test(key)&&key.slice(6,20)===row.cnpj&&key.slice(20,22)===row.model&&Number(key.slice(22,25))===Number(row.payload.series)&&(()=>{const rem=[...key.slice(0,43)].reverse().reduce((sum,v,i)=>sum+Number(v)*(2+i%8),0)%11;return Number(key[43])===(rem<2?0:11-rem)})();
 const official=keyValid?String(Number(key.slice(25,34))):null;
 if(["authorized","cancelled"].includes(state)&&(!profileMatched||!commercialMatched||!keyValid||!protocol||!official||official==="0"||number!==null&&Number(number)!==Number(official)||row.access_key&&row.access_key!==key))return null;
 const unassigned=["number","official_id","access_key","protocol"].every(k=>Object.hasOwn(d,k)&&(d[k]==null||d[k]===""||d[k]===0));
 return {state,revision:d.revision,profileMatched,commercialMatched,canIssue:state==="validated"&&profileMatched&&commercialMatched&&unassigned,canValidate:state==="draft"&&commercialMatched&&unassigned,number:official,protocol,accessKey:keyValid?key:null};
}
async function nfseAuthorizedFile(provider,row,company,kind){
 if(!["authorized","pdf"].includes(kind))reject("INVALID_FILE_KIND");
 const file=await readStoredEmission(provider,{company,environment:1,id:row.remote_id,kind});
 return verifiedFiscalFile(file,kind,(row.model==="55"?"nfe-":row.model==="65"?"nfce-":"nfse-")+row.official_number+(kind==="pdf"?".pdf":".xml"));
}
async function editFingerprint(fingerprint,row){
 return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([fingerprint,row.remote_id,row.remote_revision]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function recoverProductionDraft({provider,company,row,body,transition}){
 if(!row||row.remote_id||!["create_uncertain","creating"].includes(row.state)||row.state==="creating"&&Date.now()-Date.parse(row.updated_at)<120000)reject("OPERATION_CONFLICT");
 const raw=await provider.emission({operation:"list",company,environment:1});
 const summary=productionRecoveryCandidates(raw,row,company);
 if(body.action.endsWith("_list"))return summary;
 if(body.confirm!==true||!summary.recognized||!summary.candidates.some(x=>x.id===body.remoteId))reject("RECOVERY_CONFIRMATION_REQUIRED");
 const detail=await provider.emission({operation:"detail",company,environment:1,payload:{id:body.remoteId}});
 const patch=matchProductionRecovery(detail,row,body.remoteId,company);
 if(!patch)reject("RECOVERY_DRAFT_NOT_MATCHED");
 return transition(row,patch);
}
export async function handleNfeAdmin({admin,provider,account,companies,body,actorId,linkedDraftId=null,nfseContext=null,eventPermitted}){
  if(!uuid.test(body.organizationId||""))reject("INVALID_ORGANIZATION");
  const [org,binding,module]=await Promise.all([
    admin.from("organizations").select("document").eq("id",body.organizationId).eq("status","active").maybeSingle(),
    admin.from("fiscal_organization_bindings").select("id,organization_id,account_id,cnpj,is_enabled").eq("organization_id",body.organizationId).eq("account_id",account.id).eq("is_enabled",true).maybeSingle(),
    admin.from("organization_modules").select("module_key").eq("organization_id",body.organizationId).eq("module_key","fiscal").eq("is_enabled",true).maybeSingle()
  ]);
  const b=result(binding),o=result(org);
  if(!b||!o||!result(module)||norm(o.document)!==b.cnpj)reject("FISCAL_BINDING_REQUIRED");
  const a=result(await admin.from("fiscal_provider_accounts").select("id,is_active,inventory_verified_at,session_revision").eq("id",account.id).maybeSingle());
  const inventory=result(await admin.from("fiscal_account_cnpjs").select("cnpj,verified_at").eq("account_id",a?.id||account.id));
  const own=inventory?.find(i=>i.cnpj===b.cnpj&&i.verified_at);
  if(!a?.is_active||!a.inventory_verified_at||a.session_revision!==account.session_revision||!own)reject("ACCOUNT_NOT_VERIFIED");
  if(!Array.isArray(companies)||companies.filter(c=>c.cnpj===b.cnpj).length!==1)reject("CNPJ_NOT_AUTHORIZED_BY_PROVIDER");
  let issuer=result(await admin.from("fiscal_homologation_issuers").select("*").eq("binding_id",b.id).maybeSingle());
  const scope={binding_id:b.id,organization_id:b.organization_id,account_id:b.account_id,cnpj:b.cnpj};
  const panelAllowed=companies.length===1&&inventory.length===1;
  async function bootstrap(id,source,includeService=false,environment=2){
    const raw=await provider.emission({operation:"bootstrap",company:id,environment});
    const diag=summarizeEmissionBootstrap(raw,b.cnpj,id);
    if(diag.identity==="mismatch")reject("EMITTER_ID_MISMATCH");
    if(diag.identity!=="confirmed"&&!(source==="single_company_panel"&&panelAllowed))reject("EMITTER_IDENTITY_UNVERIFIED");
    const profiles=normalizeNfeProfiles(raw?.catalog?.profiles);
    const model=raw?.launch?.diagnosis?.models?.["55"];
    const series=Array.isArray(model?.series)?model.series.map(s=>String(s?.series??"")).filter(s=>/^\d{1,3}$/.test(s)):[];
    return {identity:diag.identity,ready:model?.available===true&&model?.status==="ready",profiles,profileFields:diag.profileFields,productSchema:describeNfeProductSchema(raw?.catalog?.profiles),taxCatalog:projectCatalogTaxData(raw?.catalog?.profiles),series,...(includeService?{serviceDiagnosis:diag.models?.NFSE??diag.models?.nfse??null,consumerDiagnosis:diag.models?.["65"]??diag.models?.nfce??null,goodsDiagnosis:diag.models?.["55"]??diag.models?.nfe??null,consumerProfiles:normalizeNfeProfiles(raw?.catalog?.profiles,"65"),goodsProfiles:Array.isArray(raw?.catalog?.profiles)?raw.catalog.profiles.filter(p=>["55","65"].includes(String(p?.model??p?.modelo))).slice(0,60).map(p=>({model:String(p.model??p.modelo),id:validIdentifier(p.id??p.profile_id)?p.id??p.profile_id:null,version:validIdentifier(p.version??p.profile_version)?p.version??p.profile_version:null,label:labelText(p.label)})):[],serviceProfiles:Array.isArray(raw?.catalog?.profiles)?raw.catalog.profiles.filter(p=>String(p?.model??p?.modelo??"").toUpperCase()==="NFSE").slice(0,30).map(p=>({id:validIdentifier(p.id??p.profile_id)?p.id??p.profile_id:null,version:validIdentifier(p.version??p.profile_version)?p.version??p.profile_version:null,label:labelText(p.label??p.service_name),serviceCodes:{nbs:typeof p.service?.cNBS==="string"&&/^[0-9.]{1,24}$/.test(p.service.cNBS)?p.service.cNBS:null,nationalCode:typeof p.service?.cTribNac==="string"&&/^[0-9.]{1,24}$/.test(p.service.cTribNac)?p.service.cTribNac:null},fields:describePreparationOptions(p)})):[]}: {})};
  }
  if(body.action==="nfe_bind"){
    const id=integer(body.emitterId);
    if(!id||body.confirm!==true||body.confirmedCnpj!==b.cnpj)reject("EMITTER_CONFIRMATION_REQUIRED");
    if(issuer&&integer(issuer.external_company_id)!==id)reject("EMITTER_CHANGE_REQUIRES_REVIEW");
    const data=await bootstrap(id,panelAllowed?"single_company_panel":"provider");
    const source=data.identity==="confirmed"?"provider":"single_company_panel";
    const row={...scope,external_company_id:id,session_revision:a.session_revision,verified_by:actorId,verified_at:new Date().toISOString(),identity_source:source};
    // Existing issuer ID is immutable in this flow; reject races via insert
    // unique constraints, and compare-and-swap the previous session revision.
    if(issuer){
      issuer=result(await admin.from("fiscal_homologation_issuers").update(row).eq("binding_id",b.id).eq("external_company_id",id).eq("session_revision",issuer.session_revision).select("*").maybeSingle());
    }else issuer=result(await admin.from("fiscal_homologation_issuers").insert(row).select("*").single());
    if(!issuer)reject("EMITTER_BINDING_CONFLICT");
    return {issuerId:id,identitySource:source,...data};
  }
  if(!issuer||issuer.session_revision!==a.session_revision||issuer.organization_id!==b.organization_id||issuer.account_id!==a.id||issuer.cnpj!==b.cnpj)reject("EMITTER_BINDING_REQUIRED");
  const id=integer(issuer.external_company_id);
  if(!id)reject("EMITTER_BINDING_REQUIRED");
  if(issuer.identity_source==="single_company_panel"&&!panelAllowed)reject("EMITTER_IDENTITY_UNVERIFIED");
  const table=()=>admin.from("fiscal_homologation_operations");
  const scoped=q=>q.eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",a.id).eq("cnpj",b.cnpj).eq("external_company_id",id);
  if(["goods_preparation","goods_prepare","goods_production_status","goods_production_prepare"].includes(body.action)){
    const model=body.fiscalModel;
    const saving=["goods_prepare","goods_production_prepare"].includes(body.action);
    const environment=body.action.startsWith("goods_production_")?1:2;
    if(!["55","65"].includes(model)||saving&&model!=="55")reject("GOODS_PREPARATION_INVALID_MODEL");
    let data=await bootstrap(id,issuer.identity_source,true,environment);
    let preparation=null,review=null,providerStatus=null,providerCode=null,saved=false;
    try{
      const options=await provider.emission({operation:"nfe_preparation_options",company:id,environment,payload:{model}});
      if(norm(options?.company?.cnpj)!==b.cnpj)reject("EMITTER_ID_MISMATCH");
      if(options?.environment!==environment)reject("GOODS_PREPARATION_CONTEXT_UNVERIFIED");
      if(model==="55"&&goodsModelIdentity(options,model).mismatch)reject("GOODS_PREPARATION_CONTEXT_UNVERIFIED");
      preparation=describePreparationOptions(options);
      review=projectGoodsPreparation(options,model,environment);
      if(saving){
        const payload=buildGoodsPreparationPayload(options,model,body.fields,body.expectedVersion,body.confirm,environment);
        await provider.emission({operation:"prepare_nfe",company:id,environment,payload,confirm:true});
        const after=await provider.emission({operation:"nfe_preparation_options",company:id,environment,payload:{model}});
        if(norm(after?.company?.cnpj)!==b.cnpj||after?.environment!==environment||!goodsModelIdentity(after,model).match)reject("GOODS_PREPARATION_RESULT_UNCERTAIN");
        review=projectGoodsPreparation(after,model,environment);
        if(!review||review.expectedVersion===null||review.expectedVersion<=body.expectedVersion||!Object.entries(payload.fields).every(([k,v])=>after.fields?.[k]===v))reject("GOODS_PREPARATION_RESULT_UNCERTAIN");
        preparation=describePreparationOptions(after);
        data=await bootstrap(id,issuer.identity_source,true,environment);
        saved=true;
      }
    }catch(error){
      if(saving||["EMITTER_ID_MISMATCH","GOODS_PREPARATION_CONTEXT_UNVERIFIED"].includes(error?.message))throw error;
      providerStatus=error?.name==="FiscalProviderError"?error.status??0:0;
      providerCode=error?.name==="FiscalProviderError"?error.providerCode??null:null;
    }
    const diagnosis=model==="55"?data.goodsDiagnosis:data.consumerDiagnosis;
    const profiles=data.goodsProfiles.filter(p=>p.model===model);
    console.info(JSON.stringify({event:"goods_preparation_diagnosis",model,issuerId:id,profileCount:profiles.length,preparation,providerStatus,providerCode,canPrepare:review?.canPrepare??false,saved}));
    return {issuerId:id,environment,model,serviceDiagnosis:diagnosis,serviceProfiles:profiles,preparation,review,providerStatus,providerCode,productionEnabled:environment===1&&diagnosis?.available===true&&diagnosis.status==="ready",saved};
  }
  // Production consultation is deliberately separate from homologation writes.
  // Never copy an RPS series or profile version across environments.
  if(["nfse_draft_preview","nfse_draft_create","nfse_draft_validate","nfse_draft_check","nfse_draft_issue","nfse_draft_process","nfse_draft_download","nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","nfse_cancel_download","nfse_recovery_list","nfse_recovery_link","nfse_draft_edit_preview","nfse_draft_save","nfse_draft_reconcile","nfse_draft_retry_unsent"].includes(body.action)){
    const standalone=nfseContext?.sourceType==="standalone";
    if(!nfseContext||(!standalone&&!fullUuid.test(linkedDraftId||""))||(standalone&&linkedDraftId!==null)||!fullUuid.test(nfseContext.orderId||""))reject("FISCAL_ACCESS_DENIED");
    const {orderId,sourceUpdatedAt,commercial:input}=nfseContext;
    const table=()=>admin.from("fiscal_nfse_production_drafts");
    const scoped=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",a.id).eq("cnpj",b.cnpj).eq(standalone?"standalone_id":"service_order_id",orderId);
    const fields="id,state,remote_id,remote_revision,error_code,created_at,updated_at,issue_enabled,official_number,protocol,access_key,rps_number,cancel_state";
    const previous=result(await scoped(table().select("*")).neq("state","discarded").maybeSingle());
    if(["nfse_recovery_list","nfse_recovery_link"].includes(body.action)){
      if(!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision)reject("OPERATION_CONFLICT");
      return recoverProductionDraft({provider,company:id,row:previous,body,transition:async(row,patch)=>{
        const linked=result(await scoped(table().update({...patch,updated_at:new Date().toISOString(),updated_by:actorId})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).is("remote_id",null).select(fields).maybeSingle());
        if(!linked)reject("OPERATION_CONFLICT");return linked;
      }});
    }
    const editCurrent=async()=>{const row=result(await scoped(table().select(fields)).eq("id",previous.id).maybeSingle());if(!row)reject("OPERATION_NOT_AVAILABLE");return row};
    const editTransition=async(row,patch)=>{const next=result(await scoped(table().update({...patch,updated_at:new Date().toISOString(),updated_by:actorId})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).select(fields).maybeSingle());if(!next)reject("OPERATION_CONFLICT");return next};
    if(body.action==="nfse_draft_check"&&previous&&["editing","edit_uncertain"].includes(previous.state)){
      if(previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision)reject("OPERATION_CONFLICT");
      return checkProductionDraftSave({provider,company:id,row:previous,transition:editTransition,current:editCurrent});
    }
    const issueStates=["issuing","queued","processing","awaiting_confirmation","issue_uncertain","authorized","rejected","cancelled"];
    const issueAction=["nfse_draft_issue","nfse_draft_process","nfse_draft_retry_unsent","nfse_draft_reconcile","nfse_draft_download","nfse_cancel_status","nfse_cancel_send","nfse_cancel_process","nfse_cancel_download"].includes(body.action);
    if(issueAction||body.action==="nfse_draft_check"&&previous&&issueStates.includes(previous.state)){
      if(!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision||!fullUuid.test(previous.remote_id||""))reject("OPERATION_CONFLICT");
      const current=async()=>{const row=result(await scoped(table().select(fields)).eq("id",previous.id).maybeSingle());if(!row)reject("OPERATION_NOT_AVAILABLE");return row;};
      const transition=async(row,patch)=>{
        const updated=result(await scoped(table().update({...patch,updated_at:new Date().toISOString(),updated_by:actorId})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).select(fields).maybeSingle());
        if(!updated)reject("OPERATION_CONFLICT");return updated;
      };
      const rawDetail=()=>provider.emission({operation:"detail",company:id,environment:1,payload:{id:previous.remote_id}});
      const storedDetail=()=>readStoredEmission(provider,{company:id,environment:1,id:previous.remote_id});
      const detail=async()=>projectNfseIssueDetail(await rawDetail(),previous,id);
      const sync=async(row)=>{
        let d,diagnostic;
        try{const raw=await storedDetail();diagnostic=describeNfseIssueDetail(raw,previous,id);d=projectNfseIssueDetail(raw,previous,id);}
        catch(e){return {...await current(),diagnostic:{providerStatus:e?.status??0,providerCode:e?.providerCode??null,phase:e?.phase??null}}}
        if(!d||d.revision<row.remote_revision)return {...await current(),diagnostic};
        // Never regress an already authorized or cancelled document on a stale read.
        if(row.state==="cancelled"||row.state==="authorized"&&d.state!=="cancelled"&&d.state!=="authorized")return current();
        if(!["authorized","cancelled","rejected","queued","processing"].includes(d.state))return {...await current(),diagnostic};
        if(d.state==="cancelled"&&!row.official_number)return current();
        const state=d.state==="processing"?"awaiting_confirmation":d.state==="queued"&&row.state!=="queued"?"awaiting_confirmation":d.state;
        return {...await transition(row,{state,...(state==="cancelled"&&previous.cancel_state?{cancel_state:"authorized"}:{}),remote_revision:d.revision,error_code:null,...(d.number?{official_number:d.number}:{}),...(d.protocol?{protocol:d.protocol}:{}),...(d.accessKey?{access_key:d.accessKey}:{}),...(d.rpsNumber?{rps_number:d.rpsNumber}:{})}),diagnostic};
      };
      if(body.action==="nfse_cancel_download"){
        if(previous.state!=="cancelled"||previous.cancel_state!=="authorized"||!Number.isSafeInteger(previous.cancel_sequence)||previous.cancel_sequence<1)reject("FISCAL_EVENT_NOT_AVAILABLE");
        const raw=await rawDetail(),d=projectNfseIssueDetail(raw,previous,id),doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
        const event=Array.isArray(doc?.events)?doc.events.find(e=>e?.kind==="cancel"&&Number(e.sequence)===previous.cancel_sequence&&e.state==="authorized"):null;
        if(d?.state!=="cancelled"||!event)reject("FISCAL_EVENT_CONTEXT_UNVERIFIED");
        return verifiedFiscalFile(await readStoredEmission(provider,{company:id,environment:1,id:previous.remote_id,kind:"event",sequence:previous.cancel_sequence}),"event","nfse-cancelamento-"+previous.remote_id+"-"+previous.cancel_sequence+".xml");
      }
      if(["nfse_cancel_status","nfse_cancel_send","nfse_cancel_process"].includes(body.action)){
        if(!["authorized","cancelled"].includes(previous.state))reject("DOCUMENT_NOT_AUTHORIZED");
        const raw=await rawDetail(),d=projectNfseIssueDetail(raw,previous,id);
        const doc=raw?.document??raw?.note??raw?.data?.document??raw?.data??raw;
        if(!d||!["authorized","cancelled"].includes(d.state))reject("FISCAL_EVENT_CONTEXT_UNVERIFIED");
        if(d.state==="cancelled"){
          const sequence=matchedNfseCancellationSequence(doc.events,previous);
          const patch={state:"cancelled",error_code:null,remote_revision:d.revision,...(sequence?{cancel_state:"authorized",cancel_sequence:sequence}:{})};
          const changed=previous.state!=="cancelled"||d.revision!==previous.remote_revision||sequence&&(previous.cancel_sequence!==sequence||previous.cancel_state!=="authorized");
          const row=changed?await transition(previous,patch):await current();
          return {...row,cancelOptions:[]};
        }
        if(previous.state!=="authorized"||d.number!==previous.official_number||d.accessKey!==previous.access_key||d.protocol!==previous.protocol)reject("FISCAL_EVENT_CONTEXT_UNVERIFIED");
        const reasons=nfseCancellationReasons(raw,previous.payload?.commercial?.service_location);
        const events=Array.isArray(doc.events)?doc.events:null;
        const event=events?.find(x=>x?.kind==="cancel"&&(previous.cancel_sequence?Number(x.sequence)===previous.cancel_sequence:x.idempotency_key===previous.cancel_key));
        const sequence=Number(event?.sequence);
        const validSequence=Number.isSafeInteger(sequence)&&sequence>0&&sequence<10000;
        if(body.action==="nfse_cancel_status"){
          if(previous.cancel_state&&event&&validSequence&&["queued","pending","prepared","rejected"].includes(event.state)&&["sending","uncertain","queued"].includes(previous.cancel_state)){
            const state=event.state==="rejected"?"rejected":"queued";
            return {...await transition(previous,{cancel_state:state,cancel_sequence:sequence}),cancelOptions:[]};
          }
          if(previous.cancel_state&&event?.state==="rejected"&&previous.cancel_state!=="authorized"&&previous.cancel_state!=="rejected")return {...await transition(previous,{cancel_state:"rejected"}),cancelOptions:[]};
          return {...await current(),cancelOptions:previous.cancel_state?[]:reasons.map(({code,label,restriction,municipal,requiresOperationNotCompleted})=>({code,label,municipal,requiresOperationNotCompleted,...(restriction?{restriction}:{})}))};
        }
        if(body.confirm!==true||!fullUuid.test(previous.cancel_key||"")||!events)reject("CONFIRMATION_REQUIRED");
        if(body.action==="nfse_cancel_send"){
          const reason=reasons.find(x=>x.code===String(body.reasonCode));
          if(previous.cancel_state||events.some(x=>!["authorized","rejected"].includes(x?.state)))reject("FISCAL_EVENT_NOT_AVAILABLE");
          const payload=buildNfseCancelEvent(reason,body);
          const text=payload.text;
          const claim=await transition(previous,{cancel_state:"sending",cancel_requested_at:new Date().toISOString(),cancel_requested_by:actorId,cancel_reason:text,cancel_reason_code:reason.code});
          let response;try{response=await provider.emission({operation:"event",company:id,environment:1,payload:{id:previous.remote_id,kind:"cancel",event:payload},confirm:true,key:previous.cancel_key});}
          catch{return transition(claim,{cancel_state:"uncertain"})}
          const resultEvent=response?.event??response;
          const seq=Number(resultEvent?.sequence);
          if(resultEvent?.kind!=="cancel"||!Number.isSafeInteger(seq)||seq<1||seq>=10000)return transition(claim,{cancel_state:"uncertain"});
          return transition(claim,{cancel_state:"queued",cancel_sequence:seq});
        }
        if(previous.cancel_state!=="queued"||!event||!validSequence||!["queued","pending","prepared"].includes(event.state)||events.filter(x=>!["authorized","rejected"].includes(x?.state)).length!==1)reject("FISCAL_EVENT_QUEUE_UNVERIFIED");
        const claim=await transition(previous,{cancel_state:"processing"});
        try{await provider.emission({operation:"process_pending",company:id,environment:1,payload:{id:previous.remote_id},confirm:true});}
        catch{return transition(claim,{cancel_state:"awaiting_confirmation"})}
        return sync(await transition(claim,{cancel_state:"awaiting_confirmation"}));
      }
      if(body.action==="nfse_draft_reconcile"){
        if(body.confirm!==true||!canReconcileAracaju(await storedDetail(),previous,id))reject("FISCAL_RECONCILIATION_NOT_AVAILABLE");
        const claim=await transition(previous,{state:"awaiting_confirmation",error_code:null});
        try{await provider.emission({operation:"reconcile",company:id,environment:1,payload:{id:previous.remote_id},confirm:true});}catch{return {...await current(),diagnostic:{reconciliationUncertain:true}};}
        return sync(claim);
      }
      if(body.action==="nfse_draft_retry_unsent"){
        if(previous.issue_enabled!==true||body.confirm!==true||previous.source_updated_at!==sourceUpdatedAt)reject("CONFIRMATION_REQUIRED");
        const proof=unsentRetryEvidence(await provider.emission({operation:"panel_detail",company:id,environment:1,payload:{id:previous.remote_id}}),previous,id);
        if(!proof)reject("FISCAL_UNSENT_RETRY_UNAVAILABLE");
        const claim=await transition(previous,{state:"issuing",error_code:null});
        try{await provider.emission({operation:"issue",company:id,environment:1,payload:{id:previous.remote_id},confirm:true,key:previous.issue_key});}catch{return sync(await transition(claim,{state:"issue_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"}));}
        return transition(claim,{state:"queued",error_code:null});
      }
      if(body.action==="nfse_draft_check"){
        // Avoid racing an active write; a stranded claim may be reconciled after two minutes.
        if(["issuing","processing"].includes(previous.state)&&Date.now()-Date.parse(previous.updated_at)<120000)return current();
        const checked=await sync(previous);
        if(!["issue_uncertain","awaiting_confirmation"].includes(checked.state))return checked;
        try{const proof=unsentRetryEvidence(await provider.emission({operation:"panel_detail",company:id,environment:1,payload:{id:previous.remote_id}}),previous,id);return {...checked,diagnostic:{...checked.diagnostic,retryUnsent:!!proof}};}catch{return {...checked,diagnostic:{...checked.diagnostic,retryUnsent:false}};}
      }
      if(body.action==="nfse_draft_download"){
        if(previous.state!=="authorized")reject("DOCUMENT_NOT_AUTHORIZED");
        const d=await detail();
        if(d?.state!=="authorized"||d.number!==previous.official_number||d.protocol!==previous.protocol||!!previous.access_key&&d.accessKey!==previous.access_key)reject("DOCUMENT_NOT_AUTHORIZED");
        return nfseAuthorizedFile(provider,previous,id,body.kind);
      }
      if(previous.issue_enabled!==true||body.confirm!==true||previous.source_updated_at!==sourceUpdatedAt||!fullUuid.test(previous.issue_key||""))reject("CONFIRMATION_REQUIRED");
      const process=async(row)=>{
        const claim=await transition(row,{state:"processing",error_code:null});
        try{
          await provider.emission({operation:"process_pending",company:id,environment:1,payload:{id:previous.remote_id},confirm:true});
        }catch{
          const uncertain=await transition(claim,{state:"awaiting_confirmation",error_code:"FISCAL_RESULT_UNCERTAIN"});
          return sync(uncertain);
        }
        return sync(await transition(claim,{state:"awaiting_confirmation",error_code:null}));
      };
      if(body.action==="nfse_draft_process"){
        if(!["queued","awaiting_confirmation","issue_uncertain"].includes(previous.state)||!canProcessQueuedNote(await rawDetail(),previous,id))reject("FISCAL_EVENT_QUEUE_UNVERIFIED");
        return process(previous);
      }
      if(previous.state!=="validated")reject("OPERATION_CONFLICT");
      const d=await detail();
      if(d?.canIssue!==true)reject("FISCAL_NFSE_ISSUE_REVIEW_REQUIRED");
      const data=await bootstrap(id,issuer.identity_source,true,1);
      if(data.serviceDiagnosis?.available!==true||data.serviceDiagnosis?.status!=="ready"||!data.serviceProfiles.some(p=>String(p.id)===previous.profile_id&&String(p.version)===previous.profile_version)||!data.serviceDiagnosis.series?.some(s=>String(s.series)===previous.payload.series))reject("MODEL_NOT_READY");
      const claim=await transition(previous,{state:"issuing",remote_revision:d.revision,issue_requested_at:new Date().toISOString(),issued_by:actorId,error_code:null});
      try{
        await provider.emission({operation:"issue",company:id,environment:1,payload:{id:previous.remote_id},confirm:true,key:previous.issue_key});
      }catch{
        const uncertain=await transition(claim,{state:"issue_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"});
        return sync(uncertain);
      }
      const queued=await transition(claim,{state:"queued",error_code:null});
      return process(queued);
    }
    if(body.action==="nfse_draft_check"){
      if(!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision||!fullUuid.test(previous.remote_id||"")||!["validation_unknown","validation_rejected","validated","draft"].includes(previous.state))reject("OPERATION_CONFLICT");
      const checked=await consultNfseValidation(provider,previous,id,{reconcile:true});
      // A read-only query can confirm a validated or rejected result. A
      // stale/nonrecognized response never downgrades a proven state.
      const patch=checked.patch.state==="validation_unknown"?{}:checked.patch;
      if(Object.keys(patch).length){
        const done=result(await scoped(table().update({...patch,updated_at:new Date().toISOString(),updated_by:actorId})).eq("id",previous.id).eq("state",previous.state).eq("remote_id",previous.remote_id).eq("updated_at",previous.updated_at).select(fields).maybeSingle());
        if(!done)reject("OPERATION_CONFLICT");
        return {...done,diagnostic:checked.diagnostic,...(checked.patch.payload?{fiscalDescription:checked.patch.payload.commercial.items[0].description,fiscalAdditionalInformation:checked.patch.payload.commercial.additional_information??""}:{})};
      }
      const current=result(await scoped(table().select(fields)).eq("id",previous.id).maybeSingle());
      if(!current)reject("OPERATION_NOT_AVAILABLE");
      return {...current,diagnostic:checked.diagnostic};
    }
    if(body.repairDescription===true&&["nfse_draft_edit_preview","nfse_draft_save"].includes(body.action)){
      if(!standalone||body.consolidateServices===true||!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision||previous.source_updated_at!==sourceUpdatedAt)reject("OPERATION_CONFLICT");
      const payload=buildNfseDescriptionRepair(previous,body.commercial);
      const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([payload,previous.id,previous.remote_revision,previous.source_updated_at,"description_repair"]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
      return reviseProductionDraft({provider,company:id,row:previous,payload,profileId:previous.profile_id,profileVersion:previous.profile_version,body,fingerprint,transition:editTransition,current:editCurrent});
    }
    if(body.consolidateServices===true&&["nfse_draft_edit_preview","nfse_draft_save"].includes(body.action)){
      if(!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision||previous.source_updated_at!==sourceUpdatedAt||previous.payload?.model!=="NFSE"||previous.payload.commercial.items?.length<2)reject("OPERATION_CONFLICT");
      // Repair the exact persisted snapshot: never recalculate competence,
      // municipality, profile, series, or recipient from today's defaults.
      const old=previous.payload.commercial,items=consolidateNfseItems(old.items);
      const commercial=withAdditionalInformation({...old,items},old.additional_information,"NFSE",{aracaju:old.service_location==="2800308",items});
      const payload={...previous.payload,commercial};
      const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([payload,previous.id,previous.remote_revision,previous.source_updated_at]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
      return reviseProductionDraft({provider,company:id,row:previous,payload,profileId:previous.profile_id,profileVersion:previous.profile_version,body,fingerprint,transition:editTransition,current:editCurrent});
    }
    const data=await bootstrap(id,issuer.identity_source,true,1);
    const opts=await provider.emission({operation:"preparation_options",company:id,environment:1,payload:{model:"NFSE"}});
    if(opts?.environment!==1||norm(opts?.company?.cnpj)!==b.cnpj)reject("EMITTER_IDENTITY_UNVERIFIED");
    if(data.serviceDiagnosis?.available!==true||data.serviceDiagnosis?.status!=="ready"||opts.state!=="validated"||!Array.isArray(opts.issues)||opts.issues.length)reject("MODEL_NOT_READY");
    if(body.action==="nfse_draft_validate"){
      if(body.confirm!==true||!previous||previous.order_draft_id!==linkedDraftId||!["draft","validation_unknown","validation_rejected"].includes(previous.state)||previous.session_revision!==a.session_revision||previous.source_updated_at!==sourceUpdatedAt)reject("OPERATION_CONFLICT");
      const p=data.serviceProfiles.find(p=>String(p.id)===previous.profile_id&&String(p.version)===previous.profile_version);
      if(!p||!data.serviceDiagnosis.series?.some(s=>String(s.series)===previous.payload.series)||!fullUuid.test(previous.remote_id||""))reject("PROFILE_OR_SERIES_UNVERIFIED");
      if(["validation_unknown","validation_rejected"].includes(previous.state)){
        const checked=await consultNfseValidation(provider,previous,id);
        if(!checked.diagnostic.retryAllowed){const current=result(await scoped(table().select(fields)).eq("id",previous.id).maybeSingle());if(!current)reject("OPERATION_NOT_AVAILABLE");return {...current,diagnostic:checked.diagnostic};}
      }
      const claim=result(await scoped(table().update({state:"validating",updated_by:actorId,updated_at:new Date().toISOString()})).eq("id",previous.id).eq("state",previous.state).eq("updated_at",previous.updated_at).select(fields).maybeSingle());
      if(!claim)reject("OPERATION_CONFLICT");
      let patch={state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"};
      let diagnostic={},validationMessage=null;
      try{
        const raw=await provider.emission({operation:"validate",company:id,environment:1,payload:{id:previous.remote_id,profile_id:p.id,profile_version:p.version},diagnosticCommercial:previous.payload.commercial});
        const inspected=inspectNfseValidation(raw,previous,id);
        patch=inspected.patch;diagnostic=inspected.diagnostic;
      }catch(e){
        diagnostic={providerStatus:e?.name==="FiscalProviderError"?e.status??0:0,providerCode:e?.name==="FiscalProviderError"?e.providerCode??null:null,phase:e?.name==="FiscalProviderError"?e.phase??null:null,validationFields:e?.name==="FiscalProviderError"?e.validationFields??[]:[]};
        validationMessage=e?.name==="FiscalProviderError"?e.validationMessage??null:null;
        if(e?.name==="FiscalProviderError"&&e.status===422)patch={state:"validation_rejected",error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED"};
      }
      if(patch.state==="validation_unknown"){
        const checked=await consultNfseValidation(provider,previous,id);
        if(checked.patch.state!=="validation_unknown")patch=checked.patch;
        diagnostic={validation:diagnostic,detail:checked.diagnostic};
      }
      console.info(JSON.stringify({event:"nfse_validation_response",operationId:previous.id,state:patch.state,diagnostic}));
      const done=result(await scoped(table().update({...patch,updated_at:new Date().toISOString(),updated_by:actorId})).eq("id",previous.id).eq("state","validating").select(fields).maybeSingle());
      if(!done)reject("OPERATION_CONFLICT");
      return {...done,diagnostic:{...diagnostic,...(validationMessage?{validationMessage}:{})}};
    }
    const editing=["nfse_draft_edit_preview","nfse_draft_save"].includes(body.action);
    if(previous&&!editing)reject("FISCAL_DRAFT_ALREADY_LINKED");
    if(editing&&(!previous||previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision||previous.source_updated_at!==sourceUpdatedAt))reject("OPERATION_CONFLICT");
    const selected=nfseContext.selectedServiceProfile;
    const profiles=data.serviceProfiles.filter(p=>fullUuid.test(p.id||"")&&validIdentifier(p.version)&&p.serviceCodes?.nbs&&p.serviceCodes?.nationalCode&&(!selected||String(p.id)===String(selected.id)&&String(p.version)===String(selected.version)));
    const series=(data.serviceDiagnosis.series??[]).map(s=>String(s.series??"")).filter(s=>/^\d{1,3}$/.test(s));
    if(profiles.length!==1||series.length!==1||String(opts.fields?.series)!==series[0]||(standalone&&body.series!==series[0]))reject("PROFILE_OR_SERIES_UNVERIFIED");
    const p=profiles[0];
    const ref=await inspectNfseCommercialSchema(provider,id);
    if(ref.status!=="reference_found"||ref.formats?.serviceLocation!=="ibge"||ref.formats?.customerMunicipality!=="ibge"||!["date","month"].includes(ref.formats?.competence))reject("FISCAL_NFSE_FORMAT_UNVERIFIED");
    const loc=String(opts.company?.municipality??"");
    if(!/^\d{7}$/.test(loc)||!/^\d{4}-\d{2}-\d{2}$/.test(input.competence))reject("FISCAL_NFSE_FORMAT_UNVERIFIED");
    const items=editing&&!body.consolidateServices?previous.payload.commercial.items:consolidateNfseItems(input.items);
    const commercial=withAdditionalInformation({...input,items,competence:ref.formats.competence==="month"?input.competence.slice(0,7):input.competence,service_location:loc,service_selection:{nbs:p.serviceCodes.nbs,national_code:p.serviceCodes.nationalCode}},input.additional_information,"NFSE",{aracaju:loc==="2800308",items});
    const payload={model:"NFSE",series:series[0],commercial};
    const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([payload,p.id,p.version,sourceUpdatedAt]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
    if(editing){const revisionFingerprint=await editFingerprint(fingerprint,previous);return reviseProductionDraft({provider,company:id,row:previous,payload,profileId:p.id,profileVersion:p.version,body,fingerprint:revisionFingerprint,transition:editTransition,current:editCurrent})}
    if(body.action==="nfse_draft_preview")return {payload,profileLabel:p.label,profileVersion:p.version,fingerprint};
    if(body.confirm!==true||body.requestKey!==fingerprint)reject("CONFIRMATION_REQUIRED");
    const insert=await table().insert({...scope,service_order_id:standalone?null:orderId,standalone_id:standalone?orderId:null,order_draft_id:linkedDraftId,external_company_id:id,session_revision:a.session_revision,source_updated_at:sourceUpdatedAt,profile_id:String(p.id),profile_version:String(p.version),payload,state:"creating",issue_enabled:nfseContext.issuePermitted===true,created_by:actorId,updated_by:actorId}).select(fields).single();
    if(insert.error?.code==="23505")reject("FISCAL_DRAFT_ALREADY_LINKED");
    const row=result(insert);
    let patch={state:"create_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"};
    try{
      const raw=await provider.emission({operation:"create",company:id,environment:1,payload});
      const d=assertProviderDraft(raw?.document??raw?.note??raw);
      patch={state:"draft",remote_id:d.id,remote_revision:d.revision,error_code:null};
    }catch(e){if(e?.name==="FiscalProviderError"&&e.status===422)patch.error_code="FISCAL_PROVIDER_VALIDATION_REJECTED";}
    const done=result(await scoped(table().update({...patch,updated_at:new Date().toISOString()})).eq("id",row.id).eq("state","creating").select(fields).maybeSingle());
    if(!done)reject("OPERATION_CONFLICT");
    return done;
  }
  if(body.action==="nfse_production_status"||body.action==="nfse_production_prepare"){
    const data=await bootstrap(id,issuer.identity_source,true,1);
    const options=await provider.emission({operation:"preparation_options",company:id,environment:1,payload:{model:"NFSE"}});
    if(options?.environment!==1)reject("NFSE_PREPARATION_ENVIRONMENT_UNVERIFIED");
    if(norm(options?.company?.cnpj)!==b.cnpj)reject("EMITTER_IDENTITY_UNVERIFIED");
    if(body.action==="nfse_production_prepare"){
      const payload=buildNfsePreparationPayload(options,body.fields,body.expectedVersion,body.confirm,1);
      await provider.emission({operation:"prepare_nfse",company:id,environment:1,payload,confirm:true});
      const after=await provider.emission({operation:"preparation_options",company:id,environment:1,payload:{model:"NFSE"}});
      const verified=projectNfseReview(after,1);
      if(after?.environment!==1||norm(after?.company?.cnpj)!==b.cnpj||!verified||verified.expectedVersion===null||verified.expectedVersion<=body.expectedVersion||!Object.entries(payload.fields).filter(([k])=>k!=="next_number").every(([k,v])=>after.fields?.[k]===v))reject("FISCAL_NFSE_PREPARATION_UNCERTAIN");
      const fresh=await bootstrap(id,issuer.identity_source,true,1);
      return {issuerId:id,environment:1,serviceDiagnosis:fresh.serviceDiagnosis,consumerDiagnosis:null,serviceProfiles:fresh.serviceProfiles,preparation:describePreparationOptions(after),review:verified,providerStatus:null,providerCode:null,productionEnabled:fresh.serviceDiagnosis?.available===true,saved:true};
    }
    return {issuerId:id,environment:1,serviceDiagnosis:data.serviceDiagnosis,consumerDiagnosis:null,
      serviceProfiles:data.serviceProfiles,preparation:describePreparationOptions(options),
      review:projectNfseReview(options,1),commercialSchema:await inspectNfseCommercialSchema(provider,id),providerStatus:null,providerCode:null,productionEnabled:false};
  }
  if(body.action==="nfse_preparation"||body.action==="nfse_prepare"){
    const data=await bootstrap(id,issuer.identity_source,true);
    let preparation=null,review=null,providerStatus=null,providerCode=null;
    try{
      const options=await provider.emission({operation:"preparation_options",company:id,environment:2,payload:{model:"NFSE"}});
      preparation=describePreparationOptions(options);
      if(options?.company?.cnpj&&norm(options.company.cnpj)!==b.cnpj)reject("EMITTER_ID_MISMATCH");
      if(options?.environment!==2)reject("NFSE_PREPARATION_ENVIRONMENT_UNVERIFIED");
      review=projectNfseReview(options);
      if(body.action==="nfse_prepare"){
        if(norm(options?.company?.cnpj)!==b.cnpj)reject("EMITTER_ID_MISMATCH");
        const payload=buildNfsePreparationPayload(options,body.fields,body.expectedVersion,body.confirm);
        await provider.emission({operation:"prepare_nfse",company:id,environment:2,payload,confirm:true});
        const after=await provider.emission({operation:"preparation_options",company:id,environment:2,payload:{model:"NFSE"}});
        if(norm(after?.company?.cnpj)!==b.cnpj||after?.environment!==2)reject("NFSE_PREPARATION_RESULT_UNCERTAIN");
        const verified=projectNfseReview(after);
        if(!verified||verified.expectedVersion===null||verified.expectedVersion<=body.expectedVersion||
          !Object.entries(payload.fields).every(([k,v])=>after.fields?.[k]===v))reject("NFSE_PREPARATION_RESULT_UNCERTAIN");
        const fresh=await bootstrap(id,issuer.identity_source,true);
        return {issuerId:id,environment:2,serviceDiagnosis:fresh.serviceDiagnosis,consumerDiagnosis:fresh.consumerDiagnosis,serviceProfiles:fresh.serviceProfiles,preparation:describePreparationOptions(after),review:verified,providerStatus:null,providerCode:null,productionEnabled:false,saved:true};
      }
    }catch(error){
      if(body.action==="nfse_prepare"||["EMITTER_ID_MISMATCH","NFSE_PREPARATION_ENVIRONMENT_UNVERIFIED"].includes(error?.message))throw error;
      providerStatus=error?.name==="FiscalProviderError"?error.status??0:0;
      providerCode=error?.name==="FiscalProviderError"?error.providerCode??null:null;
    }
    const output={issuerId:id,environment:2,serviceDiagnosis:data.serviceDiagnosis,consumerDiagnosis:data.consumerDiagnosis,serviceProfiles:data.serviceProfiles,preparation,review,providerStatus,providerCode,productionEnabled:false};
    console.info(JSON.stringify({event:"nfse_preparation_diagnosis",issuerId:id,serviceDiagnosis:data.serviceDiagnosis,profileCount:data.serviceProfiles.length,preparation,providerStatus,providerCode}));
    return output;
  }
  if(body.action==="fiscal_api_status"||body.action==="fiscal_catalog_details"){
    const environment=body.environment;
    if(![1,2].includes(environment))reject("INVALID_ENVIRONMENT");
    const data=await bootstrap(id,issuer.identity_source,true,environment);
    const profiles=[...data.profiles,...data.consumerProfiles,...data.serviceProfiles.filter(p=>validIdentifier(p.id)&&validIdentifier(p.version)).map(p=>({id:p.id,version:p.version,model:"NFSE",catalogCode:null,label:p.label||"Perfil de serviço"}))];
    let catalog;
    try{
      const raw=await provider.emission({operation:"catalog",company:id,environment});
      catalog=catalogCoverage(raw,data.taxCatalog,id,b.cnpj,environment);
    }catch(error){
      if(error?.message==="EMITTER_ID_MISMATCH")throw error;
      catalog={recognized:false,providerStatus:error?.status??0,providerCode:error?.providerCode??null};
    }
    const modelStatus=(model,diagnosis)=>({model,available:diagnosis?.available===true,status:diagnosis?.status??null,series:diagnosis?.series??[],issues:Array.isArray(diagnosis?.issues)?diagnosis.issues:[],profiles:profiles.filter(p=>p.model===model).length});
    if(body.action==="fiscal_catalog_details"){
      const model=body.fiscalModel;
      if(!["55","65","NFSE"].includes(model))reject("INVALID_MODEL");
      return {environment,model,catalog,profiles:profiles.filter(p=>p.model===model).map(p=>({...p,taxFields:data.taxCatalog.find(x=>x.model===p.model&&x.id===p.id&&x.version===p.version&&x.catalogCode===p.catalogCode)??null}))};
    }
    return {environment,issuerId:id,identity:data.identity,catalog,models:[modelStatus("55",data.goodsDiagnosis),modelStatus("65",data.consumerDiagnosis),modelStatus("NFSE",data.serviceDiagnosis)]};
  }
  if(body.action==="avulsa_delete"){
    if(nfseContext?.sourceType!=="standalone"||!fullUuid.test(nfseContext.orderId||"")||!["55","NFSE"].includes(nfseContext.model)||body.confirm!==true||!Number.isSafeInteger(body.expectedVersion))reject("CONFIRMATION_REQUIRED");
    const ledger=()=>admin.from(nfseContext.model==="55"?"fiscal_goods_production_operations":"fiscal_nfse_production_drafts");
    const scoped=q=>q.eq("organization_id",b.organization_id).eq("binding_id",b.id).eq("account_id",a.id).eq("cnpj",b.cnpj).eq("external_company_id",id).eq("standalone_id",nfseContext.orderId);
    const fields="id,state,remote_revision,official_number,protocol,access_key,error_code,updated_at";
    const row=result(await scoped(ledger().select("*")).maybeSingle());
    if(!row||row.session_revision!==a.session_revision||row.state!=="draft"||row.issue_requested_at||row.official_number||row.access_key||row.protocol||row.cancel_state||row.remote_revision!==body.expectedVersion||!fullUuid.test(row.remote_id||""))reject("FISCAL_DRAFT_EDIT_UNAVAILABLE");
    // The new management API is optional for the existing administrative
    // credential. Fail closed unless the provider explicitly advertises it.
    let capabilities;
    try{capabilities=await provider.emission({operation:"partner_capabilities",company:id,environment:1,payload:{}});}catch{reject("FISCAL_PARTNER_DELETE_UNAVAILABLE");}
    const operations=capabilities?.operations;
    const available=Array.isArray(operations)?operations.some(x=>x==="partner_draft_delete"||x?.name==="partner_draft_delete"&&x.available===true):operations?.partner_draft_delete===true||operations?.partner_draft_delete?.available===true;
    if(!available)reject("FISCAL_PARTNER_DELETE_UNAVAILABLE");
    const verified=inspectEditableDraft(await provider.emission({operation:"detail",company:id,environment:1,payload:{id:row.remote_id}}),row,id);
    if(!verified||verified.revision!==row.remote_revision)reject("FISCAL_DRAFT_EDIT_CONFLICT");
    const claim=result(await scoped(ledger().update({state:"deleting",updated_by:actorId,updated_at:new Date().toISOString(),error_code:null})).eq("id",row.id).eq("state","draft").eq("updated_at",row.updated_at).eq("remote_revision",row.remote_revision).select(fields).maybeSingle());
    if(!claim)reject("OPERATION_CONFLICT");
    let confirmed=false;
    try{
      const response=await provider.emission({operation:"partner_draft_delete",company:id,environment:1,payload:{id:row.remote_id,revision:row.remote_revision,confirmed:true}});
      confirmed=response?.id===row.remote_id&&(response.deleted===true||response.state==="deleted");
    }catch{/* preserve claim, never repeat a possibly executed deletion */}
    const done=result(await scoped(ledger().update({state:confirmed?"deleted":"delete_uncertain",error_code:confirmed?null:"FISCAL_DELETE_UNCERTAIN",updated_by:actorId,updated_at:new Date().toISOString()})).eq("id",row.id).eq("state","deleting").eq("updated_at",claim.updated_at).select(fields).maybeSingle());
    if(!done)reject("OPERATION_CONFLICT");
    return done;
  }
  if(body.action==="emission_preference_options"){
    const environment=body.environment,model=body.fiscalModel;
    if(![1,2].includes(environment)||!["55","65","NFSE"].includes(model))reject("INVALID_FIELD");
    const data=await bootstrap(id,issuer.identity_source,true,environment);
    const diagnosis=model==="55"?data.goodsDiagnosis:model==="65"?data.consumerDiagnosis:data.serviceDiagnosis;
    const profiles=model==="55"?data.profiles:model==="65"?data.consumerProfiles:data.serviceProfiles.filter(p=>fullUuid.test(p.id||"")&&validIdentifier(p.version)&&p.serviceCodes?.nbs&&p.serviceCodes?.nationalCode).map(p=>({id:p.id,version:p.version,model:"NFSE",catalogCode:null,label:p.label}));
    const series=[...new Set((Array.isArray(diagnosis?.series)?diagnosis.series:[]).map(x=>String(x?.series??"")).filter(x=>/^\d{1,3}$/.test(x)))];
    return {profiles,series,ready:diagnosis?.available===true&&diagnosis?.status==="ready"};
  }
  if(body.action==="avulsa_options"){
    const data=await bootstrap(id,issuer.identity_source,true,1);
    const series=d=>(Array.isArray(d?.series)?d.series:[]).map(x=>String(x.series)).filter(x=>/^\d{1,3}$/.test(x));
    const services=data.serviceProfiles.filter(p=>fullUuid.test(p.id||"")&&validIdentifier(p.version)&&p.serviceCodes?.nbs&&p.serviceCodes?.nationalCode).map(p=>({id:p.id,version:p.version,model:"NFSE",catalogCode:null,label:p.label}));
    return {profiles:[...data.profiles,...services],models:{"55":{ready:data.ready,series:data.series},NFSE:{ready:data.serviceDiagnosis?.available===true&&data.serviceDiagnosis?.status==="ready"&&series(data.serviceDiagnosis).length===1,series:series(data.serviceDiagnosis)}}};
  }
  if(body.action==="fiscal_profile_catalog"){
    const environment=body.environment===1?1:2;
    const data=await bootstrap(id,issuer.identity_source,true,environment);
    return {profiles:[...data.profiles,...data.consumerProfiles,...data.serviceProfiles.filter(p=>validIdentifier(p.id)&&validIdentifier(p.version)).map(p=>({id:p.id,version:p.version,model:"NFSE",catalogCode:null,label:p.label||"Perfil de serviço"}))]};
  }
  if(["goods_draft_status","goods_draft_preview","goods_draft_create","goods_draft_validate","goods_draft_issue","goods_draft_process","goods_draft_check","goods_draft_download","goods_event_status","goods_event_prepare","goods_event_send","goods_event_process","goods_event_check","goods_event_discard","goods_event_download","goods_recovery_list","goods_recovery_link","goods_draft_edit_preview","goods_draft_save"].includes(body.action)){
    const {orderId,sourceUpdatedAt,sourceType="os"}=nfseContext??{};
    const sale=sourceType==="sale",standalone=sourceType==="standalone";
    if(!["os","sale","standalone"].includes(sourceType)||(!sale&&!standalone&&!fullUuid.test(linkedDraftId||""))||((sale||standalone)&&linkedDraftId!==null)||!fullUuid.test(orderId||"")||typeof sourceUpdatedAt!=="string")reject("INVALID_OPERATION");
    const ledger=()=>admin.from("fiscal_goods_production_operations");
    const scopedGoods=q=>q.eq("binding_id",b.id).eq("organization_id",b.organization_id).eq("account_id",a.id).eq("cnpj",b.cnpj).eq("external_company_id",id).eq("environment",1).eq("model","55").eq(standalone?"standalone_id":sale?"sales_order_id":"service_order_id",orderId);
    const previous=result(await scopedGoods(ledger().select("*")).maybeSingle());
    if(previous&&(previous.order_draft_id!==linkedDraftId||previous.session_revision!==a.session_revision))reject("OPERATION_CONFLICT");
    const current=async()=>{const row=result(await scopedGoods(ledger().select(goodsFields)).maybeSingle());if(!row)reject("OPERATION_NOT_AVAILABLE");return row};
    const transition=async(row,patch)=>{const next=result(await scopedGoods(ledger().update({...patch,updated_by:actorId,updated_at:new Date().toISOString()})).eq("id",row.id).eq("state",row.state).eq("updated_at",row.updated_at).select(goodsFields).maybeSingle());if(!next)reject("OPERATION_CONFLICT");return next;};
    const call=(operation,payload,extra={})=>provider.emission({operation,company:id,environment:1,payload,...extra});
    const readDetail=async(row)=>projectGoodsProductionDetail(await call("detail",{id:row.remote_id}),row,id);
    const sync=async(row)=>{
      if(!fullUuid.test(row.remote_id||""))return current();
      if(["creating","validating","issuing","processing"].includes(row.state)&&Date.now()-Date.parse(row.updated_at)<120000)return current();
      let d;try{d=projectGoodsProductionDetail(await readStoredEmission(provider,{company:id,environment:1,id:row.remote_id}),{...previous,...row},id)}catch{return current()}
      if(!d)return current();
      if(row.state==="cancelled"||row.state==="authorized"&&!["authorized","cancelled"].includes(d.state))return current();
      if(["authorized","cancelled"].includes(d.state))return transition(row,{state:d.state,remote_revision:d.revision,official_number:d.number,access_key:d.accessKey,protocol:d.protocol,error_code:null});
      if(d.state==="rejected")return transition(row,{state:"rejected",remote_revision:d.revision,error_code:"FISCAL_PROVIDER_VALIDATION_REJECTED"});
      if(["draft","validated","validation_rejected","validation_unknown","validating"].includes(row.state)&&d.canIssue)return transition(row,{state:"validated",remote_revision:d.revision,error_code:null});
      if(["issuing","queued","processing","awaiting_confirmation","issue_uncertain"].includes(row.state)&&["queued","processing"].includes(d.state))return transition(row,{state:d.state==="queued"&&row.state==="queued"?"queued":"awaiting_confirmation",remote_revision:d.revision});
      return current();
    };
    if(["goods_recovery_list","goods_recovery_link"].includes(body.action))return recoverProductionDraft({provider,company:id,row:previous,body,transition});
    if(body.action.startsWith("goods_event_")){
      if(!previous)reject("OPERATION_NOT_AVAILABLE");
      const eventResult=await handleNfeEvent({admin,provider,scope,operation:previous,companyId:id,body:{...body,action:body.action.replace(/^goods_/,"nfe_")},actorId,environment:1,eventPermitted});
      // A cancellation event alone is not enough: reconcile the note using
      // the verified stored official detail before changing its ledger state.
      if(previous.state==="authorized"&&(eventResult?.documentState==="cancelled"||eventResult?.documentState==="canceled"||eventResult?.kind==="cancel"&&eventResult?.state==="authorized"))await sync(previous);
      return eventResult;
    }
    if(body.action==="goods_draft_status"){
      if(previous)return {operation:await current(),ready:false,series:[]};
      const data=await bootstrap(id,issuer.identity_source,false,1);
      return {operation:null,ready:data.ready,series:data.series};
    }
    if(body.action==="goods_draft_check"){if(!previous)reject("OPERATION_NOT_AVAILABLE");if(["editing","edit_uncertain"].includes(previous.state))return checkProductionDraftSave({provider,company:id,row:previous,transition,current});return sync(previous)}
    if(body.action==="goods_draft_download"){
      if(previous?.state!=="authorized")reject("DOCUMENT_NOT_AUTHORIZED");
      const d=await readDetail(previous);
      if(d?.state!=="authorized"||d.accessKey!==previous.access_key||d.protocol!==previous.protocol||d.number!==previous.official_number)reject("DOCUMENT_NOT_AUTHORIZED");
      return nfseAuthorizedFile(provider,previous,id,body.kind);
    }
    if(previous&&previous.source_updated_at!==sourceUpdatedAt)reject("FISCAL_DRAFT_SOURCE_CHANGED");
    const data=await bootstrap(id,issuer.identity_source,false,1);
    if(!data.ready)reject("MODEL_NOT_READY");
    const freshProfile=(row)=>data.series.includes(row.payload.series)&&Array.isArray(row.payload.commercial.items)&&row.payload.commercial.items.length>0&&row.payload.commercial.items.every(item=>{const ref=row.payload.item_profiles&&Object.hasOwn(row.payload.item_profiles,item.catalog_code)?row.payload.item_profiles[item.catalog_code]:{id:row.profile_id,version:row.profile_version};return !!selectNfeProfile(data.profiles,ref.id,ref.version,item.catalog_code);});
    if(["goods_draft_preview","goods_draft_create","goods_draft_edit_preview","goods_draft_save"].includes(body.action)){
      const editing=["goods_draft_edit_preview","goods_draft_save"].includes(body.action);
      if(previous&&!editing)reject("FISCAL_DRAFT_ALREADY_LINKED");
      if(editing&&!previous)reject("OPERATION_CONFLICT");
      const profile=selectNfeProfile(data.profiles,body.profileId,body.profileVersion,body.catalogCode);
      if(!profile||!data.series.includes(body.series))reject("PROFILE_OR_SERIES_UNVERIFIED");
      const built=Array.isArray(body.commercial?.items)?buildProductionNfe(body.commercial,data.profiles,body.profileId,body.profileVersion,body.series):buildHomologationNfe(body.commercial,profile,body.series);
      const {profileId,profileVersion,...payload}=built;
      const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([payload,profileId,profileVersion,sourceUpdatedAt,orderId]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
      if(editing){const revisionFingerprint=await editFingerprint(fingerprint,previous);return reviseProductionDraft({provider,company:id,row:previous,payload,profileId,profileVersion,body,fingerprint:revisionFingerprint,transition,current})}
      if(body.action==="goods_draft_preview")return {payload,profileLabel:profile.label,profileVersion,fingerprint};
      if(body.confirm!==true||body.requestKey!==fingerprint)reject("CONFIRMATION_REQUIRED");
      const inserted=await ledger().insert({...scope,external_company_id:id,session_revision:a.session_revision,order_draft_id:linkedDraftId,service_order_id:sale||standalone?null:orderId,sales_order_id:sale?orderId:null,standalone_id:standalone?orderId:null,source_updated_at:sourceUpdatedAt,model:"55",profile_id:profileId,profile_version:profileVersion,payload,state:"creating",created_by:actorId,updated_by:actorId}).select(goodsFields).single();
      if(inserted.error?.code==="23505")reject("FISCAL_DRAFT_ALREADY_LINKED");
      const row=result(inserted);
      try{const {item_profiles,...createPayload}=payload;const raw=await call("create",createPayload);const d=assertProviderDraft(raw?.document??raw?.note??raw?.data??raw);return transition(row,{state:"draft",remote_id:d.id,remote_revision:d.revision,error_code:null})}
      catch{return transition(row,{state:"create_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"})}
    }
    if(!previous||body.confirm!==true||!fullUuid.test(previous.remote_id||"")||!freshProfile(previous))reject("CONFIRMATION_REQUIRED");
    if(body.action==="goods_draft_validate"){
      if(!["draft","validation_unknown"].includes(previous.state))reject("OPERATION_CONFLICT");
      const detail=await readDetail(previous);
      if(detail?.canIssue)return transition(previous,{state:"validated",remote_revision:detail.revision,error_code:null});
      if(!detail?.canValidate)reject("FISCAL_NFSE_ISSUE_REVIEW_REQUIRED");
      const claim=await transition(previous,{state:"validating",error_code:null});
      let diagnostic={};try{await call("validate",{id:previous.remote_id,profile_id:previous.profile_id,profile_version:previous.profile_version,...(previous.payload.item_profiles?{item_profiles:previous.payload.item_profiles}:{})},{diagnosticCommercial:previous.payload.commercial});}
      catch(e){diagnostic={providerStatus:e?.status??0,providerCode:e?.providerCode??null,validationMessage:e?.validationMessage??null};}
      let d;try{d=await readDetail(previous)}catch{}
      return {...await transition(claim,d?.canIssue?{state:"validated",remote_revision:d.revision,error_code:null}:{state:"validation_unknown",error_code:"VALIDATION_RESPONSE_UNRECOGNIZED"}),diagnostic};
    }
    const process=async(row)=>{
      const claim=await transition(row,{state:"processing",error_code:null});
      let failed=false;try{await call("process_pending",{id:previous.remote_id},{confirm:true})}catch{failed=true}
      return sync(await transition(claim,{state:"awaiting_confirmation",error_code:failed?"FISCAL_RESULT_UNCERTAIN":null}));
    };
    if(body.action==="goods_draft_process"){
      if(!["queued","awaiting_confirmation","issue_uncertain"].includes(previous.state)||!canProcessQueuedNote(await call("detail",{id:previous.remote_id}),previous,id))reject("FISCAL_EVENT_QUEUE_UNVERIFIED");
      return process(previous);
    }
    if(body.action==="goods_draft_issue"){
      if(previous.state!=="validated"||!fullUuid.test(previous.issue_key||""))reject("OPERATION_CONFLICT");
      const d=await readDetail(previous);
      if(!d?.canIssue)reject("FISCAL_NFSE_ISSUE_REVIEW_REQUIRED");
      const claim=await transition(previous,{state:"issuing",issue_requested_at:new Date().toISOString(),remote_revision:d.revision,error_code:null});
      try{await call("issue",{id:previous.remote_id},{confirm:true,key:previous.issue_key})}catch{return sync(await transition(claim,{state:"issue_uncertain",error_code:"FISCAL_RESULT_UNCERTAIN"}))}
      return process(await transition(claim,{state:"queued",error_code:null}));
    }
    reject("INVALID_OPERATION");
  }
  if(body.action==="nfe_status"){
    const data=await bootstrap(id,issuer.identity_source);
    const operations=result(await scoped(table().select(select)).order("created_at",{ascending:false}).limit(20));
    if(body.operationId!==undefined){
      if(!fullUuid.test(body.operationId||""))reject("INVALID_OPERATION_ID");
      if(!operations.some(x=>x.id===body.operationId)){
        const requested=result(await scoped(table().select(select)).eq("id",body.operationId).maybeSingle());
        if(!requested)reject("OPERATION_NOT_AVAILABLE");
        operations.push(requested);
      }
    }
    return {issuerId:id,identitySource:issuer.identity_source,...data,operations};
  }
  if(body.action==="nfe_prepare"){
    if(!uuid.test(body.requestKey||""))reject("INVALID_REQUEST_KEY");
    const data=await bootstrap(id,issuer.identity_source);
    if(!data.ready)reject("MODEL_NOT_READY");
    const profile=selectNfeProfile(data.profiles,body.profileId,body.profileVersion,body.catalogCode);
    if(!profile||!data.series.includes(body.series))reject("PROFILE_OR_SERIES_UNVERIFIED");
    const built=buildHomologationNfe(body.commercial,profile,body.series);
    const {profileId,profileVersion,...payload}=built;
    // The request key makes local preparation idempotent. An existing open
    // operation must be resumed, not replaced. Never overwrite the snapshot.
    const previous=result(await scoped(table().select(select)).eq("request_key",body.requestKey).maybeSingle());
    if(previous){if((previous.order_draft_id??null)!==linkedDraftId)reject("OPERATION_CONFLICT");return previous;}
    return result(await table().insert({...scope,external_company_id:id,session_revision:a.session_revision,order_draft_id:linkedDraftId,
      request_key:body.requestKey,profile_id:profileId,profile_version:profileVersion,payload,created_by:actorId}).select(select).single());
  }
  if(!uuid.test(body.operationId||""))reject("INVALID_OPERATION");
  const existing=result(await scoped(table().select("*")).eq("id",body.operationId).maybeSingle());
  if(!existing||existing.session_revision!==a.session_revision)reject("OPERATION_NOT_AVAILABLE");
  const data=await bootstrap(id,issuer.identity_source);
  if(["nfe_event_status","nfe_event_prepare","nfe_event_send","nfe_event_process","nfe_event_check","nfe_event_discard","nfe_event_download"].includes(body.action)){
    return handleNfeEvent({admin,provider,scope,operation:existing,companyId:id,body,actorId,eventPermitted});
  }
  if(["nfe_recovery_list","nfe_recovery_link","nfe_recovery_retry"].includes(body.action)){
    if(existing.state!=="create_uncertain"||existing.remote_id)reject("OPERATION_CONFLICT");
    const remote=await provider.emission({operation:"list",company:id,environment:2});
    const summary=summarizeRemoteDrafts(remote);
    // Provider dates may be local time without an offset. Allow a conservative
    // timezone margin, but never recover a draft from an earlier day/period
    // merely because its commercial data happens to match.
    const earliest=Date.parse(existing.created_at)-14*60*60*1000;
    if(!Number.isFinite(earliest))reject("OPERATION_NOT_AVAILABLE");
    const referenceDraft=summary.drafts.find(d=>d.series===String(existing.payload.series));
    summary.drafts=summary.drafts.filter(d=>d.createdAt&&Date.parse(d.createdAt)>=earliest);
    if(body.action==="nfe_recovery_retry"){
      if(body.confirm!==true||!panelAllowed||!recoveryRetryAllowed(remote,existing.created_at))reject("RECOVERY_RETRY_NOT_ALLOWED");
      if(!data.ready||!data.series.includes(existing.payload.series)||!data.profiles.some(p=>p.id===existing.profile_id&&p.version===existing.profile_version&&String(p.catalogCode)===existing.payload.commercial.items[0].catalog_code))reject("PROFILE_OR_SERIES_UNVERIFIED");
      console.info(JSON.stringify({event:"nfe_homologation_manual_retry",operationId:existing.id,actorId}));
    }else if(body.action==="nfe_recovery_list"){
      let schemaComparison=compareCommercialSchema(remote,existing.payload);
      let referenceShape=null;
      if(!schemaComparison.available&&referenceDraft){
        try{
          const detail=await provider.emission({operation:"detail",company:id,environment:2,payload:{id:referenceDraft.id}});
          const doc=detail?.document??detail?.note??detail?.data??detail;
          if(doc?.id===referenceDraft.id&&(doc.company===undefined||Number(doc.company)===id)&&(doc.company_id===undefined||Number(doc.company_id)===id)&&(doc.environment===undefined||Number(doc.environment)===2)){
            let commercial=doc.commercial;
            if(typeof commercial==="string"&&commercial.length<=65536){try{commercial=JSON.parse(commercial);}catch{/* leave unrecognized */}}
            const keys=v=>v&&typeof v==="object"&&!Array.isArray(v)?Object.keys(v).filter(k=>/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)).slice(0,35):[];
            referenceShape={documentKeys:keys(doc),commercialKeys:keys(commercial),commercialType:commercial===null?"null":typeof commercial,customerKeys:keys(commercial?.customer),itemKeys:keys(commercial?.items?.[0]),paymentKeys:keys(commercial?.payment)};
            schemaComparison=compareCommercialSchema([{...doc,commercial}],existing.payload);
          }else referenceShape={recognized:false};
        }catch(error){referenceShape={detailFailed:true,status:error?.name==="FiscalProviderError"?error.status??0:0};}
      }
      console.info(JSON.stringify({event:"nfe_commercial_schema_comparison",operationId:existing.id,...schemaComparison,referenceShape}));
      return {...summary,schemaComparison,retryAllowed:panelAllowed&&recoveryRetryAllowed(remote,existing.created_at)};
    }
    if(body.action==="nfe_recovery_link"){
    if(body.confirm!==true||typeof body.remoteId!=="string"||!fullUuid.test(body.remoteId)||!summary.drafts.some(x=>x.id===body.remoteId))reject("RECOVERY_CONFIRMATION_REQUIRED");
    const detail=await provider.emission({operation:"detail",company:id,environment:2,payload:{id:body.remoteId}});
    const patch=recoverableDraft(detail,existing.payload,body.remoteId,id);
    if(!patch)reject("RECOVERY_DRAFT_NOT_MATCHED");
    const linked=result(await scoped(table().update({...patch,updated_at:new Date().toISOString()})).eq("id",existing.id).eq("session_revision",a.session_revision).eq("state","create_uncertain").is("remote_id",null).select(select).maybeSingle());
    if(!linked)reject("OPERATION_CONFLICT");
    return linked;
    }
  }
  if(body.action==="nfe_download"){
    if(existing.state!=="authorized"||!existing.remote_id||!existing.protocol)reject("DOCUMENT_NOT_AUTHORIZED");
    const kind=body.kind;
    if(!["authorized","pdf"].includes(kind))reject("INVALID_FILE_KIND");
    const file=await readStoredEmission(provider,{company:id,environment:2,id:existing.remote_id,kind});
    return verifiedFiscalFile(file,kind,"nfe-homologacao-"+existing.remote_id+(kind==="pdf"?".pdf":".xml"));
  }
  if(["nfe_create","nfe_validate","nfe_issue"].includes(body.action)){
    if(!data.ready||!data.series.includes(existing.payload.series)||!data.profiles.some(p=>p.id===existing.profile_id&&p.version===existing.profile_version&&String(p.catalogCode)===existing.payload.commercial.items[0].catalog_code))reject("PROFILE_OR_SERIES_UNVERIFIED");
  }
  const repository={
    claim:async(operationId,allowed,state)=>result(await scoped(table().update({state,updated_at:new Date().toISOString()})).eq("id",operationId).eq("session_revision",a.session_revision).in("state",allowed).select("*").maybeSingle()),
    finish:async(operationId,claimed,patch)=>result(await scoped(table().update({...patch,updated_at:new Date().toISOString()})).eq("id",operationId).eq("session_revision",a.session_revision).eq("state",claimed).select(select).maybeSingle())
  };
  const service=createNfeHomologationService({repository,provider,companyId:id});
  if(body.action==="nfe_create")return service.create(existing.id);
  if(body.action==="nfe_recovery_retry")return service.retryCreate(existing.id);
  if(body.action==="nfe_validate")return service.validate(existing.id,body.confirm===true);
  if(body.action==="nfe_issue")return service.issue(existing.id,body.confirm);
  if(body.action==="nfe_process")return service.process(existing.id,body.confirm);
  if(body.action==="nfe_detail")return service.detail(existing.id);
  reject("INVALID_ACTION");
}
