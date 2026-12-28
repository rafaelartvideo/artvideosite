// Regras puras da despesa por linguagem natural. O modelo só repassa o que o funcionário disse;
// valor, datas e cadastros são validados e resolvidos aqui, contra os registros reais da empresa.
export type ExpenseInput={descricao?:string;valor?:string;data?:string;pago?:boolean;data_pagamento?:string;vencimento?:string;forma_pagamento?:string;conta?:string;categoria?:string;fornecedor?:string;observacao?:string};
export const EXPENSE_TEXT_FIELDS=["descricao","valor","data","data_pagamento","vencimento","forma_pagamento","conta","categoria","fornecedor","observacao"] as const;
type Named={id:string;name:string;is_active?:boolean};
export type Foundation={
 categories:(Named&{nature?:string})[];
 accounts:Named[];
 paymentMethods:(Named&{method_type?:string;default_financial_account_id?:string|null})[];
};
export type PreviewLine={label:string;value:string};
/** Pergunta com respostas prontas. Os valores são os identificadores reais dos cadastros da empresa. */
export type ExpensePrompt={field:"categoria"|"pago"|"forma_pagamento"|"conta"|"vencimento";title:string;type:"options"|"date";options:{value:string;label:string}[]};
export type ExpenseBuild=
 | {ok:false;faltando:string[];problemas:string[];opcoes:Record<string,string[]>;prompt:ExpensePrompt|null}
 | {ok:true;entry:Record<string,unknown>;settlement:Record<string,unknown>|null;preview:PreviewLine[];summary:string};

const MAX_AMOUNT=10_000_000;
export function parseMoney(value:unknown):number|null{
 let text=typeof value==="number"?(Number.isFinite(value)?String(value):""):String(value??"");
 text=text.trim().replace(/^r\$\s*/i,"").replace(/\s*(reais|real)$/i,"").trim();
 let normalized:string;
 // 1.500 e 1.234,56 (milhar com ponto), 150,00 (vírgula decimal) ou 150.5 (ponto decimal).
 if(/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text))normalized=text.replace(/\./g,"").replace(",",".");
 else if(/^\d+(,\d{1,2})?$/.test(text))normalized=text.replace(",",".");
 else if(/^\d+\.\d{1,2}$/.test(text))normalized=text;
 else return null;
 const amount=Math.round(Number(normalized)*100)/100;
 return amount>0&&amount<=MAX_AMOUNT?amount:null;
}
export const formatBRL=(value:number)=>{
 const [integer,decimals]=value.toFixed(2).split(".");
 return "R$ "+integer.replace(/\B(?=(\d{3})+(?!\d))/g,".")+","+decimals;
};
export const DEFAULT_TIME_ZONE="America/Sao_Paulo";
/** Fuso gravado na empresa, quando for um nome válido; senão o de Brasília. */
export function timeZoneOf(value:unknown):string{
 if(typeof value!=="string"||!value)return DEFAULT_TIME_ZONE;
 try{new Intl.DateTimeFormat("en-CA",{timeZone:value});return value;}catch{return DEFAULT_TIME_ZONE;}
}
export const todayInBrazil=(now:Date,timeZone=DEFAULT_TIME_ZONE)=>new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
const shift=(day:string,days:number)=>new Date(Date.parse(day+"T12:00:00Z")+days*86_400_000).toISOString().slice(0,10);
export function parseDay(value:unknown,today:string):string|null{
 const text=String(value??"").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 if(text==="hoje")return today;
 if(text==="ontem")return shift(today,-1);
 if(text==="anteontem")return shift(today,-2);
 if(text==="amanha")return shift(today,1);
 let year:number,month:number,day:number;
 const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})$/),br=text.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/);
 if(iso){[year,month,day]=[Number(iso[1]),Number(iso[2]),Number(iso[3])];}
 else if(br){day=Number(br[1]);month=Number(br[2]);year=br[3]?Number(br[3].length===2?"20"+br[3]:br[3]):Number(today.slice(0,4));}
 else return null;
 const date=new Date(Date.UTC(year,month-1,day));
 if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
 // Um ano digitado errado não vira lançamento.
 if(Math.abs(year-Number(today.slice(0,4)))>3)return null;
 return date.toISOString().slice(0,10);
}
const showDay=(day:string)=>day.split("-").reverse().join("/");

