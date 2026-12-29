// Contratos de gravação da preparação fiscal no Fiscontrole (conferidos em 29/12/2026):
// NF-e: campos soltos + fiscal_version + confirmed_scope + version.
// NFS-e guiada (Aracaju): guided_version + expected_version + campos visíveis.
import {initialFormValues,validateGuidedForm,visibleFields,normalizeRate} from "./guided-form.mjs";

export const NFE_CONTRACT="domestic-20261125";
export const NFSE_GUIDED_CONTRACT="aracaju-guided-1";
export const NFE_CONFIRMATIONS=Object.freeze(["confirmed_tax","confirmed_numbering","confirmed_habilitation","confirmed_expanded"]);
export const NFSE_CONFIRMATIONS=Object.freeze(["municipal_habilitation_declared","operation_confirmed","fiscal_confirmed","numbering_confirmed"]);
const fail=code=>{throw Error(code)};
const isObject=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const clean=(v,max=300)=>typeof v==="string"&&v.length<=max&&!/[\p{Cc}\p{Cf}]|https?:\/\/|-----BEGIN/u.test(v)?v:null;
const options=list=>Object.fromEntries(list);
const labelled=list=>Object.fromEntries(list.map(([code,label])=>[code,code+" — "+label]));

const NORMAL=[["00","Tributação integral"],["10","Tributada com cobrança de ICMS-ST"],["20","Redução de base de cálculo"],["30","Isenta/não tributada com ICMS-ST"],["40","Isenta"],["41","Não tributada"],["50","Suspensão"],["51","Diferimento"],["60","ICMS cobrado anteriormente por ST"],["70","Redução de base e ICMS-ST"],["90","Outras"]];
const SIMPLES=[["101","Tributada com permissão de crédito"],["102","Tributada sem permissão de crédito"],["103","Isenção por faixa de receita"],["201","Tributada com crédito e ICMS-ST"],["202","Tributada sem crédito e com ICMS-ST"],["203","Isenção por faixa de receita e ICMS-ST"],["300","Imune"],["400","Não tributada"],["500","ICMS cobrado anteriormente por ST"],["900","Outros"]];
const CONTRIBUTIONS=[["01","Alíquota básica"],["02","Alíquota diferenciada"],["03","Alíquota por unidade"],["04","Monofásica, revenda com alíquota zero"],["05","Substituição tributária"],["06","Alíquota zero"],["07","Isenta"],["08","Sem incidência"],["09","Suspensão"],["49","Outras operações de saída"],["50","Crédito: receita tributada no mercado interno"],["51","Crédito: receita não tributada no mercado interno"],["52","Crédito: exportação"],["53","Crédito: receitas tributadas e não tributadas"],["54","Crédito: receitas tributadas e exportação"],["55","Crédito: receitas não tributadas e exportação"],["56","Crédito: tributadas, não tributadas e exportação"],["60","Crédito presumido: receita tributada"],["61","Crédito presumido: receita não tributada"],["62","Crédito presumido: exportação"],["63","Crédito presumido: tributadas e não tributadas"],["64","Crédito presumido: tributadas e exportação"],["65","Crédito presumido: não tributadas e exportação"],["66","Crédito presumido: tributadas, não tributadas e exportação"],["67","Crédito presumido: outras operações"],["70","Aquisição sem direito a crédito"],["71","Aquisição com isenção"],["72","Aquisição com suspensão"],["73","Aquisição a alíquota zero"],["74","Aquisição sem incidência"],["75","Aquisição por substituição tributária"],["98","Outras operações de entrada"],["99","Outras operações"]];
const entryOnly=code=>Number(code)>=50&&Number(code)<=75||code==="98";
const contributionOut=CONTRIBUTIONS.filter(([c])=>!entryOnly(c));
const contributionIn=CONTRIBUTIONS.filter(([c])=>c!=="49");
const percentCodes=CONTRIBUTIONS.map(([c])=>c).filter(c=>!["03","04","05","06","07","08","09"].includes(c));
const IPI_OUT=[["53","Saída não tributada"],["51","Saída tributada com alíquota zero"],["52","Saída isenta"],["54","Saída imune"],["55","Saída com suspensão"]];
const IPI_IN=[["01","Entrada tributada com alíquota zero"],["02","Entrada isenta"],["03","Entrada não tributada"],["04","Entrada imune"],["05","Entrada com suspensão"]];
const UFS="AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SE SP TO".split(" ");
const OWN_ICMS=["00","10","20","51","70","90","900"];
const ST_ICMS=["10","30","70","90","201","202","203","900"];
const RETAINED_ICMS=["60","500"];
const KINDS=[["sale","Venda (com pagamento)"],["remessa","Remessa (sem cobrança)"],["entry","Entrada de mercadoria"]];

