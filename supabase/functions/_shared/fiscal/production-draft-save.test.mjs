import test from "node:test";import assert from "node:assert/strict";
import {inspectEditableDraft,draftSaveAllowed,reviseProductionDraft,checkProductionDraftSave,buildNfseDescriptionRepair} from "./fiscal-api-contract.mjs";
import {createFiscontroleProvider} from "./fiscontrole-provider.mjs";
const id="11111111-2222-4333-8444-555555555555",payload={model:"55",series:"889",commercial:{items:[{quantity:"1",unit_price:"10.00"}],payment:{type:"01",amount:"10.00"},customer:{name:"A"}}};
const row={remote_id:id,remote_revision:1,state:"draft",profile_id:"p",profile_version:1,payload};
const edited={...payload,commercial:{...payload.commercial,customer:{name:"B"}}};
const detail=(p,revision=1)=>({id,company_id:2541,environment:1,model:"55",series:"889",state:"draft",revision,commercial:p.commercial,events:[],number:null,official_id:null,access_key:null,protocol:null});
test("draft save never edits reserved or fiscally changed notes",()=>{assert.equal(draftSaveAllowed(row,edited,"p",1),true);for(const patch of [{state:"validated"},{issue_requested_at:"date"},{official_number:"1"}])assert.equal(draftSaveAllowed({...row,...patch},edited,"p",1),false);assert.equal(draftSaveAllowed(row,{...edited,commercial:{...edited.commercial,items:[]}},"p",1),false);assert.equal(inspectEditableDraft({...detail(payload),number:1},row,2541),null);});
test("save claims before writing, uses revision, never transmits",async()=>{const calls=[];const provider={emission:async a=>{calls.push(a.operation);if(a.operation==="save"){assert.equal(a.payload.revision,1);return {}}return calls.includes("save")?detail(edited,2):detail(payload)}};const transition=async(r,p)=>{calls.push("claim:"+p.state);return {...r,...p}};const result=await reviseProductionDraft({provider,company:2541,row,payload:edited,profileId:"p",profileVersion:1,body:{action:"goods_draft_save",confirm:true,requestKey:"f",expectedVersion:1},fingerprint:"f",transition,current:async()=>row});assert.deepEqual(calls,["detail","claim:editing","save","detail","claim:draft"]);assert.equal(result.remote_revision,2);assert.equal(result.pending_save_payload,null);});
test("ambiguous save stays blocked; check only reconciles a newer matching draft",async()=>{const calls=[];const provider={emission:async a=>{calls.push(a.operation);if(a.operation==="save")throw Error("timeout");return detail(payload)}};const transition=async(r,p)=>({...r,...p});const result=await reviseProductionDraft({provider,company:2541,row,payload:edited,profileId:"p",profileVersion:1,body:{action:"goods_draft_save",confirm:true,requestKey:"f",expectedVersion:1},fingerprint:"f",transition,current:async()=>row});assert.equal(result.state,"edit_uncertain");assert.equal(calls.filter(x=>x==="save").length,1);const checked=await checkProductionDraftSave({provider:{emission:async()=>detail(edited,2)},company:2541,row:result,transition,current:async()=>result});assert.equal(checked.state,"draft");});
test("production save requires dedicated adapter permission",async()=>{const args={operation:"save",company:2541,environment:1,payload:{id,revision:1,commercial:edited.commercial}};let calls=0;const fetchImpl=async()=>{calls++;return {ok:true,status:200,json:async()=>({ok:true,data:{}})}};assert.throws(()=>createFiscontroleProvider({token:"x",fetchImpl}).emission(args));await createFiscontroleProvider({token:"x",fetchImpl,allowProductionDraftSave:true}).emission(args);assert.equal(calls,1);});

