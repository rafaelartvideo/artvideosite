import assert from "node:assert/strict";
import test from "node:test";
import { transformWithEsbuild } from "vite";
import { readFileSync } from "node:fs";

async function load(path) {
  const compiled = await transformWithEsbuild(readFileSync(path, "utf8"), path.split("/").pop(), { loader: "ts", format: "esm" });
  return import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));
}
const frames = await load("src/features/workstations/domain/frame-protocol.ts");
const format = await load("src/features/workstations/domain/screens-format.ts");
const hex = bytes => Buffer.from(bytes).toString("hex");

test("o cabeçalho do quadro é idêntico ao do agente (vetor compartilhado com o teste em C#)", () => {
  const chunk = frames.buildChunk(0x01020304, 0, 1, 1920, 1080, new Uint8Array([0xff]));
  assert.equal(hex(chunk.subarray(0, 16)), "55570101" + "01020304" + "0000" + "0001" + "0780" + "0438");
});

test("remonta quadros em partes, fora de ordem, e devolve o JPEG original", () => {
  const jpeg = Uint8Array.from({ length: 40 }, (_, i) => i);
  const parts = [0, 1, 2].map(i => frames.buildChunk(7, i, 3, 800, 600, jpeg.subarray(i * 15, Math.min(40, (i + 1) * 15))));
  const assembler = new frames.FrameAssembler();
  assert.equal(assembler.add(parts[2]), null);
  assert.equal(assembler.add(parts[0]), null);
  const done = assembler.add(parts[1]);
  assert.deepEqual([...done.jpeg], [...jpeg]);
  assert.equal(done.width, 800);
  assert.equal(done.frameId, 7);
});

test("descarta quadro incompleto quando chega um mais novo e ignora o atrasado", () => {
  const assembler = new frames.FrameAssembler();
  assert.equal(assembler.add(frames.buildChunk(10, 0, 2, 10, 10, new Uint8Array([1]))), null);
  const done = assembler.add(frames.buildChunk(11, 0, 1, 10, 10, new Uint8Array([9])));
  assert.deepEqual([...done.jpeg], [9]);
  assert.equal(assembler.add(frames.buildChunk(10, 1, 2, 10, 10, new Uint8Array([2]))), null);
});

test("rejeita mensagens fora do formato e partes duplicadas", () => {
  assert.equal(frames.parseChunk(new Uint8Array(8)), null);
  assert.equal(frames.parseChunk(new Uint8Array(20)), null);
  assert.equal(frames.parseChunk(frames.buildChunk(1, 5, 2, 1, 1, new Uint8Array([1]))), null);
  const assembler = new frames.FrameAssembler();
  assembler.add(frames.buildChunk(3, 0, 2, 1, 1, new Uint8Array([1])));
  assert.equal(assembler.add(frames.buildChunk(3, 0, 2, 1, 1, new Uint8Array([1]))), null);
});

test("mensagens de controle do computador são validadas e limitadas", () => {
  assert.deepEqual(frames.parseDeviceMessage('{"t":"hello","monitors":2,"monitor":1,"notice":"Aviso","encoder":"jpeg"}'), { t: "hello", monitors: 2, monitor: 1, notice: "Aviso", encoder: "jpeg" });
  assert.equal(frames.parseDeviceMessage("{nope"), null);
  assert.equal(frames.parseDeviceMessage('{"t":"x"}'), null);
  assert.equal(frames.parseDeviceMessage("a".repeat(3000)), null);
  assert.equal(frames.parseDeviceMessage('{"t":"stats","path":"hack"}').path, "unknown");
  assert.equal(frames.ackMessage(5), '{"t":"ack","id":5}');
  assert.equal(frames.monitorMessage(1), '{"t":"monitor","i":1}');
  assert.equal(frames.parseDeviceMessage('{"t":"hello","monitors":2,"monitor":1,"monitor_switch_ack":true}').monitorSwitchAck, true);
});

test("comparação de versões e detecção de desatualizado", () => {
  assert.ok(format.compareVersions("0.1.9", "0.1.10") < 0);
  assert.equal(format.compareVersions("1.0.0", "1.0"), 0);
  assert.equal(format.isOutdated("0.1.4", "0.1.20"), true);
  assert.equal(format.isOutdated("0.1.20", "0.1.20"), false);
  assert.equal(format.isOutdated(null, "0.1.20"), true);
  assert.equal(format.isOutdated("0.1.4", null), false);
});

test("validação da política de telas espelha os limites do banco", () => {
  const base = { capture_interval_seconds: 300, capture_max_width: 1280, capture_quality: 60, capture_retention_days: 30, capture_storage_limit_mb: 2048, live_max_fps: 8, live_max_width: 1280, live_quality: 60, live_max_kbps: 2500, live_max_sessions: 3, live_max_minutes: 60, notice_text: "Sua tela pode ser acompanhada pela empresa.", schedule_enabled: false, schedule: { days: [1], from: "08:00", to: "18:00", tz: "America/Sao_Paulo" } };
  assert.equal(format.validateScreenPolicy(base), null);
  assert.match(format.validateScreenPolicy({ ...base, capture_interval_seconds: 10 }), /intervalo/);
  assert.match(format.validateScreenPolicy({ ...base, notice_text: "curto" }), /aviso/);
  assert.match(format.validateScreenPolicy({ ...base, capture_retention_days: 365 }), /retenção/);
  assert.match(format.validateScreenPolicy({ ...base, schedule_enabled: true, schedule: { ...base.schedule, days: [] } }), /dia/);
  assert.match(format.validateScreenPolicy({ ...base, schedule_enabled: true, schedule: { ...base.schedule, from: "25:00" } }), /Horário/);
});

