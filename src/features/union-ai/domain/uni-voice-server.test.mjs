// Conversa por voz no servidor, com provedor, canal de supervisão e banco simulados.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
import {functionModule} from "./uni-function-modules.mjs";

const {superviseSegment,responseUsage,transcriptionSeconds,handleUniVoice}=await functionModule("uni-voice.ts");
const {sweepOrphanCalls}=await import("data:text/javascript;base64,"+Buffer.from((await transformWithEsbuild(
 readFileSync("supabase/functions/union-ai-voice-watchdog/sweep.ts","utf8"),"sweep.ts",{loader:"ts"})).code).toString("base64"));

const flush=async()=>{for(let i=0;i<20;i++)await new Promise(resolve=>setImmediate(resolve));};
const usage={input_tokens:500,output_tokens:700,input_token_details:{audio_tokens:300,cached_tokens_details:{text_tokens:50,audio_tokens:100}},output_token_details:{audio_tokens:600}};

// Um trecho de supervisão com relógio, canal e banco controlados pelo teste.
function segment({segmentMs=600_000,idleMs=600_000,lastActivity=0,saveHistory=true,beat=()=>({action:"continue",reason:null}),allowed=async()=>true,record,tools,seen=new Set()}={}){
 let clock=0,tick=()=>{};
 const sent=[],log=[],events=[];
 const socket={readyState:1,send:data=>sent.push(JSON.parse(data)),close(){this.readyState=3;log.push("close");},onmessage:null,onclose:null,onerror:null};
 const supervisor=superviseSegment({socket,segmentMs,idleMs,lastActivity,saveHistory,now:()=>clock,every:fn=>{tick=fn;return 1;},stopEvery:()=>log.push("timer-off"),delay:async()=>{},
  pulse:async()=>beat(),
  record:record||(async event=>{events.push(event);const id=event.key+(event.data?":data":event.body?":body":"");const fresh=!seen.has(event.key);seen.add(event.key);void id;return {fresh,stop:null};}),
  compose:async()=>log.push("compose"),
  runTool:tools||(async name=>({tool:name,label:"Consultou o estoque",output:"{\"ok\":true}"})),
  isAllowed:allowed,hangup:async()=>log.push("hangup"),finish:async reason=>log.push({finish:reason}),release:async()=>log.push("release")});
 const emit=async value=>{socket.onmessage({data:JSON.stringify(value)});await flush();};
 return {supervisor,socket,sent,log,events,emit,
  pass:async(ms,step=1000)=>{for(let t=0;t<ms;t+=step){clock+=step;tick();await flush();}},
  finished:()=>log.find(entry=>typeof entry==="object")?.finish,
  steps:()=>log.filter(entry=>typeof entry==="string"&&entry!=="compose")};
}

test("o consumo vem só do provedor e separa texto, áudio, cache e transcrição",()=>{
 assert.deepEqual(responseUsage(usage),{text_in:200,text_cached:50,text_out:100,audio_in:300,audio_cached:100,audio_out:600});
 assert.deepEqual(responseUsage(undefined),{text_in:0,text_cached:0,text_out:0,audio_in:0,audio_cached:0,audio_out:0});
 assert.equal(transcriptionSeconds({type:"duration",seconds:4.5}),4.5);
 assert.equal(transcriptionSeconds({type:"tokens",input_token_details:{audio_tokens:120},input_tokens:130}),12);
 assert.equal(transcriptionSeconds(undefined),0);
});

test("o fim do trecho passa o canal adiante sem desligar a chamada nem fechar a conta",async()=>{
 const current=segment({segmentMs:30_000});
 await current.pass(31_000);
 assert.deepEqual(current.steps(),["timer-off","close","release"]);
 assert.equal(current.finished(),undefined);
 const replaced=segment({beat:()=>({action:"superseded",reason:null})});
 await replaced.pass(3_000);
 assert.ok(!replaced.log.includes("hangup"));assert.equal(replaced.finished(),undefined);assert.ok(replaced.log.includes("close"));
 const shutdown=segment();
 await shutdown.supervisor.leave();
 assert.deepEqual(shutdown.steps(),["timer-off","close","release"]);
});

