import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("CRM mostra o comprovante da despesa enviado pelo aplicativo", () => {
  const repository = read("../infrastructure/logistics-pilot.repository.ts");
  assert.ok(repository.includes("financial_entry_id,receipt_path"));
  assert.ok(repository.includes('from("logistics-expense-receipts").createSignedUrl'), "bucket privado só por link assinado");
  assert.ok(!repository.includes("getPublicUrl"));
  assert.ok(read("../presentation/LogisticsPilotWorkspace.tsx").includes("<ExpenseReceiptButton path={e.receipt_path}/>"));
  assert.ok(read("../presentation/ClosedJourneyHistory.tsx").includes("<JourneyExpenseList org={org} shift={shift} rows={d.expenses}"));
  assert.ok(read("../presentation/ExpenseReceiptButton.tsx").includes("OrderImageLightbox"), "visualizador padrão do CRM");
});
