import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
import { parseTechnicalPairs } from "../../equipment/domain/technical-catalog-text.mjs";

const read = name => readFileSync("src/features/orders/presentation/"+name+".tsx","utf8");

test("Retorno coberto dispensa serviço sem alterar a cobrança do fabricante", () => {
  const sql = readFileSync("supabase/migrations/20261221212522_fix_covered_return_completion_service_requirement.sql","utf8");
  assert.match(sql,/and not v_coverage_free then/);
  assert.match(sql,/if not v_charge_customer or v_coverage_free then/);
  assert.match(sql,/v_order.return_root_id is not null and coalesce\(v_order.return_classification in \('covered','courtesy'\),false\)/);
  assert.doesNotMatch(sql,/v_charge_customer\s*:=\s*false/);
});

test("Retorno exibe classificação, usa labels do CRM e evita sobreposição no rodapé",async()=>{
  for (const name of ["OrderDetailsActions","OrderReturnDiagnosisGate","OrderTechnicalCatalogField","OrderSolutionSummary","OrderSolutionRecordsPage","OrderTechnicalReadout","OrderDetailsContent","OrderLifecycleTag"]) {
    assert.ok((await transformWithEsbuild(read(name),name+".tsx",{loader:"tsx"})).code);
  }
  assert.match(read("OrderDetailsContent"),/Classificação do retorno/);
  assert.match(read("OrderReturnDiagnosisGate"),/role="switch" aria-checked=\{checked\}/);
  assert.doesNotMatch(read("OrderReturnDiagnosisGate"),/type="radio"/);
  assert.match(read("OrderReturnDiagnosisGate"),/setDamageKind\(current => current === option.value \? "" : option.value\)/);
  assert.match(read("OrderTechnicalCatalogField"),/AdminFieldLabel label="Defeito constatado"/);
  assert.match(read("OrderDetailsActions"),/ResizeObserver/);
  assert.match(read("OrderDetailsActions"),/aria-label="Iniciar devolução"/);
  assert.match(read("OrderLifecycleTag"),/status === "solved" && ready/);
});

test("Painel técnico separa componente, defeito, ação e observações sem perder texto",()=>{
  const parsed = parseTechnicalPairs("Componente: Display — Reparo na Vcon\nObservação: Problema na vcon","Ação: Outro: Reparo — Display — Reparo na Vcon\nObservação: Reparo na Vcon");
  assert.deepEqual(parsed.pairs,[{component:"Display",defect:"Reparo na Vcon",action:"Outro: Reparo"}]);
  assert.equal(parsed.diagnosisNote,"Problema na vcon");
  assert.equal(parsed.solutionNote,"Reparo na Vcon");
  assert.ok(!parsed.invalid);
});
