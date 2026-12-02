import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
import {tenantPermission,tenantFiscalActions,handleTenantFiscal} from "./tenant-workspace.mjs";

test("avulsa requires fiscal permissions rather than an order or sale",()=>{
 const permissions=new Set(["fiscal.documents.view","fiscal.drafts.manage","fiscal.homologation.issue"]);
 const allow=k=>permissions.has(k);
 assert.ok(tenantFiscalActions.includes("avulsa_create"));
 assert.ok(tenantPermission("avulsa_create",allow));
 assert.ok(tenantPermission("avulsa_issue",allow));
 assert.equal(tenantPermission("avulsa_download",allow),false);
 permissions.add("fiscal.documents.download");
 assert.ok(tenantPermission("avulsa_download",allow));
 permissions.delete("fiscal.homologation.issue");
 assert.equal(tenantPermission("avulsa_issue",allow),false);
});
test("standalone source cannot be selected through linked source endpoints",async()=>{
 await assert.rejects(handleTenantFiscal({binding:{organization_id:"org"},body:{organizationId:"org",action:"goods_draft_create",sourceType:"standalone"},permitted:()=>true}),/FISCAL_ACCESS_DENIED/);
});
test("standalone wizard keeps validation separate from issue",async()=>{
 const ui=readFileSync("src/features/fiscal/presentation/StandaloneFiscalWizard.tsx","utf8");
 assert.ok((await transformWithEsbuild(ui,"StandaloneFiscalWizard.tsx",{loader:"tsx"})).code.length);
 assert.ok(ui.includes('run("prepare")'));
 assert.ok(ui.includes('run("issue")'));
 assert.ok(ui.includes('disabled={busy||!issueConfirm}'));
 const source=readFileSync("supabase/functions/_shared/fiscal/tenant-workspace.mjs","utf8");
 const block=source.slice(source.indexOf('if(action==="avulsa_prepare")'),source.indexOf('const commands={avulsa_validate:'));
 assert.ok(block.includes('prefix+"_draft_create"'));
 assert.ok(block.includes('prefix+"_draft_validate"'));
 assert.ok(!block.includes('prefix+"_draft_issue"'));
});
