import { handleUniIndex, persistentIndexEnabled } from "./uni-semantic.ts";
import { auditUni } from "./uni-storage.ts";
import { checkModels } from "./uni-models.ts";
import { FUTURE_FEATURES, UNI_FEATURES, licensedFeatures, loadEntitlement } from "./uni-licensing.ts";
// Platform administration is independent of the tenant chat license.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Faixas aceitas para os limites comerciais; os mesmos valores valem para planos e empresas.
const LIMITS:Record<string,[number,number]>={monthly_budget_usd:[0,500],daily_request_limit:[1,500],per_minute_limit:[1,30],
 voice_monthly_minutes:[0,6000],voice_max_session_seconds:[60,3600],voice_max_idle_seconds:[15,300],voice_max_concurrent:[1,10]};
const VOICE_LIMITS=["voice_monthly_minutes","voice_max_session_seconds","voice_max_idle_seconds","voice_max_concurrent"];
function readLimits(input:any,keys:string[]){
 const result:Record<string,number>={};
 for(const key of keys){
  const [min,max]=LIMITS[key],value=input?.[key];
  if(typeof value!=="number"||!Number.isFinite(value)||value<min||value>max||(key!=="monthly_budget_usd"&&!Number.isInteger(value)))return null;
  result[key]=key==="monthly_budget_usd"?Math.round(value*100)/100:value;
 }
 return result;
}
// Somente recursos do catálogo atual; os previstos para o futuro nunca são gravados.
function readFeatures(input:unknown){
 if(!input||typeof input!=="object"||Array.isArray(input))return null;
 const entries=Object.entries(input as Record<string,unknown>).filter(([key,value])=>typeof value==="boolean"&&UNI_FEATURES.some(f=>f.key===key&&!f.column));
 return Object.fromEntries(entries);
}
const catalog={features:UNI_FEATURES.map(f=>({key:f.key,label:f.label,group:f.group,included:f.included})),future:FUTURE_FEATURES};
export async function handleUniPlatform({body,organizationId,userId,db,userClient,respond}:{body:any;organizationId:string;userId:string;db:any;userClient:any;respond:(value:unknown,status?:number)=>Response}){
 const deny=()=>respond({error:"Acesso exclusivo da administração Union."},403);
 const [organization,profile,effective]=await Promise.all([
  db.from("organizations").select("status,settings").eq("id",organizationId).eq("status","active").maybeSingle(),
  db.from("profiles").select("id").eq("id",userId).eq("is_active",true).maybeSingle(),
  userClient.rpc("my_organization_permissions",{p_organization_id:organizationId})
 ]);
 const keys=new Set((effective.data||[]).map((p:any)=>p.permission_key));
 if(organization.error||profile.error||effective.error||organization.data?.settings?.is_platform_operator!==true||!profile.data||!keys.has("platform.management.manage")||!keys.has("organizations.modules.manage"))return deny();
 if(body.action==="uni_platform_models"){
  const key=(globalThis as any).Deno?.env.get("OPENAI_API_KEY");
  if(!key)return respond({error:"Chave do provedor de IA não configurada no servidor."},503);
  const {data:tiers,error}=await db.from("uni_model_prices").select("tier,model");
  if(error)return respond({error:"Catálogo de modelos indisponível."},503);
  // Consulta da lista de modelos: não gera inferência nem custo.
  const response=await fetch("https://api.openai.com/v1/models",{headers:{Authorization:"Bearer "+key},signal:AbortSignal.timeout(15_000)}).catch(()=>null);
  const list=response?.ok?await response.json().catch(()=>null):null;
  if(!Array.isArray(list?.data))return respond({error:"Não foi possível consultar os modelos no provedor."},503);
  return respond({success:true,models:checkModels(tiers||[],new Set(list.data.map((item:any)=>String(item.id))))});
 }
 if(body.action==="uni_platform_global_index")return await handleUniIndex({db,organizationId,userId,body,global:true,respond});
 if(body.action==="uni_platform_global_list"){
  const {data,error}=await db.from("uni_knowledge").select("id,category,brand,model,component,title,body,source_url,source_kind,status,created_at,index_state,indexed_at").is("organization_id",null).order("created_at",{ascending:false}).limit(100);
  return error?respond({error:"Base global indisponível."},503):respond({success:true,entries:data||[],index_available:persistentIndexEnabled()});
 }
 if(body.action==="uni_platform_global_create"){
  const value=(key:string,max:number)=>typeof body[key]==="string"?body[key].trim().slice(0,max):"";
  const title=value("title",180),text=value("content",6000),source=value("source_url",1000),kind=value("source_kind",30);
  if(!title||!text||!["manual","bulletin","procedure"].includes(kind)||body.confirm_no_personal_data!==true||!source)return respond({error:"Informe título, conteúdo e fonte autorizada, sem dados de clientes."},400);
  try{if(new URL(source).protocol!=="https:")throw Error();}catch{return respond({error:"Fonte HTTPS inválida."},400);}
  const {error}=await db.from("uni_knowledge").insert({organization_id:null,created_by:userId,category:value("category",100),brand:value("brand",100),model:value("model",120),component:value("component",120),title,body:text,source_url:source,source_kind:kind,status:"draft"});
  return error?respond({error:"Não foi possível cadastrar documento."},503):respond({success:true});
 }
 if(body.action==="uni_platform_global_review"){
  if(typeof body.entry_id!=="string"||!uuid.test(body.entry_id)||!["approved","archived"].includes(body.status)||body.status==="approved"&&body.confirm_validated!==true)return respond({error:"Revisão inválida."},400);
  const {data,error}=await db.from("uni_knowledge").update({status:body.status,approved_by:body.status==="approved"?userId:null,approved_at:body.status==="approved"?new Date().toISOString():null}).eq("id",body.entry_id).is("organization_id",null).in("status",body.status==="approved"?["draft"]:["draft","approved"]).select("id").maybeSingle();
  return error||!data?respond({error:"Registro indisponível."},409):respond({success:true});
 }
 if(body.action==="uni_platform_overview"){
  const [modules,entitlements,plans]=await Promise.all([
   db.from("organization_modules").select("organization_id,is_enabled").eq("module_key","uni").limit(500),
   db.from("uni_agent_entitlements").select("*").limit(500),
   db.from("uni_plans").select("key,name,features,limits,is_active").order("name"),
  ]);
  if(modules.error||entitlements.error||plans.error)return respond({error:"Visão geral indisponível."},503);
  const ids=[...new Set([...(modules.data||[]),...(entitlements.data||[])].map((r:any)=>r.organization_id))];
  const names=ids.length?await db.from("organizations").select("id,name,status").in("id",ids):{data:[],error:null};
  if(names.error)return respond({error:"Visão geral indisponível."},503);
  const companies=await Promise.all(ids.map(async(id:any)=>{
   const contract=(entitlements.data||[]).find((e:any)=>e.organization_id===id)||null;
   const summary=await db.rpc("uni_agent_usage_summary",{p_org:id});
   const usage=summary.data||{};
   return {organization_id:id,name:(names.data||[]).find((o:any)=>o.id===id)?.name||"Empresa",enabled:(modules.data||[]).some((m:any)=>m.organization_id===id&&m.is_enabled===true),
    plan_key:contract?.plan_key||null,monthly_budget_usd:Number(contract?.monthly_budget_usd||0),spent_usd:Number(usage.spent_usd||0),reserved_usd:Number(usage.reserved_usd||0),
    requests:Number(usage.requests||0),voice_sessions:Number(usage.voice_sessions||0),voice_seconds:Number(usage.voice_seconds||0),active_users:(usage.by_user||[]).length,
    usage_available:!summary.error};
  }));
  return respond({success:true,companies:companies.sort((a,b)=>a.name.localeCompare(b.name,"pt-BR")),plans:plans.data||[],catalog});
 }
 if(body.action==="uni_platform_plan_save"){
  const key=typeof body.key==="string"?body.key.trim().toLowerCase():"",name=typeof body.name==="string"?body.name.trim().slice(0,80):"";
  const features=readFeatures(body.features),limits=readLimits(body.limits,Object.keys(LIMITS));
  if(!/^[a-z0-9_-]{2,40}$/.test(key)||name.length<2||!features||!limits)return respond({error:"Plano inválido."},400);
  const {error}=await db.from("uni_plans").upsert({key,name,features,limits,is_active:body.is_active!==false,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:"key"});
  if(error)return respond({error:"Não foi possível salvar o plano."},503);
  await auditUni(db,organizationId,userId,"plan_saved",null,{key,features,limits});
  return respond({success:true});
 }
 const target=body.target_organization_id;
 if(typeof target!=="string"||!uuid.test(target))return respond({error:"Empresa inválida."},400);
 const {data:company,error:companyError}=await db.from("organizations").select("id").eq("id",target).eq("status","active").maybeSingle();
 if(companyError||!company)return respond({error:"Empresa indisponível."},404);
 if(body.action==="uni_platform_status"){
  const [entitlement,module,system,plans,audit]=await Promise.all([
   loadEntitlement(db,target),
   db.from("organization_modules").select("is_enabled").eq("organization_id",target).eq("module_key","uni").maybeSingle(),
   db.from("system_modules").select("is_active").eq("key","uni").maybeSingle(),
   db.from("uni_plans").select("key,name,features,limits,is_active").order("name"),
   db.from("uni_audit").select("event,metadata,created_at,actor_id").eq("organization_id",target).in("event",["license_changed","company_rules_changed"]).order("created_at",{ascending:false}).limit(10),
  ]);
  if(entitlement.error||module.error||system.error)return respond({error:"Licenciamento ainda indisponível."},503);
  // Sem a migration de planos a licença básica continua editável.
  return respond({success:true,entitlement:entitlement.data,enabled:module.data?.is_enabled===true,available:system.data?.is_active===true,
   plans:plans.data||[],plans_available:!plans.error,licensed:licensedFeatures(entitlement.data),catalog,audit:audit.data||[]});
 }
 if(body.action==="uni_platform_usage"){
  const {data,error}=await db.rpc("uni_agent_usage_summary",{p_org:target});
  return error?respond({error:"Consumo indisponível."},503):respond({success:true,usage:data});
 }
 if(body.action==="uni_platform_configure"){
  const budget=body.monthly_budget_usd,daily=body.daily_request_limit,minute=body.per_minute_limit;
  if(typeof budget!=="number"||!Number.isFinite(budget)||budget<0||budget>500||!Number.isInteger(Math.round(budget*100))||!Number.isInteger(daily)||daily<1||daily>500||!Number.isInteger(minute)||minute<1||minute>30||typeof body.allow_advanced!=="boolean"||typeof body.allow_web_search!=="boolean")return respond({error:"Limites comerciais inválidos."},400);
  // Campos de plano e voz só são gravados quando enviados (e a migration correspondente existe).
  const extra:Record<string,unknown>={};
  if(body.features!==undefined){
   const features=readFeatures(body.features);
   if(!features)return respond({error:"Recursos inválidos."},400);
   extra.features=features;
  }
  if(body.plan_key!==undefined){
   if(body.plan_key!==null&&!(typeof body.plan_key==="string"&&/^[a-z0-9_-]{2,40}$/.test(body.plan_key)))return respond({error:"Plano inválido."},400);
   extra.plan_key=body.plan_key;
  }
  if(body.voice_monthly_minutes!==undefined){
   const voice=readLimits(body,VOICE_LIMITS);
   if(!voice)return respond({error:"Limites de voz inválidos."},400);
   Object.assign(extra,voice);
  }
  const {error}=await db.from("uni_agent_entitlements").upsert({organization_id:target,monthly_budget_usd:Math.round(budget*100)/100,daily_request_limit:daily,per_minute_limit:minute,allow_advanced:body.allow_advanced,allow_web_search:body.allow_web_search,...extra,updated_by:userId,updated_at:new Date().toISOString()},{onConflict:"organization_id"});
  if(error)return respond({error:"Não foi possível salvar o licenciamento."},503);
  await auditUni(db,target,userId,"license_changed",null,{monthly_budget_usd:Math.round(budget*100)/100,daily_request_limit:daily,per_minute_limit:minute,allow_advanced:body.allow_advanced,allow_web_search:body.allow_web_search,...extra});
  return respond({success:true});
 }
 return respond({error:"Ação inválida."},400);
}
