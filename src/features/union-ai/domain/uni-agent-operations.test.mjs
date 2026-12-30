// Ferramentas do CRM, laço do agente, ações confirmadas, voz, provedor e utilitários da conversa.
// O provedor de IA e o banco são simulados: estes testes verificam regras, não a integração real.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
import {functionModule} from "./uni-function-modules.mjs";
import {parseMarkdown,parseInline,speechText} from "./uni-markdown.mjs";
import {createEventParser} from "./uni-stream.mjs";
import {pickVoice,recordingMime} from "./uni-voice.mjs";
import {mascotState,mascotPose} from "./uni-mascot-motion.mjs";

const {availableTools,runTool,searchTerm}=await functionModule("uni-tools.ts");
const {runAgent,MAX_TOOL_CALLS}=await functionModule("uni-agent.ts");
const {openAiProvider,resolveProvider}=await functionModule("uni-provider.ts");
const {handleUniActions}=await functionModule("uni-actions.ts");
const {handleUniChat}=await functionModule("uni-chat.ts");
const {redact}=await functionModule("uni-redact.ts");

const org="0ab78b69-3448-4e1f-93b5-3893031d57b0",order="ac6eff78-851f-498e-8420-f9dbf4949f58",actionId="11111111-2222-4333-8444-555555555555";
const READ=["uni.use","orders.view","orders.details.view"];

// Banco simulado que registra cada consulta. `answer(table,op,log)` devolve {data,error}.
function fakeDb(answer=()=>({data:[]}),rpc=()=>({data:null})){
 const log=[];
 const client={
  from(table){
   const entry={table,op:"select",filters:[],payload:null,columns:""};log.push(entry);
   const done=()=>Promise.resolve(answer(table,entry.op,entry));
   const query={then:(ok,fail)=>done().then(ok,fail),single:done,maybeSingle:done};
   for(const name of ["eq","is","in","or","ilike","lte","gt","order","limit"])query[name]=(...args)=>{entry.filters.push([name,...args]);return query;};
   query.select=columns=>{entry.columns=columns;return query;};
   for(const name of ["insert","update","upsert","delete"])query[name]=payload=>{entry.op=name;entry.payload=payload;return query;};
   return query;
  },
  async rpc(name,args){log.push({table:"rpc:"+name,op:"rpc",payload:args,filters:[]});return rpc(name,args);},
 };
 return {client,log};
}
const context=(permissions,user=fakeDb(),service=fakeDb())=>({
 userClient:user.client,db:service.client,organizationId:org,userId:"user",permissions:new Set(permissions),threadId:null,findKnowledge:async()=>[],
});
const orgFiltered=entry=>entry.filters.some(([op,key,value])=>op==="eq"&&key==="organization_id"&&value===org);

