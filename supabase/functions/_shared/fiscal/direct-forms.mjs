// Preparação fiscal da NFC-e (65) e do CT-e (57), no mesmo formato de formulário
// guiado da NF-e: a tela e o servidor validam com as mesmas regras.
import {NFE_CONTRACT,nfeFormDefinition} from "./preparation-forms.mjs";
import {initialFormValues,normalizeRate,validateGuidedForm,visibleFields} from "./guided-form.mjs";

const fail=code=>{throw Error(code)};
const isObject=v=>!!v&&typeof v==="object"&&!Array.isArray(v);
const only=(options,keys)=>Object.fromEntries(Object.entries(options??{}).filter(([k])=>keys(k)));

// A NFC-e aceita somente venda interna a consumidor final não contribuinte, com
// pagamento. IPI e DIFAL não são gerados.
const NFCE_REMOVED=["destination_uf","interstate_rate","destination_rate","destination_fcp_rate","ipi_code"];
const NFCE_FIXED={operation_kind:"sale",recipient_kind:"9",final_consumer:"1",payment_policy:"paid"};
export function nfceFormDefinition(rawNfeOptions){
 const base=nfeFormDefinition(rawNfeOptions);
 if(!base)return null;
 const fields=base.fields.filter(f=>!NFCE_REMOVED.includes(f.name)).map(f=>{
  if(Object.hasOwn(NFCE_FIXED,f.name)){
   const value=NFCE_FIXED[f.name];
   const options={[value]:f.options?.[value]??{sale:"Venda",9:"Não contribuinte do ICMS",1:"Consumidor final",paid:"Com pagamento"}[value]};
   const {optionsBy,...rest}=f;
   return {...rest,options};
  }
  if(f.name==="cfop"){
   const internal=only(f.optionsBy?.map?.sale,k=>k.startsWith("5"));
   const {optionsBy,...rest}=f;
   return {...rest,options:internal};
  }
  if(f.name==="series")return {...f,label:"Série da NFC-e"};
  if(f.name==="nature")return {...f,help:"Texto que aparece na NFC-e."};
  if(f.name==="confirmed_habilitation")return {...f,label:"A empresa está credenciada para emitir NFC-e neste ambiente."};
  return f;
 });
 const cfop=fields.find(f=>f.name==="cfop");
 if(!cfop||!Object.keys(cfop.options).length)return null;
 return {...base,derived:[],fields};
}

const select=(step,group,name,label,options,extra={})=>({step,group,name,label,type:"select",required:true,options,...extra});
const text=(step,group,name,label,extra={})=>({step,group,name,label,type:"text",required:true,...extra});
const rate=(step,group,name,label,extra={})=>({step,group,name,label,type:"rate",required:true,...extra});
const check=(name,label)=>({step:3,group:"Antes de salvar",name,label,type:"checkbox",required:true});
const CRT={"1":"1 — Simples Nacional","2":"2 — Simples com excesso de sublimite","3":"3 — Regime normal","4":"4 — Simples Nacional — MEI"};
const CTE_CST={"00":"00 — Tributação normal","20":"20 — Base reduzida","40":"40 — Isento","41":"41 — Não tributado","51":"51 — Diferido","60":"60 — Cobrado anteriormente por substituição","90":"90 — Outros",outra_uf:"ICMS devido a outra UF",simples:"Simples Nacional"};
export const CTE_APPLIES={any:"Qualquer operação",internal:"Dentro do estado",interstate:"Entre estados"};
export const CTE_TREATMENT_SLOTS=4;
const CTE_CONFIRMATIONS=["confirmed_tax","confirmed_numbering","confirmed_habilitation","confirmed_scope"];

