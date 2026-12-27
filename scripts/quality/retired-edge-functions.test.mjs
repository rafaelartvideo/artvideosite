import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

// Funções de diagnóstico e legado sem uso (laudo: docs/audits/2026-12-18-edge-diagnostic-functions.md).
// O código não pode voltar a chamá-las, e um deploy completo não pode recriá-las.
const RETIRED = ["probe", "logistics-geoapify-probe", "make-server-529bf66c", "server"];

test("funções aposentadas não têm pasta em supabase/functions", () => {
  for (const name of RETIRED) assert.equal(existsSync(`supabase/functions/${name}`), false, name);
});

test("nenhum código chama as funções aposentadas", () => {
  const pattern = `(functions\\.invoke\\(\\s*["'\`]|/functions/v1/)(${RETIRED.join("|")})["'\`/?]`;
  let hits = "";
  try {
    hits = execFileSync("git", ["grep", "-n", "-E", pattern, "--", "src", "services", "tools", "supabase/functions"], { encoding: "utf8" });
  } catch (error) {
    if (error.status !== 1) throw error; // 1 = nenhuma ocorrência
  }
  assert.equal(hits, "");
});

test("artvideo-store-payment-lab continua preservada", () => {
  assert.equal(existsSync("supabase/functions/artvideo-store-payment-lab"), true);
});