test("o servidor manda desligar: desliga e fecha a conta uma única vez",async()=>{
 for(const reason of ["user","limit","abandoned","company_changed"]){
  const current=segment({beat:()=>({action:"stop",reason})});
  await current.pass(3_000);
  assert.equal(current.finished(),reason);
  assert.deepEqual(current.steps(),["timer-off","hangup","close"]);
  await current.supervisor.end("outro");await current.supervisor.leave();
  assert.equal(current.log.filter(entry=>typeof entry==="object").length,1);
 }
});

test("sessão já encerrada por fora: desliga a chamada sem cobrar de novo",async()=>{
 const current=segment({beat:()=>({action:"ended",reason:"abandoned"})});
 await current.pass(3_000);
 assert.ok(current.log.includes("hangup"));assert.equal(current.finished(),undefined);
});

test("sem resposta do banco, a chamada não continua",async()=>{
 const current=segment({beat:()=>null});
 await current.pass(12_000);
 assert.equal(current.finished(),undefined);
 await current.pass(3_000);
 assert.equal(current.finished(),"supervision_error");
 const unrecorded=segment({record:async()=>null});
 for(const id of ["a","b","c"])await unrecorded.emit({type:"input_audio_buffer.committed",item_id:id});
 assert.equal(unrecorded.finished(),"supervision_error","consumo sem registro não pode seguir");
});

test("silêncio encerra e conta o que veio do trecho anterior; fala em andamento não é silêncio",async()=>{
 const resumed=segment({idleMs:30_000,lastActivity:-20_000});
 await resumed.pass(10_000);
 assert.equal(resumed.finished(),"idle");
 const speaking=segment({idleMs:10_000});
 await speaking.emit({type:"input_audio_buffer.speech_started"});
 await speaking.pass(30_000);
 assert.equal(speaking.finished(),undefined);
});

test("revogação e conferência impossível encerram",async()=>{
 const revoked=segment({allowed:async()=>false});
 await revoked.pass(20_000);
 assert.equal(revoked.finished(),"revoked");
 const unknown=segment({allowed:async()=>null});
 await unknown.pass(20_000);
 assert.equal(unknown.finished(),undefined,"uma falha isolada não derruba");
 await unknown.pass(20_000);
 assert.equal(unknown.finished(),"revoked");
});

test("sem saldo para continuar, o registro do consumo interrompe a conversa",async()=>{
 const current=segment({record:async event=>({fresh:true,stop:event.kind==="usage"?"budget":null})});
 await current.emit({type:"response.created",response:{id:"r1"}});
 await current.emit({type:"response.done",response:{id:"r1",usage,output:[]}});
 assert.equal(current.finished(),"budget");
 assert.ok(current.log.includes("hangup"));
});

test("a fala e a resposta são registradas em paralelo, na ordem, e só quando o histórico foi pedido",async()=>{
 const full=segment();
 await full.emit({type:"input_audio_buffer.committed",item_id:"i1"});
 await full.emit({type:"response.created",response:{id:"r1"}});
 await full.emit({type:"conversation.item.input_audio_transcription.completed",item_id:"i1",transcript:"Quanto tenho em aberto?",usage:{type:"duration",seconds:3}});
 await full.emit({type:"response.done",response:{id:"r1",usage,output:[{type:"message",content:[{type:"output_audio",transcript:"Dez reais."}]}]}});
 assert.deepEqual(full.events.map(e=>[e.key,e.kind]),[["turn:i1","user"],["turn:r1","assistant"],["turn:i1","user"],["stt:i1","usage"],["usage:r1","usage"],["turn:r1","assistant"]]);
 assert.equal(full.events[2].body,"Quanto tenho em aberto?");assert.equal(full.events[3].seconds,3);assert.equal(full.events.at(-1).body,"Dez reais.");
 const silent=segment({saveHistory:false});
 await silent.emit({type:"conversation.item.input_audio_transcription.completed",item_id:"i1",transcript:"segredo",usage:{type:"duration",seconds:2}});
 await silent.emit({type:"response.done",response:{id:"r1",usage,output:[{type:"message",content:[{transcript:"resposta"}]}]}});
 assert.ok(silent.events.every(e=>!e.body),"sem histórico, nenhum texto da conversa é guardado");
 assert.ok(silent.events.some(e=>e.kind==="usage"),"o consumo é contado do mesmo jeito");
});

