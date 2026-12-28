// Conversa por voz no servidor, com provedor, canal de supervisão e banco simulados.
import test from "node:test";
import assert from "node:assert/strict";
import {functionModule} from "./uni-function-modules.mjs";

const {superviseVoice,addUsage,emptyUsage,usageCost,handleUniVoice}=await functionModule("uni-voice.ts");
const price={input_usd_per_mtok:0.6,cached_input_usd_per_mtok:0.06,output_usd_per_mtok:2.4,audio_input_usd_per_mtok:10,audio_cached_input_usd_per_mtok:0.3,audio_output_usd_per_mtok:20};
const flush=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setImmediate(resolve));};
const usage={input_tokens:500,output_tokens:700,input_token_details:{audio_tokens:300,cached_tokens_details:{text_tokens:50,audio_tokens:100}},output_token_details:{audio_tokens:600}};

function call({reservedUsd=1,maxMs=60_000,idleMs=20_000,allowed=async()=>true,stop=async()=>false,tools}={}){
 let clock=0,tick=()=>{};
 const sent=[],log=[];
 const socket={readyState:1,send:data=>sent.push(JSON.parse(data)),close(){this.readyState=3;log.push("close");},onmessage:null,onclose:null,onerror:null};
 const supervisor=superviseVoice({socket,price,reservedUsd,maxMs,idleMs,now:()=>clock,every:fn=>{tick=fn;return 1;},stopEvery:()=>log.push("timer-off"),delay:async()=>{},
  runTool:tools||(async name=>({tool:name,label:"Consultou o estoque",output:"{\"ok\":true}"})),onToolRound:async results=>log.push("round "+results.length),
  isAllowed:allowed,stopRequested:stop,hangup:async()=>log.push("hangup"),finish:async(total,reason,transcript)=>log.push({reason,total:{...total},transcript})});
 return {supervisor,socket,sent,log,
  event:async value=>{socket.onmessage({data:JSON.stringify(value)});await flush();},
  pass:async(ms,step=1000)=>{for(let t=0;t<ms;t+=step){clock+=step;tick();await flush();}},
  finished:()=>log.find(entry=>typeof entry==="object")};
}

test("o consumo vem só do provedor e separa texto, áudio e cache",()=>{
 const total=addUsage(emptyUsage(),usage);
 assert.deepEqual(total,{text_in:200,text_cached:50,text_out:100,audio_in:300,audio_cached:100,audio_out:600});
 assert.ok(Math.abs(usageCost(total,price)-(150*0.6+50*0.06+100*2.4+200*10+100*0.3+600*20)/1e6)<1e-12);
 assert.deepEqual(addUsage(emptyUsage(),undefined),emptyUsage());
});

test("silêncio encerra: desliga a chamada e fecha a conta uma única vez",async()=>{
 const session=call();
 await session.pass(21_000);
 assert.equal(session.finished().reason,"idle");
 assert.deepEqual(session.log.filter(entry=>typeof entry==="string"),["timer-off","hangup","close"]);
 session.socket.onclose();await session.supervisor.end("limit");await flush();
 assert.equal(session.log.filter(entry=>typeof entry==="object").length,1);
});

test("fala em andamento não conta como silêncio; a duração máxima vale sempre",async()=>{
 const session=call({maxMs:40_000,idleMs:10_000});
 await session.event({type:"input_audio_buffer.speech_started"});
 await session.pass(30_000);
 assert.equal(session.finished(),undefined);
 await session.pass(11_000);
 assert.equal(session.finished().reason,"limit");
});

test("orçamento da reserva interrompe a conversa",async()=>{
 const session=call({reservedUsd:0.005});
 await session.event({type:"response.created"});
 await session.event({type:"response.done",response:{usage,output:[]}});
 assert.equal(session.finished().reason,"budget");
 assert.equal(session.finished().total.audio_out,600);
});

test("revogação, conferência impossível e pedido de parada encerram",async()=>{
 const revoked=call({allowed:async()=>false,idleMs:600_000});
 await revoked.pass(20_000);
 assert.equal(revoked.finished().reason,"revoked");
 let checks=0;
 const unknown=call({allowed:async()=>{checks++;return null;},idleMs:600_000});
 await unknown.pass(20_000);
 assert.equal(unknown.finished(),undefined,"uma falha isolada não derruba");
 await unknown.pass(20_000);
 assert.equal(checks,2);assert.equal(unknown.finished().reason,"revoked");
 const stopped=call({stop:async()=>true});
 await stopped.pass(5_000);
 assert.equal(stopped.finished().reason,"user");
});

test("ferramenta roda no servidor, registra antes e devolve o resultado à chamada",async()=>{
 const names=[];
 const session=call({tools:async(name,args)=>{names.push([name,args]);return {tool:name,label:"Consultou",output:"{\"saldo\":2}"};}});
 await session.event({type:"response.done",response:{usage,output:[{type:"function_call",name:"consultar_estoque",arguments:"{\"termo\":\"fonte\"}",call_id:"c1"}]}});
 assert.deepEqual(names,[["consultar_estoque","{\"termo\":\"fonte\"}"]]);
 assert.ok(session.log.includes("round 1"));
 assert.deepEqual(session.sent,[{type:"conversation.item.create",item:{type:"function_call_output",call_id:"c1",output:"{\"saldo\":2}"}},{type:"response.create"}]);
});

test("canal caído desliga a chamada e não deixa a sessão aberta",async()=>{
 const session=call();
 await session.event({type:"response.output_audio_transcript.done",transcript:"Total em aberto: dez reais."});
 session.socket.readyState=3;session.socket.onclose();await flush();
 assert.equal(session.finished().reason,"disconnected");
 assert.deepEqual(session.finished().transcript,["Total em aberto: dez reais."]);
 assert.ok(session.log.includes("hangup"));
});

