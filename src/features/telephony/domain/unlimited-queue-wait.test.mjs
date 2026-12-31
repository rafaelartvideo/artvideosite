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
 assert.match(ui,/form\.maxWaitSeconds!=="0"&&<div[^>]*><FInput label="Espera máxima/);
 assert.match(ui,/next\.maxWaitSeconds\.trim\(\)===""\?NaN:Number/);
 assert.match(ui,/disabled=\{saving\|\|\(!unlimitedReady&&form\.maxWaitSeconds!=="0"\)\}/);
});

test('queue deletion is scoped, authorized, synchronized and rejects dependencies',()=>{
 const sql=read('supabase/migrations/20261229192402_pbx_delete_queue.sql');
 assert.match(sql,/auth.uid\(\).*IS NULL OR NOT private.pbx_has_permission/);
 assert.match(sql,/id=p_queue_id AND organization_id=p_organization_id FOR UPDATE/);
 assert.match(sql,/q.enabled OR q.provisioning_status <> 'applied'/);
 for(const table of ['pbx_call_flows','pbx_queue_reception','pbx_inbound_route_plans','pbx_universal_configs'])assert.ok(sql.includes(table));
 assert.match(sql,/REVOKE ALL ON FUNCTION public.pbx_delete_queue\(uuid,uuid\) FROM PUBLIC, anon/);
 const ui=read('src/features/telephony/presentation/UnionPbxQueuesPage.tsx');
 assert.match(ui,/supabase.rpc\("pbx_delete_queue"/);
 assert.match(ui,/aria-label="Excluir fila"/);
});

test('internal flow save is independent of SIP status and audio is visible on the same page',()=>{
 const ui=read('src/features/telephony/presentation/UnionPbxFlowsPage.tsx');
 assert.match(ui,/externalRouteBlocked=\(needsRouting\|\|Boolean\(entryNumber\)\)&&/);
 assert.match(ui,/disabled=\{!writable\|\|lockedLink\|\|externalRouteBlocked\} onClick=\{save\}/);
 assert.match(ui,/if\(numbers.length\)\{[\s\S]*?telephony\?\.hot_inbound_ready/);
 assert.doesNotMatch(ui,/AdminSubsectionTabs|tab==='audio'/);
 assert.match(ui,/<PbxSection title="Fluxos"[\s\S]*<PbxSection title="Áudios"/);
});
