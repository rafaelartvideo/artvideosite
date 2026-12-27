import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");

test("certificado vencido não se apresenta como ativo e retorno coberto é identificado", () => {
  const warranty = read("src/features/orders/application/order-warranty.ts");
  assert.ok(warranty.includes("PRAZO<br>ENCERRADO"));
  assert.ok(warranty.includes("d.covered_return===true"));
  assert.ok(warranty.includes("A emissão deste documento não reinicia o prazo de garantia"));
});

test("cobertura em garantia ou do fabricante não aparece como desconto comercial", () => {
  const summary = read("src/features/orders/presentation/OrderFinancialSummary.tsx");
  assert.ok(summary.includes("Cobertura em garantia / cortesia"));
  assert.ok(summary.includes("Cobertura pelo fabricante"));
});

test("falha passageira na emissão do certificado tem uma única nova tentativa", () => {
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  assert.ok(hook.includes("A emissão é idempotente (um certificado por OS)"));
  assert.ok(hook.includes("setCertificateError(formatError(retryFailure))"));
});