test("ferramenta roda uma vez mesmo com dois trechos no canal, registra antes e devolve o resultado",async()=>{
 const names=[],seen=new Set();
 const tools=async(name,args)=>{names.push([name,args]);return {tool:name,label:"Consultou",output:"{\"saldo\":2}"};};
 const first=segment({tools,seen}),second=segment({tools,seen});
 const event={type:"response.done",response:{id:"r1",usage,output:[{type:"function_call",name:"consultar_estoque",arguments:"{\"termo\":\"fonte\"}",call_id:"c1"}]}};
 await first.emit(event);await second.emit(event);
 assert.deepEqual(names,[["consultar_estoque","{\"termo\":\"fonte\"}"]]);
 assert.ok(first.log.includes("compose"));
 assert.deepEqual(first.events.filter(e=>e.kind==="tool").at(-1).data,{tool:"consultar_estoque",label:"Consultou"});
 assert.deepEqual(first.sent,[{type:"conversation.item.create",item:{type:"function_call_output",call_id:"c1",output:"{\"saldo\":2}"}},{type:"response.create"}]);
 assert.deepEqual(second.sent,[]);
});

test("canal caído solta a supervisão para outro trecho; com pedido de parada, desliga",async()=>{
 const dropped=segment();
 dropped.socket.readyState=3;dropped.socket.onclose();await flush();
 assert.ok(dropped.log.includes("release"));assert.ok(!dropped.log.includes("hangup"));
 const stopped=segment({beat:()=>({action:"stop",reason:"user"})});
 stopped.socket.onclose();await flush();
 assert.equal(stopped.finished(),"user");
});

const org="00000000-0000-4000-8000-00000000000a",sessionId="00000000-0000-4000-8000-000000000777",threadId="00000000-0000-4000-8000-000000000555";
function database({reserveError=null,session={},seen=null,thread=null,turns=[],released=[],swept=[]}={}){
 const log=[];
 const row={id:sessionId,call_id:"rtc_1",status:"active",thread_id:threadId,context:{},save_history:false,started_at:new Date().toISOString(),lease_until:null,...session};
 const from=table=>{
  const entry={table,op:"select",payload:null,filters:[]};
  const result=()=>{
   if(table==="uni_voice_sessions")return session===false?null:row;
   if(table==="uni_threads")return entry.op==="insert"?{id:threadId}:thread;
   if(table==="uni_turns")return turns;
   return table==="uni_voice_events"?[]:null;
  };
  const query=new Proxy({}, {get:(_,method)=>{
   if(method==="then")return resolve=>{log.push(entry);resolve({data:result(),error:null});};
   return (...args)=>{if(["insert","update","delete","upsert"].includes(method)){entry.op=method;entry.payload=args[0];}if(method==="eq")entry.filters.push(args);return query;};
  }});
  return query;
 };
 return {log,calls:name=>log.filter(e=>e.table==="rpc:"+name),client:{from,async rpc(name,payload){log.push({table:"rpc:"+name,payload});
  if(name==="uni_voice_reserve")return reserveError?{data:null,error:{message:reserveError}}:{data:[{session_id:sessionId,reservation_id:"r",model_id:"gpt-realtime-2.1-mini",provider_id:"openai",max_seconds:3540,idle_seconds:60,transcribe_model:"gpt-transcribe"}],error:null};
  if(name==="uni_voice_claim")return {data:1,error:null};
  if(name==="uni_voice_client_seen")return {data:seen?[seen]:[],error:null};
  if(name==="uni_release_context")return {data:released,error:null};
  if(name==="uni_voice_sweep")return {data:swept,error:null};
  if(name==="uni_voice_pulse")return {data:[{action:"continue",reason:null}],error:null};
  return {data:0,error:null};}}};
}
const respond=(body,status=200)=>new Response(JSON.stringify(body),{status});
const run=(body,{service=database(),entitlement={features:{realtime_voice:true}},features={}}={})=>handleUniVoice({db:service.client,userClient:service.client,organizationId:org,userId:"user",body,
 permissions:new Set(["uni.use"]),features,entitlement,company:{name:"Empresa",timeZone:"America/Sao_Paulo"},instructions:"base",scope:{organizationId:org,userId:"user",orderId:null,technicianContext:false,permissionScope:"uni.use"},channel:"crm_web",
 findKnowledge:async()=>[],invoiceLookup:async()=>false,respond});