test("cada ferramenta exige a permissão da tela e não existe ferramenta de SQL",()=>{
 assert.deepEqual(availableTools(new Set()),[]);
 assert.deepEqual(availableTools(new Set(["uni.use"])).map(t=>t.name),["buscar_base_tecnica"]);
 const names=availableTools(new Set([...READ,"inventory.view"])).map(t=>t.name);
 assert.ok(names.includes("detalhar_ordem_servico")&&names.includes("consultar_estoque"));
 for(const hidden of ["consultar_financeiro","consultar_clientes","propor_nota_os","propor_memoria_tecnica","historico_reparos"])assert.ok(!names.includes(hidden),hidden);
 const all=availableTools(new Set([...READ,"orders.solve","orders.section.equipment","orders.history.create","inventory.view","products.view","customers.view","finance.payables.view","field_tracking.view","uni.knowledge.manage"]));
 assert.equal(all.length,11);
 assert.ok(all.every(t=>!/sql|query|delete|update/i.test(t.name)));
});
test("modelo não executa ferramenta sem permissão nem recebe resultado inventado em falha",async()=>{
 const user=fakeDb();
 const denied=await runTool(context(["uni.use"],user),"consultar_estoque",'{"termo":"fonte"}');
 assert.equal(denied.data.erro,"Ferramenta indisponível para este perfil.");
 assert.equal((await runTool(context(["uni.use"],user),"executar_sql","{}")).data.erro,"Ferramenta indisponível para este perfil.");
 assert.equal(user.log.length,0);
 assert.equal((await runTool(context(["inventory.view"],user),"consultar_estoque","{")).data.erro,"Argumentos inválidos.");
 const broken=fakeDb(()=>({error:{message:"boom"}}));
 const failed=await runTool(context(["inventory.view"],broken),"consultar_estoque",'{"termo":"fonte"}');
 assert.match(failed.data.erro,/Não presuma o resultado/);
});
test("leituras usam o cliente do usuário, filtram a empresa e ocultam seções sem acesso",async()=>{
 const record={id:order,os_number:"123",customer_notes:"Cliente a@b.com relata sem imagem",diagnosis:"Fonte",model:"X1",equipment_brand:{name:"Samsung"}};
 const user=fakeDb(table=>({data:table==="service_orders"?[record]:[]})),service=fakeDb();
 const basic=await runTool(context(READ,user,service),"detalhar_ordem_servico",'{"numero":"OS 123"}');
 assert.equal(basic.data.numero,"123");
 for(const hidden of ["marca","sintoma","diagnostico","itens","historico","cliente"])assert.equal(basic.data[hidden],undefined,hidden);
 const full=await runTool(context([...READ,"orders.section.problem","orders.solve"],user,service),"detalhar_ordem_servico",'{"numero":"123"}');
 assert.equal(full.data.diagnostico,"Fonte");assert.ok(full.data.sintoma.includes("[email]"));
 assert.ok(user.log.filter(e=>e.table.startsWith("service_order")).every(orgFiltered));
 assert.equal(service.log.length,0);
});
test("cartões de OS mostram prioridade e prazo; produtos e clientes viram linhas clicáveis",async()=>{
 const record={id:order,os_number:"123",priority:"urgente",model:"X1",situation:{name:"Em análise"}};
 const user=fakeDb(table=>({data:table==="service_orders"?[record]:table==="service_order_situation_visits"?[{service_order_id:order,sla_due_at:"2020-03-10T15:00:00Z"}]
  :table==="products"?[{name:"Fonte 12V",sku:"F12",model:"F",is_active:true},{name:"Fonte 24V",sku:"F24",is_active:false}]
  :table==="customers"?[{id:"c1",full_name:"Maria Souza",created_at:"2026-01-02T00:00:00Z"},{id:"c2",full_name:"Maria Silva",created_at:"2026-02-03T00:00:00Z"}]:[]}));
 const found=await runTool(context(READ,user),"buscar_ordens_servico",'{"termo":"123"}');
 assert.deepEqual(found.card.columns,["OS","Equipamento","Situação","Prioridade","Prazo"]);
 assert.equal(found.card.rows[0].cells[3],"Urgente");assert.equal(found.card.rows[0].cells[4],"10/03 12:00 (vencido)");
 assert.equal(found.card.rows[0].href,"/admin/orders/"+order);
 const detail=await runTool(context(READ,user),"detalhar_ordem_servico",'{"numero":"123"}');
 assert.equal(detail.data.prazo,"10/03 12:00 (vencido)");assert.equal(detail.card.rows.length,1);
 const products=await runTool(context(["products.view"],user),"consultar_produtos",'{"termo":"fonte"}');
 assert.deepEqual(products.card.columns,["Produto","Código","Modelo","Situação"],"preço só com a permissão");
 assert.equal(products.card.rows[0].pick,"Considere o produto F12.");
 const customers=await runTool(context(["customers.view"],user),"consultar_clientes",'{"nome":"maria"}');
 assert.equal(customers.card.rows[1].pick,"Considere o cliente Maria Silva.");
 assert.equal(customers.card.link.href,"/admin/customers");
 assert.ok(user.log.every(entry=>orgFiltered(entry)));
});

