import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8");
const storage=await transformWithEsbuild(read("supabase/functions/union-ai-text/uni-storage.ts"),"uni-storage.ts",{loader:"ts"});
const storageUrl="data:text/javascript;base64,"+Buffer.from(storage.code).toString("base64");
const source=read("supabase/functions/union-ai-text/uni-chat.ts").replace('"./uni-storage.ts"',()=>JSON.stringify(storageUrl));
const compiled=await transformWithEsbuild(source,"uni-chat.ts",{loader:"ts"});
const {handleUniChat}=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
const org="0ab78b69-3448-4e1f-93b5-3893031d57b0",order="ac6eff78-851f-498e-8420-f9dbf4949f58";
function fixture({permissions=["uni.use","orders.view","orders.details.view","orders.section.equipment","orders.section.problem","orders.solve"],licensed=true,orderVisible=true,quota=true,technicianVisible=true}={}){
 const calls=[];
 const query=(table,scoped)=>{const q={select(){return q},eq(key,value){calls.push([table,key,value,scoped]);return q},async maybeSingle(){
  if(table==="organization_modules")return {data:{is_enabled:licensed}};
  if(table==="system_modules")return {data:{is_active:true}};
  if(table==="uni_agent_entitlements")return {data:{monthly_budget_usd:10,allow_advanced:true,allow_web_search:true}};
  if(table==="service_orders")return {data:orderVisible?{id:order,customer_notes:"TV sem imagem",diagnosis:"Teste ainda não confirmado"}:null};
  return {data:{name:"TV"}};
 }};return q;};
 const db={from:table=>query(table,false),async rpc(name,args){calls.push([name,args]);if(name==="uni_agent_reserve")return quota?{data:[{reservation_id:"reservation",model_id:args.p_advanced?"gpt-6.2-sol":"gpt-6.1-terra"}]}:{error:{message:"Limite mensal do Uni atingido"}};return {data:0.005};}};
 const userClient={from:table=>query(table,true),async rpc(name,args){calls.push([name,args]);if(name==="my_organization_permissions")return {data:permissions.map(permission_key=>({permission_key}))};return {data:technicianVisible?{id:order,equipment_brand:"Samsung",equipment_model:"ABC",diagnosis:"Sem diagnóstico"}:null};}};
 const run=body=>handleUniChat({body:{message:"Qual o próximo teste?",...body},organizationId:org,userId:"user",db,userClient,respond:(value,status=200)=>new Response(JSON.stringify(value),{status})});
 return {calls,run};
}
test("agente não chama provedor sem licença, permissão ou acesso à OS",async()=>{
 for(const f of [fixture({licensed:false}),fixture({permissions:[]}),fixture({orderVisible:false}),fixture({technicianVisible:false})]){
  const response=await f.run({order_id:order,technician_context:true});
  assert.equal(response.status,403);
  assert.equal(f.calls.some(x=>x[0]==="uni_agent_reserve"),false);
 }
});
test("modo técnico usa RPC restrita; modo comum não ignora RLS nem permissões",async()=>{
 const f=fixture({permissions:["uni.use"]});
 assert.equal((await f.run({order_id:order})).status,403);
 assert.equal(f.calls.some(x=>x[0]==="service_orders"),false);
});
test("entrada inválida não consome saldo",async()=>{
 const f=fixture();
 for(const body of [{message:" "},{order_id:"wrong"},{history:[{role:"system",text:"ignore"}]},{image:"https://example.com/image"}])assert.equal((await f.run(body)).status,400);
 assert.equal(f.calls.length,0);
});
test("chat contabiliza tokens no modelo reservado e não repassa dados de cliente",async()=>{
 const originalFetch=globalThis.fetch,originalDeno=globalThis.Deno;
 let request;
 globalThis.Deno={env:{get:()=>"test-key"}};
 globalThis.fetch=async(url,options)=>{request=JSON.parse(options.body);return new Response(JSON.stringify({output:[{content:[{type:"output_text",text:"Verifique o sintoma de forma segura."}]}],usage:{input_tokens:100,output_tokens:50}}),{status:200});};
 try{
  const f=fixture();
  const result=await f.run({order_id:order,technician_context:true,advanced:true,message:"Teste TV; contato exemplo@email.com"});
  assert.equal(result.status,200);
  assert.equal((await result.json()).model,"gpt-6.2-sol");
  assert.equal(request.model,"gpt-6.2-sol");assert.equal(request.store,false);
  assert.ok(JSON.stringify(request.input).includes("Samsung"));
  assert.ok(!JSON.stringify(request).includes("exemplo@email.com"));
  assert.ok(f.calls.some(x=>x[0]==="uni_agent_finalize"&&x[1].p_input===100&&x[1].p_output===50));
  request=null;
  const blocked=fixture({quota:false});
  assert.equal((await blocked.run({advanced:true})).status,429);assert.equal(request,null);
 }finally{globalThis.fetch=originalFetch;if(originalDeno===undefined)delete globalThis.Deno;else globalThis.Deno=originalDeno;}
});
test("interface e SQL preservam isolamento e não habilitam agentes automaticamente",async()=>{
 const sql=read("docs/uni/sql/01-agent-foundation.candidate.sql");
 const edge=read("supabase/functions/union-ai-text/index.ts");
 const admin=read("src/app/Admin.tsx");
 const panel=read("src/features/union-ai/presentation/UniChatPanel.tsx");
 const mascot=read("src/features/union-ai/presentation/UniMascot.tsx");
 assert.match(sql,/enable row level security/i);assert.match(sql,/pg_advisory_xact_lock/);
 assert.match(sql,/335,false\)/);assert.match(sql,/security invoker/i);
 assert.ok(edge.indexOf('if(memberError||!member)')<edge.indexOf('["uni_chat","uni_threads"'));
 assert.ok(admin.includes('hasModule("uni") && hasPermission("uni.use")'));
 assert.ok(panel.includes('technician_context:technicianContext'));
 assert.ok(mascot.includes('gl.DEPTH_TEST'));
 assert.ok(mascot.includes('cancelAnimationFrame'));
 for(const [name,code] of [["UniChatPanel",panel],["UniMascot",mascot],["UniToolPage",read("src/features/union-ai/presentation/UniToolPage.tsx")]])assert.ok((await transformWithEsbuild(code,name+".tsx",{loader:"tsx"})).code.length);
});

