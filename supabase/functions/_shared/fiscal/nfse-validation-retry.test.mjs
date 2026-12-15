import test from "node:test";
import assert from "node:assert/strict";
import {inspectNfseValidation,canRetryRejectedNfse,reconcileStandaloneNfseTexts} from "./nfe-admin-service.mjs";
const id="11111111-2222-4333-8444-555555555555";
const prior={remote_id:id,remote_revision:1,profile_id:"p",profile_version:"2",payload:{series:"53"}};
const draft={id,state:"draft",model:"NFSE",environment:1,company_id:2541,revision:1,number:null,official_id:null,access_key:null,protocol:null};
test("retry only an identified unnumbered draft",()=>{
 assert.equal(inspectNfseValidation(draft,prior,2541).diagnostic.retryAllowed,true);
 for(const changes of [{number:1},{protocol:"test"},{state:"validated"},{environment:2},{revision:0},{id:"other"},{official_id:"test"},{access_key:"test"}])assert.equal(inspectNfseValidation({...draft,...changes},prior,2541).diagnostic.retryAllowed,false);
 assert.equal(inspectNfseValidation({id,state:"draft",revision:1},prior,2541).diagnostic.retryAllowed,false);
});

test("rejected NFS-e can be revalidated only with matching unsent remote snapshot",()=>{
 const commercial={items:[{description:"Assistência técnica",quantity:"1",unit_price:"700.00",discount:"0.00"}]};
 const row={...prior,state:"validation_rejected",issue_key:"22222222-3333-4444-8555-666666666666",payload:{model:"NFSE",series:"53",commercial}};
 const remote={...draft,series:"53",profile_id:"p",profile_version:"2",commercial,events:[]};
 assert.equal(canRetryRejectedNfse(remote,row,2541),true);
 for(const local of [{issue_requested_at:"2026-12-13"},{official_number:"1"},{access_key:"key"},{protocol:"p"},{rps_number:"3"},{cancel_state:"queued"},{pending_save_payload:{}},{state:"issue_uncertain"}])assert.equal(canRetryRejectedNfse(remote,{...row,...local},2541),false);
 for(const change of [{revision:2},{state:"validated"},{events:[{}]},{number:1},{environment:2},{company_id:999},{series:"99"},{profile_version:"3"},{commercial:{items:[]}}])assert.equal(canRetryRejectedNfse({...remote,...change},row,2541),false);
});

test("standalone consultation reconciles only matching unnumbered document and text edits",()=>{
 const commercial={customer:{tax_id:"12345678901"},items:[{description:"Serviço original",quantity:"1",unit_price:"700.00",discount:"0.00"}],service_location:"2800308"};
 const row={...prior,standalone_id:"33333333-4444-4555-8666-777777777777",state:"validation_rejected",payload:{model:"NFSE",series:"53",commercial}};
 const updated={...commercial,items:[{...commercial.items[0],description:"Serviço corrigido"}],additional_information:"Pedido 123"};
 const remote={...draft,state:"validated",series:"53",revision:2,profile_id:"p",profile_version:"2",commercial:updated,events:[]};
 assert.deepEqual(reconcileStandaloneNfseTexts(remote,row,2541),{state:"validated",remote_revision:2,payload:{...row.payload,commercial:updated},error_code:null});
 assert.equal(reconcileStandaloneNfseTexts({...remote,state:"draft"},row,2541).state,"draft");
 for(const change of [{id:"another"},{company_id:999},{environment:2},{series:"54"},{profile_version:"3"},{number:1},{events:[{}]},{state:"authorized"},{revision:1},{commercial:{...updated,customer:{tax_id:"00000000000"}}},{commercial:{...updated,items:[{...updated.items[0],unit_price:"701.00"}]}}])assert.equal(reconcileStandaloneNfseTexts({...remote,...change},row,2541),null);
 for(const change of [{standalone_id:null},{issue_requested_at:"2026-12-15"},{rps_number:"3"},{pending_save_payload:{}},{state:"issue_uncertain"}])assert.equal(reconcileStandaloneNfseTexts(remote,{...row,...change},2541),null);
});
