import test from "node:test";
import assert from "node:assert/strict";
import {inspectNfseCommercialSchema} from "./nfe-admin-service.mjs";
const id="bb0886a8-07a9-47d7-b280-1f51125aa7e8";
test("read existing production NFSE commercial structure without values",async()=>{
 const calls=[];
 const provider={emission:async a=>{calls.push(a);return a.operation==="list"?{documents:[{id,model:"NFSE",environment:1}]}:{document:{id,model:"NFSE",environment:1,commercial:{customer:{name:"PRIVATE NAME"},service:{description:"PRIVATE DESC",amount:"100.00"}}}}}};
 const result=await inspectNfseCommercialSchema(provider,2541);
 assert.equal(result.status,"reference_found");
 assert.deepEqual(calls.map(x=>x.operation),["list","detail"]);
 assert.ok(calls.every(x=>x.environment===1&&x.company===2541));
 assert.equal(result.commercial.fields.customer.fields.name.type,"string");
 assert.ok(!JSON.stringify(result).includes("PRIVATE"));
 assert.ok(!JSON.stringify(result).includes(id));
});
test("ignore unrelated models and environments",async()=>{
 const provider={emission:async a=>{assert.equal(a.operation,"list");return [{id,model:"55",environment:1},{id,model:"NFSE",environment:2}]}};
 assert.equal((await inspectNfseCommercialSchema(provider,2541)).status,"no_nfse_reference");
});
