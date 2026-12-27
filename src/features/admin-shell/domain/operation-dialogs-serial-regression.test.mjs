import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const read = path => readFileSync(path, "utf8");
test("detalhes da OS exibem a série técnica e a coluna histórica em uma única linha", () => {
  const source = read("src/features/orders/presentation/OrderDetailsContent.tsx");
  assert.match(source, /field_key_snapshot === "numero_serie"/);
  assert.match(source, /const serialValue = detail\.serial_number \|\|/);
  assert.match(source, /technicalValues\.filter\(\(value: any\) => !isSerialField\(value\)\)/);
  assert.equal((source.match(/<InfoRow label="Número de série"/g) || []).length, 1);
});
test("editores de operação usam modal e não navegam para criar ou editar", () => {
  for (const path of ["src/features/service-types/presentation/ServiceTypesAdminPanel.tsx","src/features/general-services/presentation/GeneralServicesPanel.tsx","src/features/order-situations/presentation/OSSituationsView.tsx","src/features/order-statuses/presentation/OrderStatusesAdminPanel.tsx","src/features/equipment/presentation/EquipmentAdminPanel.tsx","src/features/checklists/presentation/ChecklistAdminPanel.tsx","src/features/roles/presentation/TabRoles.tsx"]) {
    const source = read(path);
    assert.doesNotMatch(source, /<AdminPage\b/, path);
    assert.match(source, /<AdminDialog[\s\S]*?footer=/, path);
    assert.doesNotMatch(source, /onRouteChange\?\.?\(\s*"new"/, path);
    assert.doesNotMatch(source, /onRouteChange\("new", null\)/, path);
  }
  assert.match(read("src/features/documents/presentation/TabDocuments.tsx"), /<AdminPage[^>]*breadcrumb="Documentos > Impressão"/);
  assert.match(read("src/app/Admin.tsx"), /const showCrmBackToolbar = crmMode\s*&& !operationModule/);
});
