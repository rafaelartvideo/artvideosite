// Catálogo único dos recursos do Uni. Licença (Union World), restrições da empresa e permissão do
// funcionário são avaliadas no servidor; o CRM só exibe o resultado.
export type FeatureKey=
 |"chat_text"|"dictation"|"read_aloud"|"realtime_voice"|"advanced_models"|"web_search"
 |"image_analysis"|"document_analysis"|"finance_query"|"finance_operations"|"orders_query"|"orders_operations"
 |"guided_diagnosis"|"stock_tools"|"customer_tools"|"logistics_tools"|"knowledge_base"|"technical_memory"|"voice_transcript";
export type Feature={key:FeatureKey;label:string;group:string;included:boolean;column?:"allow_advanced"|"allow_web_search"};
// `included` é o que uma empresa já habilitada tem sem configuração nova: nada que gere um custo novo entra ligado.
export const UNI_FEATURES:Feature[]=[
 {key:"chat_text",label:"Conversa por texto",group:"Conversa",included:true},
 {key:"dictation",label:"Ditado por voz",group:"Conversa",included:true},
 {key:"read_aloud",label:"Leitura em voz alta com voz de IA",group:"Conversa",included:false},
 {key:"realtime_voice",label:"Conversa por voz em tempo real",group:"Conversa",included:false},
 {key:"voice_transcript",label:"Transcrição da fala no histórico",group:"Conversa",included:false},
 {key:"advanced_models",label:"Análise avançada",group:"Inteligência",included:false,column:"allow_advanced"},
 {key:"web_search",label:"Pesquisa de manuais na web",group:"Inteligência",included:false,column:"allow_web_search"},
 {key:"image_analysis",label:"Análise de imagens",group:"Inteligência",included:true},
 {key:"document_analysis",label:"Análise de documentos",group:"Inteligência",included:false},
 {key:"finance_query",label:"Consultas financeiras",group:"Financeiro",included:true},
 {key:"finance_operations",label:"Lançamentos financeiros",group:"Financeiro",included:true},
 {key:"orders_query",label:"Consultas de Ordens de Serviço",group:"Operação",included:true},
 {key:"orders_operations",label:"Ações em Ordens de Serviço",group:"Operação",included:true},
 {key:"guided_diagnosis",label:"Diagnóstico guiado",group:"Operação",included:true},
 {key:"stock_tools",label:"Estoque e produtos",group:"Operação",included:true},
 {key:"customer_tools",label:"Clientes",group:"Operação",included:true},
 {key:"logistics_tools",label:"Logística",group:"Operação",included:true},
 {key:"knowledge_base",label:"Base técnica",group:"Conhecimento",included:true},
 {key:"technical_memory",label:"Memória técnica",group:"Conhecimento",included:true},
];
// Previstos para o futuro. Aparecem como indisponíveis e nunca podem ser habilitados.
export const FUTURE_FEATURES=[
 {key:"whatsapp_ai",label:"Uni no WhatsApp"},{key:"pbx_ai",label:"Uni no PABX"},
 {key:"call_recording_analysis",label:"Análise de ligações gravadas"},{key:"complaint_detection",label:"Detecção de reclamações"},
 {key:"quality_analysis",label:"Análise de qualidade"},{key:"smart_automations",label:"Automações inteligentes"},
 {key:"proactive_alerts",label:"Alertas proativos"},
];
const KEYS=new Set<string>(UNI_FEATURES.map(f=>f.key));
export const featureLabel=(key:FeatureKey)=>UNI_FEATURES.find(f=>f.key===key)?.label||key;
const object=(value:unknown):Record<string,any>=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,any>:{};

/** O que a Union World liberou para a empresa. */
export function licensedFeatures(entitlement:any):Record<FeatureKey,boolean>{
 // Plano comercial primeiro; a exceção gravada para a empresa vale sobre ele.
 const overrides={...object(entitlement?.plan_features),...object(entitlement?.features)};
 return Object.fromEntries(UNI_FEATURES.map(feature=>[feature.key,
  feature.column?entitlement?.[feature.column]===true:typeof overrides[feature.key]==="boolean"?overrides[feature.key]:feature.included])) as Record<FeatureKey,boolean>;
}
/** Licença, depois restrição da própria empresa e por funcionário. A empresa só restringe, nunca amplia. */
export function effectiveFeatures(entitlement:any,userId:string):Record<FeatureKey,boolean>{
 const licensed=licensedFeatures(entitlement),rules=object(entitlement?.company_rules);
 const disabled=new Set(Array.isArray(rules.disabled)?rules.disabled:[]),users=object(rules.users);
 return Object.fromEntries(UNI_FEATURES.map(feature=>{
  const allowed=users[feature.key];
  // Lista presente (mesmo vazia) significa "somente estes funcionários".
  return [feature.key,licensed[feature.key]&&!disabled.has(feature.key)&&(!Array.isArray(allowed)||allowed.includes(userId))];
 })) as Record<FeatureKey,boolean>;
}
export function featureDenial(entitlement:any,userId:string,key:FeatureKey):string|null{
 if(!licensedFeatures(entitlement)[key])return featureLabel(key)+": recurso não contratado para esta empresa.";
 if(!effectiveFeatures(entitlement,userId)[key])return featureLabel(key)+": recurso não liberado para o seu usuário pela empresa.";
 return null;
}
/** Contrato da empresa com o plano dela. `select("*")` funciona antes e depois da migration de planos. */
export async function loadEntitlement(db:any,organizationId:string){
 const {data,error}=await db.from("uni_agent_entitlements").select("*").eq("organization_id",organizationId).maybeSingle();
 if(error||!data?.plan_key)return {data,error};
 const plan=await db.from("uni_plans").select("features,is_active").eq("key",data.plan_key).maybeSingle();
 if(plan.error)return {data:null,error:plan.error};
 return {data:{...data,plan_features:plan.data?.is_active?plan.data.features:{}},error:null};
}
export const COMPANY_LIMITS=["monthly_budget_usd","daily_request_limit","voice_monthly_minutes"] as const;
/** Regras da empresa enviadas pelo administrador dela: só recursos contratados e funcionários ativos. */
export function cleanCompanyRules(input:unknown,entitlement:any,members:Set<string>){
 const value=object(input),licensed=licensedFeatures(entitlement);
 const disabled=[...new Set((Array.isArray(value.disabled)?value.disabled:[]).filter((key:unknown)=>typeof key==="string"&&KEYS.has(key)))] as string[];
 const users:Record<string,string[]>={};
 for(const [key,list] of Object.entries(object(value.users))){
  if(!KEYS.has(key)||!licensed[key as FeatureKey]||!Array.isArray(list))continue;
  users[key]=[...new Set(list.filter((id:unknown)=>typeof id==="string"&&members.has(id)))] as string[];
 }
 // Limites internos só apertam o contratado.
 const limits:Record<string,number>={};
 for(const key of COMPANY_LIMITS){
  const wanted=object(value.limits)[key],contracted=Number(entitlement?.[key]);
  if(typeof wanted!=="number"||!Number.isFinite(wanted)||wanted<0||!Number.isFinite(contracted))continue;
  limits[key]=Math.min(key==="monthly_budget_usd"?Math.round(wanted*100)/100:Math.floor(wanted),contracted);
 }
 return {disabled,users,limits};
}
