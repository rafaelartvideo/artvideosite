import test from "node:test";
import assert from "node:assert/strict";
import {existsSync,readFileSync} from "node:fs";
import {aiSections} from "./ai-admin-access.mjs";
import {budgetState,formatUsd} from "./format-usd.mjs";

const read=path=>readFileSync(path,"utf8");
const access=(modules,permissions,extra={})=>aiSections({hasModule:m=>modules.includes(m),hasPermission:p=>permissions.includes(p),...extra});

test("Union IA antiga foi retirada da OS e da administração, sem apagar a função",()=>{
 for(const file of ["src/features/orders/presentation/UnionQuoteAiActions.tsx","src/features/union-ai/presentation/UnionAiToolPage.tsx"])assert.equal(existsSync(file),false,file);
 for(const file of ["src/features/orders/presentation/OrderQuoteWorkspace.tsx","src/features/orders/presentation/OrderResolutionPage.tsx"]){
  const page=read(file);
  assert.ok(!/UnionQuoteAi|Gerar com IA|Melhorar texto|union-ai-text/.test(page),file);
  assert.ok(page.includes("<OrderTechnicalPairEditor"),"o fluxo por dropdowns continua em "+file);
 }
 const edge=read("supabase/functions/union-ai-text/index.ts");
 assert.ok(edge.includes('["usage","report","configure","generate","improve"]'));
 assert.ok(edge.includes(",410)"));
 assert.ok(!edge.includes("api.openai.com"));
 assert.ok(edge.indexOf("if(memberError||!member)")<edge.indexOf('["usage","report"'));
 assert.ok(edge.includes("handleUniChat")&&edge.includes("handleUniPlatform"));
});

test("o Uni só aparece com módulo e permissão próprios; o ai.view antigo não o libera",()=>{
 assert.deepEqual(access(["uni"],["uni.use","uni.knowledge.manage","uni.usage.view"]),["chat","knowledge","usage"]);
 assert.deepEqual(access(["uni"],["ai.view","document_ai.use"]),[]);
 assert.deepEqual(access([],["uni.use","uni.knowledge.manage"]),[]);
});

test("acesso é do administrador da empresa; licenciamento é só da Union",()=>{
 assert.deepEqual(access(["uni"],["uni.use","settings.update"]),["chat","usage","access"]);
 assert.deepEqual(access(["uni"],["uni.use"]),["chat"]);
 assert.deepEqual(access(["uni"],["uni.use"],{isPlatformOperator:true,platformGlobal:true}),["chat","licensing","global"]);
 assert.deepEqual(access(["uni"],["settings.update"]),[]);
});

test("leitura de documentos e histórico não dependem do Uni nem da Union IA",()=>{
 assert.deepEqual(access(["document_ai"],["document_ai.use"]),["documents"]);
 assert.deepEqual(access(["ai"],["ai.view"]),["documents"]);
 assert.deepEqual(access([],["document_ai.use","ai.view"]),[]);
 assert.deepEqual(access([],["ai.view"],{isPlatformOperator:true}),["documents"]);
 assert.deepEqual(access([],[],{platformGlobal:true}),["licensing","global"]);
});

test("custo de uma geração barata não aparece zerado",()=>{
 assert.match(formatUsd(0.0000465),/0,000047/);
 assert.match(formatUsd(0),/0,00$/);
 assert.match(formatUsd(5),/5,00$/);
});

test("orçamento: alerta aos 80% e bloqueio quando não resta saldo, contando as reservas",()=>{
 assert.equal(budgetState(5,3.99),"ok");
 assert.equal(budgetState(5,4),"alert");
 assert.equal(budgetState(5,5),"blocked");
 assert.equal(budgetState(0,0),"blocked");
});
