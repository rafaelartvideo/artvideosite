import assert from "node:assert/strict";
import test from "node:test";
import { transformWithEsbuild } from "vite";
import { readFileSync } from "node:fs";

async function load(name) {
  const compiled = await transformWithEsbuild(readFileSync(`src/features/workstations/domain/${name}.ts`, "utf8"), `${name}.ts`, { loader: "ts", format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));
}
const health = await load("health-format");
const state = await load("live-state");
const table = await load("stations-table");
const failure = await load("live-failure");

const failing = { id: "a", at: null, pilot: false, status: "degraded", down: [{ service: "control", reason: "probe_lost" }] };

test("computador no ar com serviço indisponível não aparece como plenamente online", () => {
  const faults = health.faultsOf(true, failing);
  assert.equal(faults.length, 1);
  assert.equal(health.faultText(faults[0]), "Avisos em tempo real: o canal está aberto, mas os avisos não chegam");
  assert.equal(state.stationLiveState({ online: true, degraded: faults.length > 0, session: null }), "degraded");
  assert.equal(state.LIVE_STATE_LABELS.degraded, "Online com falha");
});

test("fora do ar ou sem informação recente, não se inventa falha", () => {
  assert.deepEqual(health.faultsOf(false, failing), []);
  assert.deepEqual(health.faultsOf(true, { ...failing, status: "unknown" }), []);
  assert.deepEqual(health.faultsOf(true, undefined), []);
  assert.equal(state.stationLiveState({ online: false, degraded: true, session: null }), "offline");
});

test("filtro 'Online com falha' separa as estações com serviço indisponível", () => {
  const item = { name: "PC", hostname: null, windowsUser: null, version: "0.1.32", online: true, print: true, monitoring: true, live: false, capture: false, remote: false, streaming: false, outdated: false };
  const items = [{ ...item, id: "a", degraded: true }, { ...item, id: "b", degraded: false }];
  const filtered = table.filterStations(items, { ...table.EMPTY_STATION_FILTERS, status: "degraded" });
  assert.deepEqual(filtered.map(row => row.id), ["a"]);
});

test("histórico mostra o que caiu, o que voltou e o tempo de recuperação", () => {
  const event = (type, detail) => ({ id: 1, type, at: "2026-12-31T10:00:00Z", detail });
  const fallback = type => `evento ${type}`;
  assert.equal(health.diagnosticEventText(event("device.connection_lost", { service: "print", reason: "port_busy" }), fallback), "Impressão caiu (porta local ocupada)");
  assert.equal(health.diagnosticEventText(event("device.connection_restored", { service: "server", seconds: 95 }), fallback), "Conexão com o CRM voltou após 1 min 35 s");
  assert.equal(health.diagnosticEventText(event("device.boot", {}), fallback), "evento device.boot");
});

test("telas usam a saúde dos serviços e a prévia por computador pede confirmação", () => {
  for (const file of ["OverviewTab", "StationsTab", "LiveTab"]) {
    const source = readFileSync(`src/features/workstations/presentation/${file}.tsx`, "utf8");
    assert.ok(source.includes("useStationHealth(organizationId)"), file);
    assert.ok(source.includes("HealthUnavailable"), file);
  }
  const updates = readFileSync("src/features/workstations/presentation/UpdatesTab.tsx", "utf8");
  assert.ok(updates.includes("setStationPilot(ask.id, ask.pilot)"));
  assert.ok(updates.includes("pilotAsk && <ConfirmDialog"));
});

test("diagnóstico descreve todo encerramento gravado e não quebra com código desconhecido", () => {
  const codes = ["viewer_closed", "ended", "reconnect", "failed", "no_answer", "ice_failed", "secure_failed", "channel_not_opened", "capture_not_started", "no_video",
    "station_disabled", "maintenance", "policy_changed", "time_limit", "connection_failed"];
  for (const code of codes) assert.ok(!failure.describeEndReason(code).includes("código"), code);
  assert.equal(failure.describeEndReason("codigo_de_uma_versao_futura"), "Encerrada (código codigo_de_uma_versao_futura)");
  assert.equal(failure.describeEndReason("toString"), "Encerrada (código toString)");
  const dialog = readFileSync("src/features/workstations/presentation/DiagnosticsDialog.tsx", "utf8");
  assert.ok(dialog.includes("describeEndReason(session.end_reason)") && !dialog.includes("endReason(session"));
});
