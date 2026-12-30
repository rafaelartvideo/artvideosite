// Despesa por linguagem natural: regras, ferramenta, confirmação e tela. Sem chamadas reais à IA.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {functionModule} from "./uni-function-modules.mjs";
import {decisionPatch,failurePatch,supersedeExpenses} from "./uni-actions-state.mjs";

const {parseMoney,parseDay,matchByName,buildExpense,formatBRL,todayInBrazil}=await functionModule("uni-expense-rules.ts");
const {availableTools,runTool,toolEffect}=await functionModule("uni-tools.ts");
const {handleUniActions}=await functionModule("uni-actions.ts");
const {checkModels,DOCUMENT_MODEL,UNI_PURPOSES}=await functionModule("uni-models.ts");

const ORG="0ab78b69-3448-4e1f-93b5-3893031d57b0",ACTION="11111111-2222-4333-8444-555555555555";
const NOW=new Date("2026-12-28T15:00:00Z");
const foundation={
 categories:[{id:"c1",name:"Combustíveis",nature:"expense"},{id:"c2",name:"Material de limpeza",nature:"expense"},{id:"c3",name:"Material de escritório",nature:"expense"},
  {id:"c4",name:"Vendas",nature:"revenue"},{id:"c5",name:"Antiga",nature:"expense",is_active:false}],
 accounts:[{id:"a1",name:"Banco Inter",pix_key:"chave-secreta",account_number:"123456"},{id:"a2",name:"Caixa da loja"}],
 paymentMethods:[{id:"m1",name:"PIX",method_type:"pix",default_financial_account_id:"a1"},{id:"m2",name:"Dinheiro",method_type:"cash",default_financial_account_id:null},
  {id:"m3",name:"Cartão de crédito",method_type:"credit_card",default_financial_account_id:"a1"},{id:"m4",name:"Cartão de débito",method_type:"debit_card",default_financial_account_id:"a1"}],
};
const spoken={descricao:"Combustível",valor:"150",categoria:"combustível",pago:true,data:"hoje",forma_pagamento:"pix"};
const build=(extra={},canSettle=true)=>buildExpense({...spoken,...extra},foundation,{now:NOW,canSettle});

test("valores em reais não viram outro número",()=>{
 for(const [text,amount] of [["150",150],["150,00",150],["150,5",150.5],["R$ 1.234,56",1234.56],["1.500",1500],["89.90",89.9],["150 reais",150],["0,10",0.1]])assert.equal(parseMoney(text),amount,text);
 for(const bad of ["0","-5","1,234.56","12,345","cento e cinquenta","1.50.0","","99999999999",null,NaN,"10 e 20"])assert.equal(parseMoney(bad),null,String(bad));
 assert.equal(formatBRL(1234567.5),"R$ 1.234.567,50");
});

test("datas seguem o dia do Brasil e recusam datas impossíveis",()=>{
 // 01h UTC ainda é o dia anterior em São Paulo.
 assert.equal(todayInBrazil(new Date("2026-12-28T01:00:00Z")),"2026-12-27");
 assert.equal(parseDay("hoje","2026-12-28"),"2026-12-28");
 assert.equal(parseDay("ontem","2026-03-01"),"2026-02-28");
 assert.equal(parseDay("Amanhã","2026-12-31"),"2027-01-01");
 assert.equal(parseDay("05/01/2027","2026-12-28"),"2027-01-05");
 assert.equal(parseDay("5/12","2026-12-28"),"2026-12-05");
 for(const bad of ["31/02/2026","2026-13-01","1999-01-01","semana que vem",""])assert.equal(parseDay(bad,"2026-12-28"),null,bad);
});

test("cadastro só é escolhido quando não há dúvida",()=>{
 const categories=foundation.categories.filter(c=>c.nature==="expense");
 assert.equal(matchByName(categories,"combustível").match.id,"c1");
 const material=matchByName(categories,"material");
 assert.equal(material.match,null);assert.deepEqual(material.candidates.map(c=>c.id),["c2","c3"]);
 assert.equal(matchByName(categories,"viagem").match,null);
});

