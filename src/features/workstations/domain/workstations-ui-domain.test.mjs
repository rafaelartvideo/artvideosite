import assert from "node:assert/strict";
import test from "node:test";
import { transformWithEsbuild } from "vite";
import { readFileSync } from "node:fs";

async function load(name) {
  const compiled = await transformWithEsbuild(readFileSync(`src/features/workstations/domain/${name}.ts`, "utf8"), `${name}.ts`, { loader: "ts", format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));
}
const remote = await load("remote-protocol");
const state = await load("live-state");
const table = await load("stations-table");
const screens = await load("screens-format");

test("ponteiro: considera as faixas pretas, sem distorcer, inclusive em monitor vertical", () => {
  const element = { width: 800, height: 600 };
  assert.deepEqual(remote.normalizedPoint(400, 300, element, { width: 1920, height: 1080 }), { x: 0.5, y: 0.5 });
  assert.equal(remote.normalizedPoint(400, 10, element, { width: 1920, height: 1080 }), null, "faixa preta não vira clique");
  assert.deepEqual(remote.normalizedPoint(400, 10, element, { width: 1920, height: 1080 }, true), { x: 0.5, y: 0 }, "arraste é limitado à borda");
  assert.deepEqual(remote.normalizedPoint(400, 300, element, { width: 1080, height: 1920 }), { x: 0.5, y: 0.5 });
  assert.equal(remote.normalizedPoint(100, 300, element, { width: 1080, height: 1920 }), null);
  assert.equal(remote.normalizedPoint(1, 1, element, { width: 0, height: 0 }), null);
});

test("comandos: teclas com modificadores e blocos de arquivo no formato do agente", () => {
  const event = { code: "KeyC", key: "c", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false };
  assert.deepEqual(JSON.parse(remote.keyMessage("kd", event)), { t: "in", k: "kd", c: "KeyC", key: "c", m: 5 });
  assert.deepEqual(JSON.parse(remote.pointerMessage("wh", { x: 0, y: 1 }, { dx: 0, dy: 120.4 })), { t: "in", k: "wh", x: 0, y: 1, dy: 120 });
  const chunk = remote.packFileChunk(7, new Uint8Array([1, 2, 3]));
  assert.deepEqual([...chunk], [0x55, 0x46, 0, 0, 0, 7, 1, 2, 3]);
  const parsed = remote.parseFileChunk(chunk.buffer);
  assert.equal(parsed.id, 7);
  assert.deepEqual([...parsed.data], [1, 2, 3]);
  assert.equal(remote.parseFileChunk(new Uint8Array([1, 2, 3, 4, 5, 6, 7]).buffer), null);
});

test("estado do cartão: 'Ao vivo' somente com quadros recebidos; suporte espera autorização", () => {
  const base = { online: true, session: null };
  assert.equal(state.stationLiveState(base), "online");
  assert.equal(state.stationLiveState({ ...base, online: false }), "offline");
  assert.equal(state.stationLiveState({ online: true, session: { status: "requested" } }), "connecting");
  assert.equal(state.stationLiveState({ online: true, session: { status: "active", receiving: false } }), "negotiating");
  assert.equal(state.stationLiveState({ online: true, session: { status: "active", mode: "support", consent: null } }), "awaiting_consent");
  assert.equal(state.stationLiveState({ online: true, session: { status: "active", receiving: true } }), "streaming");
  assert.equal(state.viewerLiveState("connecting"), "negotiating");
  // conexão, início da captura e vídeo são estados diferentes
  assert.equal(state.viewerLiveState("starting_capture"), "starting");
  assert.equal(state.LIVE_STATE_LABELS.starting, "Iniciando captura");
  assert.equal(state.viewerLiveState("live"), "streaming");
});

test("captura antiga: três intervalos, no mínimo quinze minutos", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  assert.equal(state.isStaleCapture("2026-12-24T11:50:00Z", 60, now), false);
  assert.equal(state.isStaleCapture("2026-12-24T11:40:00Z", 60, now), true);
  assert.equal(state.isStaleCapture("2026-12-24T10:00:00Z", 3600, now), false);
});

