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

test("customer links and WhatsApp photos reuse existing authorized data without querying the engine",()=>{
  const sql=read("supabase/migrations/20261207135011_crm_customer_links_and_saved_contact_avatars.sql");
  const edge=read("supabase/functions/union-crm-customer-avatars/index.ts");
  const photos=read("src/features/registrations/infrastructure/registration-photo.repository.ts");
  assert.match(sql,/'legacy_customer_id', entity\.legacy_customer_id/);
  assert.match(sql,/union_whatsapp_conversations c/);
  assert.match(sql,/a\.account_phone=i\.account_phone and a\.chat_jid=i\.chat_jid/);
  assert.match(sql,/revoke all on function public\.crm_saved_avatar_paths_v1\(uuid,text\[\]\) from public,anon,authenticated/);
  assert.match(sql,/left join public\.crm_saved_avatar_paths_v1/);
  assert.match(edge,/scoped\.auth\.getUser/);
  assert.match(edge,/p\.permission_key==="customers\.view"/);
  assert.match(edge,/\.eq\("organization_id",org\)\.in\("id",ids\)/);
  assert.match(edge,/createSignedUrls\(files,3600\)/);
  assert.doesNotMatch(edge,/signedBridge|cachedWhatsAppAvatar|fetch\(/);
  assert.match(photos,/return \{\.\.\.data\.photos,\.\.\.manual\}/);
  assert.match(card,/!text-primary/);
  assert.match(card,/text-emerald-700/);
});
test("journey includes equipment, appointments and only explicitly linked WhatsApp conversations",()=>{
  const journey=read("src/features/customers/presentation/CustomerJourney.tsx");
  for(const table of ["appointments","customer_equipments","union_whatsapp_protocols"])assert.ok(journey.includes('from("'+table+'")'));
  assert.match(journey,/in\("conversation_id",conversationIds\)/);
  assert.match(journey,/Date\.parse\(p\.opened_at\)<since/);
});