const STOP=new Set(["de","da","do","das","dos","e","com","para","em"]);
const words=(value:unknown)=>String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim().split(" ")
 .filter(word=>word&&!STOP.has(word))
 .map(word=>word.replace(/oes$/,"ao").replace(/ais$/,"al").replace(/eis$/,"el").replace(/([aeiou])s$/,"$1"));
/** Só devolve um cadastro quando a correspondência é única; na dúvida devolve as opções. */
export function matchByName<T extends Named>(list:T[],term:unknown):{match:T|null;candidates:T[]}{
 // Resposta escolhida num botão chega como o próprio identificador do cadastro.
 const byId=list.find(item=>item.id===term);
 if(byId)return {match:byId,candidates:[byId]};
 const wanted=words(term);
 if(!wanted.length)return {match:null,candidates:[]};
 const exact=list.filter(item=>words(item.name).join(" ")===wanted.join(" "));
 if(exact.length===1)return {match:exact[0],candidates:exact};
 const covering=list.filter(item=>{const own=words(item.name);return own.length>0&&(wanted.every(word=>own.includes(word))||own.every(word=>wanted.includes(word)));});
 if(covering.length===1)return {match:covering[0],candidates:covering};
 return {match:null,candidates:covering.length?covering:list.filter(item=>words(item.name).some(word=>wanted.includes(word)))};
}
const METHOD_WORDS:[RegExp,string][]=[[/\bpix\b/,"pix"],[/\b(dinheiro|especie)\b/,"cash"],[/\bdebito\b/,"debit_card"],[/\bcredito\b/,"credit_card"],[/\bboleto\b/,"boleto"],[/\b(transferencia|ted|doc)\b/,"transfer"]];
function matchMethod(methods:Foundation["paymentMethods"],term:string){
 const named=matchByName(methods,term);
 if(named.match)return named;
 const spoken=words(term).join(" ");
 const type=METHOD_WORDS.find(([pattern])=>pattern.test(spoken))?.[1];
 const typed=type?methods.filter(method=>method.method_type===type):[];
 return typed.length===1?{match:typed[0],candidates:typed}:{match:null,candidates:typed.length?typed:named.candidates};
}
const names=(list:Named[])=>list.map(item=>item.name).slice(0,40);

