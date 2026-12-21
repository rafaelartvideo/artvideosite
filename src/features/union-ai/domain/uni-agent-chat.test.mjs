import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8");
const storage=await transformWithEsbuild(read("supabase/functions/union-ai-text/uni-storage.ts"),"uni-storage.ts",{loader:"ts"});
const storageUrl="data:text/javascript;base64,"+Buffer.from(storage.code).toString("base64");
const semantic=await transformWithEsbuild(read("supabase/functions/union-ai-text/uni-semantic.ts"),"uni-semantic.ts",{loader:"ts"});
const semanticUrl="data:text/javascript;base64,"+Buffer.from(semantic.code).toString("base64");
const source=read("supabase/functions/union-ai-text/uni-chat.ts").replace('"./uni-storage.ts"',()=>JSON.stringify(storageUrl)).replace('"./uni-semantic.ts"',()=>JSON.stringify(semanticUrl));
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
 assert.deepEqual(filters,[["organization_id",org],["user_id","user"],["permission_scope","permission"],["technician_context",true],["guided",false],["order_id",order]]);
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

test("memória da OS só registra reparo confirmado e privado como rascunho",async()=>{
 const {handleUniChat}=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const calls=[];
 const valid={id:order,is_solved:true,completed_at:"2026-12-16",cancelled_at:null,closure_outcome:null,cannot_be_solved:false};
 const input={action:"uni_repair_draft",order_id:order,category:"TV",brand:"Samsung",model:"ABC",component:"Placa",symptoms:"Sem imagem",tests:"Teste confirmado",cause:"Defeito identificado",solution:"Componente substituído",confirm_validated:true,confirm_no_personal_data:true};
 const run=async({record=valid,permission=true,body=input,duplicate=false}={})=>{
  const db={from(table){const q={select(){return q},eq(k,v){calls.push([table,k,v]);return q},async maybeSingle(){return {data:table==="organization_modules"?{is_enabled:true}:table==="system_modules"?{is_active:true}:{monthly_budget_usd:10}}},insert(v){calls.push(["insert",v]);return q},async single(){return duplicate?{error:{code:"23505"}}:{data:{id:"memory"}}}};return q;}};
  const userClient={async rpc(){return {data:["uni.use","orders.view","orders.details.view",...(permission?["uni.knowledge.manage"]:[])].map(permission_key=>({permission_key}))}},from(table){const q={select(){return q},eq(k,v){calls.push(["scoped",table,k,v]);return q},async maybeSingle(){return {data:record}}};return q;}};
  return handleUniChat({body,organizationId:org,userId:"user",db,userClient,respond:(v,status=200)=>new Response(JSON.stringify(v),{status})});
 };
 assert.equal((await run({permission:false})).status,403);
 assert.equal((await run({record:null})).status,403);
 for(const record of [{...valid,is_solved:false},{...valid,completed_at:null},{...valid,cancelled_at:"2026-12-16"},{...valid,closure_outcome:"disposal_confirmed"},{...valid,cannot_be_solved:true}])assert.equal((await run({record})).status,409);
 assert.equal((await run({body:{...input,confirm_validated:false}})).status,400);
 assert.equal((await run({body:{...input,technician_context:true}})).status,403);
 assert.equal(calls.filter(x=>x[0]==="insert").length,0);
 assert.equal((await run()).status,200);
 const entry=calls.find(x=>x[0]==="insert")[1];
 assert.equal(entry.organization_id,org);assert.equal(entry.source_order_id,order);assert.equal(entry.status,"draft");assert.equal(entry.source_kind,"validated_repair");
 assert.ok(entry.body.includes("Testes confirmados:"));assert.ok(calls.some(x=>x[0]==="scoped"&&x[2]==="organization_id"&&x[3]===org));
 assert.equal((await run({duplicate:true})).status,409);
 assert.ok((await transformWithEsbuild(read("src/features/union-ai/presentation/UniRepairMemoryForm.tsx"),"UniRepairMemoryForm.tsx",{loader:"tsx"})).code.length);
});