export function cteFormDefinition(){
 const treatments=[];
 for(let n=1;n<=CTE_TREATMENT_SLOTS;n+=1){
  const group="Tributação "+n,p="t"+n+"_",first=n===1;
  const used={["_t"+n]:["1"]};
  treatments.push(
   text(1,group,p+"label","Nome",{required:first,maxLength:60,help:first?"Ex.: Interna 17%.":"Deixe em branco se não usar."}),
   select(1,group,p+"applies_to","Vale para",CTE_APPLIES,{when:used}),
   select(1,group,p+"cst","CST do ICMS",CTE_CST,{when:used}),
   rate(1,group,p+"rate","Alíquota do ICMS (%)",{when:used}),
   rate(1,group,p+"reduction","Redução da base (%)",{when:used,required:false}),
   rate(1,group,p+"credit_rate","Crédito (%)",{when:used,required:false}),
   text(1,group,p+"benefit_code","Código de benefício fiscal",{when:used,required:false,maxLength:10}),
  );
 }
 const fields=[
  text(0,"Cadastro fiscal","ie","Inscrição estadual",{pattern:"^\\d{2,14}$",maxLength:14,inputMode:"numeric"}),
  select(0,"Cadastro fiscal","crt","Regime tributário (CRT)",CRT),
  text(0,"Cadastro fiscal","rntrc","RNTRC",{pattern:"^(\\d{8}|ISENTO)$",maxLength:8,help:"8 números ou ISENTO."}),
  text(0,"Numeração","series","Série do CT-e",{pattern:"^[1-9]\\d{0,2}$",max:889,maxLength:3,inputMode:"numeric",help:"De 1 a 889, sem uso em outro emissor."}),
  text(0,"Numeração","next_number","Próximo número",{pattern:"^[1-9]\\d{0,8}$",maxLength:9,inputMode:"numeric",help:"Nunca repita um número já utilizado."}),
  text(0,"Operação","nature","Natureza da operação",{maxLength:60}),
  ...treatments,
  select(2,"IBS e CBS","ibs_mode","Destaque de IBS e CBS",{none:"Não destacar",inform:"Informar (regime normal)",simples:"Simples Nacional",regular:"Regime regular do Simples"}),
  select(2,"IBS e CBS","ibs_cst","CST do IBS e CBS",{"000":"000 — Tributação integral","200":"200 — Alíquota reduzida","410":"410 — Imunidade e não incidência"},{when:{ibs_mode:["inform","simples","regular"]}}),
  text(2,"IBS e CBS","ibs_class","Classificação tributária",{pattern:"^\\d{6}$",maxLength:6,inputMode:"numeric",when:{ibs_mode:["inform","simples","regular"]}}),
  text(3,"Origem dos dados fiscais","responsible","Responsável pela orientação fiscal",{minLength:4,maxLength:150}),
  {step:3,group:"Origem dos dados fiscais",name:"valid_until",label:"Revisar este perfil até",type:"date",required:true,notBeforeToday:true},
  text(3,"Origem dos dados fiscais","evidence","Fonte e data da orientação",{maxLength:240,wide:true}),
  check("confirmed_tax","Conferi o regime, os códigos e as alíquotas com a orientação fiscal."),
  check("confirmed_numbering","Confirmei a série e o próximo número com todos os emissores da empresa."),
  check("confirmed_habilitation","A empresa está credenciada para emitir CT-e neste ambiente."),
  check("confirmed_scope","O serviço de transporte desta preparação é o que a empresa presta."),
 ];
 return {
  steps:[{title:"Empresa",intro:"Cadastro fiscal, RNTRC e numeração."},{title:"ICMS",intro:"Cadastre as tributações indicadas pelo contador."},{title:"IBS e CBS",intro:""},{title:"Revisão",intro:"Salvar a preparação não emite nenhum documento."}],
  derived:Array.from({length:CTE_TREATMENT_SLOTS},(_,i)=>({name:"_t"+(i+1),filled:"t"+(i+1)+"_label"})),
  fields,
 };
}