async function withProvider({answer=()=>new Response("v=0 answer",{status:201,headers:{location:"/v1/realtime/calls/rtc_42"}}),channel="open"},body){
 const original={fetch:globalThis.fetch,Deno:globalThis.Deno,WebSocket:globalThis.WebSocket};
 const requests=[],sockets=[];
 globalThis.Deno={env:{get:name=>name==="OPENAI_API_KEY"?"server-key":undefined}};
 globalThis.fetch=async(url,options)=>{requests.push({url:String(url),options,session:options?.body?.get?.("session")});return String(url).endsWith("/hangup")?new Response("",{status:200}):answer(requests.length);};
 globalThis.WebSocket=class{constructor(url){this.url=url;this.readyState=1;sockets.push(this);setImmediate(()=>channel==="open"?this.onopen?.():this.onerror?.());}send(){}close(){this.readyState=3;}};
 try{await body({requests,sockets,hangups:()=>requests.filter(r=>r.url.endsWith("/hangup")).map(r=>r.url)});}
 finally{
  // Encerra os trechos abertos para nenhum temporizador ficar para trás.
  for(const socket of sockets)socket.onclose?.();
  await flush();
  Object.assign(globalThis,original);if(original.Deno===undefined)delete globalThis.Deno;
 }
}
const offer={action:"uni_voice_start",sdp:"v=0\r\no=- 1 2 IN IP4 127.0.0.1"};
const transcript={features:{realtime_voice:true,voice_transcript:true}};

test("voz sem licença, sem SDP, sem saldo ou em conversa alheia não abre chamada",async()=>{
 await withProvider({},async({requests})=>{
  const blocked=database();
  assert.equal((await run(offer,{service:blocked,entitlement:{}})).status,403);
  assert.equal((await run({...offer,sdp:"<xml>"})).status,400);
  assert.equal(blocked.log.length,0);
  const refused=await run(offer,{service:database({reserveError:"Limite mensal de minutos de voz atingido"})});
  assert.equal(refused.status,429);assert.match((await refused.json()).error,/minutos de voz/);
  const other=database({thread:null});
  assert.equal((await run({...offer,thread_id:threadId},{service:other})).status,404);
  assert.equal(other.calls("uni_voice_reserve").length,0);
  assert.equal(requests.length,0);
 });
});

test("provedor recusou: nada é cobrado e a vaga é liberada",async()=>{
 await withProvider({answer:()=>new Response("{}",{status:500})},async()=>{
  const service=database();
  assert.equal((await run(offer,{service})).status,503);
  assert.ok(service.log.some(e=>e.table==="uni_agent_usage"&&e.payload?.status==="failed"));
  assert.ok(service.log.some(e=>e.table==="uni_voice_sessions"&&e.payload?.status==="ended"));
 });
});

test("sem supervisão a chamada é desligada antes de chegar ao navegador; a chave não vai na resposta",async()=>{
 await withProvider({channel:"fail"},async({hangups})=>{
  const response=await run(offer),text=await response.text();
  assert.equal(response.status,503);
  assert.ok(!text.includes("answer")&&!text.includes("server-key"));
  assert.deepEqual(hangups(),["https://api.openai.com/v1/realtime/calls/rtc_42/hangup"]);
 });
});

