import test from "node:test";
import assert from "node:assert/strict";
import {tenantPermission,orderDraftSummary,buildLinkedOrderNfe,splitMixedOrderItems,verifyUsedCommercialProducts,buildNfseServiceItems} from "./tenant-workspace.mjs";
test("tenant fiscal permission separation; no issuer binding or real configuration writes",()=>{
 const perms=new Set(["fiscal.documents.view","fiscal.settings.manage"]);
 const allow=k=>perms.has(k);
 assert.equal(tenantPermission("catalog_link_save",allow),true);
 assert.equal(tenantPermission("nfe_issue",allow),false);
 assert.equal(tenantPermission("nfe_bind",()=>true),false);
 assert.equal(tenantPermission("goods_prepare",()=>true),false);
 assert.equal(tenantPermission("draft_save",allow),false);
 assert.equal(tenantPermission("draft_save",()=>true),true);
 assert.equal(tenantPermission("nfe_download",k=>k==="fiscal.documents.view"||k==="fiscal.homologation.issue"),false);
});
test("local OS draft never infers discount allocation or accepts special or inconsistent orders",()=>{
 const o={completed_at:"2026-11-29",service_type:{charge_customer:true,is_disposal:false},service_price:"100",parts_total:"50",subtotal:"150",discount_amount:"10",final_total:"140"};
 assert.deepEqual(orderDraftSummary(o,"NFSE"),{service:10000,products:5000,subtotal:15000,discount:1000,final:14000,modelSubtotal:10000,mixed:true,discountReview:true});
 assert.throws(()=>orderDraftSummary({...o,final_total:"141"},"55"),/TOTALS_UNVERIFIED/);
 assert.throws(()=>orderDraftSummary({...o,return_root_id:"other"},"55"),/REVIEW_REQUIRED/);
 assert.throws(()=>orderDraftSummary(o,"65"),/REVIEW_REQUIRED/);
});

test("linked NF-e uses only confirmed product-only cash pilot, persisted profile and OS source",()=>{
 const order={completed_at:"2026-11-29",updated_at:"2026-11-29T10:00:00Z",service_type:{charge_customer:true},service_price:"0",parts_total:"100",subtotal:"100",discount_amount:"5",final_total:"95",customer:{customer_type:"PF",document:"12345678901",full_name:"Teste",addresses:[{street:"Rua",number:"10",neighborhood:"Centro",city:"Aracaju",state:"SE",zip_code:"49000000",is_default:true}]}};
 const args={order,items:[{item_type:"product",inventory_item_id:"product",quantity:1,additional_cost:0,unit_price:100,subtotal:100,title_snapshot:"Produto"}],usedCount:0,entry:{entry_type:"receivable",approval_status:"approved",original_amount:95,issue_date:"2026-11-29",source_details:{payment_plan:[{payment_method_id:"cash",amount:95}]}},installments:[{total_installments:1,original_amount:95,due_date:"2026-11-29"}],method:{id:"cash",method_type:"cash"},link:{model:"55",target_id:"product",catalog_code:"7870",profile_id:"profile",profile_version:1},draft:{id:"draft",model:"55",state:"review",source_updated_at:order.updated_at,summary:orderDraftSummary(order,"55")},series:"889",municipality:"2800308",confirm:true};
 assert.equal(buildLinkedOrderNfe(args).commercial.unitPrice,"100.00");
 assert.equal(buildLinkedOrderNfe(args).commercial.discount,"5.00");
 assert.equal(buildLinkedOrderNfe(args).catalogCode,"7870");
 assert.throws(()=>buildLinkedOrderNfe({...args,method:{id:"cash",method_type:"pix"}}),/PAYMENT_OUTSIDE_PILOT/);
 assert.throws(()=>buildLinkedOrderNfe({...args,usedCount:1}),/ORDER_OUTSIDE_PILOT/);
 assert.throws(()=>buildLinkedOrderNfe({...args,link:null}),/PROFILE_LINK_REQUIRED/);
 assert.throws(()=>buildLinkedOrderNfe({...args,draft:{...args.draft,source_updated_at:"old"}}),/SOURCE_CHANGED/);
 assert.equal(tenantPermission("draft_prepare_nfe",k=>k!=="fiscal.homologation.issue"),false);
});

test("mixed order splits documents and discounts exactly, rejecting unknown or inconsistent lines",()=>{
 const order={completed_at:"2026-12-01",service_type:{charge_customer:true},service_price:"100",parts_total:"50",subtotal:"150",discount_amount:"10",final_total:"140"};
 const items=[{item_type:"product",quantity:1,unit_price:50,subtotal:50,additional_cost:0,title_snapshot:"Peça"},{item_type:"service",quantity:1,unit_price:100,subtotal:100,additional_cost:0,title_snapshot:"Serviço"}];
 const goods=splitMixedOrderItems(order,items,"55"),services=splitMixedOrderItems(order,items,"NFSE");
 assert.deepEqual([goods.discount,services.discount,goods.net+services.net],[333,667,14000]);
 assert.equal(goods.items.length,1);assert.equal(services.items.length,1);
 assert.equal(buildNfseServiceItems(services.items,{...orderDraftSummary(order,"NFSE"),products:0,discount:services.discount})[0].discount,"6.67");
 assert.throws(()=>splitMixedOrderItems(order,[...items,{item_type:"unknown",subtotal:1}],"55"),/TOTALS_UNVERIFIED/);
 assert.throws(()=>splitMixedOrderItems(order,[{...items[0],subtotal:49},items[1]],"55"),/TOTALS_UNVERIFIED/);
 assert.throws(()=>splitMixedOrderItems(order,[{...items[0],additional_cost:1},items[1]],"NFSE"),/TOTALS_UNVERIFIED/);
 assert.throws(()=>splitMixedOrderItems({...order,discount_amount:"149.99",final_total:"0.01"},items,"55"),/TOTALS_UNVERIFIED/);
});


test("NF-e concilia peças utilizadas sem adicionar outra linha comercial",()=>{
 const items=[{item_type:"product",inventory_item_id:"p1",quantity:1,unit_snapshot:"un"},{item_type:"product",inventory_item_id:"p1",quantity:2,unit_snapshot:"un"},{item_type:"custom_service",quantity:1}];
 assert.doesNotThrow(()=>verifyUsedCommercialProducts(items,[{inventory_item_id:"p1",quantity:3}]));
 assert.throws(()=>verifyUsedCommercialProducts(items,[{inventory_item_id:"p1",quantity:2}]),/USED_PRODUCTS_REVIEW_REQUIRED/);
 assert.throws(()=>verifyUsedCommercialProducts(items,[{inventory_item_id:"p2",quantity:1}]),/USED_PRODUCTS_REVIEW_REQUIRED/);
 assert.throws(()=>verifyUsedCommercialProducts([{...items[0],unit_snapshot:"cx"}],[{inventory_item_id:"p1",quantity:1}]),/ORDER_OUTSIDE_PILOT/);
});
