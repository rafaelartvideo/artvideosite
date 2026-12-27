import test from "node:test";import assert from "node:assert/strict";import {allocateFiscalDiscount,planOrderDocuments,planFiscalPayments,planPdvDocuments,assessOrderFiscalOperation} from "./source-fiscal-plan.mjs";import {tenantPermission,selectServiceLink,orderDraftSummary,planLinkedNfseGroups,buildNfseServiceItems} from "./tenant-workspace.mjs";
test("mixed OS preserves exact cents and cannot transmit",()=>{const o={completed_at:"2026-12-01",service_type:{charge_customer:true},service_price:"100.00",parts_total:"50.00",subtotal:"150.00",discount_amount:"10.01",final_total:"139.99"};const p=planOrderDocuments(o);assert.deepEqual(p.documents,[{model:"55",gross:5000,discount:334,net:4666},{model:"NFSE",gross:10000,discount:667,net:9333}]);assert.equal(p.transmissionEnabled,false);assert.throws(()=>planOrderDocuments({...o,final_total:"140.00"}));assert.deepEqual(allocateFiscalDiscount([1,1,1],1),[1,0,0]);});
test("payment classification preserves source and never guesses PIX or card codes",()=>{const p=planFiscalPayments([{method_type:"pix",amount:"20.00"},{method_type:"credit_card",amount:"30.00"}],5000);assert.equal(p.requiresReview,true);assert.equal(p.providerFormatVerified,false);assert.deepEqual(p.payments.map(x=>x.providerCode),[null,null]);assert.throws(()=>planFiscalPayments([{method_type:"cash",amount:"49.99"}],5000));assert.equal(planFiscalPayments([{method_type:"cash",amount:"50"}],5000).providerFormatVerified,true);});
test("PDV only plans completed sale and model 65 profiles",()=>{const sale={status:"completed",sold_at:"2026-12-01",subtotal:"50",discount_amount:"5",surcharge_amount:"0",total_amount:"45",change_amount:"0"};const items=[{inventory_item_id:"p",line_subtotal:"50",discount_amount:"5",line_total:"45"}],payments=[{method_type_snapshot:"cash",amount:"45"}],links=[{model:"65",target_id:"p",profile_id:"profile",profile_version:1,catalog_code:"item"}];assert.equal(planPdvDocuments(sale,items,payments,links).profileReady,true);assert.equal(planPdvDocuments(sale,items,payments,[{...links[0],model:"55"}]).profileReady,false);assert.equal(planPdvDocuments(sale,items,payments,links).transmissionEnabled,false);assert.throws(()=>planPdvDocuments({...sale,status:"cancelled"},items,payments,links));});
test("preflight and fiscal files respect explicit permissions",()=>{const p=new Set(["fiscal.documents.view","fiscal.drafts.manage","pdv.view"]);assert.equal(tenantPermission("fiscal_pdv_plan",k=>p.has(k)),true);assert.equal(tenantPermission("fiscal_order_plan",k=>p.has(k)),false);assert.equal(tenantPermission("nfse_cancel_download",k=>p.has(k)),false);});

test("multi-service emission requires explicitly linked, identical current profiles",()=>{const id="11111111-2222-4333-8444-555555555555",other="22222222-3333-4444-8555-666666666666";const items=[{item_type:"service",general_service_id:id},{item_type:"service",general_service_id:other}];const links=[id,other].map(target_id=>({model:"NFSE",target_id,profile_id:"p",profile_version:2}));assert.deepEqual(selectServiceLink(items,links),{id:"p",version:2});assert.throws(()=>selectServiceLink(items,links.slice(0,1)),/PROFILE_LINK_REQUIRED/);assert.throws(()=>selectServiceLink(items,[links[0],{...links[1],profile_version:3}]),/PROFILE_CONFLICT/);assert.throws(()=>selectServiceLink([{item_type:"custom_service"}],links),/PROFILE_LINK_REQUIRED/);});

test("operation review distinguishes services, goods, mixed repair and special closures",()=>{
 const order={completed_at:"2026-12-01",service_type:{charge_customer:true},service_price:"100",parts_total:"50",subtotal:"150",discount_amount:"10",final_total:"140"};
 assert.equal(assessOrderFiscalOperation(order).code,"mixed_repair");
 assert.equal(assessOrderFiscalOperation({...order,parts_total:"0"}).code,"service");
 assert.equal(assessOrderFiscalOperation({...order,service_price:"0"}).code,"goods");
 for(const [patch,code] of [
  [{completed_at:null},"incomplete"],
  [{closure_outcome:"disposal_confirmed"},"disposal"],
  [{service_type:{charge_customer:true,is_disposal:true}},"disposal"],
  [{closure_outcome:"returned_unrepaired"},"unrepaired_return"],
  [{closure_outcome:"rejected_quote_return"},"unrepaired_return"],
  [{return_root_id:"previous"},"return_or_warranty"],
  [{service_type:{charge_customer:false}},"special_billing"],
  [{service_type:null},"special_billing"]
 ]){
  const special={...order,...patch};
  assert.deepEqual(assessOrderFiscalOperation(special),{code,eligible:false,requiresReview:true});
  assert.throws(()=>planOrderDocuments(special),/FISCAL_ORDER_REVIEW_REQUIRED/);
  assert.throws(()=>orderDraftSummary(special,"55"),/FISCAL_ORDER_REVIEW_REQUIRED/);
 }
 assert.equal(assessOrderFiscalOperation({...order,parts_total:null}).code,"commercial_values");
 assert.equal(assessOrderFiscalOperation({...order,parts_total:"0",service_price:"0"}).code,"no_charge");
 assert.throws(()=>orderDraftSummary({...order,parts_total:null},"55"),/FISCAL_ORDER_TOTALS_UNVERIFIED/);
 const plan=planOrderDocuments(order);
 assert.equal(plan.documents.reduce((n,d)=>n+d.net,0),14000);
 assert.equal(plan.transmissionEnabled,false);
});

test("OS service plan separates linked profiles and preserves allocated discounts",()=>{
 const a="11111111-2222-4333-8444-555555555555",b="22222222-3333-4444-8555-666666666666";
 const services=[{id:"a",item_type:"service",general_service_id:a,title_snapshot:"Instalação",quantity:1,unit_price:"400.00",subtotal:"400.00"},{id:"b",item_type:"service",general_service_id:b,title_snapshot:"Outro",quantity:1,unit_price:"300.00",subtotal:"300.00"}];
 const items=buildNfseServiceItems(services,{service:70000,products:0,discount:1});
 const links=[{model:"NFSE",target_id:a,profile_id:"a",profile_version:1},{model:"NFSE",target_id:b,profile_id:"b",profile_version:2}];
 const groups=planLinkedNfseGroups(services,items,links);
 assert.equal(groups.length,2);assert.equal(groups.reduce((s,g)=>s+g.net,0),69999);assert.equal(groups.reduce((s,g)=>s+g.discount,0),1);
 assert.equal(planLinkedNfseGroups(services,items,links.map(l=>({...l,profile_id:"a",profile_version:1}))).length,1);
 assert.throws(()=>planLinkedNfseGroups(services,items,links.slice(0,1)));
});