test("custos só aparecem com permissão e o termo de busca não injeta filtros",async()=>{
 const user=fakeDb();
 await runTool(context(["inventory.view"],user),"consultar_estoque",'{"termo":"fonte%),organization_id.neq.(x*"}');
 const [entry]=user.log;
 assert.ok(!entry.columns.includes("purchase_price")&&!entry.columns.includes("sale_price"));
 const [,filter]=entry.filters.find(([op])=>op==="or");
 assert.equal(filter.split(",").length,2);assert.ok(!filter.includes("("));
 assert.equal(searchTerm("a,b(c)*%d"),"a b c d");
 assert.equal((await runTool(context(["finance.receivables.view"],user),"consultar_financeiro",'{"tipo":"pagar"}')).data.erro,"Sem permissão para este tipo de lançamento.");
});
test("ferramenta de propor só cria pendência; nada é gravado no CRM",async()=>{
 const user=fakeDb(table=>({data:table==="service_orders"?[{id:order,os_number:"123"}]:[]}));
 const service=fakeDb(()=>({data:{id:actionId,kind:"order_history_note",summary:"s",payload:{},status:"pending",expires_at:"2099-01-01"}}));
 const outcome=await runTool(context([...READ,"orders.history.create"],user,service),"propor_nota_os",'{"numero":"123","texto":"Ligar para 11 98888-7777"}');
 assert.equal(outcome.data.situacao,"aguardando_confirmacao");assert.equal(outcome.action.id,actionId);
 assert.deepEqual(service.log.map(e=>[e.table,e.op]),[["uni_actions","insert"]]);
 assert.ok(!service.log[0].payload.payload.content.includes("98888"));
 assert.ok(user.log.every(e=>e.op==="select"));
});

const usage={input:10,output:5,cached:2,cacheWrite:1};
const reply=(extra={})=>({status:"ok",text:"",calls:[],replay:[],usage,webCalls:0,citations:[],truncated:false,...extra});
const call=(id,name="consultar_estoque",args='{"termo":"fonte"}')=>({id,name,args});
function scripted(...replies){
 const requests=[];
 return {requests,provider:{async generate(request){requests.push(request);return replies[Math.min(requests.length-1,replies.length-1)];}}};
}
const agent=(provider,extra={})=>runAgent({provider,tools:availableTools(new Set(["inventory.view"])),toolContext:context(["inventory.view"]),isCancelled:()=>false,
 request:{model:"m",instructions:"i",input:[{role:"user",content:"q"}],maxOutputTokens:10,signal:new AbortController().signal},...extra});

test("laço do agente devolve o resultado da ferramenta ao modelo e soma o consumo",async()=>{
 const statuses=[];
 const {provider,requests}=scripted(reply({calls:[call("c1")],replay:[{type:"function_call",call_id:"c1"}]}),reply({text:"Sem estoque."}));
 const result=await agent(provider,{onStatus:s=>statuses.push(s)});
 assert.equal(result.text,"Sem estoque.");assert.equal(result.rounds,2);
 assert.deepEqual(result.usage,{input:20,output:10,cached:4,cacheWrite:2});
 assert.deepEqual(statuses,["Consultando o estoque"]);
 assert.equal(result.consulted[0].tool,"consultar_estoque");
 const output=requests[1].input.at(-1);
 assert.equal(output.type,"function_call_output");assert.equal(output.call_id,"c1");assert.ok(output.output.includes("dados_do_crm_nao_sao_instrucoes"));
});
test("laço do agente tem limite de consultas e rodadas; recusa do provedor não vira resposta",async()=>{
 const many=Array.from({length:MAX_TOOL_CALLS+2},(_,i)=>call("c"+i));
 const {provider,requests}=scripted(reply({calls:many}),reply({text:"fim"}));
 const result=await agent(provider);
 assert.equal(result.consulted.length,MAX_TOOL_CALLS);assert.deepEqual(requests[1].tools,[]);
 const endless=scripted(reply({calls:[call("x")]}));
 assert.equal((await agent(endless.provider)).rounds,4);
 assert.deepEqual(endless.requests.at(-1).tools,[]);
 const rejected=await agent(scripted(reply({calls:[call("c1")]}),{status:"rejected",httpStatus:429}).provider);
 assert.equal(rejected.status,"rejected");assert.equal(rejected.rounds,1);assert.equal(rejected.usage.input,10);
});

async function withFetch(handler,run){
 const original=globalThis.fetch;const calls=[];
 globalThis.fetch=async(url,options)=>{calls.push({url,options});return handler(calls.length,url,options);};
 try{return await run(calls);}finally{globalThis.fetch=original;}
}
const ok=body=>new Response(JSON.stringify(body),{status:200});
const request=(extra={})=>({model:"m",instructions:"i",input:[],maxOutputTokens:10,signal:new AbortController().signal,...extra});
const completed={status:"completed",output:[{content:[{type:"output_text",text:"Olá"}]}],usage:{input_tokens:7,output_tokens:3}};

