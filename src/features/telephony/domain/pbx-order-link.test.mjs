import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../presentation/UnionPbxOperatorWorkspace.tsx",import.meta.url),"utf8");
test("contact details reuse the existing permission-gated OS and contact dialogs",()=>{
 assert.ok(source.includes('activity?.capabilities.create_contacts===true'));
 assert.ok(source.includes('hasPermission("registrations.contacts.manage")'));
 assert.ok(source.includes('hasPermission("orders.details.view")'));
 assert.ok(source.includes("isValidBrazilianMobile(formatPbxNumber(selectedNumber))"));
 assert.ok(source.includes("Vincular OS"));
 assert.ok(source.includes("<ContactCardOrderLinkDialog organizationId={orderLink.organizationId}"));
 assert.ok(source.includes("<CrmAdditionalContactDialog organizationId={orderLink.organizationId}"));
 assert.ok(source.includes("orderLink.organizationId===activeOrganizationId"));
 assert.ok(source.includes("setContactRevision(v=>v+1)"));
});