test("diagnóstico guiado exige OS, histórico privado e não permite pesquisa pública",async()=>{
 const f=fixture();
 for(const body of [{guided:true,persist:true},{guided:true,order_id:order},{guided:true,persist:true,order_id:order,research:true,public_search_confirmed:true}]){
  assert.equal((await f.run(body)).status,400);
 }
 assert.equal(f.calls.length,0);
 const {scopedThreads}=await import(storageUrl);const filters=[];
 const db={from(){const q={select(){return q},eq(k,v){filters.push([k,v]);return q}};return q;}};
 scopedThreads(db,{organizationId:org,userId:"user",orderId:order,technicianContext:true,permissionScope:"permission",guided:true});
 assert.ok(filters.some(([k,v])=>k==="guided"&&v===true));
 assert.ok(filters.some(([k,v])=>k==="order_id"&&v===order));
 const sql=read("docs/uni/sql/02-conversations-knowledge.candidate.sql");
 assert.match(sql,/guided boolean not null default false/);
 assert.match(sql,/order_id is not null or \(technician_context=false and guided=false\)/);
 const source=read("supabase/functions/union-ai-text/uni-chat.ts");
 assert.ok(source.includes("guided?12:3"));
 assert.ok(source.includes("somente uma próxima verificação segura"));
});
test("formulário guiado diferencia observação de hipótese e recusa resultados inválidos",async()=>{
 const {resultQuestion,firstQuestion,summaryQuestion}=await import("./uni-guided-diagnosis.mjs");
 assert.equal(resultQuestion({test:"",result:"observed",observation:"Sim"}),null);
 assert.equal(resultQuestion({test:"Teste",result:"invalid",observation:"Sim"}),null);
 assert.equal(resultQuestion({test:"Teste",result:"observed",observation:" "}),null);
 const q=resultQuestion({test:"Inspeção",result:"inconclusive",observation:"Sem evidência suficiente"});
 assert.ok(q.includes("não verificado pela IA"));assert.ok(q.includes("Inconclusivo"));
 assert.ok(firstQuestion.includes("somente uma próxima verificação segura"));assert.ok(summaryQuestion().includes("Não declare reparo concluído"));
 const ui=read("src/features/union-ai/presentation/UniGuidedDiagnosis.tsx");
 assert.ok((await transformWithEsbuild(ui,"UniGuidedDiagnosis.tsx",{loader:"tsx"})).code.length);
});

test("busca semântica prioriza modelo exato relevante e rejeita similaridade insuficiente",async()=>{
 const {rankCandidates,cosine}=await import(semanticUrl);
 const rows=[{id:"generic",brand:"LG",model:"X"},{id:"exact",brand:"Samsung",model:"AB-C123"},{id:"irrelevant",brand:"Samsung",model:"ABC123"}];
 const query={category:"TV",brand:"Samsung",model:"ABC123"};
 assert.deepEqual(rankCandidates(rows,[[1,0],[1,0],[.8,.6],[0,1]],query).map(x=>x.id),["exact","generic"]);
 assert.equal(cosine([0,0],[1,2]),-1);
 assert.equal(cosine([1],[1,2]),-1);
});
test("embeddings usam lote limitado, sem URLs, e contabilizam tokens retornados",async()=>{
 const {semanticRerank,EMBEDDING_DIMENSIONS}=await import(semanticUrl);
 const previous=globalThis.fetch;let payload;
 const vector=Array.from({length:EMBEDDING_DIMENSIONS},(_,i)=>i===0?1:0);
 const rows=Array.from({length:20},(_,i)=>({id:String(i),title:"Falha de iluminação",body:"Backlight apagado",source_url:"https://private.example/secret",scope:"company",brand:"Samsung",model:"ABC123"}));
 globalThis.fetch=async(url,opts)=>{assert.ok(url.endsWith("/embeddings"));payload=JSON.parse(opts.body);return new Response(JSON.stringify({usage:{total_tokens:123},data:payload.input.map((_,index)=>({index,embedding:vector})).reverse()}));};
 try{
  const result=await semanticRerank({key:"test",query:"TV sem imagem",candidates:rows,equipment:{brand:"Samsung",model:"ABC123",category:"TV"},clean:(s,n)=>String(s).slice(0,n)});
  assert.equal(payload.input.length,13);assert.equal(result.tokens,123);assert.equal(result.entries.length,4);
  assert.ok(!JSON.stringify(payload).includes("private.example"));
  globalThis.fetch=async()=>new Response(JSON.stringify({usage:{total_tokens:51},data:[]}));
  const invalid=await semanticRerank({key:"test",query:"TV sem imagem",candidates:rows,equipment:{brand:"",model:"",category:""},clean:String});
  assert.equal(invalid.tokens,51);assert.deepEqual(invalid.entries,[]);
  globalThis.fetch=async()=>new Response("",{status:503});
  await assert.rejects(()=>semanticRerank({key:"test",query:"TV",candidates:rows,equipment:{brand:"",model:"",category:""},clean:String}),/não confirmado/);
 }finally{globalThis.fetch=previous;}
});
test("busca paga é posterior à reserva e não mistura pesquisa pública com base privada",()=>{
 const code=read("supabase/functions/union-ai-text/uni-chat.ts");
 assert.ok(code.indexOf('db.rpc("uni_agent_reserve"')<code.indexOf('await semanticRerank('));
 assert.ok(code.includes('persistent&&!research&&Deno.env.get("UNI_SEMANTIC_SEARCH_ENABLED")==="true"'));
 assert.ok(code.includes("p_embedding_tokens:embeddingTokens"));
 const sql=read("docs/uni/sql/02-conversations-knowledge.candidate.sql");
 const candidates=sql.slice(sql.indexOf("create or replace function public.uni_knowledge_semantic_candidates"));
 assert.ok(candidates.includes("k.status='approved'"));assert.ok(candidates.includes("k.organization_id=p_org"));assert.ok(candidates.includes("limit 12"));
});