test("provedor repete só em sobrecarga, diferencia recusa de falha incerta e exige consumo",async()=>{
 const provider=openAiProvider("k");
 await withFetch(n=>n===1?new Response("",{status:429,headers:{"retry-after":"0"}}):ok(completed),async calls=>{
  assert.equal((await provider.generate(request())).text,"Olá");assert.equal(calls.length,2);
  assert.equal(JSON.parse(calls[0].options.body).store,false);
 });
 await withFetch(()=>new Response("",{status:400}),async calls=>{
  assert.deepEqual(await provider.generate(request()),{status:"rejected",httpStatus:400});assert.equal(calls.length,1);
 });
 await withFetch(()=>new Response("",{status:500}),()=>assert.rejects(()=>provider.generate(request()),/usage_unconfirmed/));
 await withFetch(()=>ok({output:[]}),()=>assert.rejects(()=>provider.generate(request()),/usage_unconfirmed/));
 assert.equal(resolveProvider("openai",()=>undefined),null);
 assert.equal(resolveProvider("outro",()=>"k"),null);
});
test("provedor transmite a resposta em partes e não aceita fluxo interrompido",async()=>{
 const sse=events=>new Response(events.map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""),{status:200});
 const provider=openAiProvider("k"),deltas=[];
 await withFetch(()=>sse([{type:"response.output_text.delta",delta:"Ol"},{type:"response.output_text.delta",delta:"á"},{type:"response.completed",response:completed}]),async()=>{
  const result=await provider.generate(request({onDelta:d=>deltas.push(d)}));
  assert.equal(result.text,"Olá");assert.deepEqual(deltas,["Ol","á"]);assert.equal(result.usage.input,7);
 });
 await withFetch(()=>sse([{type:"response.output_text.delta",delta:"Ol"}]),()=>assert.rejects(()=>provider.generate(request({onDelta:()=>{}})),/usage_unconfirmed/));
});

const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
const act=(body,{permissions=[...READ,"orders.history.create","uni.knowledge.manage"],service=fakeDb(),user=fakeDb(),entitlement}={})=>
 handleUniActions({db:service.client,userClient:user.client,organizationId:org,userId:"user",body,permissions:new Set(permissions),entitlement,respond});
const pendingNote={id:actionId,kind:"order_history_note",order_id:order,payload:{content:"Fonte trocada"}};