function cfopMap(cfops,kind){
  const source=isObject(cfops?.[kind])?cfops[kind]:{};
  return Object.fromEntries(Object.entries(source).filter(([code,name])=>/^[1-7]\d{3}$/.test(code)&&clean(name)!==null).slice(0,120).map(([code,name])=>[code,code+" — "+name]));
}

/** Formulário do perfil de NF-e. Retorna null se o provedor não enviar as operações. */
export function nfeFormDefinition(raw){
  const cfops=raw?.expanded?.cfops;
  if(raw?.expanded?.version!==NFE_CONTRACT||!isObject(cfops))return null;
  const byKind=Object.fromEntries(KINDS.map(([kind])=>[kind,cfopMap(cfops,kind)]));
  if(!Object.values(byKind).some(map=>Object.keys(map).length))return null;
  const f=(step,group,name,label,extra={})=>({step,group,name,label,type:"text",required:true,...extra});
  const select=(step,group,name,label,values,extra={})=>f(step,group,name,label,{type:"select",options:values,...extra});
  const rate=(group,name,label,when,extra={})=>f(2,group,name,label,{type:"rate",...(when?{when}:{}),...extra});
  const check=(name,label)=>f(3,"Antes de salvar",name,label,{type:"checkbox"});
  const own={icms_code:OWN_ICMS},st={icms_code:ST_ICMS},retained={icms_code:RETAINED_ICMS};
  const contributionBy={field:"operation_kind",map:{entry:labelled(contributionIn),sale:labelled(contributionOut),remessa:labelled(contributionOut)},fallback:labelled(contributionOut)};
  const icmsBy={field:"crt",map:{"1":labelled(SIMPLES),"4":labelled(SIMPLES),"2":labelled(NORMAL),"3":labelled(NORMAL)},fallback:{}};
  const fields=[
    f(0,"Cadastro fiscal","ie","Inscrição estadual",{pattern:"^\\d{2,14}$",maxLength:14,inputMode:"numeric",help:"Somente números."}),
    select(0,"Cadastro fiscal","crt","Regime tributário (CRT)",options([["1","1 — Simples Nacional"],["2","2 — Simples Nacional com excesso de sublimite"],["3","3 — Regime normal"],["4","4 — Simples Nacional — MEI"]])),
    f(0,"Numeração","series","Série da NF-e",{pattern:"^\\d{1,3}$",max:889,maxLength:3,inputMode:"numeric",help:"De 1 a 889. Confirme com os outros emissores."}),
    f(0,"Numeração","next_number","Próximo número",{pattern:"^[1-9]\\d{0,8}$",maxLength:9,inputMode:"numeric",help:"Nunca repita um número já utilizado."}),
    select(1,"Operação","operation_kind","Tipo de operação",options(KINDS)),
    f(1,"Operação","cfop","Operação fiscal (CFOP)",{type:"select",optionsBy:{field:"operation_kind",map:byKind}}),
    f(1,"Operação","nature","Natureza da operação",{required:false,minLength:3,maxLength:60,suggestFrom:"cfop",help:"Texto que aparece na NF-e."}),
    select(1,"Operação","recipient_kind","Destinatário",options([["9","Não contribuinte do ICMS"],["1","Contribuinte do ICMS, com IE"]])),
    select(1,"Operação","final_consumer","Destinação da mercadoria",options([["1","Consumidor final"],["0","Revenda ou industrialização"]])),
    f(1,"Operação","payment_policy","Pagamento",{type:"select",optionsBy:{field:"operation_kind",map:{remessa:{no_payment:"Sem pagamento"}},fallback:{paid:"Com pagamento",no_payment:"Sem pagamento"}}}),
    f(1,"Produto","product_name","Descrição do produto",{maxLength:120,wide:true}),
    f(1,"Produto","product_code","Código interno do produto",{maxLength:60,help:"Um código novo cria um novo perfil."}),
    f(1,"Produto","ncm","NCM",{pattern:"^\\d{8}$",maxLength:8,inputMode:"numeric"}),
    f(1,"Produto","unit","Unidade comercial",{maxLength:6,help:"Ex.: UN."}),
    f(1,"Produto","cest","CEST",{required:false,pattern:"^\\d{7}$",maxLength:7,inputMode:"numeric",help:"Somente quando aplicável."}),
    select(1,"Produto","origin","Origem da mercadoria",labelled([["0","Nacional"],["1","Estrangeira, importação direta"],["2","Estrangeira, adquirida no mercado interno"],["3","Nacional, conteúdo importado acima de 40% até 70%"],["4","Nacional, processos produtivos básicos"],["5","Nacional, conteúdo importado até 40%"],["6","Estrangeira, importação direta sem similar nacional"],["7","Estrangeira, mercado interno sem similar nacional"],["8","Nacional, conteúdo importado acima de 70%"]]),{wide:true}),
    f(1,"Produto","benefit_code","Código de benefício fiscal",{required:false,maxLength:10,help:"cBenef da UF, quando exigido."}),
    f(2,"ICMS","icms_code","CST ou CSOSN do ICMS",{type:"select",optionsBy:icmsBy,wide:true,help:"As opções dependem do regime tributário."}),
    rate("ICMS","icms_base_percent","Parte do valor que forma a base (%)",own),
    rate("ICMS","icms_rate","Alíquota do ICMS (%)",own),
    rate("ICMS","icms_reduction","Redução da base (%)",{icms_code:["20","70"]}),
    rate("ICMS","icms_deferral","Diferimento (%)",{icms_code:["51"]}),
    rate("ICMS","fcp_rate","FCP (%)",{icms_code:OWN_ICMS.filter(c=>c!=="900")}),
    rate("ICMS","credit_rate","Crédito do Simples Nacional (%)",{icms_code:["101","201","900"]}),
    f(2,"Destino fora do estado","destination_uf","UF de destino",{type:"select",options:options(UFS.map(v=>[v,v])),when:{_interstate:["1"]}}),
    f(2,"Destino fora do estado","interstate_rate","Alíquota interestadual",{type:"select",options:{"4":"4%","7":"7%","12":"12%"},when:{_difal:["1"]}}),
    rate("Destino fora do estado","destination_rate","Alíquota interna do destino (%)",{_difal:["1"]}),
    rate("Destino fora do estado","destination_fcp_rate","FCP do destino (%)",{_difal:["1"]}),
    rate("Substituição tributária","st_base_percent","Base inicial do ICMS-ST (%)",st),
    rate("Substituição tributária","st_margin","Margem de valor agregado, MVA (%)",st),
    rate("Substituição tributária","st_reduction","Redução da base do ICMS-ST (%)",st),
    rate("Substituição tributária","st_rate","Alíquota do ICMS-ST (%)",st),
    rate("Substituição tributária","fcp_st_rate","FCP do ICMS-ST (%)",st),
    rate("Substituição tributária","retained_base_percent","Base do ICMS-ST retido (%)",retained),
    rate("Substituição tributária","retained_rate","Alíquota suportada pelo consumidor (%)",retained),
    rate("Substituição tributária","retained_own_percent","ICMS próprio do substituto (%)",retained),
    rate("Substituição tributária","retained_st_percent","ICMS-ST retido (%)",retained),
    rate("Substituição tributária","fcp_retained_rate","FCP retido (%)",retained),
    f(2,"PIS, COFINS e IPI","pis","CST do PIS",{type:"select",optionsBy:contributionBy}),
    rate("PIS, COFINS e IPI","pis_rate","Alíquota do PIS (%)",{pis:percentCodes}),
    rate("PIS, COFINS e IPI","pis_unit_rate","PIS por unidade (R$)",{pis:["03"]}),
    f(2,"PIS, COFINS e IPI","cofins","CST da COFINS",{type:"select",optionsBy:contributionBy}),
    rate("PIS, COFINS e IPI","cofins_rate","Alíquota da COFINS (%)",{cofins:percentCodes}),
    rate("PIS, COFINS e IPI","cofins_unit_rate","COFINS por unidade (R$)",{cofins:["03"]}),
    f(2,"PIS, COFINS e IPI","ipi_code","CST do IPI",{type:"select",optionsBy:{field:"operation_kind",map:{entry:labelled(IPI_IN)},fallback:labelled(IPI_OUT)}}),
    f(2,"IBS e CBS","ibs_class","Classificação tributária",{type:"select",wide:true,options:labelled([["000001","Tributação integral"],["410999","Operação não onerosa sem previsão de tributação"]])}),
    rate("IBS e CBS","ibs_uf_rate","IBS estadual (%)",{ibs_class:["000001"]}),
    rate("IBS e CBS","ibs_mun_rate","IBS municipal (%)",{ibs_class:["000001"]}),
    rate("IBS e CBS","cbs_rate","CBS (%)",{ibs_class:["000001"]}),
    f(3,"Origem dos dados fiscais","responsible","Responsável pela orientação fiscal",{minLength:4,maxLength:150}),
    f(3,"Origem dos dados fiscais","valid_until","Revisar este perfil até",{type:"date",notBeforeToday:true}),
    f(3,"Origem dos dados fiscais","evidence","Fonte e data da orientação",{maxLength:240,wide:true,help:"Ex.: orientação do contador, com a data."}),
    check("confirmed_tax","Conferi o regime, os códigos e a classificação com a orientação fiscal."),
    check("confirmed_expanded","Conferi as bases e as alíquotas desta operação."),
    check("confirmed_numbering","Confirmei a série e o próximo número com todos os emissores da empresa."),
    check("confirmed_habilitation","A empresa está credenciada para emitir NF-e neste ambiente."),
  ];
  return {
    steps:[{title:"Empresa",intro:"Cadastro fiscal e numeração."},{title:"Operação",intro:"O que a empresa vai fazer e com qual produto."},{title:"Impostos",intro:"Preencha com a orientação do contador. Informe zero somente quando não houver o imposto."},{title:"Revisão",intro:"Salvar o perfil não emite nenhuma nota."}],
    derived:[
      {name:"_interstate",startsWith:{cfop:["2","6"]}},
      {name:"_difal",startsWith:{cfop:["2","6"]},all:{operation_kind:["sale","remessa"],crt:["2","3"],recipient_kind:["9"],final_consumer:["1"],icms_code:OWN_ICMS}},
    ],
    fields,
  };
}