test("mascote possui estados próprios para visão, pesquisa, voz e indisponibilidade",async()=>{
 const {mascotState,mascotPose,mascotStates}=await import("./uni-mascot-motion.mjs");
 assert.equal(mascotState({busy:true,photo:true}),"vision");
 assert.equal(mascotState({busy:true,research:true}),"research");
 assert.equal(mascotState({speaking:true}),"speaking");
 assert.equal(mascotState({listening:true}),"listening");
 assert.equal(mascotState({error:true}),"error");
 assert.equal(mascotState({unavailable:true,busy:true}),"unavailable");
 for(const state of mascotStates){
  const first=mascotPose(state,0,{x:0,y:0},true),last=mascotPose(state,10,{x:1,y:-1},true);
  assert.deepEqual(first,last);
  assert.ok(Object.values(first).every(Number.isFinite));assert.equal(first.float,0);
 }
 assert.notEqual(mascotPose("vision",1).leftArm,mascotPose("idle",1).leftArm);
 assert.ok(mascotPose("speaking",1).mouthOpen>mascotPose("idle",1).mouthOpen);
 const render=read("src/features/union-ai/presentation/UniMascot.tsx");
 assert.ok(render.includes("gl.DEPTH_TEST"));assert.ok(render.includes("jointTilt"));assert.ok(render.includes("webglcontextlost"));
 assert.ok(render.includes('document.hidden'));assert.ok(render.includes('prefers-reduced-motion'));
});
test("histórico paginado resolve cursor dentro do mesmo usuário, empresa e conversa",async()=>{
 const {loadUniHistoryPage}=await import(storageUrl);
 const scope={organizationId:org,userId:"user",orderId:order,technicianContext:false,permissionScope:"uni.use"};
 const anchor="ac6eff78-851f-498e-8420-f9dbf4949f58",calls=[];
 const rows=Array.from({length:26},(_,i)=>({id:String(i),question:"Q"+i,answer:"A"+i}));
 const db={from(table){const query={select(v){calls.push(["select",v]);return query},eq(k,v){calls.push([k,v]);return query},or(v){calls.push(["or",v]);return query},order(k){calls.push(["order",k]);return query},async maybeSingle(){return {data:{id:anchor,created_at:"2026-12-17T12:00:00.123456+00:00"}}},async limit(n){assert.equal(n,26);return {data:rows}}};return query}};
 const page=await loadUniHistoryPage(db,scope,"thread",anchor);
 assert.equal(page.turns.length,25);assert.equal(page.turns[0].id,"24");assert.equal(page.next_before,"24");
 assert.equal(calls.filter(([k,v])=>k==="thread_id"&&v==="thread").length,2);
 assert.equal(calls.filter(([k,v])=>k==="organization_id"&&v===org).length,2);
 assert.equal(calls.filter(([k,v])=>k==="user_id"&&v==="user").length,2);
 assert.ok(calls.some(([k,v])=>k==="or"&&v.includes("id.lt."+anchor)));
 await assert.rejects(()=>loadUniHistoryPage(db,scope,"thread","not-a-cursor"),/Cursor inválido/);
});
test("consulta técnica considera sintoma e retorno apenas quando autorizados",()=>{
 const source=read("supabase/functions/union-ai-text/uni-chat.ts");
 assert.ok(source.includes('order.return_root_id?(order.return_reason||order.customer_notes):order.customer_notes'));
 assert.ok(source.includes('permissions.has("orders.section.problem")?redact'));
 assert.ok(source.includes('catalogModel||redact(order.model,120)'));
 assert.ok(source.includes("retrievalQuery=[equipmentQuery,symptomQuery,message]"));
 const ui=read("src/features/union-ai/presentation/UniChatPanel.tsx");
 assert.ok(ui.includes("Carregar mensagens anteriores"));assert.ok(ui.includes("prependHeight"));assert.ok(ui.includes("stopSpeech()"));
 assert.ok(ui.includes("compact={compactMascot}"));
});

