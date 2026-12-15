import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read = path => readFileSync(path, "utf8");
test("cadastro de equipamentos mantém tamanho responsivo e subseções fixas", () => {
  const ui = read("src/features/equipment/presentation/EquipmentAdminPanel.tsx");
  assert.match(ui, /100dvh-1\.5rem/);
  assert.match(ui, /100vw-1\.5rem/);
  assert.match(ui, /<AdminSubsectionTabs value=\{editorSection\}/);
  assert.match(ui, /key=\{editorSection\} className="min-h-0 min-w-0 flex-1 [^"]*overflow-y-auto/);
  assert.match(ui, /<BtnSecondary onClick=\{closeEditor\}[^>]*>Fechar/);
  assert.match(ui, /divide-y divide-border/);
  assert.match(ui, /<AdminActiveStateButton active=\{option\.price == null\}/);
  assert.match(ui, /updateTechnicalField\(ti, created.id, true\)/);
  assert.match(ui, /aria-label="Nome do campo extra"/);
  assert.match(read("src/features/equipment/presentation/EquipmentServiceSelector.tsx"), /onCreate\(name.trim\(\)\)/);
});