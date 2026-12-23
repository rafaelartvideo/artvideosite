import assert from "node:assert/strict";
import test from "node:test";
import { transformWithEsbuild } from "vite";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8");
const compiled = await transformWithEsbuild(read("src/features/workstations/domain/updates-format.ts"), "updates-format.ts", { loader: "ts", format: "esm" });
const mod = await import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));

const basePolicy = () => ({
  mode: "automatic", channel: "stable", pinned_version: null, paused_versions: [], rollout_percent: 100,
  window: { enabled: false, start: "00:00", end: "06:00", days: [1, 2, 3, 4, 5, 6, 7], timezone: "America/Sao_Paulo" },
});

test("compareVersions compara números e não texto", () => {
  assert.equal(mod.compareVersions("0.1.10", "0.1.9"), 1);
  assert.equal(mod.compareVersions("0.1.9", "0.1.10"), -1);
  assert.equal(mod.compareVersions("0.1.9", "0.1.9.0"), 0);
  assert.equal(mod.compareVersions("1.0.0", "0.9.99"), 1);
});

test("validateUpdatePolicy recusa o que o banco recusaria", () => {
  assert.equal(mod.validateUpdatePolicy(basePolicy()), null);
  assert.match(mod.validateUpdatePolicy({ ...basePolicy(), pinned_version: "abc" }), /versão fixada/);
  assert.match(mod.validateUpdatePolicy({ ...basePolicy(), rollout_percent: 101 }), /0% e 100%/);
  assert.match(mod.validateUpdatePolicy({ ...basePolicy(), rollout_percent: 10.5 }), /0% e 100%/);
  assert.match(mod.validateUpdatePolicy({ ...basePolicy(), paused_versions: ["x"] }), /pausada inválida/);
  const window = (patch) => ({ ...basePolicy(), window: { ...basePolicy().window, enabled: true, ...patch } });
  assert.equal(mod.validateUpdatePolicy(window({ start: "22:00", end: "06:00" })), null, "janela que atravessa a meia-noite vale");
  assert.match(mod.validateUpdatePolicy(window({ start: "08:00", end: "08:00" })), /iguais/);
  assert.match(mod.validateUpdatePolicy(window({ start: "8h" })), /HH:MM/);
  assert.match(mod.validateUpdatePolicy(window({ days: [] })), /ao menos um dia/);
  assert.equal(mod.validateUpdatePolicy({ ...basePolicy(), window: { ...basePolicy().window, enabled: false, days: [] } }), null, "janela desligada não valida horário");
});

test("stationUpdateText descreve o estado sem inventar dado", () => {
  const station = (patch) => ({ id: "1", name: "PC", agent_version: "0.1.8", online: true, last_seen_at: null, outdated: null, update_requested: false, check_requested: false, status: null, status_at: null, ...patch });
  assert.equal(mod.stationUpdateText(station({})), "Sem informação");
  assert.equal(mod.stationUpdateText(station({ outdated: true })), "Desatualizada");
  assert.equal(mod.stationUpdateText(station({ outdated: false })), "Atualizada");
  assert.equal(mod.stationUpdateText(station({ update_requested: true })), "Atualização solicitada");
  assert.equal(mod.stationUpdateText(station({ status: { state: "downloading", progress: 42 } })), "Baixando 42%");
  assert.equal(mod.stationUpdateText(station({ status: { state: "waiting_window", target: "0.1.9" } })), "Aguardando a janela de instalação (0.1.9)");
  assert.equal(mod.stationUpdateText(station({ status: { state: "failed", error: "x" } })), "Falhou");
});

test("windowSummary resume a janela", () => {
  assert.equal(mod.windowSummary(basePolicy()), "Qualquer horário");
  const text = mod.windowSummary({ ...basePolicy(), window: { enabled: true, start: "22:00", end: "06:00", days: [1, 2], timezone: "America/Sao_Paulo" } });
  assert.equal(text, "Seg, Ter das 22:00 às 06:00 (America/Sao_Paulo)");
});

test("formatBytes", () => {
  assert.equal(mod.formatBytes(null), "—");
  assert.equal(mod.formatBytes(2048), "2 KB");
  assert.equal(mod.formatBytes(124_794_298), "119,0 MB");
});

// --- Contratos de código (banco, função e telas) -------------------------------------------------------------------
const migration = read("supabase/migrations/20261224120000_workstations_update_management.sql");

test("a migration é não destrutiva e protege a tabela global de versões", () => {
  const code = migration.split("\n").filter(line => !line.trim().startsWith("--")).join("\n");
  assert.ok(!/\bdrop\s+(table|column|function|schema)\b/i.test(code), "nenhum DROP fora dos comentários de reversão");
  assert.ok(!/\bdelete\s+from\b|\btruncate\b/i.test(code));
  assert.ok(migration.includes("alter table public.workstation_app_releases enable row level security"));
  assert.ok(migration.includes("revoke all on public.workstation_app_releases from public, anon, authenticated, workstation_device"));
  assert.ok(migration.includes("grant execute on function public.workstation_app_releases_sync_v1(jsonb) to service_role"));
});

