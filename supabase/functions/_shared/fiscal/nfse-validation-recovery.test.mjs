import test from "node:test";
import assert from "node:assert/strict";
import {inspectNfseValidation} from "./nfe-admin-service.mjs";
const id="905e4c18-dcc4-40a4-a22f-092947aa9270";
const prior={remote_id:id,remote_revision:1,profile_id:"p",profile_version:"2",payload:{series:"53"}};
test("recognize a validated existing document, including nested envelopes",()=>{
 const doc={id,environment:1,model:"NFSE",series:"53",revision:2,state:"validated"};
 assert.equal(inspectNfseValidation({document:doc},prior,2541).patch.state,"validated");
 assert.equal(inspectNfseValidation({data:{document:doc}},prior,2541).patch.remote_revision,2);
});
test("do not accept success without identity or mismatched fiscal context",()=>{
 for(const raw of [{valid:true},{id,state:"validated",environment:2},{id,state:"validated",model:"55"},{id,state:"validated",revision:0},{id,state:"draft"},{id,state:"authorized"},{id,state:"validated",profile_version:3}])assert.equal(inspectNfseValidation(raw,prior,2541).patch.state,"validation_unknown");
});
