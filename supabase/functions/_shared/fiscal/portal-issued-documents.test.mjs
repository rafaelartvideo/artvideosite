import test from "node:test";import assert from "node:assert/strict";import {portalDetail,portalMatchesStored} from "./portal-issued-documents.mjs";
const id="11111111-2222-4333-8444-555555555555", cnpj="30349123000101";
const doc={id,company_id:2541,environment:1,model:"NFSE",state:"authorized",revision:3,official_id:"2026000000057",number:"999"};
test("portal identity requires production and scoped detail, never uses RPS as official number",()=>{
 const d=portalDetail(doc,id,2541,cnpj);assert.equal(d.number,"2026000000057");assert.equal(d.fiscalKey,null);
 assert.throws(()=>portalDetail({...doc,company_id:1},id,2541,cnpj));
 assert.throws(()=>portalDetail({...doc,environment:2},id,2541,cnpj));
 assert.throws(()=>portalDetail({...doc,state:"draft"},id,2541,cnpj));
 assert.equal(portalDetail({...doc,official_id:null},id,2541,cnpj).number,null);
 assert.equal(portalMatchesStored(d,{remote_id:id,official_number:"2026000000057",remote_revision:2}),true);
 assert.equal(portalMatchesStored(d,{remote_id:id,official_number:"58",remote_revision:2}),false);
});