const TYPES={text:"text",select:"select",catalog:"text",rate:"rate",date:"date",checkbox:"checkbox"};
const fieldName=v=>typeof v==="string"&&/^[a-z][a-z0-9_]{0,39}$/.test(v);

/** Projeta o formulário guiado que o provedor devolve, aceitando apenas o que é reconhecido. */
export function nfseFormDefinition(raw){
  const d=raw?.definition;
  if(raw?.preparation_mode!=="aracaju_guided"||d?.version!==NFSE_GUIDED_CONTRACT||!Array.isArray(d.fields)||!Array.isArray(d.steps)||d.fields.length>80||d.steps.length>8)return null;
  const fields=[];
  for(const f of d.fields){
    if(!isObject(f)||!fieldName(f.name)||!Object.hasOwn(TYPES,f.type)||!clean(f.label)||!Number.isSafeInteger(f.step)||f.step<0||f.step>=d.steps.length)return null;
    const out={name:f.name,label:f.label,type:TYPES[f.type],step:f.step,required:f.required===true,group:""};
    if(clean(f.help))out.help=f.help;
    if(Number.isSafeInteger(f.maxLength)&&f.maxLength>0&&f.maxLength<=300)out.maxLength=f.maxLength;
    if(Number.isSafeInteger(f.minLength)&&f.minLength>0)out.minLength=f.minLength;
    if(typeof f.pattern==="string"&&f.pattern.length<=80){try{new RegExp(f.pattern);out.pattern=f.pattern;}catch{return null;}if(f.pattern.includes("\\d"))out.inputMode="numeric";}
    if(f.type==="select"){
      const entries=Array.isArray(f.options)?f.options.map((label,i)=>[String(i),label]):isObject(f.options)?Object.entries(f.options):[];
      if(!entries.length||entries.length>100||entries.some(([,label])=>clean(label)===null))return null;
      out.options=Object.fromEntries(entries);
    }
    if(isObject(f.when)){
      const when=Object.entries(f.when);
      if(when.some(([k,v])=>!fieldName(k)||!Array.isArray(v)||v.some(x=>typeof x!=="string")))return null;
      out.when=Object.fromEntries(when);
    }
    if(f.name==="valid_until")out.notBeforeToday=true;
    if(f.name==="valid_from")out.notAfterToday=true;
    if(f.name==="series")out.max=49999;
    if(f.type==="checkbox")out.required=true;
    fields.push(out);
  }
  if(!NFSE_CONFIRMATIONS.every(name=>fields.some(f=>f.name===name&&f.type==="checkbox")))return null;
  const steps=d.steps.map(s=>({title:clean(s?.title)??"",intro:clean(s?.intro)??""}));
  return {steps,derived:[],fields};
}

