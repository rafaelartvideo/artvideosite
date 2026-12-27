import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");

test("retorno coberto mantém o prazo do certificado original", () => {
  const sql = read("supabase/migrations/20261227220000_return_covered_warranty_period.sql");
  assert.ok(sql.includes("v_order.return_classification <> 'covered'"));
  assert.ok(sql.includes("NEW.expires_at:=v_original.expires_at"));
  assert.ok(sql.includes("BEFORE INSERT ON public.service_order_warranty_certificates"), "nunca altera certificado emitido");
  assert.ok(read("src/features/orders/presentation/OrderCompletionModal.tsx").includes("mantendo o prazo de garantia do certificado original"));
});

test("custos de retorno têm permissão, trilha e não mexem no caixa", () => {
  const sql = read("supabase/migrations/20261227220100_return_operational_costs.sql");
  assert.ok(sql.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(sql.includes("finance.receivables.edit"));
  assert.ok(sql.includes("private.can_access_finance("), "respeita o módulo Financeiro desligado");
  assert.ok(sql.includes("service_order_return_cost_audit"));
  assert.ok(!/financial_(entries|settlements|movements)/.test(sql));
  assert.ok(read("src/features/orders/presentation/OrderDetailsPage.tsx").includes("<OrderReturnFinancialSummary order={detail}"));
});

test("cobertura de retorno não conta como desconto no painel", () => {
  const sql = read("supabase/migrations/20261227220200_dashboard_coverage_is_not_discount.sql");
  assert.ok(sql.includes("IN ('covered','courtesy')"));
  assert.ok(sql.includes("coverage_type.charge_customer = false"), "cobertura do fabricante também não é desconto");
  assert.ok(sql.includes("ELSE service_order.discount_amount END"));
});
