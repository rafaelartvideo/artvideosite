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
 assert.match(phone,/!miniClosed && !queueDeferred/);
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
