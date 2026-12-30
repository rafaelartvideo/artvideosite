import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { liveJourneyState, journeyMapPositionState, serverNow, sinceLabel } from "./live-journeys.mjs";

const now = Date.parse("2026-12-24T12:00:00Z");
const at = seconds => new Date(now - seconds * 1000).toISOString();
const row = extra => ({ latitude: -10, longitude: -37, speed_mps: 8, last_seen_at: at(5), last_recorded_at: at(5), reported_at: at(20), gps_enabled: true, location_permission: true, ...extra });

test("distingue movimento, parado, sem sinal, sem conexão e GPS desligado", () => {
  assert.equal(liveJourneyState(row(), now), "moving");
  assert.equal(liveJourneyState(row({ speed_mps: 0 }), now), "stopped");
  assert.equal(liveJourneyState(row({ last_recorded_at: at(600) }), now), "no_signal");
  assert.equal(liveJourneyState(row({ last_seen_at: at(600), last_recorded_at: at(600), reported_at: at(600) }), now), "offline");
  assert.equal(liveJourneyState(row({ gps_enabled: false }), now), "gps_off");
});

test("reenvio de posições antigas não vira posição ao vivo", () => {
  assert.equal(liveJourneyState(row({ last_seen_at: at(2), last_recorded_at: at(1800) }), now), "no_signal");
});

test("usa o relógio do servidor", () => {
  assert.equal(serverNow(at(0), 1000, 31_000), now + 30_000);
  assert.equal(sinceLabel(at(90), now), "há 1 min");
  assert.equal(sinceLabel(null, now), "sem registro");
});

test("mapa de campo mostra os motoristas em jornada sem cadastro de rastreador", () => {
  const tab = readFileSync(new URL("../presentation/TabFieldTracking.tsx", import.meta.url), "utf8");
  assert.ok(tab.includes("<LiveJourneysPanel"));
  assert.ok(tab.includes('setSettingsDialog("diagnostics")'));
  assert.ok(tab.includes("<TrackingDiagnosticsDialog"));
  const sql = readFileSync(new URL("../../../../supabase/migrations/20261224180000_driver_integrated_gps.sql", import.meta.url), "utf8");
  assert.ok(sql.includes("not s.start_pending"), "lista ao vivo só com jornada iniciada e aberta");
});


test("velocidade ausente não significa parado; pacote velho não fica ao vivo", () => {
  assert.equal(liveJourneyState(row({speed_mps:null}), now), "unknown");
  assert.equal(journeyMapPositionState(row({is_sharing:true,speed_mps:null}),now), "unknown");
  assert.equal(journeyMapPositionState(row({is_sharing:true,speed_mps:0}),now), "stopped");
  assert.equal(journeyMapPositionState(row({is_sharing:true,last_recorded_at:at(300)}),now), "no_signal");
  assert.equal(journeyMapPositionState(row({is_sharing:true,last_recorded_at:at(-300)}),now), "no_signal");
});

test("mapa atualiza a idade sem depender de novos pontos; SDK não adormece durante a jornada", () => {
  const map = readFileSync(new URL("../presentation/JourneyMap.tsx", import.meta.url), "utf8");
  assert.match(map, /setInterval\(\(\)=>setNow\(Date.now\(\)\),5000\)/);
  assert.match(map, /journeyMapPositionState\(unit,now\)/);
  const app = readFileSync(new URL("../../../../apps/motorista/lib/modules/motorista/application/tracking.dart", import.meta.url), "utf8");
  assert.match(app, /stopDetection: false/);
  assert.match(app, /wakeLock: true/);
  assert.match(app, /buffer: true/);
  assert.match(app, /_authorizedShift != shift/);
});
