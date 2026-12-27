import test from "node:test";import assert from "node:assert/strict";import {projectNfseIssueDetail,matchedNfseCancellationSequence} from "./nfe-admin-service.mjs";
const row={remote_id:"11111111-2222-4333-8444-555555555555",remote_revision:1,profile_id:"p",profile_version:"2",payload:{series:"53",commercial:{items:[]}}};
const d={id:row.remote_id,company_id:2541,environment:1,model:"NFSE",series:"53",profile_id:"p",profile_version:2,revision:2,state:"validated",commercial:{items:[]},number:null,official_id:null,access_key:null,protocol:null};
test("require exact unnumbered validated document and unchanged commercial values",()=>{assert.equal(projectNfseIssueDetail(d,row,2541).canIssue,true);assert.equal(projectNfseIssueDetail({...d,commercial:{items:[1]}},row,2541).canIssue,false);assert.equal(projectNfseIssueDetail({...d,number:"123"},row,2541).canIssue,false);assert.equal(projectNfseIssueDetail({...d,environment:2},row,2541),null);});
test("authorization requires number and protocol",()=>{assert.equal(projectNfseIssueDetail({...d,state:"authorized"},row,2541),null);assert.equal(projectNfseIssueDetail({...d,state:"authorized",number:"60",official_id:"123",protocol:"ABC123"},row,2541).state,"authorized");});

test("RPS number is not the official number",()=>{const v=projectNfseIssueDetail({...d,state:"authorized",number:60,official_id:"2026000000057",protocol:"ABC123"},row,2541);assert.equal(v.number,"2026000000057");assert.equal(projectNfseIssueDetail({...d,state:"authorized",number:60,protocol:"ABC123"},row,2541),null);});

test("national NFSe authorized without protocol, using issuer-bound access key",()=>{const prefix="28003081212345678000199"+"2026000000057"+"2612"+"122339046";const rem=[...prefix].reverse().reduce((s,d,i)=>s+Number(d)*(2+i%8),0)%11;const key=prefix+String(rem<2?0:11-rem);const record={...row,cnpj:"12345678000199"};const doc={...d,state:"authorized",number:60,official_id:"NFS"+key,access_key:key,protocol:null};const v=projectNfseIssueDetail(doc,record,2541);assert.equal(v.state,"authorized");assert.equal(v.number,"2026000000057");assert.equal(v.rpsNumber,"60");assert.equal(v.protocol,null);assert.equal(v.accessKey,key);assert.equal(projectNfseIssueDetail(doc,{...record,cnpj:"12345678000100"},2541),null);assert.equal(projectNfseIssueDetail({...doc,access_key:key.slice(0,-1)+(key.endsWith("0")?"1":"0")},record,2541),null);});

test("cancelled NFS-e requires the stored official identity",()=>{
 const existing={...row,official_number:"123",protocol:"ABC123"};
 const doc={...d,state:"cancelled",number:"60",official_id:"123",protocol:"ABC123"};
 assert.equal(projectNfseIssueDetail(doc,existing,2541).state,"cancelled");
 assert.equal(projectNfseIssueDetail({...doc,official_id:"124"},existing,2541),null);
 assert.equal(projectNfseIssueDetail({...doc,protocol:"OTHER"},existing,2541),null);
});
test("recover cancellation XML sequence only from a uniquely matched official event",()=>{
 const pending={cancel_state:"uncertain",cancel_key:row.remote_id};
 const event={kind:"cancel",sequence:2,state:"authorized",idempotency_key:row.remote_id};
 assert.equal(matchedNfseCancellationSequence([event],pending),2);
 assert.equal(matchedNfseCancellationSequence([event],{...pending,cancel_sequence:2}),2);
 assert.equal(matchedNfseCancellationSequence([event,event],pending),null);
 assert.equal(matchedNfseCancellationSequence([{...event,state:"queued"}],pending),null);
 assert.equal(matchedNfseCancellationSequence([{...event,idempotency_key:"other"}],pending),null);
 assert.equal(matchedNfseCancellationSequence([event],{cancel_key:row.remote_id}),null);
});
