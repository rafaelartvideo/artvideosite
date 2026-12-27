import test from "node:test";
import assert from "node:assert/strict";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
import {inspectNfseCommercialSchema} from "./nfe-admin-service.mjs";
test("production draft transport only allows NFSE create and validate",async()=>{
 const calls=[];const provider=createFiscontroleProvider({token:"test-only",allowNfseProductionDrafts:true,fetchImpl:async(url,req)=>{calls.push(JSON.parse(req.body));return {ok:true,status:200,json:async()=>({ok:true,data:{}})}}});
 await provider.emission({operation:"create",company:2541,environment:1,payload:{model:"NFSE"}});
 await provider.emission({operation:"validate",company:2541,environment:1,payload:{id:"11111111-2222-4333-8444-555555555555",profile_id:"p",profile_version:2}});
 for(const operation of ["issue","process_pending","save","event","prepare_nfse"])assert.throws(()=>provider.emission({operation,company:2541,environment:1,payload:{model:"NFSE"}}),/Escritas fiscais bloqueadas/);
 assert.throws(()=>provider.emission({operation:"create",company:2541,environment:1,payload:{model:"55"}}),/Escritas fiscais bloqueadas/);
 assert.equal(calls.length,2);
});
test("reference types include date and municipality formats without private values",async()=>{
 const p={emission:async()=>[{id:"11111111-2222-4333-8444-555555555555",model:"NFSE",commercial:{competence:"2026-11-30",service_location:"2800308",customer:{address:{municipality:"2800308"}}}}]};
 const r=await inspectNfseCommercialSchema(p,2541);
 assert.deepEqual(r.formats,{competence:"date",serviceLocation:"ibge",customerMunicipality:"ibge"});
 assert.ok(!JSON.stringify(r).includes("2800308"));
});