/**
 * A NFS-e exige a confirmação de administrador fiscal. A resposta de NF-e não traz
 * o campo; quando ele vier, só `true` libera.
 */
export function preparationAllowed(raw,model){
  return raw?.fiscal_admin===true||model==="55"&&!!raw&&raw.fiscal_admin===undefined;
}

// NFS-e: série e próximo RPS já salvos não mudam por aqui.
const NFSE_LOCKED=["series","next_number"];
const savedText=v=>String(v??"").trim();
function lockNumbering(definition,saved){
  const fields=definition.fields.map(f=>NFSE_LOCKED.includes(f.name)&&savedText(saved[f.name])?{...f,locked:true,help:"Protegido para não repetir a numeração."}:f);
  return {...definition,fields};
}

/** Formulário com os valores atuais. `highestUsed` é o maior número de NF-e já autorizado por série. */
export function preparationForm(raw,model,{today,highestUsed={}}={}){
  if(!preparationAllowed(raw,model))return null;
  let definition=model==="55"?nfeFormDefinition(raw):model==="NFSE"?nfseFormDefinition(raw):null;
  const version=model==="55"?raw?.version:raw?.expected_version;
  if(!definition||!Number.isSafeInteger(version)||version<0||!isObject(raw.fields))return null;
  if(model==="NFSE")definition=lockNumbering(definition,raw.fields);
  const values=initialFormValues(definition,raw.fields);
  return {model,version,definition,values,today:today??null,highestUsed,warnings:preparationWarnings(values,model,{today,highestUsed})};
}