test("só permite assistir computadores online, liberados e sem sessão de outra pessoa", () => {
  const station = { online: true, live_allowed: true, session: null };
  assert.equal(format.canWatch(station, true), true);
  assert.equal(format.canWatch(station, false), false);
  assert.equal(format.canWatch({ ...station, online: false }, true), false);
  assert.equal(format.canWatch({ ...station, live_allowed: false }, true), false);
  assert.equal(format.canWatch({ ...station, session: { mine: false } }, true), false);
  assert.equal(format.canWatch({ ...station, session: { mine: true } }, true), true);
});

test("vídeo: perda, taxa de bits e quadros saem da diferença entre leituras e nunca ficam negativos", () => {
  const a = { bytes: 100_000, packets: 1000, lost: 10, frames: 100, at: 10_000 };
  const b = { bytes: 400_000, packets: 1900, lost: 110, frames: 120, at: 12_000 };
  const sample = frames.videoRxSample(a, b);
  assert.equal(sample.loss, 0.1); // 100 perdidos de 1000 esperados
  assert.equal(sample.kbps, 1200); // 300 000 B em 2 s
  assert.equal(sample.fps, 10);
  assert.deepEqual(frames.videoRxSample(null, b), { loss: 0, kbps: 0, fps: 0 });
  assert.deepEqual(frames.videoRxSample(b, a), { loss: 0, kbps: 0, fps: 0 }); // relógio voltou
  assert.equal(frames.videoRxSample(b, { ...b, at: 14_000, bytes: 0, packets: 0, lost: 0, frames: 0 }).kbps, 0); // contador reiniciado
});

test("a mensagem rx limita os valores e é aceita pelo formato do agente", () => {
  assert.deepEqual(JSON.parse(frames.rxMessage(2, -5, 99_999_999)), { t: "rx", loss: 1, jitter: 0, rtt: 60000 });
  assert.deepEqual(JSON.parse(frames.rxMessage(0.05, 12.4, 33.6)), { t: "rx", loss: 0.05, jitter: 12, rtt: 34 });
});

test("o visualizador pede VP8 (só recepção) e mantém o canal de dados como alternativa", () => {
  const viewer = readFileSync("src/features/workstations/infrastructure/live-viewer.ts", "utf8");
  const tab = readFileSync("src/features/workstations/presentation/LiveViewerDialog.tsx", "utf8");
  assert.ok(viewer.includes('addTransceiver("video", { direction: "recvonly" })') && viewer.includes("video/vp8"));
  assert.ok(viewer.includes("setCodecPreferences") && viewer.includes("pc.ontrack"));
  assert.ok(viewer.includes('createDataChannel("uw"') && viewer.includes("sendVideoReport"));
  assert.ok(tab.includes("<video ref={bindVideo} autoPlay muted playsInline") && tab.includes('status.encoder === "jpeg"'));
});

test("mecanismo de captura: opções, nome do efetivo e agente anterior sem informação", () => {
  assert.deepEqual(format.CAPTURE_OPTIONS.map(option => option.value), ["auto", "wgc", "dxgi", "gdi"]);
  assert.equal(format.captureLabel("wgc", false), "Windows Graphics Capture · sem borda");
  assert.equal(format.captureLabel("wgc", true), "Windows Graphics Capture · com borda do Windows");
  assert.equal(format.captureLabel("dxgi", false), "DXGI Desktop Duplication");
  assert.equal(format.captureLabel("gdi"), "GDI");
  assert.equal(format.captureLabel(undefined), "—");
  const stats = frames.parseDeviceMessage(JSON.stringify({ t: "stats", encoder: "x", capture: "dxgi", border: false }));
  assert.equal(stats.capture, "dxgi");
  assert.equal(stats.border, false);
  assert.equal(frames.parseDeviceMessage(JSON.stringify({ t: "stats", capture: "<script>" })).capture, undefined);
});

test("estatísticas separam o mecanismo configurado, o efetivo e o motivo da reserva", () => {
  const stats = frames.parseDeviceMessage(JSON.stringify({ t: "stats", encoder: "x", capture: "wgc", capture_requested: "dxgi", capture_note: "acesso negado [0x80070005]", border: false }));
  assert.equal(stats.captureRequested, "dxgi");
  assert.deepEqual(format.captureStats("dxgi", stats), [["Captura configurada", "DXGI Desktop Duplication"], ["Captura em uso", "Windows Graphics Capture · sem borda"], ["Motivo da reserva", "acesso negado [0x80070005]"]]);
  assert.deepEqual(format.captureStats("auto", { capture: "wgc", captureRequested: "auto" }), [["Captura configurada", "Automático"], ["Captura em uso", "Windows Graphics Capture"]]);
  assert.equal(format.captureStats("gdi", { capture: "dxgi", captureRequested: "dxgi" })[0][1], "GDI · aplicando…");
  assert.match(format.captureStats("dxgi", { capture: "wgc" })[2][1], /atualize o aplicativo/);
});
