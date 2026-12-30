// Parcelas em aberto pela mesma regra da visão geral do Financeiro (finance_management_dashboard_impl):
// só lançamentos aprovados e saldo = valor original - valor já baixado. Cancelados saem de "approved".
import { formatBRL, todayInBrazil } from "./uni-expense-rules.ts";
import { redact } from "./uni-redact.ts";
import { CARD_ROWS, type UniCard } from "./uni-cards.ts";

export const PERIODS=["hoje","amanha","semana","proximos_7_dias","mes","proximo_mes","vencidas","personalizado"] as const;
export type Period=typeof PERIODS[number];
const DAY=86_400_000,ISO=/^\d{4}-\d{2}-\d{2}$/;
const stamp=(day:string)=>Date.parse(day+"T00:00:00Z");
const iso=(time:number)=>new Date(time).toISOString().slice(0,10);
const add=(day:string,days:number)=>iso(stamp(day)+days*DAY);
const show=(day:string)=>day.split("-").reverse().join("/");

/** Datas no calendário da empresa. "Semana" é a semana corrente (segunda a domingo), não os próximos sete dias. */
export function financePeriod(periodo:unknown,today:string,de?:unknown,ate?:unknown):{key:Period;label:string;from:string|null;to:string}|null{
 const key=(PERIODS as readonly string[]).includes(String(periodo))?periodo as Period:"proximos_7_dias";
 const [year,month]=today.split("-").map(Number);
 const monthRange=(offset:number)=>({from:iso(Date.UTC(year,month-1+offset,1)),to:iso(Date.UTC(year,month+offset,0))});
 if(key==="hoje")return {key,label:"Hoje",from:today,to:today};
 if(key==="amanha")return {key,label:"Amanhã",from:add(today,1),to:add(today,1)};
 if(key==="semana"){const monday=add(today,-((new Date(stamp(today)).getUTCDay()+6)%7));return {key,label:"Esta semana",from:monday,to:add(monday,6)};}
 if(key==="proximos_7_dias")return {key,label:"Próximos 7 dias",from:today,to:add(today,7)};
 if(key==="mes")return {key,label:"Este mês",...monthRange(0)};
 if(key==="proximo_mes")return {key,label:"Próximo mês",...monthRange(1)};
 if(key==="vencidas")return {key,label:"Vencidas",from:null,to:add(today,-1)};
 const from=String(de??""),to=String(ate??"");
 if(!ISO.test(from)||!ISO.test(to)||from>to||Number.isNaN(stamp(from))||Number.isNaN(stamp(to)))return null;
 return {key,label:"Período informado",from,to};
}

export async function openInstallments(userClient:any,organizationId:string,entryType:"payable"|"receivable",until:string){
 const found:any[]=[],size=1000;
 for(let page=0;page<20;page++){
  const {data,error}=await userClient.from("financial_installments")
   .select("id,due_date,original_amount,settled_amount,installment_number,total_installments,entry:financial_entries!inner(id,description,entry_type,approval_status)")
   .eq("organization_id",organizationId).is("settled_at",null).lte("due_date",until)
   .eq("entry.entry_type",entryType).eq("entry.approval_status","approved")
   .order("due_date").order("id").range(page*size,page*size+size-1);
  if(error)throw new Error("tool_query_failed");
  found.push(...(data||[]));
  if((data||[]).length<size)return {rows:found,complete:true};
 }
 return {rows:found,complete:false};
}

// Centavos inteiros: somar reais em ponto flutuante desviaria do total do Financeiro.
const cents=(value:unknown)=>Math.round(Number(value||0)*100);
export async function financeReport(userClient:any,organizationId:string,args:any,timeZone:string|undefined,now=new Date()){
 const payable=args?.tipo==="pagar",today=todayInBrazil(now,timeZone);
 const period=financePeriod(args?.periodo,today,args?.de,args?.ate);
 if(!period)return null;
 const until=period.to>add(today,-1)?period.to:add(today,-1);
 const {rows,complete}=await openInstallments(userClient,organizationId,payable?"payable":"receivable",until);
 const open=rows.map(row=>({...row,open:Math.max(cents(row.original_amount)-cents(row.settled_amount),0)})).filter(row=>row.open>0);
 const overdue=open.filter(row=>row.due_date<today);
 const inPeriod=open.filter(row=>(!period.from||row.due_date>=period.from)&&row.due_date<=period.to);
 const total=(list:any[])=>list.reduce((sum,row)=>sum+row.open,0)/100;
 // A visão geral do Financeiro mostra "hoje" separado dos "próximos 7 dias" (de amanhã em diante).
 const dueToday=inPeriod.filter(row=>row.due_date===today);
 const split=period.key==="proximos_7_dias"?{vence_hoje:{quantidade:dueToday.length,total:total(dueToday)},
  de_amanha_a_7_dias:{quantidade:inPeriod.length-dueToday.length,total:total(inPeriod.filter(row=>row.due_date!==today))}}:{};
 const range=period.from?(period.from===period.to?show(period.from):`${show(period.from)} a ${show(period.to)}`):`até ${show(period.to)}`;
 const kind=payable?"a pagar":"a receber",base=payable?"/admin/finance/payables":"/admin/finance/receivables";
 const listed=inPeriod.slice(0,CARD_ROWS).map(row=>({entryId:String(row.entry?.id||""),due:row.due_date,value:row.open/100,partial:cents(row.settled_amount)>0,
  number:`${row.installment_number}/${row.total_installments}`,description:redact(row.entry?.description,100).trim()}));
 const card:UniCard={
  title:`Contas ${kind}`,subtitle:`${period.label} · ${range}`,
  stats:[{label:"Vencido em aberto",value:formatBRL(total(overdue)),...(overdue.length?{tone:"danger" as const}:{})},{label:period.key==="vencidas"?"Parcelas":"No período",value:period.key==="vencidas"?String(overdue.length):formatBRL(total(inPeriod))}],
  columns:["Vencimento","Descrição","Parcela","Em aberto"],
  rows:listed.map(item=>({cells:[show(item.due),item.description,item.number,formatBRL(item.value)+(item.partial?" (baixa parcial)":"")],...(item.entryId?{href:`${base}/${item.entryId}`}:{})})),
  link:{label:"Abrir no Financeiro",href:base},
  ...(inPeriod.length>CARD_ROWS?{note:`Mostrando ${CARD_ROWS} de ${inPeriod.length} parcelas.`}:{}),
 };
 return {label:`Financeiro: contas ${kind} · ${period.label.toLowerCase()}`,card,data:{
  moeda:"BRL",hoje:today,periodo:{nome:period.label,de:period.from,ate:period.to},
  vencidas:{quantidade:overdue.length,total:total(overdue)},no_periodo:{quantidade:inPeriod.length,total:total(inPeriod)},...split,
  parcelas:listed.map(({entryId:_omit,...item})=>item),incompleto:!complete,
  observacao:"Saldo em aberto (original menos baixas) de lançamentos aprovados. Juros, multas e descontos só entram no momento da baixa. Informe sempre o período consultado."+(period.key==="proximos_7_dias"?" Este período inclui hoje; o cartão \"próximos 7 dias\" da visão geral do Financeiro não inclui.":""),
 }};
}