export function preparationWarnings(values,model,{today,highestUsed={}}={}){
  const warnings=[];
  const used=Number(highestUsed[String(Number(values.series))]??0);
  if(model==="55"&&used&&Number(values.next_number)<=used)warnings.push("A próxima numeração salva ("+values.next_number+") já foi usada: a série "+values.series+" tem NF-e autorizada até o número "+used+". Informe "+(used+1)+" ou superior depois de conferir com todos os emissores.");
  const until=values.valid_until;
  if(today&&/^\d{4}-\d{2}-\d{2}$/.test(until??"")){
    const days=Math.round((Date.parse(until)-Date.parse(today))/86400000);
    const date=until.split("-").reverse().join("/");
    if(days<0)warnings.push("Esta preparação venceu em "+date+". A emissão fica bloqueada até uma nova vigência.");
    else if(days<=30)warnings.push("Esta preparação vence em "+date+". Revise com o responsável fiscal antes do vencimento.");
  }
  return warnings;
}

function checkNumbering(values,saved,model,highestUsed){
  if(model==="NFSE"){
    if(NFSE_LOCKED.some(k=>savedText(saved[k])&&savedText(values[k])!==savedText(saved[k])))fail("NFSE_PREPARATION_NUMBERING_LOCKED");
    return;
  }
  // Série comparada como número: "1" e "001" são a mesma.
  const sameSeries=/^\d+$/.test(savedText(saved.series))&&Number(values.series)===Number(saved.series);
  if(sameSeries&&/^\d+$/.test(savedText(saved.next_number))&&Number(values.next_number)<Number(saved.next_number))fail("GOODS_PREPARATION_NUMBERING_BACKWARDS");
  if(Number(values.next_number)<=Number(highestUsed[String(Number(values.series))]??0))fail("GOODS_PREPARATION_NUMBER_ALREADY_USED");
}

