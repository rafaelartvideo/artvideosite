import test from "node:test";
import assert from "node:assert/strict";
import {projectNfseReview} from "./nfe-admin-service.mjs";
import {guidedRaw} from "./preparation-forms.fixtures.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
test("production review respects fiscal administrator authorization and isolates environments",()=>{
 const raw=guidedRaw({environment:1,expected_version:3,fields:{series:"53",next_number:"10",service_code:"140201"}});
 assert.equal(projectNfseReview(raw),null);
 const review=projectNfseReview(raw,1);
 assert.equal(review.canPrepare,true);
 assert.equal(projectNfseReview({...raw,fiscal_admin:false},1).canPrepare,false);
 assert.equal(review.expectedVersion,3);
 assert.equal(projectNfseReview({...raw,environment:2},1),null);
 assert.equal(projectNfseReview({...raw,environment:2}).canPrepare,true);
});
test("production provider writes remain blocked",()=>{
 const provider=createFiscontroleProvider({token:"test-only",fetchImpl:()=>{throw Error("must not be called")},allowHomologationWrites:true});
 for(const operation of ["create","validate","issue","process_pending","prepare_nfse"])assert.throws(()=>provider.emission({operation,company:2541,environment:1,payload:{model:"NFSE"}}),/Escritas fiscais bloqueadas/);
});