const choices=(list:Named[])=>list.slice(0,200).map(item=>({value:item.id,label:item.name}));
export function buildExpense(input:ExpenseInput,foundation:Foundation,{now,canSettle,timeZone}:{now:Date;canSettle:boolean;timeZone?:string}):ExpenseBuild{
 const today=todayInBrazil(now,timeZone),faltando:string[]=[],problemas:string[]=[],opcoes:Record<string,string[]>={};
 // Candidatos a botão, por campo ainda sem resposta.
 const asks:Partial<Record<ExpensePrompt["field"],ExpensePrompt["options"]>>={};
 const active=<T extends Named>(list:T[]|undefined)=>(list||[]).filter(item=>item.is_active!==false);
 const categories=active(foundation.categories).filter(item=>item.nature==="expense"),accounts=active(foundation.accounts),methods=active(foundation.paymentMethods);
 const description=String(input.descricao??"").replace(/\s+/g," ").trim().slice(0,200);
 if(!description)faltando.push("descrição");
 const amount=parseMoney(input.valor);
 if(!String(input.valor??"").trim())faltando.push("valor");
 else if(amount===null)problemas.push("Valor não reconhecido. Informe em reais, por exemplo 150,00.");
 const issue=input.data?parseDay(input.data,today):today;
 if(!issue)problemas.push("Data de emissão não reconhecida.");
 let category:Named|null=null;
 if(!String(input.categoria??"").trim()){faltando.push("categoria");opcoes.categorias=names(categories);asks.categoria=choices(categories);}
 else{
  const found=matchByName(categories,input.categoria);
  category=found.match;
  if(!category){problemas.push(found.candidates.length?"Há mais de uma categoria parecida. Pergunte qual usar.":"Categoria não encontrada entre as categorias de despesa da empresa.");opcoes.categorias=names(found.candidates.length?found.candidates:categories);asks.categoria=choices(found.candidates.length?found.candidates:categories);}
 }
 const paid=input.pago;
 let method:Foundation["paymentMethods"][number]|null=null,account:Named|null=null,paymentDay:string|null=null,due:string|null=null;
 if(input.forma_pagamento){
  const found=matchMethod(methods,input.forma_pagamento);
  method=found.match;
  if(!method){problemas.push("Forma de pagamento não identificada. Pergunte qual usar.");opcoes.formas_pagamento=names(found.candidates.length?found.candidates:methods);asks.forma_pagamento=choices(found.candidates.length?found.candidates:methods);}
 }
 if(paid!==true&&paid!==false){faltando.push("se a despesa já foi paga ou fica em aberto");asks.pago=[{value:"true",label:"Já foi paga"},{value:"false",label:"Fica em aberto"}];}
 else if(paid){
  if(!canSettle)problemas.push("Este perfil lança despesas, mas não registra baixas. É possível lançar em aberto, informando o vencimento.");
  if(!input.forma_pagamento){faltando.push("forma de pagamento");opcoes.formas_pagamento=names(methods);asks.forma_pagamento=choices(methods);}
  paymentDay=input.data_pagamento?parseDay(input.data_pagamento,today):issue;
  if(input.data_pagamento&&!paymentDay)problemas.push("Data do pagamento não reconhecida.");
  else if(paymentDay&&paymentDay>today)problemas.push("A data do pagamento não pode ser futura. Para agendar, lance em aberto com vencimento.");
  if(input.conta){
   const found=matchByName(accounts,input.conta);
   account=found.match;
   if(!account){problemas.push("Conta financeira não identificada. Pergunte qual usar.");opcoes.contas=names(found.candidates.length?found.candidates:accounts);asks.conta=choices(found.candidates.length?found.candidates:accounts);}
  }else if(method){
   account=accounts.find(item=>item.id===method!.default_financial_account_id)||(accounts.length===1?accounts[0]:null);
   if(!account){faltando.push("conta de onde saiu o dinheiro");opcoes.contas=names(accounts);asks.conta=choices(accounts);}
  }
 }else{
  due=input.vencimento?parseDay(input.vencimento,today):null;
  if(!input.vencimento){faltando.push("data de vencimento");asks.vencimento=[];}
  else if(!due)problemas.push("Data de vencimento não reconhecida.");
 }
 if(faltando.length||problemas.length||amount===null||!issue||!category){
  // Uma pergunta por vez, só depois que descrição e valor (que dependem de texto) estão certos.
  const titles={categoria:"Qual é a categoria?",pago:"A despesa já foi paga?",forma_pagamento:"Qual foi a forma de pagamento?",conta:"De qual conta saiu o dinheiro?",vencimento:"Qual é o vencimento?"} as const;
  const field=description&&amount!==null&&(canSettle||paid!==true)?(Object.keys(titles) as ExpensePrompt["field"][]).find(key=>asks[key]):undefined;
  const prompt:ExpensePrompt|null=field?{field,title:titles[field],type:field==="vencimento"?"date":"options",options:asks[field]!}:null;
  return {ok:false,faltando,problemas,opcoes,prompt};
 }

 const supplier=String(input.fornecedor??"").replace(/\s+/g," ").trim().slice(0,150),note=String(input.observacao??"").trim().slice(0,500);
 const entry:Record<string,unknown>={
  entry_type:"payable",description,issue_date:issue,competence_date:issue,original_amount:amount,
  counterpart_name:supplier||null,notes:["Lançado pelo Uni.",note].filter(Boolean).join(" "),
  payment_plan:!paid&&method?[{payment_method_id:method.id,amount}]:[],
  installments:[{installment_number:1,due_date:paid?paymentDay:due,amount}],
  allocations:[{category_id:category.id,cost_center_id:null,mode:"amount",value:amount,amount}],
 };
 const settlement=paid?{payment_method_id:method!.id,financial_account_id:account!.id,occurred_at:paymentDay===today?now.toISOString():paymentDay+"T12:00:00-03:00"}:null;
 const preview:PreviewLine[]=[
  {label:"Descrição",value:description},
  {label:"Valor",value:formatBRL(amount)},
  {label:"Categoria",value:category.name},
  {label:"Situação",value:paid?"Paga (com baixa)":"Em aberto (contas a pagar)"},
  {label:"Emissão",value:showDay(issue)},
  paid?{label:"Pago em",value:showDay(paymentDay!)}:{label:"Vencimento",value:showDay(due!)},
  ...(method?[{label:paid?"Forma de pagamento":"Forma prevista",value:method.name}]:[]),
  ...(account?[{label:"Conta",value:account.name}]:[]),
  ...(supplier?[{label:"Fornecedor",value:supplier}]:[]),
  ...(note?[{label:"Observação",value:note}]:[]),
 ];
 return {ok:true,entry,settlement,preview,summary:`Lançar despesa de ${formatBRL(amount)} — ${description}`.slice(0,300)};
}
