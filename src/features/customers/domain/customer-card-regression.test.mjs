import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
const list=read("src/features/registrations/presentation/TabRegistrations.tsx");
const card=read("src/features/customers/presentation/CustomerRegistrationCard.tsx");
const sales=read("src/features/sales/presentation/TabSales.tsx");
const checkout=read("src/features/sales/presentation/SalesCheckoutDialog.tsx");
const agenda=read("src/features/appointments/presentation/TabAgenda.tsx");
test("customers use the progressive registration table with avatars and quick actions",()=>{
  assert.match(list,/const customerTable = !platformUsersOnly && roleFilter === "customer"/);
  assert.match(list,/<CustomerRegistrationAvatar name=\{item.name\} photoUrl=\{customerPhotoUrls\[item.id\]\}/);
  assert.match(list,/<CustomerRegistrationActions item=\{item\}/);
  assert.match(list,/<AdminProgressiveTable/);
  assert.match(list,/<table className=\{customerTable\?/);
  assert.doesNotMatch(list,/<CustomerRegistrationCard/);
  assert.match(card,/failedUrl!==photoUrl/);
  assert.match(card,/initials\(name\)/);
});
test("registration photos use private stored files in bounded batches",()=>{
  const photos=read("src/features/registrations/infrastructure/registration-photo.repository.ts");
  assert.match(photos,/\.from\("registration_photos"\)\.select\("entity_id,storage_path"\)\.eq\("organization_id",org\)\.in\("entity_id",ids\)/);
  assert.match(photos,/createSignedUrls\(rows.map/);
  assert.match(list,/index \+= 50/);
  assert.match(list,/\["registration-photo-list", activeOrganizationId, user\?\.id, ids\]/);
  assert.match(list,/invalidateQueries\(\{queryKey:\["registration-photo-list",activeOrganizationId\]\}\)/);
});
test("progressive table hides the count strip if no legend is provided",()=>{
  const table=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.match(table,/Boolean\(legend\) && countLabel && <div/);
  assert.match(table,/IntersectionObserver/);
  assert.match(table,/Voltar ao topo/);
});
test("row actions route through existing integrations and pass organization context",()=>{
  assert.match(card,/notifyPhoneCallIntegration\(phone,undefined,item.organization_id\)/);
  assert.match(card,/<WhatsAppContactAction/);
  for(const route of ["/admin/orders/new","/admin/sales","/admin/agenda"])assert.ok(card.includes(route));
  assert.ok(card.includes("organization:item.organization_id"));
  assert.ok(card.includes("customer:customerId"));
});
test("sales and appointment lookups validate customer within the selected company",()=>{
  assert.ok(sales.includes('crmParams.get("organization")===organizationId'));
  assert.ok(sales.includes('.eq("organization_id",organizationId).eq("id",crmCustomerId!)'));
  assert.ok(checkout.includes("proposal?.customer || initialCustomer || null"));
  assert.ok(agenda.includes('params.get("organization")!==organizationId'));
  assert.ok(agenda.includes('.eq("organization_id",organizationId).eq("id",customerId)'));
  assert.ok(agenda.includes("newAppointmentRef.current.selectCustomer(data)"));
});
