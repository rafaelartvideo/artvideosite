import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";import {tenantPermission} from "./tenant-workspace.mjs";
test("portal notes remain read-only and do not grant issuance or cancellation",()=>{
 const sql=readFileSync("supabase/migrations-archive/20261205160800_fiscal_unified_portal_documents.sql","utf8");
 for(const x of ["fiscal_portal_issued_documents","a.session_revision=p.session_revision","i.external_company_id=p.external_company_id","portal_matches","where bc=1 and pc=1","null::uuid as operation_id","union all select * from portal_only","n.remote_id=p.remote_id"])assert.ok(sql.includes(x),x);
 assert.equal(tenantPermission("portal_issued_download",k=>k==="fiscal.documents.view"),false);
 assert.equal(tenantPermission("portal_issued_download",k=>["fiscal.documents.view","fiscal.documents.download"].includes(k)),true);
 assert.equal(tenantPermission("document_cancel_send",k=>["fiscal.documents.view","fiscal.documents.download"].includes(k)),false);
});
