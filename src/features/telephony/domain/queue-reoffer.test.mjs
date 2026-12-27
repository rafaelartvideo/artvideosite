import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {transformWithEsbuild} from 'vite';

const root='src/features/telephony/presentation/';
test('queue deferral retains the original SIP dialog and never defers direct calls',async()=>{
 const phone=readFileSync(root+'UnionPbxToolPage.tsx','utf8');
 const hangup=phone.split('const hangup = () => {')[1].split('const toggleMute')[0];
 assert.match(phone,/request\?\.getHeader\?\.\("X-Union-Queue-Offer"\)==="1"/);
 assert.match(hangup,/offered===queueOfferRef\.current/);
 assert.match(hangup,/setting\.organizationId===activeOrganizationId&&setting\.endpoint===sipUser/);
 assert.match(hangup,/generation!==generationRef\.current\|\|sessionRef\.current!==offered/);
 assert.match(hangup,/if\(offered\.isEnded\(\)\)/);
 assert.match(hangup,/setting\.seconds\*1000/);
 assert.ok(hangup.indexOf('return;\n    }')<hangup.indexOf('session?.terminate()'));
 assert.match(phone,/clearQueueReoffer\(\);queueOfferRef\.current=null;/);
 assert.match(phone,/!isPageOpen && \(displayRegistration !== "offline" \|\| callState !== "idle"\) && !miniClosed && \(/);
 assert.doesNotMatch(phone,/!miniClosed && !queueDeferred/);
 assert.match(phone,/queueDeferred=\{queueDeferred\}/);
 const floating=readFileSync(root+'UnionPbxFloatingPhone.tsx','utf8');
 assert.match(floating,/lastDeferred\.current!==queueDeferred/);
 assert.match(floating,/const status=callState==="incoming"&&!queueDeferred/);
 assert.match(floating,/lastDeferred\.current=queueDeferred/);
 await transformWithEsbuild(floating,root+'UnionPbxFloatingPhone.tsx',{loader:'tsx'});
 assert.match(phone,/const showIdleDialer = callState === "idle" \|\| queueDeferred;/);
 assert.match(phone,/else if\(showIdleDialer&&/);
 assert.match(phone,/queueDeferred&&<p role="status" className="text-center text-xs leading-5 text-muted-foreground">Chamada adiada<\/p>/);
 assert.ok(phone.indexOf('>Chamada adiada</p>')>phone.indexOf('<Phone size={17}/> Ligar'));
 assert.match(phone,/disabled=\{!registeredAndIdle \|\| !canMakeCalls/);
 assert.doesNotMatch(phone,/Se continuar disponível, voltará a tocar automaticamente/);
 await transformWithEsbuild(phone,root+'UnionPbxToolPage.tsx',{loader:'tsx'});
});
test('extension editor persists a validated interval under the active company',async()=>{
 const editor=readFileSync(root+'UnionPbxExtensionsPage.tsx','utf8');
 assert.match(editor,/queue_reoffer_seconds: reoffer/);
 assert.match(editor,/reoffer<5 \|\| reoffer>120/);
 assert.match(editor,/\.eq\("id", editingId\)\.eq\("organization_id", activeOrganizationId\)/);
 assert.match(editor,/queue_reoffer_seconds: "10"/);
 await transformWithEsbuild(editor,root+'UnionPbxExtensionsPage.tsx',{loader:'tsx'});
});

test('explicit outbound releases only a deferred unanswered queue offer',async()=>{
 const phone=readFileSync(root+'UnionPbxToolPage.tsx','utf8');
 const body=phone.slice(phone.indexOf('  const deferredOffer ='),phone.indexOf('  const callEcho ='));
 const {code}=await transformWithEsbuild(body,'deferred-offer.ts',{loader:'ts'});
 const make=new Function('sessionRef','queueOfferRef','queueReofferTimer','answerPendingRef','finishSessionRef','callState','setNotice',code+';return {outboundAvailable,releaseDeferredOffer};');
 const exercise=({queued=true,deferred=true,direction='incoming',answering=false,progress=true,fail=false,state='incoming',empty=false}={})=>{
   let terminations=0,finished=0; const notices=[];
   const offered={direction,isInProgress:()=>progress,isEnded:()=>terminations>0,terminate:options=>{
     assert.equal(options.status_code,486);
     if(fail)throw Error('SIP failure');
     terminations++;
   }};
   const session={current:empty?null:offered};
   const fn=make(session,{current:queued?offered:null},{current:deferred?1:null},{current:answering?offered:null},{current:()=>{finished++;session.current=null;}},state,message=>notices.push(message));
   const available=fn.outboundAvailable();
   const released=fn.releaseDeferredOffer();
   return {available,released,terminations,finished,notices};
 };
 assert.deepEqual(exercise(),{available:true,released:true,terminations:1,finished:1,notices:[]});
 for(const options of [{queued:false},{deferred:false},{direction:'outgoing'},{answering:true},{progress:false,state:'active'}]){
   const result=exercise(options);assert.equal(result.available,false);assert.equal(result.released,false);assert.equal(result.terminations,0);
 }
 const failure=exercise({fail:true});assert.equal(failure.released,false);assert.equal(failure.terminations,0);assert.equal(failure.notices.length,1);
 assert.deepEqual(exercise({empty:true,state:'idle'}),{available:true,released:true,terminations:0,finished:0,notices:[]});
 assert.match(phone,/const registeredAndIdle = registration === "registered" && \(callState === "idle" \|\| queueDeferred\) && !outputPending/);
 assert.match(phone,/const originateExternal[\s\S]*?\|\| !releaseDeferredOffer\(\)\) return;/);
});
