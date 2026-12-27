import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
const base='src/features/telephony/';
test('capacity modal has a batch save and an agent gate',async()=>{
 const ui=readFileSync(base+'presentation/PbxCapacityEditor.tsx','utf8');
 const parent=readFileSync(base+'presentation/UnionPbxUniversalTelephony.tsx','utf8');
 const api=readFileSync(base+'application/universal-telephony.ts','utf8');
 assert.match(ui,/document\.routing_enabled&&!hotReady/);
 assert.match(ui,/onSave\(pools\)/);assert.match(ui,/Saídas simultâneas/);assert.doesNotMatch(ui,/Tipo de capacidade|Confirmação|Limite total/);
 assert.match(parent,/if\(hotCapacity\)await saveOperationalCapacity/);
 assert.match(api,/pbx_save_operational_capacity/);
 for(const [name,source] of [['editor',ui],['parent',parent]])assert.ok((await transformWithEsbuild(source,name+'.tsx',{loader:'tsx',jsx:'automatic'})).code);
});
test('status uses reduced-motion safe animation and never presents a stale observation as current',async()=>{
 const source=readFileSync(base+'presentation/PbxTrunkStatus.tsx','utf8');
 assert.match(source,/motion-safe:animate-ping/);assert.match(source,/now-stamp<=120000/);
 assert.match(source,/aria-valuetext/);
 assert.ok((await transformWithEsbuild(source,'status.tsx',{loader:'tsx',jsx:'automatic'})).code);
});

test('simple outbound limits derive every applicable ceiling and preserve existing inbound limits',async()=>{
 const source=readFileSync(base+'domain/simple-outbound-capacity.ts','utf8');
 const compiled=await transformWithEsbuild(source,'capacity.ts',{loader:'ts'});
 const m=await import('data:text/javascript;base64,'+Buffer.from(compiled.code).toString('base64'));
 const pool=(id,scope,scope_id,shared_limit)=>({id,scope,scope_id,mode:'shared',shared_limit,inbound_limit:null,outbound_limit:null,confidence:'contract'});
 const doc={connections:[{id:'a',enabled:true,outbound_enabled:true,provider_id:'p',contract_id:'c'},{id:'b',enabled:true,outbound_enabled:true,provider_id:'p',contract_id:'c'},{id:'off',enabled:false,outbound_enabled:true}],trunks:[{id:'ta',enabled:true,connection_ids:['a']},{id:'tb',enabled:true,connection_ids:['b']}],groups:[{id:'g',enabled:true,members:[{connection_id:'a'},{connection_id:'b'}]}],capacity_pools:[pool('o','organization','org',2),pool('p','provider','p',2),pool('c','contract','c',2),pool('a','connection','a',2),pool('b','connection','b',1),pool('ta','trunk','ta',2),pool('tb','trunk','tb',1),pool('g','group','g',2),pool('off','connection','off',1)]};
 const result=m.deriveOutboundCapacity(doc,{a:'2',b:'2'});
 assert.deepEqual(result.map(p=>p.id),doc.capacity_pools.map(p=>p.id));
 assert.deepEqual(result.slice(0,8).map(p=>p.outbound_limit),[4,4,4,2,2,2,2,4]);
 assert.deepEqual(result.slice(0,8).map(p=>p.inbound_limit),[2,2,2,2,1,2,1,null]);
 assert.ok(result.slice(0,8).every(p=>p.mode==='independent'&&p.shared_limit===null&&p.confidence==='contract'));
 assert.deepEqual(result[8],doc.capacity_pools[8]);
 assert.equal(m.currentOutboundLimit(doc,'b'),1);
 const optional=m.deriveOutboundCapacity(doc,{a:'2',b:'2'},true);
 assert.ok(optional.slice(0,8).every(p=>p.inbound_limit===null));
 assert.deepEqual(optional.slice(0,8).map(p=>p.outbound_limit),[4,4,4,2,2,2,2,4]);
 assert.throws(()=>m.deriveOutboundCapacity(doc,{a:'0',b:'2'}));
 assert.throws(()=>m.deriveOutboundCapacity(doc,{a:'10000',b:'10000'}));
 assert.throws(()=>m.deriveOutboundCapacity({...doc,capacity_pools:doc.capacity_pools.filter(p=>p.id!=='g')},{a:'2',b:'2'}));
});
