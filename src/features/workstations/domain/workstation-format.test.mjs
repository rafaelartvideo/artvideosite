import assert from "node:assert/strict";
import test from "node:test";
import { transformWithEsbuild } from "vite";
import { readFileSync } from "node:fs";

const source = readFileSync("src/features/workstations/domain/workstation-format.ts", "utf8");
const compiled = await transformWithEsbuild(source, "workstation-format.ts", { loader: "ts", format: "esm" });
const mod = await import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));

test("formatSeconds apresenta tempos legíveis e não inventa dado", () => {
  assert.equal(mod.formatSeconds(null), "—");
  assert.equal(mod.formatSeconds(undefined), "—");
  assert.equal(mod.formatSeconds(45), "45 s");
  assert.equal(mod.formatSeconds(600), "10 min");
  assert.equal(mod.formatSeconds(3725), "1 h 02 min");
});

test("formatLastSeen descreve a última conexão", () => {
  const now = Date.parse("2026-12-23T12:00:00Z");
  assert.equal(mod.formatLastSeen(null, now), "Nunca conectou");
  assert.equal(mod.formatLastSeen("2026-12-23T11:59:30Z", now), "agora há pouco");
  assert.equal(mod.formatLastSeen("2026-12-23T11:30:00Z", now), "há 30 min");
  assert.equal(mod.formatLastSeen("2026-12-23T07:00:00Z", now), "há 5 h");
  assert.equal(mod.formatLastSeen("2026-12-20T12:00:00Z", now), "há 3 d");
});

test("validatePolicy repete os limites do banco", () => {
  const ok = { heartbeat_seconds: 60, idle_threshold_seconds: 300, retention_days: 90 };
  assert.equal(mod.validatePolicy(ok), null);
  assert.match(mod.validatePolicy({ ...ok, heartbeat_seconds: 29 }), /30 e 600/);
  assert.match(mod.validatePolicy({ ...ok, idle_threshold_seconds: 59 }), /60 e 3600/);
  assert.match(mod.validatePolicy({ ...ok, retention_days: 366 }), /7 e 365/);
  assert.match(mod.validatePolicy({ ...ok, retention_days: 7.5 }), /7 e 365/);
});

test("todo evento do dispositivo e da gestão tem rótulo em português", () => {
  for (const type of ["workstation.enrolled", "workstation.revoked", "device.boot", "device.lock", "device.inventory_changed"]) {
    assert.notEqual(mod.eventLabel(type), type);
  }
  assert.equal(mod.eventLabel("desconhecido"), "desconhecido");
});