test("frase completa vira prévia com cadastro real, sem gravar nada",()=>{
 const result=build();
 assert.equal(result.ok,true);
 assert.deepEqual(result.entry.installments,[{installment_number:1,due_date:"2026-12-28",amount:150}]);
 assert.deepEqual(result.entry.allocations,[{category_id:"c1",cost_center_id:null,mode:"amount",value:150,amount:150}]);
 assert.equal(result.entry.entry_type,"payable");
 assert.deepEqual(result.settlement,{payment_method_id:"m1",financial_account_id:"a1",occurred_at:NOW.toISOString()});
 const preview=Object.fromEntries(result.preview.map(line=>[line.label,line.value]));
 assert.equal(preview.Valor,"R$ 150,00");assert.equal(preview.Categoria,"Combustíveis");assert.equal(preview.Conta,"Banco Inter");
 assert.ok(!JSON.stringify(result.preview).includes("chave-secreta"));
});

test("dado obrigatório ausente é perguntado, nunca presumido",()=>{
 const empty=buildExpense({},foundation,{now:NOW,canSettle:true});
 assert.deepEqual(empty.faltando.slice(0,3),["descrição","valor","categoria"]);
 assert.ok(empty.faltando.includes("se a despesa já foi paga ou fica em aberto"));
 assert.ok(!empty.opcoes.categorias.includes("Vendas")&&!empty.opcoes.categorias.includes("Antiga"));
 assert.ok(build({forma_pagamento:undefined}).faltando.includes("forma de pagamento"));
 const cash=build({forma_pagamento:"dinheiro"});
 assert.ok(cash.faltando.includes("conta de onde saiu o dinheiro"));assert.deepEqual(cash.opcoes.contas,["Banco Inter","Caixa da loja"]);
 assert.ok(build({pago:false}).faltando.includes("data de vencimento"));
 assert.equal(build({forma_pagamento:"cartão"}).ok,false);
 assert.equal(build({forma_pagamento:"cartão de débito"}).settlement.payment_method_id,"m4");
 assert.equal(build({data_pagamento:"2027-01-10"}).ok,false);
});

test("despesa em aberto não gera baixa e quem não baixa não paga pelo Uni",()=>{
 const open=build({pago:false,vencimento:"10/01/2027"});
 assert.equal(open.ok,true);assert.equal(open.settlement,null);
 assert.deepEqual(open.entry.payment_plan,[{payment_method_id:"m1",amount:150}]);
 assert.equal(open.entry.installments[0].due_date,"2027-01-10");
 assert.match(build({},false).problemas.join(" "),/não registra baixas/);
});

// Banco simulado: registra cada operação.
function fakeDb(answer=()=>({data:null}),rpc=()=>({data:foundation})){
 const log=[];
 return {log,client:{
  from(table){
   const entry={table,op:"select",filters:[],payload:null};log.push(entry);
   const done=()=>Promise.resolve(answer(table,entry.op,entry));
   const query={then:(ok,fail)=>done().then(ok,fail),single:done,maybeSingle:done};
   for(const name of ["eq","is","gt","order","limit"])query[name]=(...args)=>{entry.filters.push([name,...args]);return query;};
   query.select=()=>query;
   for(const name of ["insert","update"])query[name]=payload=>{entry.op=name;entry.payload=payload;return query;};
   return query;
  },
  async rpc(name,args){log.push({table:"rpc:"+name,op:"rpc",payload:args,filters:[]});return rpc(name,args);},
 }};
}
const context=(permissions,user=fakeDb(),service=fakeDb())=>({userClient:user.client,db:service.client,organizationId:ORG,userId:"user",permissions:new Set(permissions),threadId:null,findKnowledge:async()=>[]});
const inserted=(table,op,entry)=>table==="uni_actions"&&op==="insert"?{data:{id:ACTION,kind:entry.payload.kind,summary:entry.payload.summary,payload:entry.payload.payload,status:"pending",expires_at:entry.payload.expires_at,fingerprint:"f"}}:{data:null};
const eq=(entry,key,value)=>entry.filters.some(([op,k,v])=>op==="eq"&&k===key&&v===value);