import {consolidateNfseItems} from "./nfse-consolidation.mjs";
test("NFSE consolidation retains gross, discounts and item descriptions exactly",()=>{
 const items=[{description:"Desinstalação",quantity:"1",unit_price:"300.00",discount:"0.00"},{description:"Instalação",quantity:"2",unit_price:"200.00",discount:"10.01"}];
 const [item]=consolidateNfseItems(items);assert.equal(item.unit_price,"700.00");assert.equal(item.discount,"10.01");assert.equal(item.quantity,"1");assert.match(item.description,/Desinstalação/);assert.match(item.description,/Instalação/);
 assert.throws(()=>consolidateNfseItems([...items,{...items[0],tax_code:"other"}]));
 assert.throws(()=>consolidateNfseItems([{...items[0],description:"a".repeat(500)},items[1]]));
});
test("only exact consolidation may repair an unissued rejected NFSE draft",()=>{
 const original={...row,state:"validation_rejected",payload:{model:"NFSE",series:"53",commercial:{customer:{name:"A"},items:[{description:"Desinstalação",quantity:"1",unit_price:"300.00",discount:"0.00"},{description:"Instalação",quantity:"1",unit_price:"400.00",discount:"0.00"}]}}};
 const next={...original.payload,commercial:{...original.payload.commercial,items:consolidateNfseItems(original.payload.commercial.items)}};
 assert.equal(draftSaveAllowed(original,next,"p",1,true),true);
 assert.equal(draftSaveAllowed(original,next,"p",1),false);
 assert.equal(draftSaveAllowed({...original,issue_requested_at:"date"},next,"p",1,true),false);
 assert.equal(draftSaveAllowed(original,{...next,commercial:{...next.commercial,customer:{name:"B"}}},"p",1,true),false);
});

test("repair may use an unissued remote draft after consultation, without changing any fiscal identity",()=>{
 const original={...row,payload:{model:"NFSE",series:"53",commercial:{competence:"2026-12",service_location:"2800308",service_selection:{national_code:"140201"},items:[{description:"A",quantity:"1",unit_price:"300.00",discount:"0.00"},{description:"B",quantity:"1",unit_price:"400.00",discount:"0.00"}]}}};
 const next={...original.payload,commercial:{...original.payload.commercial,items:consolidateNfseItems(original.payload.commercial.items)}};
 assert.equal(draftSaveAllowed(original,next,"p",1,true),true);
 assert.equal(draftSaveAllowed(original,{...next,commercial:{...next.commercial,competence:"2026-11"}},"p",1,true),false);
 assert.equal(draftSaveAllowed({...original,state:"authorized"},next,"p",1,true),false);
});

test("rejected NFS-e can correct only description and complementary text",()=>{
 const original={...row,state:"validation_rejected",payload:{model:"NFSE",series:"53",commercial:{customer:{name:"A"},competence:"2026-12",service_location:"2800308",service_selection:{national_code:"140201"},additional_information:"Referência",items:[{description:"1 x A (R$ 300,00); 1 x B (R$ 400,00)",quantity:"1",unit_price:"700.00",discount:"0.00"}]}}};
 const repaired=buildNfseDescriptionRepair(original,{description:"A; B",additional_information:"Referência"});
 assert.equal(repaired.commercial.items[0].unit_price,"700.00");
 assert.equal(draftSaveAllowed(original,repaired,"p",1,false,true),true);
 assert.equal(draftSaveAllowed(original,repaired,"p",1),false);
 for(const patch of [{issue_requested_at:"date"},{official_number:"1"},{rps_number:"1"},{state:"authorized"},{pending_save_payload:{}}])assert.equal(draftSaveAllowed({...original,...patch},repaired,"p",1,false,true),false);
 for(const change of [{customer:{name:"B"}},{competence:"2026-11"},{items:[{...repaired.commercial.items[0],unit_price:"701.00"}]},{service_selection:{national_code:"999999"}}])assert.equal(draftSaveAllowed(original,{...repaired,commercial:{...repaired.commercial,...change}},"p",1,false,true),false);
 assert.throws(()=>buildNfseDescriptionRepair(original,{description:"<b>texto</b>",additional_information:""}));
 assert.throws(()=>buildNfseDescriptionRepair(original,{description:"a".repeat(501),additional_information:""}));
});