// O provedor devolve a preparação salva; só o que o formulário conhece é lido.
export function cteSavedFields(raw){
 const source=isObject(raw?.fields)?raw.fields:isObject(raw?.preparation)?raw.preparation:isObject(raw)?raw:{};
 const saved={...source};
 (Array.isArray(source.treatments)?source.treatments:[]).slice(0,CTE_TREATMENT_SLOTS).forEach((t,i)=>{
  for(const key of ["label","applies_to","cst","rate","reduction","credit_rate","benefit_code"])if(t?.[key]!==undefined&&t[key]!==null)saved["t"+(i+1)+"_"+key]=String(t[key]);
 });
 if(isObject(source.ibs))Object.assign(saved,{ibs_mode:source.ibs.mode,ibs_cst:source.ibs.cst,ibs_class:source.ibs.class});
 return saved;
}
export function providerVersion(raw){
 const value=raw?.version??raw?.expected_version??raw?.preparation?.version;
 return Number.isSafeInteger(value)&&value>=0?value:null;
}

export function directForm(model,{definition,version,saved,today}){
 if(!definition||version===null||version===undefined)return null;
 const values=initialFormValues(definition,saved??{});
 if(model==="65")for(const [name,value] of Object.entries(NFCE_FIXED))values[name]=value;
 return {model,version,definition,values,today:today??null,warnings:[]};
}

function answersChecked(definition,answers,expectedVersion,version,confirm,today){
 if(confirm!==true)fail("FISCAL_DIRECT_CONFIRMATION_REQUIRED");
 if(expectedVersion!==version)fail("FISCAL_DIRECT_VERSION_CHANGED");
 if(!isObject(answers)||Object.keys(answers).some(k=>!definition.fields.some(f=>f.name===k)))fail("FISCAL_DIRECT_INVALID_FIELDS");
 if(Object.keys(validateGuidedForm(definition,answers,{today})).length)fail("FISCAL_DIRECT_INVALID_FIELDS");
 const visible=new Set(visibleFields(definition,answers).map(f=>f.name));
 return name=>{
  const field=definition.fields.find(f=>f.name===name);
  if(!field||!visible.has(name))return "";
  if(field.type==="checkbox")return answers[name]===true;
  const v=typeof answers[name]==="string"?answers[name].trim():"";
  return field.type==="rate"&&v?normalizeRate(v):v;
 };
}

export function buildNfcePreparation({definition,answers,expectedVersion,version,confirm,today}){
 const get=answersChecked(definition,answers,expectedVersion,version,confirm,today);
 const values=Object.fromEntries(definition.fields.map(f=>[f.name,get(f.name)]));
 return {...values,model:"65",fiscal_version:NFE_CONTRACT,ipi_code:"53",confirmed_scope:true,version};
}

export function buildCtePreparation({definition,answers,expectedVersion,version,confirm,today}){
 const get=answersChecked(definition,answers,expectedVersion,version,confirm,today);
 if(Date.parse(get("valid_until"))-Date.parse(today)>366*86400000)fail("FISCAL_DIRECT_INVALID_FIELDS");
 const treatments=[];
 for(let n=1;n<=CTE_TREATMENT_SLOTS;n+=1){
  const p="t"+n+"_";
  if(!get(p+"label"))continue;
  const optional=Object.fromEntries(["reduction","credit_rate","benefit_code"].filter(k=>get(p+k)).map(k=>[k,get(p+k)]));
  treatments.push({label:get(p+"label"),applies_to:get(p+"applies_to"),cst:get(p+"cst"),rate:get(p+"rate"),...optional});
 }
 if(!treatments.length||CTE_CONFIRMATIONS.some(k=>get(k)!==true))fail("FISCAL_DIRECT_INVALID_FIELDS");
 const mode=get("ibs_mode");
 const allowed=get("crt")==="3"?["none","inform"]:["1","2"].includes(get("crt"))?["none","simples","regular"]:["none"];
 if(!allowed.includes(mode))fail("FISCAL_DIRECT_IBS_MODE_INVALID");
 return {version,ie:get("ie"),crt:get("crt"),rntrc:get("rntrc"),series:get("series"),next_number:get("next_number"),nature:get("nature"),treatments,
  ibs:mode==="none"?{mode}:{mode,cst:get("ibs_cst"),class:get("ibs_class")},
  valid_until:get("valid_until"),responsible:get("responsible"),evidence:get("evidence"),
  confirmed_tax:true,confirmed_numbering:true,confirmed_habilitation:true,confirmed_scope:true};
}