const org="00000000-0000-4000-8000-00000000000a",sessionId="00000000-0000-4000-8000-000000000777";
function database({reserveError=null}={}){
 const log=[];
 const from=table=>{
  const entry={table,op:"select",payload:null,filters:[]};
  const query=new Proxy({}, {get:(_,method)=>{
   if(method==="then")return resolve=>{log.push(entry);resolve({data:table==="uni_voice_sessions"?{id:sessionId,call_id:"rtc_1",status:"active"}:null,error:null});};
   return (...args)=>{if(["insert","update","delete","upsert"].includes(method)){entry.op=method;entry.payload=args[0];}if(method==="eq")entry.filters.push(args);return query;};
  }});
  return query;
 };
 return {log,client:{from,async rpc(name,payload){log.push({table:"rpc:"+name,payload});
  if(name==="uni_voice_reserve")return reserveError?{data:null,error:{message:reserveError}}:{data:[{session_id:sessionId,reservation_id:"r",model_id:"gpt-realtime-2.1-mini",max_seconds:300,idle_seconds:60}],error:null};
  return {data:0,error:null};}}};
}
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
const run=(body,{service=database(),entitlement={features:{realtime_voice:true}},features={}}={})=>handleUniVoice({db:service.client,userClient:service.client,organizationId:org,userId:"user",body,
 permissions:new Set(["uni.use"]),features,entitlement,company:{name:"Empresa",timeZone:"America/Sao_Paulo"},instructions:"base",scope:{organizationId:org,userId:"user"},channel:"crm_web",
 findKnowledge:async()=>[],invoiceLookup:async()=>false,respond});
async function withProvider(handler,test){
 const originalFetch=globalThis.fetch,originalDeno=globalThis.Deno,originalSocket=globalThis.WebSocket;
 const requests=[];
 globalThis.Deno={env:{get:name=>name==="OPENAI_API_KEY"?"server-key":undefined}};
 globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options});return handler(String(url));};
 // Canal que não abre: a supervisão falha.
 globalThis.WebSocket=class{constructor(url,protocols){requests.push({url,protocols});setImmediate(()=>this.onerror?.());}close(){}};
 try{await test(requests);}
 finally{globalThis.fetch=originalFetch;globalThis.WebSocket=originalSocket;if(originalDeno===undefined)delete globalThis.Deno;else globalThis.Deno=originalDeno;}
}
const offer={action:"uni_voice_start",sdp:"v=0\r\no=- 1 2 IN IP4 127.0.0.1"};

test("voz sem licença, sem SDP ou sem saldo não abre chamada",async()=>{
 await withProvider(()=>new Response("",{status:500}),async requests=>{
  const blocked=database();
  assert.equal((await run(offer,{service:blocked,entitlement:{}})).status,403);
  assert.equal((await run({...offer,sdp:"<xml>"})).status,400);
  assert.equal(blocked.log.length,0);
  const refused=await run(offer,{service:database({reserveError:"Limite mensal de minutos de voz atingido"})});
  assert.equal(refused.status,429);assert.match((await refused.json()).error,/minutos de voz/);
  assert.equal(requests.length,0);
 });
});

test("provedor recusou: nada é cobrado e a vaga é liberada",async()=>{
 await withProvider(()=>new Response("{}",{status:400}),async()=>{
  const service=database();
  assert.equal((await run(offer,{service})).status,503);
  assert.ok(service.log.some(e=>e.table==="uni_agent_usage"&&e.payload?.status==="failed"));
  assert.ok(service.log.some(e=>e.table==="uni_voice_sessions"&&e.payload?.status==="ended"));
 });
});

test("sem supervisão a chamada é desligada antes de chegar ao navegador; a chave não vai na resposta",async()=>{
 await withProvider(url=>url.endsWith("/hangup")?new Response("",{status:200}):new Response("v=0 answer",{status:201,headers:{location:"/v1/realtime/calls/rtc_42"}}),async requests=>{
  const response=await run(offer),text=await response.text();
  assert.equal(response.status,503);
  assert.ok(!text.includes("answer")&&!text.includes("server-key"));
  assert.equal(requests[0].url,"https://api.openai.com/v1/realtime/calls");
  const session=JSON.parse(requests[0].options.body.get("session"));
  assert.equal(session.model,"gpt-realtime-2.1-mini");
  assert.equal(session.audio.input.transcription,undefined,"a fala do funcionário não é transcrita à parte");
  assert.ok(session.instructions.includes("Confirmar na tela"));
  assert.ok(requests.some(r=>r.url==="https://api.openai.com/v1/realtime/calls/rtc_42/hangup"));
 });
});

test("parar só desliga a chamada da própria pessoa; o supervisor fecha a conta",async()=>{
 await withProvider(()=>new Response("",{status:200}),async requests=>{
  const service=database();
  assert.equal((await run({action:"uni_voice_stop",session_id:sessionId},{service})).status,200);
  const read=service.log.find(e=>e.table==="uni_voice_sessions"&&e.op==="select");
  assert.ok(read.filters.some(f=>f[0]==="organization_id"&&f[1]===org)&&read.filters.some(f=>f[0]==="user_id"&&f[1]==="user"));
  assert.ok(service.log.some(e=>e.payload?.end_reason==="user"));
  assert.ok(!service.log.some(e=>e.table==="rpc:uni_voice_finish"));
  assert.ok(requests[0].url.endsWith("/rtc_1/hangup"));
  assert.equal((await run({action:"uni_voice_stop",session_id:"x"})).status,400);
 });
});