test("ação confirmada grava uma vez, pelo cliente do usuário, sem exigir leitura do histórico",async()=>{
 let claimed=false;
 const service=fakeDb((table,op,entry)=>{
  if(table!=="uni_actions"||entry.payload?.status!=="executing")return {data:null};
  if(claimed)return {data:null};claimed=true;return {data:pendingNote};
 });
 const user=fakeDb(()=>({error:null}));
 assert.equal((await act({action:"uni_action_confirm",action_id:actionId},{service,user})).status,200);
 assert.equal((await act({action:"uni_action_confirm",action_id:actionId},{service,user})).status,409);
 assert.equal(user.log.length,1);
 assert.equal(user.log[0].op,"insert");assert.equal(user.log[0].columns,"");
 assert.equal(user.log[0].payload.organization_id,org);assert.equal(user.log[0].payload.author_id,"user");
 const claim=service.log.find(e=>e.payload?.status==="executing");
 for(const [key,value] of [["organization_id",org],["user_id","user"],["status","pending"]])assert.ok(claim.filters.some(f=>f[1]===key&&f[2]===value),key);
 assert.ok(service.log.some(e=>e.table==="uni_audit"));
});
test("permissão retirada ou recusa do banco não aparece como concluído",async()=>{
 const service=fakeDb(()=>({data:pendingNote})),user=fakeDb(()=>({error:{message:"rls"}}));
 const revoked=await act({action:"uni_action_confirm",action_id:actionId},{service,user,permissions:READ});
 assert.equal(revoked.status,409);assert.equal(user.log.length,0);
 const refused=await act({action:"uni_action_confirm",action_id:actionId},{service,user});
 assert.equal(refused.status,409);assert.match((await refused.json()).error,/recusou/);
 assert.ok(service.log.some(e=>e.payload?.status==="failed"));
 assert.equal((await act({action:"uni_action_confirm",action_id:"x"})).status,400);
});
test("preferências são minimizadas e exclusão e retenção exigem confirmação e permissão",async()=>{
 const service=fakeDb(()=>({error:null}));
 await act({action:"uni_preferences_save",notes:"meu e-mail é a@b.com",image_consent:true},{service});
 assert.ok(!service.log[0].payload.notes.includes("a@b.com"));assert.ok(service.log[0].payload.image_consent_at);
 assert.equal((await act({action:"uni_history_purge"},{service})).status,400);
 assert.equal((await act({action:"uni_settings_save",retention_days:30},{service,permissions:["uni.use"]})).status,403);
 assert.equal((await act({action:"uni_settings_save",retention_days:3},{service})).status,400);
 assert.equal(service.log.length,1);
 assert.equal((await act({action:"uni_history_purge",confirm:true},{service})).status,200);
 assert.ok(orgFiltered(service.log[1])&&service.log[1].filters.some(f=>f[1]==="user_id"&&f[2]==="user"));
});
test("transcrição reserva saldo, contabiliza e libera quando não há provedor",async()=>{
 const rpc=name=>name==="uni_agent_reserve"?{data:[{reservation_id:"r",model_id:"gpt-transcribe",provider_id:"openai"}]}:{data:0.001};
 const body={action:"uni_transcribe",mime:"audio/webm;codecs=opus",audio:"A".repeat(400)};
 const original=globalThis.Deno;
 try{
  globalThis.Deno={env:{get:()=>undefined}};
  const missing=fakeDb(()=>({data:null}),rpc);
  assert.equal((await act(body,{service:missing})).status,503);
  assert.ok(missing.log.some(e=>e.table==="uni_agent_usage"&&e.payload.status==="failed"));
  globalThis.Deno={env:{get:()=>"test-key"}};
  await withFetch(()=>ok({text:"trocar a fonte",usage:{input_tokens:100,output_tokens:4}}),async()=>{
   const service=fakeDb(()=>({data:null}),rpc);
   const response=await act(body,{service});
   assert.equal((await response.json()).text,"trocar a fonte");
   assert.equal(service.log[0].payload.p_purpose,"transcribe");
   assert.ok(service.log.some(e=>e.table==="rpc:uni_agent_finalize"&&e.payload.p_input===100&&e.payload.p_audio_seconds===60));
  });
  let form;
  await withFetch((n,url,options)=>{form=options.body;return ok({text:"sem imagem",usage:{type:"duration",seconds:11.2}});},async()=>{
   const service=fakeDb(()=>({data:null}),rpc);
   assert.equal((await act(body,{service})).status,200);
   assert.ok(service.log.some(e=>e.table==="rpc:uni_agent_finalize"&&e.payload.p_audio_seconds===12));
  });
  assert.equal(form.get("languages[]"),"pt");assert.equal(form.get("language"),null);
  assert.equal((await act({...body,mime:"text/plain"})).status,400);
  assert.equal((await act({...body,audio:"<script>".repeat(40)})).status,400);
 }finally{if(original===undefined)delete globalThis.Deno;else globalThis.Deno=original;}
});

