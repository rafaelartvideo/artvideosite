// Saldo em aberto pela regra do Financeiro e períodos pelo calendário da empresa.
import test from "node:test";
import assert from "node:assert/strict";
import {functionModule} from "./uni-function-modules.mjs";

const {financePeriod,financeReport}=await functionModule("uni-finance.ts");
const ORG="0ab78b69-3448-4e1f-93b5-3893031d57b0";

test("esta semana não é o mesmo que os próximos sete dias",()=>{
 const today="2026-12-30"; // quarta-feira
 assert.deepEqual(financePeriod("semana",today),{key:"semana",label:"Esta semana",from:"2026-12-28",to:"2027-01-03"});
 assert.deepEqual(financePeriod("proximos_7_dias",today),{key:"proximos_7_dias",label:"Próximos 7 dias",from:"2026-12-30",to:"2027-01-06"});
 assert.deepEqual([financePeriod("semana","2027-01-03").from,financePeriod("semana","2026-12-28").from],["2026-12-28","2026-12-28"]);
 assert.deepEqual([financePeriod("mes",today).from,financePeriod("mes",today).to],["2026-12-01","2026-12-31"]);
 assert.deepEqual([financePeriod("proximo_mes",today).from,financePeriod("proximo_mes",today).to],["2027-01-01","2027-01-31"]);
 assert.equal(financePeriod("amanha",today).from,"2026-12-31");
 assert.deepEqual(financePeriod("vencidas",today),{key:"vencidas",label:"Vencidas",from:null,to:"2026-12-29"});
 assert.equal(financePeriod("personalizado",today,"2027-02-10","2027-02-01"),null);
 assert.equal(financePeriod("personalizado",today),null);
});

function client(rows){
 const filters=[];
 const query={};
 for(const name of ["select","eq","is","lte","order"])query[name]=(...args)=>{filters.push([name,...args]);return query;};
 query.range=(from,to)=>Promise.resolve({data:rows.slice(from,to+1),error:null});
 return {filters,from:table=>{filters.push(["from",table]);return query;}};
}
const row=(id,due,original,settled=0)=>({id,due_date:due,original_amount:original,settled_amount:settled,installment_number:1,total_installments:1,entry:{id:"e"+id,description:"Conta "+id,entry_type:"payable",approval_status:"approved"}});
const NOW=new Date("2026-12-28T12:00:00Z");

test("baixa parcial é descontada e a soma não perde centavos",async()=>{
 const db=client([row("1","2026-12-20",100,30.1),row("2","2026-12-28",0.1),row("3","2026-12-29",0.2),row("4","2026-12-29",50,50)]);
 const report=await financeReport(db,ORG,{tipo:"pagar",periodo:"proximos_7_dias"},"America/Sao_Paulo",NOW);
 assert.deepEqual(report.data.vencidas,{quantidade:1,total:69.9});
 assert.deepEqual(report.data.no_periodo,{quantidade:2,total:0.3});
 // A visão geral mostra hoje separado: a resposta traz os dois recortes para não haver conta do modelo.
 assert.deepEqual([report.data.vence_hoje,report.data.de_amanha_a_7_dias],[{quantidade:1,total:0.1},{quantidade:1,total:0.2}]);
 assert.equal(report.card.rows.length,2);
 assert.equal(report.card.rows[0].href,"/admin/finance/payables/e2");
 assert.match(report.card.subtitle,/28\/12\/2026 a 04\/01\/2027/);
 for(const expected of [["eq","organization_id",ORG],["eq","entry.approval_status","approved"],["eq","entry.entry_type","payable"]])assert.ok(db.filters.some(item=>JSON.stringify(item)===JSON.stringify(expected)),expected[1]);
});

test("o dia vem do fuso da empresa e não há teto silencioso de linhas",async()=>{
 const many=Array.from({length:2300},(_,i)=>row(String(i),"2026-12-28",1));
 const report=await financeReport(client(many),ORG,{tipo:"pagar",periodo:"hoje"},"America/Sao_Paulo",new Date("2026-12-29T01:00:00Z"));
 assert.equal(report.data.hoje,"2026-12-28");
 assert.equal(report.data.no_periodo.total,2300);
 assert.equal(report.data.incompleto,false);
 assert.match(report.card.note,/10 de 2300/);
});
