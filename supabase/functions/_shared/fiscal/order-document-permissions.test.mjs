import test from "node:test";
import assert from "node:assert/strict";
import {tenantPermission,orderFiscalActions} from "./tenant-workspace.mjs";
const permission=(...keys)=>key=>keys.includes(key);
const base=["orders.view","orders.details.view"];
test("OS fiscal print and send are independent from fiscal workspace operations",()=>{
 assert.deepEqual(orderFiscalActions,["order_fiscal_print","order_fiscal_send"]);
 const print=permission(...base,"fiscal.order_documents.print");
 const send=permission(...base,"fiscal.order_documents.send","whatsapp.inbox.view","whatsapp.inbox.send");
 assert.equal(tenantPermission("order_fiscal_print",print),true);
 assert.equal(tenantPermission("order_fiscal_send",print),false);
 assert.equal(tenantPermission("order_fiscal_send",send),true);
 assert.equal(tenantPermission("order_fiscal_print",send),false);
 assert.equal(tenantPermission("order_fiscal_send",permission(...base,"fiscal.order_documents.send","whatsapp.inbox.view")),false);
 assert.equal(tenantPermission("order_fiscal_print",permission("fiscal.order_documents.print")),false);
 for(const action of ["draft_list","draft_save","goods_draft_download","nfse_draft_download","goods_draft_issue","nfse_draft_issue","nfse_cancel_send","goods_event_send","workspace_summary"]){
   assert.equal(tenantPermission(action,send),false,action);
   assert.equal(tenantPermission(action,print),false,action);
 }
});