test("toda função nova é SECURITY DEFINER com search_path vazio e permissão conferida", () => {
  const defs = migration.match(/create or replace function [\s\S]*?\n\$\$;?/g) ?? [];
  assert.ok(defs.length >= 9);
  for (const def of defs) if (/security definer/.test(def)) assert.ok(/set search_path = ''/.test(def), def.slice(0, 80));
  assert.match(migration, /workstation_updates_overview_v1[\s\S]*?ws_can_v1\(p_organization_id, 'workstations\.view'\)/);
  assert.match(migration, /workstation_update_policy_save_v1[\s\S]*?ws_can_v1\(p_organization_id, 'workstations\.updates\.manage'\)/);
  assert.match(migration, /workstation_update_check_request_v1[\s\S]*?ws_can_v1\(p_organization_id, 'workstations\.updates\.manage'\)/);
});

test("o sync do computador entrega a política completa e aceita o estado reportado sem confiar nele", () => {
  assert.ok(migration.includes("'window', private.ws_update_window_v1(w.organization_id)"));
  for (const field of ["'mode'", "'channel'", "'paused_versions'", "'rollout_percent'", "'check_requested'", "'auto'"]) assert.ok(migration.includes(field), field);
  assert.ok(migration.includes("update_check_requested_at = case when p_payload->>''update_check_ack'' = ''true''"));
  assert.ok(migration.includes("private.ws_update_status_v1(p_payload->''update'')"));
  assert.ok(migration.includes("''update_rejected''"));
  assert.ok(migration.includes("pg_column_size(p) > 2048"), "o estado reportado tem tamanho máximo");
  assert.ok(migration.includes("exception when others then return jsonb_build_object('enabled', true, 'allowed_now', false"), "fuso inválido falha fechado");
});

test("a função de versões confere a assinatura e limita a consulta", () => {
  const fn = read("supabase/functions/workstation-app-releases/index.ts");
  assert.ok(fn.includes("verifiedReleases"));
  assert.ok(fn.includes("auth.getUser()"));
  assert.ok(fn.includes("MIN_INTERVAL_MS"));
  assert.ok(fn.includes("workstation_app_releases_sync_v1"));
  assert.ok(!fn.includes("verify_jwt = false"));
  assert.ok(!read("supabase/config.toml").includes("workstation-app-releases"), "a função mantém a verificação de JWT padrão");
});

test("a tela de atualizações usa o kit compartilhado e respeita a permissão", () => {
  const page = read("src/features/workstations/presentation/WorkstationsPage.tsx");
  const tab = read("src/features/workstations/presentation/UpdatesTab.tsx");
  assert.ok(page.includes('<UpdatesTab organizationId={activeOrganizationId} canManage={canUpdates} />'));
  assert.ok(page.includes('label: "Atualizações"'));
  assert.ok(tab.includes("canManage"), "ações só com permissão");
  for (const text of ["Atualizados", "Desatualizados", "Pendentes", "Baixando", "Instalando", "Com falha", "Versões publicadas", "Política de atualização da empresa"]) assert.ok(tab.includes(text), text);
  for (const rpc of ["workstation_updates_overview_v1", "workstation_update_check_request_v1", "workstation_update_policy_save_v1"]) assert.ok(read("src/features/workstations/infrastructure/screens.gateway.ts").includes(rpc), rpc);
  assert.ok(!/transition-all|duration-\d/.test(tab), "sem animação fora dos tokens");
});

test("pipeline do Windows: main publica só prévia; o estável exige promoção explícita e assinada", () => {
  const workflow = read(".github/workflows/build-union-world-windows.yml");
  const build = workflow.slice(workflow.indexOf("  build:"), workflow.indexOf("  promote:"));
  const promote = workflow.slice(workflow.indexOf("  promote:"));
  assert.ok(build.includes("latest-prerelease.json") && build.includes("--channel','prerelease'"));
  assert.ok(!/\$assets = @\([^)]*"output\/release\/latest\.json"/.test(build) && !build.includes("UnionWorld-Windows-Setup.exe#"), "o build não toca o canal estável");
  assert.ok(build.includes("e2e-update.ps1"), "a atualização real roda no CI");
  assert.ok(workflow.includes("promote_version") && promote.includes("release_tool verify"), "promoção confere a assinatura antes");
  assert.ok(promote.includes("--channel stable") && promote.includes("UnionWorld-Windows-Setup.exe#"));
  assert.ok(build.includes("UW_CODESIGN_PFX_BASE64") && build.includes("--require-authenticode"), "Authenticode opcional, pronto para o certificado");
  assert.ok(read("tools/union-world-windows/release-notes.txt").trim().split("\n").every(line => line.startsWith("- ") && line.length <= 302));
});
