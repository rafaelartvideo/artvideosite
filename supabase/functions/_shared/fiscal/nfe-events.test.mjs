import test from "node:test";
import assert from "node:assert/strict";
import {eventPayload,projectEventDetail,classifyEvent} from "./nfe-events.mjs";
const id="11111111-2222-4333-8444-555555555555",operation={remote_id:id};
test("event payload follows documented contract and requires explicit confirmation",()=>{
 assert.deepEqual(eventPayload(id,"cancel","Justificativa de teste",true,true),{id,kind:"cancel",event:{text:"Justificativa de teste",operation_not_completed:true}});
 assert.equal(eventPayload(id,"correct","Texto revisado para teste",true,true).event.fiscal_review_confirmed,true);
 assert.throws(()=>eventPayload(id,"cancel","curta",true,true),/TEXT_INVALID/);
 assert.throws(()=>eventPayload(id,"correct","Texto revisado para teste",false,true),/CONFIRMATION_REQUIRED/);
});
test("event readback requires scoped note, kind, sequence and official confirmation",()=>{
 const raw={id,company_id:2541,environment:2,model:"55",state:"authorized",available_events:["correct"],events:[{kind:"correct",sequence:1,state:"authorized",protocol:"328260000028979",official_code:135}]};
 const d=projectEventDetail(raw,operation,2541);
 assert.deepEqual(d.available,["correct"]);
 assert.deepEqual(classifyEvent(d,{kind:"correct",remote_sequence:1}),{state:"authorized",remote_sequence:1,protocol:"328260000028979",official_code:"135"});
 assert.equal(classifyEvent(d,{kind:"cancel",remote_sequence:1}),null);
 assert.equal(classifyEvent(projectEventDetail({...raw,events:[{...raw.events[0],protocol:null}]},operation,2541),{kind:"correct",remote_sequence:1}),null);
 assert.throws(()=>projectEventDetail({...raw,environment:1},operation,2541),/CONTEXT_UNVERIFIED/);
});
