import test from "node:test";
import assert from "node:assert/strict";
import {buildOrderFiscalPreview,fiscalCents} from "./order-fiscal-preview.mjs";
const order={completed_at:"2026-11-29",service_price:"100.00",parts_total:"50.00",subtotal:"150.00",discount_amount:"10.00",final_total:"140.00",customer:{customer_type:"PF",full_name:"Cliente teste",document:"12345678901",addresses:[{street:"Rua",number:"1",neighborhood:"Centro",city:"Aracaju",state:"SE",zip_code:"49000000",is_default:true}]}};
test("persisted totals, commercial items and consumed parts stay separate",()=>{
 const p=buildOrderFiscalPreview(order,[{id:"s",item_type:"service",title_snapshot:"Reparo",subtotal:"100"},{id:"p",item_type:"product",title_snapshot:"Peça",subtotal:"50"}],[{id:"used"}]);
 assert.equal(p.final,14000);
 assert.equal(p.products,5000);
 assert.equal(p.consumedCount,1);
 assert.equal(p.sums.product,5000);
 assert.ok(p.issues.some(i=>i.includes("desconto global")));
});
test("unknown prices and conflicting totals are never silently zero",()=>{
 assert.equal(fiscalCents(null),null);
 assert.equal(fiscalCents("1.001"),null);
 assert.equal(fiscalCents("0.01"),1);
 const p=buildOrderFiscalPreview({...order,final_total:"999"},[{id:"s",item_type:"service",subtotal:null}],[]);
 assert.ok(p.issues.some(i=>i.includes("não fecham")));
 assert.ok(p.issues.some(i=>i.includes("sem preço")));
});
test("multiple unselected addresses and special orders require review",()=>{
 const p=buildOrderFiscalPreview({...order,return_root_id:"root",customer:{...order.customer,addresses:[{city:"A"},{city:"B"}]}},[],[]);
 assert.equal(p.customer.address,null);
 assert.ok(p.issues.some(i=>i.includes("Atendimento especial")));
 assert.ok(p.issues.some(i=>i.includes("endereço fiscal")));
});