test("a ferramenta é de proposta e só existe para quem lança contas a pagar",async()=>{
 assert.ok(!availableTools(new Set(["uni.use","finance.view","finance.payables.view"])).some(t=>t.name==="preparar_despesa"));
 assert.ok(availableTools(new Set(["finance.payables.create"])).some(t=>t.name==="preparar_despesa"));
 assert.equal(toolEffect("preparar_despesa"),"proposta");assert.equal(toolEffect("consultar_financeiro"),"leitura");
 const user=fakeDb();
 const denied=await runTool(context(["uni.use"],user),"preparar_despesa",JSON.stringify(spoken));
 assert.equal(denied.data.erro,"Ferramenta indisponível para este perfil.");assert.equal(user.log.length,0);
});

test("preparar consulta com o acesso do usuário, filtra a empresa e só cria a pendência",async()=>{
 const user=fakeDb(),service=fakeDb(inserted);
 const outcome=await runTool(context(["finance.payables.create","finance.settlements.create"],user,service),"preparar_despesa",JSON.stringify(spoken));
 assert.equal(outcome.data.situacao,"aguardando_confirmacao");assert.equal(outcome.action.fingerprint,"f");
 assert.deepEqual(user.log.map(e=>[e.table,e.payload]),[["rpc:load_finance_foundation_v1",{p_organization_id:ORG}]]);
 assert.deepEqual(service.log.map(e=>e.table+":"+e.op),["uni_actions:update","uni_actions:insert","uni_audit:insert"]);
 const [supersede,insert]=service.log;
 assert.equal(supersede.payload.status,"cancelled");
 for(const [key,value] of [["organization_id",ORG],["user_id","user"],["status","pending"]])assert.ok(eq(supersede,key,value),key);
 assert.equal(insert.payload.organization_id,ORG);assert.equal(insert.payload.kind,"finance_expense_create");assert.equal(insert.payload.channel,"crm_web");
 const minutes=(Date.parse(insert.payload.expires_at)-Date.now())/60000;
 assert.ok(minutes>9&&minutes<=10);
 assert.ok(!JSON.stringify(outcome.data).includes("chave-secreta"));
 assert.ok(!service.log.some(e=>/financial_/.test(e.table)));
});

test("faltando dado, nada é preparado; duas despesas não saem de uma vez",async()=>{
 const service=fakeDb(inserted),ctx=context(["finance.payables.create","finance.settlements.create"],fakeDb(),service);
 const incomplete=await runTool(ctx,"preparar_despesa",'{"descricao":"Combustível","valor":"150"}');
 assert.equal(incomplete.data.situacao,"faltam_dados");assert.equal(incomplete.action,undefined);assert.equal(service.log.length,0);
 assert.ok((await runTool(ctx,"preparar_despesa",JSON.stringify(spoken))).action);
 const second=await runTool(ctx,"preparar_despesa",JSON.stringify({...spoken,valor:"30"}));
 assert.equal(second.action,undefined);assert.match(second.data.erro,/uma prévia/);
});

test("correção por texto ou voz reaproveita a prévia pendente e gera outra",async()=>{
 const service=fakeDb((table,op,entry)=>table==="uni_actions"&&op==="select"?{data:[{id:"old",payload:{input:spoken}}]}:inserted(table,op,entry));
 const outcome=await runTool(context(["finance.payables.create","finance.settlements.create"],fakeDb(),service),"preparar_despesa",'{"corrigir_anterior":true,"valor":"160,00"}');
 assert.equal(outcome.action.payload.entry.original_amount,160);assert.equal(outcome.action.payload.entry.description,"Combustível");
 assert.ok(service.log.some(e=>e.op==="update"&&e.payload.status==="cancelled"));
});

const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
async function confirm(rpcAnswer,body={}){
 const service=fakeDb((table,op)=>table==="uni_actions"&&op==="select"?{data:{kind:"finance_expense_create"}}:{data:null});
 const user=fakeDb(undefined,()=>rpcAnswer);
 const response=await handleUniActions({db:service.client,userClient:user.client,organizationId:ORG,userId:"user",permissions:new Set(["uni.use"]),respond,
  body:{action:"uni_action_confirm",action_id:ACTION,fingerprint:"f",...body}});
 return {status:response.status,body:await response.json(),service,user};
}