test("tabela de estações: busca sem acento, filtros e ordenação estável pelo nome", () => {
  const item = (name, extra = {}) => ({ id: name, name, hostname: null, windowsUser: null, version: "0.1.11", online: true, lastSeenAt: null, cpuPct: null, ramMb: null,
    print: true, monitoring: false, live: false, capture: false, remote: false, streaming: false, outdated: false, ...extra });
  const items = [item("PC 10", { online: false, ramMb: 100 }), item("PC 2", { windowsUser: "João", version: "0.1.20", outdated: false }), item("Balcão", { outdated: true, streaming: true, remote: true })];
  const filter = patch => table.filterStations(items, { ...table.EMPTY_STATION_FILTERS, ...patch }).map(i => i.name);
  assert.deepEqual(filter({ search: "joao" }), ["PC 2"]);
  assert.deepEqual(filter({ search: "balcao" }), ["Balcão"]);
  assert.deepEqual(filter({ status: "offline" }), ["PC 10"]);
  assert.deepEqual(filter({ status: "outdated" }), ["Balcão"]);
  assert.deepEqual(filter({ status: "streaming" }), ["Balcão"]);
  assert.deepEqual(filter({ feature: "remote" }), ["Balcão"]);
  assert.deepEqual(filter({ version: "0.1.20" }), ["PC 2"]);
  assert.deepEqual(table.sortStations(items, "name").map(i => i.name), ["Balcão", "PC 2", "PC 10"]);
  assert.deepEqual(table.sortStations(items, "status").map(i => i.name), ["Balcão", "PC 2", "PC 10"]);
  assert.equal(table.sortStations(items, "memory")[0].name, "PC 10");
  assert.equal(table.stationVersions(items)[0], "0.1.20");
});

test("limites da política: nativa, até 60 FPS e 50000 kbps", () => {
  const policy = { notice_text: "Sua tela está sendo visualizada.", capture_interval_seconds: 300, capture_max_width: 1280, capture_quality: 60, capture_retention_days: 7,
    capture_storage_limit_mb: 1024, live_max_fps: 60, live_max_width: 0, live_quality: 60, live_max_kbps: 50000, live_max_sessions: 2, live_max_minutes: 30,
    schedule_enabled: false, schedule: { days: [1], from: "08:00", to: "18:00", tz: "America/Sao_Paulo" } };
  assert.equal(screens.validateScreenPolicy(policy), null);
  assert.ok(screens.validateScreenPolicy({ ...policy, live_max_fps: 61 }));
  assert.ok(screens.validateScreenPolicy({ ...policy, live_max_width: 320 }));
  assert.ok(screens.validateScreenPolicy({ ...policy, live_max_kbps: 50001 }));
});

test("suporte remoto só é oferecido quando permitido, liberado no computador e livre", () => {
  const station = { online: true, live_allowed: true, remote_allowed: true, session: null };
  assert.equal(screens.canSupport(station, true, true), true);
  assert.equal(screens.canSupport(station, true, false), false);
  assert.equal(screens.canSupport({ ...station, remote_allowed: false }, true, true), false);
  assert.equal(screens.canSupport({ ...station, session: { mine: false } }, true, true), false);
  assert.equal(screens.canSupport({ ...station, online: false }, true, true), false);
});

const failure = await load("live-failure");

test("a negociação que não termina diz em qual etapa parou", () => {
  const code = snapshot => failure.negotiationFailure(snapshot).code;
  assert.equal(code({ answered: false, iceState: "new", connectionState: "new" }), "no_answer");
  assert.equal(code({ answered: true, iceState: "checking", connectionState: "connecting" }), "ice_failed");
  assert.equal(code({ answered: true, iceState: "connected", connectionState: "connecting" }), "secure_failed");
  assert.equal(code({ answered: true, iceState: "completed", connectionState: "connected" }), "channel_not_opened");
});

test("canal aberto sem vídeo separa captura não iniciada de quadro que não chegou", () => {
  assert.equal(failure.firstFrameFailure(false).code, "capture_not_started");
  const noVideo = failure.firstFrameFailure(true, "acesso negado [0x80070005]");
  assert.equal(noVideo.code, "no_video");
  assert.ok(noVideo.message.includes("Captura: acesso negado [0x80070005]."));
});

test("os motivos do agente e do banco são explicados e só os passageiros são repetidos", () => {
  for (const reason of ["no_offer", "connect_timeout", "channel_timeout", "connection_failed", "stalled", "error", "capture_failed", "encoder_failed"]) assert.equal(failure.endReason(reason).retry, true, reason);
  for (const reason of ["not_accepted", "consent_denied", "policy_denied", "permission_lost", "local_user", "time_limit", "replaced"]) assert.equal(failure.endReason(reason).retry, false, reason);
  assert.equal(failure.endReason("toString"), null);
  assert.equal(failure.endReason(null), null);
  // o banco só grava até 60 caracteres de motivo
  for (const reason of ["no_answer", "ice_failed", "secure_failed", "channel_not_opened", "capture_not_started", "no_video"]) assert.match(reason, /^[a-z_]{1,60}$/);
  // o visualizador espera o aceite por mais que um sincronismo (60 s) e menos que o limite do banco (90 s)
  assert.ok(failure.DEVICE_WAIT_TIMEOUT_MS > 60_000 && failure.DEVICE_WAIT_TIMEOUT_MS < 90_000);
});
