import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("classificação obrigatória antes da conclusão, na toolbar, lista e hook", async () => {
  const actions = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const completion = read("src/features/orders/application/useOrderCompletion.ts");
  for (const [path, source] of [["OrderDetailsActions.tsx", actions],["OrdersTable.tsx",table],["useOrderCompletion.ts",completion]]) {
    assert.ok((await transformWithEsbuild(source, path, { loader: "tsx" })).code);
  }
  assert.match(actions, /const returnReady =/);
  assert.match(actions, /returnReady && !detail\.completed_at/);
  assert.match(table, /return_classification !== "analysis"/);
  assert.match(completion, /Classifique a garantia do retorno antes de abrir a conclusão/);
  assert.match(completion, /if \(returnAwaitingClassification\)/);
});

test("garantia procedente ou cortesia: abatimento integral sem pagamento e com bloqueio no banco", async () => {
  const sql = read("supabase/migrations-archive/20261110143000_service_order_returns_warranty_completion.sql");
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  assert.ok((await transformWithEsbuild(modal, "OrderCompletionModal.tsx", { loader: "tsx" })).code);
  assert.match(sql, /v_order\.return_classification in \('covered','courtesy'\)/);
  assert.match(sql, /v_discount_amount:=v_subtotal/);
  assert.match(sql, /return_classification,'analysis'/);
  assert.match(sql, /coalesce\(new\.final_total,0\)=0/);
  assert.match(hook, /const targetFinalTotal = targetCoverageFree \|\| targetNoCustomerCharge \? 0 :/);
  assert.match(hook, /const targetCoverageFree = Boolean\(target\?\.return_root_id\s*&& \(target\.return_classification === "covered" \|\| target\.return_classification === "courtesy"\)\)/);
  assert.match(hook, /const discountAmount = coverageFree \|\| noCustomerCharge \? subtotal :/);
  assert.match(modal, /completion\.coverageFree/);
  // Com cobertura integral não há parcelas nem formas de pagamento (aviso redundante removido no #378).
  assert.match(modal, /\{\(completion\.noCustomerCharge \|\| completion\.coverageFree\) \? null : <Section/);
  assert.match(modal, /completion\.coverageFree \? "Cobertura integral da garantia \/ cortesia"/);
});

test("Conclusão seleciona início da garantia antes de emitir inclusive garantia paga",()=>{
  const hook=read("src/features/orders/application/useOrderCompletion.ts");
  const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
  assert.match(hook,/selectWarrantyStart\(String\(organizationId\),String\(targetOrderId\)\)/);
  assert.ok(hook.indexOf("await selectWarrantyStart(String(detail.organization_id)")<hook.indexOf("const response = (financeEnabled || noCustomerCharge)"));
  assert.match(hook,/warrantyStart && !warrantyStart.locked/);
  assert.match(modal,/Data de início da garantia/);
  assert.match(modal,/completion.warrantyStart.locked\|\|!completion.warrantyStartEditing/);
});