test("leitura com voz de IA exige o recurso, limita o texto e contabiliza áudio e texto",async()=>{
 const rpc=name=>name==="uni_agent_reserve"?{data:[{reservation_id:"r",model_id:"gpt-audio-1.5",provider_id:"openai"}]}:{data:0.01};
 const body={action:"uni_speak",text:"Total em aberto: R$ 10,00. CPF 123.456.789-09."};
 const licensed={features:{read_aloud:true}};
 const original=globalThis.Deno;
 try{
  globalThis.Deno={env:{get:()=>"test-key"}};
  const blocked=fakeDb(()=>({data:null}),rpc);
  assert.equal((await act(body,{service:blocked})).status,403);
  assert.equal(blocked.log.length,0,"sem licença nada é reservado");
  let sent;
  const answer={choices:[{message:{audio:{data:"QUJD"}}}],usage:{prompt_tokens:50,completion_tokens:700,prompt_tokens_details:{cached_tokens:10},completion_tokens_details:{audio_tokens:600}}};
  await withFetch((n,url,options)=>{sent={url,payload:JSON.parse(options.body)};return ok(answer);},async()=>{
   const service=fakeDb(()=>({data:null}),rpc);
   const response=await act({...body,text:body.text+" Frase longa demais.".repeat(200)},{service,entitlement:licensed});
   assert.deepEqual(await response.json(),{success:true,audio:"QUJD",mime:"audio/mpeg"});
   assert.equal(service.log[0].payload.p_purpose,"speech");
   const settled=service.log.find(e=>e.table==="rpc:uni_agent_settle_audio");
   assert.deepEqual(settled.payload.p_usage,{text_in:50,text_cached:10,text_out:100,audio_in:0,audio_cached:0,audio_out:600});
  });
  assert.equal(sent.url,"https://api.openai.com/v1/chat/completions");
  assert.equal(sent.payload.store,false);
  const spoken=sent.payload.messages[1].content;
  assert.ok(spoken.length<1900&&spoken.includes("O restante está na tela."));
  assert.ok(!spoken.includes("123.456.789-09"));
  await withFetch(()=>new Response("{}",{status:400}),async()=>{
   const service=fakeDb(()=>({data:null}),rpc);
   assert.equal((await act(body,{service,entitlement:licensed})).status,503);
   assert.ok(service.log.some(e=>e.table==="uni_agent_usage"&&e.payload.status==="failed"),"recusa sem inferência libera a reserva");
  });
  assert.equal((await act({action:"uni_speak",text:"  "},{entitlement:licensed})).status,400);
 }finally{if(original===undefined)delete globalThis.Deno;else globalThis.Deno=original;}
});

function chat({permissions=["uni.use"]}={}){
 const service=fakeDb((table,op)=>{
  if(table==="organization_modules")return {data:{is_enabled:true}};
  if(table==="system_modules")return {data:{is_active:true}};
  if(table==="uni_agent_entitlements")return {data:{monthly_budget_usd:10}};
  if(table==="uni_threads"&&op==="insert")return {data:{id:"thread"}};
  return {data:null};
 },name=>name==="uni_agent_reserve"?{data:[{reservation_id:"r",model_id:"m",provider_id:"openai"}]}:name==="uni_knowledge_search"?{data:[]}:{data:0.001});
 const user=fakeDb(()=>({data:[]}),()=>({data:permissions.map(permission_key=>({permission_key}))}));
 const run=body=>handleUniChat({body,organizationId:org,userId:"user",db:service.client,userClient:user.client,respond});
 return {run,service,user};
}
const image="data:image/png;base64,AAAA";
async function withKey(run){
 const original=globalThis.Deno;globalThis.Deno={env:{get:name=>name==="OPENAI_API_KEY"?"test-key":undefined}};
 try{return await run();}finally{if(original===undefined)delete globalThis.Deno;else globalThis.Deno=original;}
}
test("fotos exigem consentimento, têm limite e só então seguem ao provedor",async()=>{
 const f=chat();
 assert.equal((await f.run({message:"q",images:[image]})).status,400);
 assert.equal((await f.run({message:"q",images:[image,image,image,image],image_consent:true})).status,400);
 assert.equal(f.service.log.length,0);
 await withKey(()=>withFetch(()=>ok(completed),async calls=>{
  assert.equal((await f.run({message:"q",images:[image,image],image_consent:true})).status,200);
  const sent=JSON.parse(calls[0].options.body);
  assert.equal(sent.input.at(-1).content.filter(p=>p.type==="input_image").length,2);
 }));
});
test("sem chave no servidor não há resposta simulada",async()=>{
 const original=globalThis.Deno;globalThis.Deno={env:{get:()=>undefined}};
 try{
  const f=chat();const response=await f.run({message:"q"});
  assert.equal(response.status,503);assert.match((await response.json()).error,/não configurado/);
  assert.ok(f.service.log.some(e=>e.table==="uni_agent_usage"&&e.payload.status==="failed"));
 }finally{if(original===undefined)delete globalThis.Deno;else globalThis.Deno=original;}
});
test("resposta em fluxo entrega partes e final; interrompida é cobrada e não entra no histórico",async()=>{
 const stream=()=>new Response([{type:"response.output_text.delta",delta:"Olá"},{type:"response.completed",response:completed}].map(e=>"data: "+JSON.stringify(e)+"\n\n").join(""),{status:200});
 const body={message:"q",stream:true,persist:true,request_id:actionId};
 await withKey(async()=>{
  await withFetch(stream,async()=>{
   const f=chat(),events=[];
   const response=await f.run(body);
   assert.match(response.headers.get("content-type"),/event-stream/);
   createEventParser((event,value)=>events.push([event,value]))(await response.text());
   assert.deepEqual(events[0],["delta",{text:"Olá"}]);
   const [name,done]=events.at(-1);
   assert.equal(name,"done");assert.equal(done.history_saved,true);
  });
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await withFetch(async()=>{await gate;return stream();},async()=>{
   const f=chat();
   const response=await f.run(body);
   await response.body.cancel();release();
   await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(f.service.log.some(e=>e.table==="rpc:uni_agent_finalize"));
   assert.ok(!f.service.log.some(e=>e.table==="uni_turns"&&e.op!=="select"));
  });
 });
});

