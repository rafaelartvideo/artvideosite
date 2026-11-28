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
 assert.match(ui,/onSave\(pools\)/);assert.match(ui,/Independente/);assert.match(ui,/Compartilhada/);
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
