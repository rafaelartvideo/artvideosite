import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformWithEsbuild} from 'vite';
async function load(){
 const p='src/features/telephony/application/phone-sounds.ts';
 const {code}=await transformWithEsbuild(readFileSync(p,'utf8'),p,{loader:'ts'});
 return import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
}
test('toque com pausa e teclas DTMF locais distintas',async()=>{
 const {incomingRingtoneWave,keypadWave,keypadFrequencies,insertedDialDigit}=await load();
 const v=new DataView(incomingRingtoneWave());
 assert.equal(v.getUint32(24,true),16000);assert.equal(v.getUint32(40,true),108800);
 assert.notEqual(v.getInt16(44+2*123,true),0);assert.equal(v.getInt16(44+2*32000,true),0);
 assert.deepEqual(keypadFrequencies('5'),[770,1336]);assert.deepEqual(keypadFrequencies('#'),[941,1477]);
 assert.notDeepEqual(new Uint8Array(keypadWave('1')),new Uint8Array(keypadWave('2')));
 assert.equal(keypadWave('12'),null);assert.equal(insertedDialDigit('31','301'),'0');
 assert.equal(insertedDialDigit('(79) 9','(79) 98'),'8');assert.equal(insertedDialDigit('12','1'),null);
 assert.equal(insertedDialDigit('','123'),null);
});
test('toque para imediatamente e promessa atrasada não o reativa; novo convite funciona',async()=>{
 const {createPhoneSounds}=await load();const old=globalThis.Audio;const audios=[],blocked=[];let resolve;
 globalThis.Audio=class{volume=0;currentTime=0;paused=true;sinkId='';constructor(){audios.push(this)}play(){this.paused=false;return new Promise(r=>{resolve=r})}pause(){this.paused=true}removeAttribute(){}load(){}};
 try{
  const sounds=createPhoneSounds({getOutput:()=>null,onRingBlocked:x=>blocked.push(x)});
  sounds.startIncoming();assert.ok(audios[0].volume>0);const finish=resolve;
  sounds.stopIncoming();assert.equal(audios[0].volume,0);assert.ok(audios[0].paused);
  finish();await Promise.resolve();assert.ok(audios[0].paused);
  sounds.startIncoming();resolve();await Promise.resolve();assert.ok(audios[0].volume>0);
  sounds.digit('5');assert.ok(audios[1].paused,'no keypad while ringing');
  sounds.stopIncoming();sounds.digit('5');assert.equal(audios[1].paused,false);
  sounds.dispose();assert.ok(audios.every(x=>x.paused));
 }finally{globalThis.Audio=old;}
});
test('bloqueio de autoplay permite nova tentativa pelo gesto do usuário',async()=>{
 const {createPhoneSounds}=await load();const old=globalThis.Audio;let fail=true;const blocked=[];
 globalThis.Audio=class{volume=0;currentTime=0;play(){return fail?Promise.reject(Error('blocked')):Promise.resolve()}pause(){}removeAttribute(){}load(){}};
 try{
  const sounds=createPhoneSounds({getOutput:()=>null,onRingBlocked:x=>blocked.push(x)});
  sounds.startIncoming();await new Promise(r=>setImmediate(r));assert.equal(blocked.at(-1),true);
  fail=false;sounds.prepare();await new Promise(r=>setImmediate(r));assert.equal(blocked.at(-1),false);
  sounds.dispose();
 }finally{globalThis.Audio=old;}
});
test('telefone compartilhado liga e desliga o toque no ciclo real de sessão',()=>{
 const p=readFileSync('src/features/telephony/presentation/UnionPbxToolPage.tsx','utf8');
 assert.match(p,/session.direction==="incoming".*startIncoming/);
 assert.match(p,/session.on\("accepted",.*stopIncoming/);
 assert.match(p,/const answer = \(\) => \{[\s\S]*?stopIncoming\(\)/);
 assert.match(p,/const hangup = \(\) => \{[\s\S]*?stopIncoming\(\)/);
 assert.match(p,/const clearAudio = \(\) => \{[\s\S]*?stopIncoming\(\)/);
 assert.match(p,/insertedDialDigit/);assert.match(p,/incomingSoundBlocked/);
 assert.match(p,/phoneSoundsRef.current\?\.dispose\(\)/);
});

test('uma saída pendente não toca após cancelamento e seleção seguinte respeita o dispositivo',async()=>{
 const {createPhoneSounds}=await load();const old=globalThis.Audio;const audios=[];const pending=[];let sink='headset';
 globalThis.Audio=class{volume=0;currentTime=0;paused=true;sinkId='';constructor(){audios.push(this)}play(){this.paused=false;return Promise.resolve()}pause(){this.paused=true}removeAttribute(){}load(){}setSinkId(id){return new Promise(resolve=>pending.push(()=>{this.sinkId=id;resolve()}))}};
 try{
  const sounds=createPhoneSounds({getOutput:()=>({sinkId:sink}),onRingBlocked:()=>{}});
  sounds.startIncoming();await new Promise(r=>setImmediate(r));assert.equal(pending.length,1);
  sounds.stopIncoming();sink='';sounds.startIncoming();pending.shift()();
  await new Promise(r=>setImmediate(r));assert.equal(pending.length,1);assert.equal(audios[0].paused,true);
  pending.shift()();await new Promise(r=>setImmediate(r));assert.equal(audios[0].sinkId,'');assert.equal(audios[0].paused,false);
  sounds.stopIncoming();sounds.dispose();
 }finally{globalThis.Audio=old;}
});