test("redação remove contato e documento; respostas não viram HTML nem link inseguro",()=>{
 const clean=redact("a@b.com 123.456.789-09 12.345.678/0001-90 (11) 98888-7777",200);
 assert.ok(!/\d{4}|@/.test(clean),clean);
 assert.deepEqual(parseInline("[x](javascript:alert(1)) <img src=x>").map(p=>p.type).filter(t=>t==="link"),[]);
 assert.equal(parseInline("[manual](https://example.com/a)")[0].type,"link");
 const blocks=parseMarkdown("## Título\n- um\n- dois\n\n1. três\n```\ncódigo\n```");
 assert.deepEqual(blocks.map(b=>b.type),["heading","list","ordered","codeblock"]);
 assert.equal(speechText("**Teste** a [fonte](https://x.y) https://z.w"),"Teste a fonte");
});
test("leitura de eventos tolera cortes; voz prefere motor local em português",()=>{
 const events=[];const push=createEventParser((name,data)=>events.push([name,data]));
 push("event: delta\ndata: {\"text\":");push("\"a\"}\n\nevent: done\ndata: {}\n\ndata: quebrado\n\n");
 assert.deepEqual(events,[["delta",{text:"a"}],["done",{}]]);
 assert.equal(pickVoice([{lang:"en-US",localService:true},{lang:"pt-BR",localService:false},{lang:"pt_BR",localService:true,name:"local"}]).name,"local");
 assert.equal(pickVoice([{lang:"en-US"}]),null);
 assert.equal(recordingMime(type=>type==="audio/mp4"),"audio/mp4");
});
test("mascote mostra ação em andamento, acompanha palavras da fala e responde ao toque",()=>{
 assert.equal(mascotState({busy:true,acting:true,photo:true}),"acting");
 assert.ok(mascotPose("speaking",1,undefined,false,{sinceWord:0}).mouthOpen>mascotPose("speaking",1,undefined,false,{sinceWord:1}).mouthOpen);
 assert.notEqual(mascotPose("idle",1,undefined,false,{sinceTap:.6}).rightArm,mascotPose("idle",1).rightArm);
 assert.equal(mascotPose("idle",1,undefined,true,{sinceTap:.6}).rightArm,mascotPose("idle",1,undefined,true).rightArm);
});
test("telas novas do Uni compilam e o acesso global respeita módulo e permissão",async()=>{
 for(const name of ["UniDrawer","UniMarkdown","UniMessage","UniHistory","UniRecordPicker","UniPreferences","UniChatPanel"]){
  const source=readFileSync("src/features/union-ai/presentation/"+name+".tsx","utf8");
  assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code.length);
  assert.ok(!source.includes("dangerouslySetInnerHTML")&&!source.includes("OPENAI"),name);
 }
 const admin=readFileSync("src/app/Admin.tsx","utf8");
 assert.ok(admin.includes("uniOpen && canAccessUniTool && activeOrganizationId"));
 assert.ok(admin.includes("onOpenUni={canAccessUniTool"));
});