test("abre a chamada longa, continua a conversa escrita e só transcreve a fala quando pedido e contratado",async()=>{
 const open=async(body,options)=>{let out;await withProvider({},async({requests,sockets})=>{
  const service=database({thread:{id:threadId},turns:[{question:"Qual o saldo?",answer:"Dez reais."}]});
  const response=await run(body,{service,...options});
  out={status:response.status,data:await response.json(),session:JSON.parse(requests[0].session),service,socket:sockets[0]};
 });return out;};
 const plain=await open({...offer,thread_id:threadId,save_history:true,transcribe:true},{});
 assert.equal(plain.status,200);
 assert.equal(plain.data.thread_id,threadId);assert.equal(plain.data.max_seconds,3540);assert.equal(plain.data.heartbeat_seconds,10);
 assert.equal(plain.data.transcription,false,"sem o recurso contratado, a fala não é transcrita");
 assert.equal(plain.session.audio.input.transcription,undefined);
 assert.ok(plain.session.instructions.includes("Qual o saldo?")&&plain.session.instructions.includes("Confirmar na tela"));
 assert.deepEqual(plain.session.truncation,{type:"retention_ratio",retention_ratio:0.8,token_limits:{post_instructions:8000}});
 assert.match(plain.socket.url,/call_id=rtc_42$/);
 assert.equal(plain.service.calls("uni_voice_claim")[0].payload.p_segment_seconds,120);
 const full=await open({...offer,save_history:true,transcribe:true},{features:{voice_transcript:true},entitlement:transcript});
 assert.deepEqual(full.session.audio.input.transcription,{model:"gpt-transcribe",languages:["pt"]});
 assert.equal(full.data.transcription,true);
 assert.equal(full.service.calls("uni_voice_reserve")[0].payload.p_save,true);
 const stored=full.service.log.find(e=>e.table==="uni_voice_sessions"&&e.payload?.call_id);
 assert.equal(stored.payload.context.new_thread,true);
});

test("o provedor recusar a transcrição não impede a conversa",async()=>{
 await withProvider({answer:n=>n===1?new Response("{}",{status:400}):new Response("v=0 answer",{status:201,headers:{location:"/v1/realtime/calls/rtc_9"}})},async({requests})=>{
  const response=await run({...offer,save_history:true,transcribe:true},{features:{voice_transcript:true},entitlement:transcript});
  assert.equal(response.status,200);assert.equal((await response.json()).transcription,false);
  assert.equal(JSON.parse(requests[1].session).audio.input.transcription,undefined);
 });
});

const beat={action:"uni_voice_heartbeat",session_id:sessionId};
const alive={status:"active",reason:null,needs_supervisor:false,attach_failures:0};

test("sinal de presença mantém um trecho no canal e nunca aceita sessão alheia",async()=>{
 await withProvider({},async({sockets})=>{
  const calm=database({seen:alive});
  assert.deepEqual(await (await run(beat,{service:calm})).json(),{success:true,active:true});
  assert.equal(sockets.length,0);
  const due=database({seen:{...alive,needs_supervisor:true}});
  assert.equal((await (await run(beat,{service:due})).json()).active,true);
  assert.equal(due.calls("uni_voice_claim").length,1);assert.match(sockets[0].url,/call_id=rtc_1$/);
  assert.equal((await run(beat,{service:database({seen:null})})).status,404);
  assert.deepEqual(calm.calls("uni_voice_client_seen")[0].payload,{p_session:sessionId,p_org:org,p_user:"user"});
 });
});

