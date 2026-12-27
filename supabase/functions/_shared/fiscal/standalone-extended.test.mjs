import test from "node:test";
import assert from "node:assert/strict";
import {normalizeFiscalPayments,buildProductionNfe} from "./nfe-homologation.mjs";
import {tenantPermission} from "./tenant-workspace.mjs";
test("pagamentos fiscais somam exatamente em centavos, ou tipo 90 isolado",()=>{
 assert.deepEqual(normalizeFiscalPayments([{type:"17",amount:"5.00"},{type:"03",amount:"4.90"}],990n),[{type:"17",amount:"5.00"},{type:"03",amount:"4.90"}]);
 assert.throws(()=>normalizeFiscalPayments([{type:"17",amount:"5.00"}],990n),/FISCAL_PAYMENT_REVIEW_REQUIRED/);
 assert.deepEqual(normalizeFiscalPayments([{type:"90",amount:"0.00"}],990n),[{type:"90",amount:"0.00"}]);
 assert.throws(()=>normalizeFiscalPayments([{type:"90",amount:"0.00"},{type:"01",amount:"9.90"}],990n),/FISCAL_PAYMENT_REVIEW_REQUIRED/);
 assert.throws(()=>normalizeFiscalPayments([{type:"99",amount:"9.90"}],990n),/FISCAL_PAYMENT_REVIEW_REQUIRED/);
});
test("NF-e preserva perfis por código e pagamentos sem enviar payment junto",()=>{
 const profiles=[{id:"p1",version:1,model:"55",catalogCode:"A"},{id:"p2",version:1,model:"55",catalogCode:"B"}];
 const input={customer:{name:"Cliente de teste",tax_id:"12345678901",address:{street:"Rua Teste",number:"1",district:"Centro",city:"Aracaju",uf:"SE",municipality:"2800308",postal_code:"49000000"}},items:[{catalog_code:"A",description:"A",quantity:"1",unit_price:"5.00",discount:"0.00"},{catalog_code:"B",description:"B",quantity:"1",unit_price:"5.00",discount:"0.00"}],payments:[{type:"17",amount:"5.00"},{type:"01",amount:"5.00"}],item_profiles:{B:{id:"p2",version:1}}};
 const built=buildProductionNfe(input,profiles,"p1",1,"1");
 assert.equal(built.commercial.payment,undefined);
 assert.deepEqual(built.commercial.payments,input.payments);
 assert.equal(built.item_profiles.B.id,"p2");
 assert.throws(()=>buildProductionNfe({...input,item_profiles:{B:{id:"p2",version:2}}},profiles,"p1",1,"1"),/INVALID_PROFILE/);
 assert.throws(()=>buildProductionNfe({...input,item_profiles:{C:{id:"p2",version:1}}},profiles,"p1",1,"1"),/INVALID_PROFILE/);
});
test("eventos avulsos exigem permissão adicional",()=>{
 const permissions=new Set(["fiscal.documents.view","fiscal.drafts.manage","fiscal.homologation.issue"]);
 const allow=k=>permissions.has(k);
 assert.equal(tenantPermission("avulsa_event_send",allow),false);
 assert.equal(tenantPermission("avulsa_cancel_send",allow),false);
 permissions.add("fiscal.homologation.events");
 assert.equal(tenantPermission("avulsa_event_send",allow),true);
 assert.equal(tenantPermission("avulsa_event_download",allow),false);
 permissions.add("fiscal.documents.download");
 assert.equal(tenantPermission("avulsa_event_download",allow),true);
});
