import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";import {tenantPermission} from "./tenant-workspace.mjs";
test("unified issued list keeps authorized CRM notes without duplicate captured keys and respects scope",()=>{
 const sql=readFileSync("supabase/migrations-archive/20261205142000_fiscal_unified_issued_documents.sql","utf8");
 for(const x of ["fiscal_nfse_production_drafts","fiscal_goods_production_operations","fiscal_captured_documents","union all select * from crm_only","not exists(select 1 from captured","nullif(l.access_key,'')=c.fiscal_key","n.organization_id=p_org","g.organization_id=p_org","c.organization_id=p_org","count(*) from filtered","to service_role"])assert.ok(sql.includes(x),x);
 assert.equal(tenantPermission("issued_crm_download",k=>k==="fiscal.documents.view"),false);
 assert.equal(tenantPermission("issued_crm_download",k=>["fiscal.documents.view","fiscal.documents.download"].includes(k)),true);
});
