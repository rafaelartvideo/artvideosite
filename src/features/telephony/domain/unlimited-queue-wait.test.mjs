import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path=>readFileSync(path,'utf8');

test('signed and admitted routing-capable agents report zero-wait support each poll',()=>{
 const edge=read('supabase/functions/union-pbx-agent/index.ts');
 const authenticated=edge.indexOf('if(!verified) return');
 const admitted=edge.indexOf('if(admission?.allowed!==true)');
 const poll=edge.indexOf('const unlimitedReady=');
 assert.ok(authenticated>=0&&admitted>authenticated&&poll>admitted);
 assert.match(edge,/const unlimitedReady=\(body\.protocol_version===2\|\|body\.protocol_version===3\)&&routingReady/);
 assert.match(edge,/update\(\{unlimited_queue_wait_ready:unlimitedReady,queue_periodic_ready_at:/);
 assert.match(edge,/\.eq\("id",agent\.id\)\.eq\("enabled",true\)\.eq\("last_sequence",seq\)/);
});

test('queue active lives in form header and unlimited hides numeric deadline',()=>{
 const ui=read('src/features/telephony/presentation/UnionPbxQueuesPage.tsx');
 assert.match(ui,/<header[^>]*>[\s\S]*?label="Fila ativa"[\s\S]*?<\/header>/);
 assert.equal(ui.match(/label="Fila ativa"/g).length,1);
 assert.match(ui,/form\.maxWaitSeconds!=="0"&&<FInput label="Espera máxima/);
 assert.match(ui,/next\.maxWaitSeconds\.trim\(\)===""\?NaN:Number/);
 assert.match(ui,/disabled=\{saving\|\|\(!unlimitedReady&&form\.maxWaitSeconds!=="0"\)\}/);
});