test("vetores persistentes são normalizados e indexação só envia o texto autorizado",async()=>{
 const {unitVector,handleUniIndex,cleanIndexText}=await import(semanticUrl);
 const v=Array.from({length:256},(_,i)=>i===0?4:0);
 assert.equal(unitVector(v)[0],1);assert.equal(unitVector([1]),null);assert.equal(unitVector(Array(256).fill(0)),null);
 assert.ok(!cleanIndexText("a@exemplo.com https://example.com/private").includes("example.com"));
 const oldFetch=globalThis.fetch,oldDeno=globalThis.Deno;const calls=[];
 globalThis.Deno={env:{get:k=>k==="UNI_PERSISTENT_INDEX_ENABLED"?"true":"test-key"}};
 const db={async rpc(name,args){calls.push([name,args]);if(name==="uni_knowledge_index_claim")return {data:[{reservation_id:"reservation",content:"TV sem imagem; a@exemplo.com"}]};return {data:"ready"};}};
 globalThis.fetch=async(_,opts)=>{const payload=JSON.parse(opts.body);assert.equal(payload.input.length,1);assert.ok(!payload.input[0].includes("a@exemplo.com"));return new Response(JSON.stringify({usage:{total_tokens:80},data:[{index:0,embedding:v}]}));};
 const run=body=>handleUniIndex({db,organizationId:org,userId:"user",global:false,body,respond:(value,status=200)=>new Response(JSON.stringify(value),{status})});
 try{
  assert.equal((await run({entry_id:order})).status,400);assert.equal(calls.length,0);
  assert.equal((await run({entry_id:order,confirm_index:true})).status,200);
  assert.equal(calls[0][0],"uni_knowledge_index_claim");assert.equal(calls[0][1].p_global,false);
  assert.equal(calls[1][0],"uni_knowledge_index_finish");assert.equal(calls[1][1].p_tokens,80);assert.equal(calls[1][1].p_vector[0],1);
 }finally{globalThis.fetch=oldFetch;if(oldDeno===undefined)delete globalThis.Deno;else globalThis.Deno=oldDeno;}
});
test("índice persistente permanece desativado por padrão e usa escopo autorizado",()=>{
 const sql=read("docs/uni/sql/02-conversations-knowledge.candidate.sql");
 assert.ok(sql.includes("uni_knowledge_index_claim"));assert.ok(sql.includes("for update"));
 assert.ok(sql.includes("index_fingerprint=public.uni_knowledge_fingerprint"));
 assert.ok(sql.includes("k.organization_id=p_org"));assert.ok(sql.includes("uni_knowledge_invalidate_index"));
 const chat=read("supabase/functions/union-ai-text/uni-chat.ts");
 assert.ok(chat.indexOf('db.rpc("uni_agent_reserve"')<chat.indexOf("await embedTexts("));
 assert.ok(chat.includes('permissions.has("uni.knowledge.manage")'));
});
