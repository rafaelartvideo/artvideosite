import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(p,"utf8");
const list=read("src/features/registrations/presentation/TabRegistrations.tsx");
const card=read("src/features/customers/presentation/CustomerRegistrationCard.tsx");
const sales=read("src/features/sales/presentation/TabSales.tsx");
const checkout=read("src/features/sales/presentation/SalesCheckoutDialog.tsx");
const agenda=read("src/features/appointments/presentation/TabAgenda.tsx");
test("customer cards use the progressive registration list and retain other role tables",()=>{
  assert.match(list,/roleFilter === "customer" \? <div/);
  assert.match(list,/<CustomerRegistrationCard key=\{item.id\}/);
  assert.match(list,/<AdminProgressiveTable/);
  assert.match(list,/<table className="min-w-/);
});
test("card actions route through existing integrations and pass organization context",()=>{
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