test("presença de sessão revogada ou parada desliga a chamada pelo servidor",async()=>{
 await withProvider({},async({hangups})=>{
  const revoked=database({seen:alive});
  assert.deepEqual(await (await run(beat,{service:revoked,entitlement:{}})).json(),{success:true,active:false,reason:"revoked"});
  assert.equal(revoked.calls("uni_voice_finish")[0].payload.p_reason,"revoked");
  const stopped=database({seen:{...alive,reason:"company_changed"},session:{lease_until:new Date(Date.now()+10_000).toISOString()}});
  assert.equal((await (await run(beat,{service:stopped})).json()).reason,"company_changed");
  assert.equal(stopped.calls("uni_voice_finish").length,0,"o trecho vivo fecha a conta");
  assert.equal(hangups().length,2);
  const ended=database({seen:{...alive,status:"ended",reason:"limit"}});
  assert.equal((await (await run(beat,{service:ended})).json()).reason,"limit");
 });
});

test("sem conseguir supervisionar depois de três tentativas, a chamada é encerrada",async()=>{
 await withProvider({channel:"fail"},async({hangups})=>{
  const first=database({seen:{...alive,needs_supervisor:true}});
  assert.equal((await (await run(beat,{service:first})).json()).active,true);
  assert.ok(first.log.some(e=>e.payload?.attach_failures===1));assert.equal(hangups().length,0);
  const last=database({seen:{...alive,needs_supervisor:true,attach_failures:2}});
  assert.deepEqual(await (await run(beat,{service:last})).json(),{success:true,active:false,reason:"supervision_lost"});
  assert.equal(last.calls("uni_voice_finish")[0].payload.p_reason,"supervision_lost");
  assert.equal(hangups().length,1);
 });
});

test("parar só alcança a própria sessão; troca de empresa desliga as chamadas e cancela prévias no banco",async()=>{
 await withProvider({},async({hangups})=>{
  const service=database();
  assert.equal((await run({action:"uni_voice_stop",session_id:sessionId},{service,entitlement:{}})).status,200);
  const read=service.log.find(e=>e.table==="uni_voice_sessions"&&e.op==="select");
  assert.ok(read.filters.some(f=>f[0]==="organization_id"&&f[1]===org)&&read.filters.some(f=>f[0]==="user_id"&&f[1]==="user"));
  assert.ok(service.log.some(e=>e.payload?.stop_reason==="user"));
  assert.equal(service.calls("uni_voice_finish").length,1,"sem trecho vivo, a conta fecha na hora");
  assert.equal((await run({action:"uni_voice_stop",session_id:"x"})).status,400);
  const released=database({released:[{session_id:sessionId,call_id:"rtc_7"},{session_id:threadId,call_id:null}]});
  assert.deepEqual(await (await run({action:"uni_context_release"},{service:released,entitlement:{}})).json(),{success:true,ended:2});
  assert.deepEqual(released.calls("uni_release_context")[0].payload,{p_org:org,p_user:"user",p_others:false});
  assert.ok(hangups().some(url=>url.endsWith("/rtc_7/hangup")));
 });
});

test("a vigia só fecha a conta depois de confirmar o desligamento",async()=>{
 const swept=[{session_id:sessionId,organization_id:org,user_id:"user",call_id:"rtc_1",reason:"abandoned"}];
 const go=async(status,options={})=>{
  const service=database({swept,...options});
  const result=await sweepOrphanCalls({db:service.client,apiKey:"server-key",now:()=>Date.now(),fetch:async()=>new Response("",{status})});
  return {result,service};
 };
 const ok=await go(200);
 assert.deepEqual(ok.result,{ended:1,failed:0});
 assert.equal(ok.service.calls("uni_voice_finish")[0].payload.p_reason,"abandoned");
 assert.ok(ok.service.log.some(e=>e.table==="uni_audit"&&e.payload?.event==="voice_ended"));
 assert.deepEqual((await go(404)).result,{ended:1,failed:0},"chamada que já não existe conta como desligada");
 const down=await go(500);
 assert.deepEqual(down.result,{ended:0,failed:1});assert.equal(down.service.calls("uni_voice_finish").length,0);
 assert.ok(down.service.log.some(e=>e.payload?.event==="voice_hangup_failed"));
 const old=await go(500,{session:{started_at:new Date(Date.now()-70*60_000).toISOString()}});
 assert.deepEqual(old.result,{ended:1,failed:0},"passado o teto do provedor, a sessão é fechada");
});