/** Monta o corpo de gravação a partir das respostas, revalidando tudo no servidor. */
export function buildPreparationPayload(raw,model,answers,expectedVersion,confirm,{today,highestUsed={}}={}){
  const prefix=model==="55"?"GOODS_PREPARATION_":"NFSE_PREPARATION_";
  const form=preparationForm(raw,model,{today,highestUsed});
  if(!form)fail(model==="55"?"GOODS_PREPARATION_NOT_CONFIRMED":"NFSE_PREPARATION_CONFIRMATION_REQUIRED");
  if(confirm!==true)fail(model==="55"?"GOODS_PREPARATION_NOT_CONFIRMED":"NFSE_PREPARATION_CONFIRMATION_REQUIRED");
  if(expectedVersion!==form.version)fail(prefix+"VERSION_CHANGED");
  const {definition}=form;
  if(!isObject(answers)||Object.keys(answers).some(k=>!definition.fields.some(f=>f.name===k)))fail(prefix+"INVALID_FIELDS");
  const confirmations=model==="55"?NFE_CONFIRMATIONS:NFSE_CONFIRMATIONS;
  if(confirmations.some(k=>answers[k]!==true))fail(model==="55"?"GOODS_PREPARATION_NOT_CONFIRMED":"NFSE_PREPARATION_CONFIRMATION_REQUIRED");
  if(Object.keys(validateGuidedForm(definition,answers,{today})).length)fail(prefix+"INVALID_FIELDS");
  const visible=new Set(visibleFields(definition,answers).map(f=>f.name));
  const value=f=>{
    if(f.type==="checkbox")return answers[f.name]===true;
    const v=visible.has(f.name)&&typeof answers[f.name]==="string"?answers[f.name].trim():"";
    return f.type==="rate"&&v?normalizeRate(v):v;
  };
  const values=Object.fromEntries(definition.fields.map(f=>[f.name,value(f)]));
  checkNumbering(values,raw.fields,model,highestUsed);
  if(model==="55")return {...values,icms_zero:false,difal_not_due:false,confirmed_sale:false,confirmed_scope:true,fiscal_version:NFE_CONTRACT,version:form.version};
  return {guided_version:NFSE_GUIDED_CONTRACT,expected_version:form.version,...Object.fromEntries(definition.fields.filter(f=>visible.has(f.name)).map(f=>[f.name,values[f.name]]))};
}

const same=(sent,read)=>{
  if(typeof sent==="boolean")return read===sent;
  const a=String(sent).trim(),b=String(read??"").trim();
  return a===b||/^\d+(\.\d+)?$/.test(a)&&/^\d+(\.\d+)?$/.test(b)&&/\./.test(a+b)&&Number(a)===Number(b);
};
/**
 * A releitura precisa mostrar uma revisão nova com os mesmos dados. As confirmações
 * voltam desmarcadas no provedor e o próximo número pode ser protegido por ele.
 */
export function preparationReadbackMatches(before,after,model,payload){
  const version=model==="55"?after?.version:after?.expected_version;
  const previous=model==="55"?before?.version:before?.expected_version;
  if(!Number.isSafeInteger(version)||version<=previous||!isObject(after.fields))return false;
  const ignored=new Set([...NFE_CONFIRMATIONS,...NFSE_CONFIRMATIONS,"next_number","version","expected_version","guided_version","fiscal_version","confirmed_scope","confirmed_sale","icms_zero","difal_not_due"]);
  return Object.entries(payload).every(([k,v])=>ignored.has(k)||v===""||!Object.hasOwn(after.fields,k)||same(v,after.fields[k]));
}