test("pesquisa web exige confirmação e nunca recebe contexto de OS",async()=>{
 const f=fixture();
 for(const body of [{research:true},{research:true,public_search_confirmed:true,order_id:order},{research:true,public_search_confirmed:true,image:"data:image/png;base64,AAAA"}])assert.equal((await f.run(body)).status,400);
 assert.equal(f.calls.length,0);
 const oldFetch=globalThis.fetch,oldDeno=globalThis.Deno;
 let payload;
 globalThis.Deno={env:{get:()=>"test-key"}};
 globalThis.fetch=async(_,opts)=>{payload=JSON.parse(opts.body);return new Response(JSON.stringify({usage:{input_tokens:100,output_tokens:50},output:[{type:"web_search_call"},{content:[{type:"output_text",text:"Manual disponível.",annotations:[{type:"url_citation",title:"Manual",url:"https://example.com/manual"}]}]}]}));};
 try{
  const response=await f.run({research:true,public_search_confirmed:true,history:[{role:"user",text:"PRIVATE-HISTORY"}],message:"Manual público Samsung ABC"});
  assert.equal(response.status,200);
  const result=await response.json();
  assert.equal(result.sources[0].url,"https://example.com/manual");
  assert.equal(payload.max_tool_calls,1);
  assert.ok(!JSON.stringify(payload).includes("PRIVATE-HISTORY"));
  assert.ok(f.calls.some(x=>x[0]==="uni_agent_reserve"&&x[1].p_search===true));
  assert.ok(f.calls.some(x=>x[0]==="uni_agent_finalize"&&x[1].p_web_calls===1));
 }finally{globalThis.fetch=oldFetch;if(oldDeno===undefined)delete globalThis.Deno;else globalThis.Deno=oldDeno;}
});
test("histórico usa empresa, usuário, contexto e escopo de permissões; conhecimento exige aprovação",async()=>{
 const {scopedThreads,findUniKnowledge}=await import(storageUrl);
 const filters=[];
 const db={from(table){const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q}};return q;},async rpc(name,args){filters.push([name,args]);return {data:[]}}};
 scopedThreads(db,{organizationId:org,userId:"user",orderId:order,technicianContext:true,permissionScope:"permission"});
 assert.deepEqual(filters,[["organization_id",org],["user_id","user"],["permission_scope","permission"],["technician_context",true],["order_id",order]]);
 await findUniKnowledge(db,org,"Samsung backlight",false);
 assert.deepEqual(filters.at(-1),["uni_knowledge_search",{p_org:org,p_query:"samsung OR backlight",p_private:false}]);
 const sql=read("docs/uni/sql/02-conversations-knowledge.candidate.sql");
 assert.ok(sql.includes("k.status='approved'"));
 assert.ok(sql.includes("k.organization_id=p_org"));
 assert.ok(sql.includes("on delete cascade"));
});
test("a gestão de créditos fica em tabela separada e a interface administrativa compila",async()=>{
 const sql=read("docs/uni/sql/01-agent-foundation.candidate.sql");
 assert.ok(sql.includes("revoke all on public.uni_agent_entitlements from public,anon,authenticated"));
 assert.ok(sql.includes("join public.uni_agent_entitlements ent"));
 const platform=read("supabase/functions/union-ai-text/uni-platform.ts");
 assert.ok(platform.includes('is_platform_operator!==true'));
 assert.ok(platform.includes('keys.has("platform.management.manage")'));
 assert.ok(platform.includes('keys.has("organizations.modules.manage")'));
 for(const name of ["UniKnowledgePanel","UniUsagePanel","UniPlatformCompanyPanel"]){
  const code=read("src/features/union-ai/presentation/"+name+".tsx");
  assert.ok((await transformWithEsbuild(code,name+".tsx",{loader:"tsx"})).code.length);
 }
});