test("a confirmação leva o vínculo dos dados e executa só pela rotina do banco",async()=>{
 const done=await confirm({data:{status:"executed",entry_id:"e1",message:"Despesa lançada e baixada como paga."}});
 assert.equal(done.body.status,"executed");assert.equal(done.body.link,"/admin/finance/payables/e1");
 assert.deepEqual(done.user.log.map(e=>[e.table,e.payload]),[["rpc:uni_confirm_expense",{p_action_id:ACTION,p_fingerprint:"f",p_allow_duplicate:false}]]);
 assert.ok(!done.service.log.some(e=>e.op==="update"),"a função do servidor não marca a ação por fora da transação");
 const duplicate=await confirm({data:{status:"possible_duplicate",entry_id:"e0"}});
 assert.equal(duplicate.body.status,"pending");assert.equal(duplicate.body.duplicate,true);
 assert.equal((await confirm({data:{status:"possible_duplicate",entry_id:"e0"}},{allow_duplicate:true})).user.log[0].payload.p_allow_duplicate,true);
 assert.equal((await confirm({data:{status:"expired"}})).body.status,"expired");
});

test("falha nunca aparece como lançada e fica auditada",async()=>{
 const refused=await confirm({error:{code:"42501",message:"Sem permissão para registrar baixas financeiras."}});
 assert.equal(refused.body.status,"pending");assert.match(refused.body.message,/^Nada foi gravado\. Sem permissão/);
 const audit=refused.service.log.find(e=>e.table==="uni_audit");
 assert.equal(audit.payload.event,"expense_failed");assert.equal(audit.payload.organization_id,ORG);
 const unknown=await confirm({error:{code:"XX000",message:"detalhe interno do banco"}});
 assert.ok(!unknown.body.message.includes("interno"));assert.match(unknown.body.message,/não gera lançamento duplicado/);
});

test("cartão: nova prévia substitui a anterior e resposta incerta mantém pendente",()=>{
 const messages=[{actions:[{id:"1",kind:"finance_expense_create",status:"pending"},{id:"2",kind:"order_history_note",status:"pending"}]},{actions:[{id:"3",kind:"finance_expense_create",status:"executed"}]}];
 const next=supersedeExpenses(messages,[{id:"4",kind:"finance_expense_create",status:"pending"}]);
 assert.deepEqual(next.flatMap(m=>m.actions.map(a=>a.status)),["cancelled","pending","executed"]);
 assert.equal(supersedeExpenses(messages,[{kind:"order_history_note"}]),messages);
 assert.deepEqual(failurePatch({kind:"finance_expense_create"},"falhou"),{message:"falhou"});
 assert.equal(failurePatch({kind:"order_history_note"},"falhou").status,"failed");
 assert.equal(decisionPatch({status:"executed",entry_id:"e1"}).entryId,"e1");
});

test("a tela confirma com o vínculo, oferece o link e o anexo do comprovante",()=>{
 const card=readFileSync("src/features/union-ai/presentation/UniExpenseCard.tsx","utf8");
 assert.ok(card.includes('adminPath("finance","payables",action.entryId)'));
 assert.ok(card.includes('uploadFinancialAttachment(organizationId,action.entryId,file,"receipt")'));
 assert.ok(card.includes("Nada foi gravado ainda."));
 const panel=readFileSync("src/features/union-ai/presentation/UniChatPanel.tsx","utf8");
 assert.ok(panel.includes("fingerprint:action.fingerprint,allow_duplicate:allowDuplicate"));
});

test("modelos: finalidade definida no servidor e identificadores conferíveis",()=>{
 const tiers=[{tier:"standard",model:"s"},{tier:"advanced",model:"a"},{tier:"transcribe",model:"t"}];
 const checks=checkModels(tiers,new Set(["s","t"]));
 assert.equal(checks.length,UNI_PURPOSES.length);
 const by=Object.fromEntries(checks.map(c=>[c.purpose,c.status]));
 assert.equal(by.command,"listed");assert.equal(by.reasoning,"missing");assert.equal(by.realtime_voice,"not_configured");
 assert.ok(readFileSync("supabase/functions/union-ai-expense/index.ts","utf8").includes(`model:"${DOCUMENT_MODEL}"`));
});
