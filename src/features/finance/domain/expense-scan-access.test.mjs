// Executa a Edge Function de leitura de documentos com banco e provedor simulados.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";

const ORG="00000000-0000-4000-8000-000000000001",USER="00000000-0000-4000-8000-000000000011";
async function loadFunction(world){
 const calls=[];
 const builder=(table)=>{
  const filters={};
  const chain=new Proxy({},{get(_,key){
   if(key==="then")return (ok,fail)=>Promise.resolve(world.query(table,filters,calls)).then(ok,fail);
   return (...args)=>{
    if(key==="eq")filters[args[0]]=args[1];
    if(key==="update")calls.push(["update",table,args[0]]);
    return chain;
   };
  }});
  return chain;
 };
 const createClient=(_url,key)=>({
  auth:{getUser:async token=>token==="bom"?{data:{user:{id:USER}}}:{data:{user:null},error:{}}},
  rpc:async(name,args)=>{calls.push(["rpc",key,name,args]);return name==="my_organization_permissions"?{data:world.permissions.map(permission_key=>({permission_key}))}:world.rpc?.(name)??{data:"reserva"};},
  from:builder,
 });
 let source=readFileSync("supabase/functions/union-ai-expense/index.ts","utf8").replace(/^import .*$/m,"const createClient=globalThis.__createClient;");
 const {code}=await transformWithEsbuild(source,"index.ts",{loader:"ts"});
 let handler;
 globalThis.__createClient=createClient;
 globalThis.Deno={serve:fn=>{handler=fn;},env:{get:name=>name==="OPENAI_API_KEY"?"chave-falsa":name==="SUPABASE_SERVICE_ROLE_KEY"?"service":"anon"}};
 await import("data:text/javascript;base64,"+Buffer.from(code+"\n//"+Math.random()).toString("base64"));
 const call=async(body,token="bom")=>{
  const response=await handler(new Request("http://local/",{method:"POST",headers:{authorization:"Bearer "+token},body:JSON.stringify({organization_id:ORG,...body})}));
  return {status:response.status,body:await response.json()};
 };
 return {call,calls};
}
const world=({permissions,owner=false,member=true,enabled=true}={})=>({
 permissions,
 query(table,filters){
  if(table==="organization_members")return {data:member?{is_owner:owner}:null};
  if(table==="organization_modules")return {data:{is_enabled:enabled,settings:{monthly_budget_usd:2}}};
  if(table==="system_modules")return {data:{is_active:true}};
  assert.equal(filters.organization_id,ORG,"o consumo é sempre filtrado pela empresa");
  return {data:[{status:"success",cost_usd:0.0000465,input_tokens:270,output_tokens:39}],count:1};
 },
});

test("ler documento exige a permissão própria e a de criar contas; ai.view sozinho não basta",async()=>{
 for(const permissions of [["finance.payables.create","ai.view"],["document_ai.use"],[]]){
  const f=await loadFunction(world({permissions}));
  assert.equal((await f.call({document:"data:image/png;base64,AAAA"})).status,403,permissions.join());
  assert.ok(!f.calls.some(c=>c[2]==="union_ai_reserve_expense"));
 }
});

test("relatório mostra o histórico preservado a quem tinha acesso, sem permitir alterar limites",async()=>{
 const f=await loadFunction(world({permissions:["ai.view"]}));
 const report=await f.call({action:"report"});
 assert.equal(report.status,200);assert.equal(report.body.history.length,1);assert.equal(report.body.can_configure,false);
 assert.equal((await f.call({action:"configure",monthly_budget_usd:50,daily_request_limit:500,per_minute_limit:30})).status,403);
 assert.ok(!f.calls.some(c=>c[0]==="update"));
});

test("sem permissão, sem sessão ou fora da empresa não há relatório",async()=>{
 assert.equal((await (await loadFunction(world({permissions:["finance.payables.create"]}))).call({action:"report"})).status,403);
 assert.equal((await (await loadFunction(world({permissions:["document_ai.use"],member:false}))).call({action:"report"})).status,403);
 assert.equal((await (await loadFunction(world({permissions:["document_ai.use"]}))).call({action:"report"},"ruim")).status,401);
});

test("limites só são gravados por quem administra, dentro das faixas e com o módulo ligado",async()=>{
 const limits={action:"configure",monthly_budget_usd:3,daily_request_limit:10,per_minute_limit:2};
 const f=await loadFunction(world({permissions:["document_ai.use","settings.update"]}));
 assert.equal((await f.call({...limits,monthly_budget_usd:51})).status,400);
 assert.equal((await f.call(limits)).status,200);
 assert.equal(f.calls.filter(c=>c[0]==="update").length,1);
 const off=await loadFunction(world({permissions:["document_ai.use","settings.update"],enabled:false}));
 assert.equal((await off.call(limits)).status,403);
});
