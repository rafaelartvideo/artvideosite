import test from "node:test";
import assert from "node:assert/strict";
import {tenantPermission,orderDraftSummary} from "./tenant-workspace.mjs";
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
