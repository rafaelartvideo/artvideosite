import test from "node:test";
import assert from "node:assert/strict";
import {inspectNfseValidation} from "./nfe-admin-service.mjs";
const id="11111111-2222-4333-8444-555555555555";
const prior={remote_id:id,remote_revision:1,profile_id:"p",profile_version:"2",payload:{series:"53"}};
const draft={id,state:"draft",model:"NFSE",environment:1,company_id:2541,revision:1,number:null,official_id:null,access_key:null,protocol:null};
test("retry only an identified unnumbered draft",()=>{
 assert.equal(inspectNfseValidation(draft,prior,2541).diagnostic.retryAllowed,true);
 for(const changes of [{number:1},{protocol:"test"},{state:"validated"},{environment:2},{revision:0},{id:"other"},{official_id:"test"},{access_key:"test"}])assert.equal(inspectNfseValidation({...draft,...changes},prior,2541).diagnostic.retryAllowed,false);
 assert.equal(inspectNfseValidation({id,state:"draft",revision:1},prior,2541).diagnostic.retryAllowed,false);
});
