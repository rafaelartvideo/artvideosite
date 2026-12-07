import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");
test("main CRM tables use the shared progressive surface", async () => {
  const paths = [
    "registrations/presentation/TabRegistrations", "inventory/presentation/TabInventoryV2",
    "products/presentation/TabProducts", "finance/presentation/FinanceEntriesSection",
    "finance/presentation/FinanceMovementsSection", "finance/presentation/FinanceLossesSection",
    "finance/presentation/FinancePendingApprovals", "fiscal/presentation/FiscalPage",
    "customers/presentation/CustomersList", "customers/presentation/PartnerCustomersList",
    "sales/presentation/SalesOrdersPage", "sales/presentation/SalesProposalsPage",
    "quotes/presentation/TabQuotes", "customer-requests/presentation/TabCustomerRequests",
    "audit/presentation/TabAuditLog", "brands/presentation/TabBrands",
    "categories/presentation/TabCategories", "roles/presentation/TabRoles",
    "services/presentation/TabServices", "order-situations/presentation/OSSituationsView",
    "order-statuses/presentation/OrderStatusesAdminPanel", "service-types/presentation/ServiceTypesAdminPanel",
    "general-services/presentation/GeneralServicesPanel", "documents/presentation/TabDocuments",
    "equipment/presentation/EquipmentBrands"
  ];
  for (const item of paths) {
    const file = "src/features/" + item + ".tsx";
    const source = read(file);
    assert.match(source, /<AdminProgressiveTable/, file);
    assert.match(source, /countLabel=/, file);
    assert.ok((await transformWithEsbuild(source, file, { loader: "tsx" })).code, file);
  }
});
test("server progressive page scopes preserve original keys, do not append placeholders and retry bounded pages", async () => {
  const file = "src/shared/application/useProgressivePageQuery.ts";
  const source = read(file);
  assert.match(source, /progressivePageKey\(queryKey, 1, pageIndex\)/);
  assert.match(source, /progressivePageKey\(queryKey, i \+ 2, pageIndex\)/);
  assert.match(source, /!first\.isPlaceholderData/);
  assert.match(source, /progress\.scope === scope/);
  assert.match(source, /if \(!query\.data\) break/);
  assert.match(source, /refetchInterval: false/);
  assert.match(source, /exact: true/);
  const start = source.indexOf("export function progressivePageKey");
  const end = source.indexOf("/** Cache", start);
  const { code } = await transformWithEsbuild(source.slice(start, end).replace("key: QueryKey", "key: readonly unknown[]").replace(": QueryKey {", ": readonly unknown[] {"), "keys.ts", { loader: "ts", format: "esm" });
  const { progressivePageKey } = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  const objectKey = ["inventory", "list", "org-a", "safe", { page: 1, pageSize: 30, search: "TV" }];
  assert.deepEqual(progressivePageKey(objectKey, 2), ["inventory", "list", "org-a", "safe", { page: 2, pageSize: 30, search: "TV" }]);
  assert.equal(objectKey[4].page, 1);
  assert.deepEqual(progressivePageKey(["fiscal-documents", "org-b", "issued", "nfe", 1, 30], 3, 4), ["fiscal-documents", "org-b", "issued", "nfe", 3, 30]);
  assert.ok((await transformWithEsbuild(source, file, { loader: "ts" })).code);
});
