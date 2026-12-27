import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

// Checkout no Windows grava CRLF; as comparações usam \n.
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20261224130000_workstations_retention_job_and_ice_audit.sql");
const fn = read("supabase/functions/workstation-capture-retention/index.ts");
const config = read("supabase/config.toml");

test("limpeza agendada: agenda no banco, só chama a função quando há trabalho e não expõe o segredo", () => {
  assert.ok(sql.includes("cron.schedule('workstations-capture-retention'"));
  assert.ok(sql.includes("pg_cron ausente"), "sem pg_cron a migration não pode falhar");
  assert.ok(sql.includes("array_length(public.workstation_retention_orgs_v1(1), 1), 0) = 0 then return"));
  assert.ok(sql.includes("revoke all on private.workstation_retention_worker from public, anon, authenticated, service_role"));
  assert.ok(sql.includes("enable row level security"));
  assert.match(sql, /grant execute on function public\.workstation_retention_token_ok_v1\(text\), public\.workstation_retention_orgs_v1\(integer\) to service_role/);
  assert.ok(!/grant execute[^;]*workstation_retention[^;]*(authenticated|anon)/.test(sql));
  assert.ok(sql.includes("revoke all on function private.ws_retention_tick_v1() from public, anon, authenticated, service_role"));
  // O token é gerado no banco, nunca escrito na migration.
  assert.ok(sql.includes("gen_random_uuid()"));
  assert.ok(!/[0-9a-f]{64}/.test(sql));
});

test("limpeza agendada: a função confere o segredo no banco e só apaga depois do Storage", () => {
  assert.ok(config.includes("[functions.workstation-capture-retention]\nverify_jwt = false"));
  assert.ok(fn.includes('req.headers.get("x-retention-key")'));
  assert.ok(fn.includes("workstation_retention_token_ok_v1"));
  const auth = fn.indexOf("workstation_retention_token_ok_v1");
  assert.ok(auth > 0 && auth < fn.indexOf("workstation_retention_orgs_v1"), "autenticar antes de listar empresas");
  assert.ok(fn.indexOf("storage.from(BUCKET).remove") < fn.indexOf("workstation_capture_purged_v1"), "Storage antes do banco");
  assert.ok(fn.includes("if (removed.error)"), "erro no Storage mantém as linhas marcadas");
  assert.ok(fn.includes("BUDGET_MS"), "tempo limitado por execução");
  assert.ok(!fn.includes("x-retention-key\": \""), "nenhum segredo fixo");
});

test("ICE: emissão auditada e limitada por sessão; teste de conectividade auditado e limitado", () => {
  assert.ok(sql.includes("'live.ice_issued'"));
  assert.ok(sql.includes("'stream.ice_tested'"));
  assert.ok(sql.includes("v_n >= 16"));
  assert.ok(sql.includes("v_n >= 20"));
  // Auditoria nunca grava credencial nem endereço de servidor.
  const issued = sql.slice(sql.indexOf("'live.ice_issued', case"), sql.indexOf("return jsonb_build_object('organization_id', s.organization_id"));
  assert.ok(!/turn_urls|stun_urls|secret|credential/i.test(issued));
  // A função de teste grava auditoria, portanto não pode ser STABLE.
  const testFn = sql.slice(sql.indexOf("function public.workstation_stream_test_context_v1"));
  assert.ok(testFn.slice(0, 200).includes("volatile"));
  assert.ok(sql.includes("revoke all on function public.workstation_stream_test_context_v1(uuid) from public, anon, workstation_device"));
});
