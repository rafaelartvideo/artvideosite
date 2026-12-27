import test from "node:test";import assert from "node:assert/strict";
import {partitionNfseBatch} from "./nfse-batch.mjs";
const items=[{description:"A",quantity:"1",unit_price:"300.00",discount:"0.01"},{description:"B",quantity:"2",unit_price:"200.00",discount:"10.00"},{description:"C",quantity:"1",unit_price:"50.00",discount:"0.00"}];
const commercial={items,customer:{name:"A"},additional_information:"PO 1",competence:"2026-12-13"};
const groups=[{draftId:"11111111-2222-4333-8444-555555555555",profileId:"a",profileVersion:1,itemIndexes:[0,2]},{draftId:"22222222-2222-4333-8444-555555555555",profileId:"b",profileVersion:2,itemIndexes:[1]}];
test("different profiles produce independent drafts with exact cents, recipient and notes",()=>{
 const d=partitionNfseBatch(commercial,groups);
 assert.deepEqual(d.map(x=>x.total),[34999,39000]);
 assert.equal(d.reduce((s,x)=>s+x.total,0),73999);
 assert.deepEqual(d[0].commercial.items,[items[0],items[2]]);
 assert.ok(d.every(x=>x.commercial.additional_information==="PO 1"&&x.commercial.customer.name==="A"));
});
test("partition rejects missing lines, duplicates, invalid indices and duplicate identities",()=>{
 for(const g of [
  [{...groups[0],itemIndexes:[0]},groups[1]],
  [groups[0],{...groups[1],itemIndexes:[1,2]}],
  [groups[0],{...groups[1],itemIndexes:[3]}],
  [groups[0],{...groups[1],draftId:groups[0].draftId}],
  [groups[0],{...groups[1],profileId:"a",profileVersion:"1"}],
 ])assert.throws(()=>partitionNfseBatch(commercial,g));
});
