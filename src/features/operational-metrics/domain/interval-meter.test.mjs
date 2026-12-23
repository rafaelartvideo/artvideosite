import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

async function load(path) {
  const compiled = await transformWithEsbuild(readFileSync(path, "utf8"), path.split("/").pop(), { loader: "ts" });
  return import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));
}
const { createIntervalMeter, nextCheckpointDelayMs } = await load("src/features/operational-metrics/domain/interval-meter.ts");
const { normalizePolicy, validatePolicy, OPENING_POLICY_DEFAULTS, policyChanged } = await load("src/features/operational-metrics/domain/metric-policy.ts");
const { formatDuration, formatPercent } = await load("src/features/operational-metrics/domain/format-duration.ts");

const S = 1000;
const make = (extra = {}) => createIntervalMeter({ now: 0, idleThresholdMs: 60 * S, countBackground: true, trackSteps: true, initialStep: "customer", ...extra });

test("tempo com interação recente é ativo e passa a inativo após o limite", () => {
  const meter = make();
  const snap = meter.snapshot(100 * S);
  assert.equal(snap.active_ms, 60 * S);
  assert.equal(snap.idle_ms, 40 * S);
  assert.equal(snap.total_ms, 100 * S);
});

test("interação reinicia a contagem de inatividade sem contar o mesmo intervalo duas vezes", () => {
  const meter = make();
  meter.interact(30 * S);
  const snap = meter.snapshot(150 * S);
  // 0-30 ativo; 30-90 ativo (limite 60s após a interação); 90-150 inativo
  assert.equal(snap.active_ms, 90 * S);
  assert.equal(snap.idle_ms, 60 * S);
  assert.equal(snap.total_ms, 150 * S);
});

test("segundo plano é categoria própria e não soma a ativo ou inativo", () => {
  const meter = make();
  meter.setVisible(false, 10 * S);
  meter.setVisible(true, 70 * S);
  const snap = meter.snapshot(80 * S);
  assert.equal(snap.background_ms, 60 * S);
  assert.equal(snap.active_ms, 20 * S); // 0-10 e 70-80 (voltar à aba conta como presença)
  assert.equal(snap.idle_ms, 0);
  assert.equal(snap.total_ms, 80 * S);
});

test("quando a política não conta segundo plano, o intervalo fica fora do total", () => {
  const meter = make({ countBackground: false });
  meter.setVisible(false, 10 * S);
  meter.setVisible(true, 70 * S);
  const snap = meter.snapshot(80 * S);
  assert.equal(snap.background_ms, 0);
  assert.equal(snap.excluded_ms, 60 * S);
  assert.equal(snap.total_ms, 20 * S);
});

test("processamento do sistema não é inatividade do usuário e devolve o controle ao terminar", () => {
  const meter = make({ idleThresholdMs: 10 * S });
  meter.beginBusy("upload", 5 * S);
  meter.endBusy("upload", 65 * S); // 60s esperando o sistema (superior ao limite de inatividade)
  const snap = meter.snapshot(70 * S);
  assert.equal(snap.processing_ms, 60 * S);
  assert.equal(snap.idle_ms, 0);
  assert.equal(snap.active_ms, 10 * S); // 0-5 e 65-70
});

test("segundo plano tem precedência sobre processamento", () => {
  const meter = make();
  meter.beginBusy("save", 0);
  meter.setVisible(false, 10 * S);
  meter.setVisible(true, 40 * S);
  meter.endBusy("save", 50 * S);
  const snap = meter.snapshot(50 * S);
  assert.equal(snap.processing_ms, 20 * S);
  assert.equal(snap.background_ms, 30 * S);
  assert.equal(snap.total_ms, 50 * S);
});

test("etapas dividem o tempo sem sobrepor e somam os totais", () => {
  const meter = make();
  meter.setStep("equipment", 40 * S);
  meter.beginBusy("save", 80 * S);
  meter.setStep("submit", 90 * S);
  const snap = meter.snapshot(100 * S);
  const sum = key => Object.values(snap.steps).reduce((total, step) => total + step[key], 0);
  assert.equal(sum("a"), snap.active_ms);
  assert.equal(sum("i"), snap.idle_ms);
  assert.equal(sum("b"), snap.background_ms);
  assert.equal(sum("p"), snap.processing_ms);
  assert.equal(snap.steps.customer.a, 40 * S);
  assert.equal(snap.steps.submit.p, 10 * S);
});

test("invariante: total igual ao tempo decorrido para qualquer sequência de eventos", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 200; run++) {
    const meter = make({ idleThresholdMs: 5 * S });
    let now = 0;
    for (let i = 0; i < 60; i++) {
      now += Math.floor(random() * 20 * S);
      const pick = Math.floor(random() * 6);
      if (pick === 0) meter.interact(now);
      else if (pick === 1) meter.setVisible(random() > 0.5, now);
      else if (pick === 2) meter.beginBusy("k" + Math.floor(random() * 3), now);
      else if (pick === 3) meter.endBusy("k" + Math.floor(random() * 3), now);
      else if (pick === 4) meter.setStep(["customer", "equipment", "media", "problem"][Math.floor(random() * 4)], now);
      else meter.snapshot(now);
    }
    now += 3 * S;
    const snap = meter.snapshot(now);
    assert.ok(Math.abs(snap.total_ms + snap.excluded_ms - now) <= 1, `run ${run}: ${snap.total_ms} vs ${now}`);
    const stepTotal = Object.values(snap.steps).reduce((t, s) => t + s.a + s.i + s.b + s.p, 0);
    assert.ok(Math.abs(stepTotal - snap.total_ms) <= 8, `etapas ${stepTotal} vs ${snap.total_ms}`);
  }
});

test("retomada soma ao acumulado e relógio que regride é ignorado", () => {
  const meter = make({ initial: { active_ms: 5 * S, idle_ms: 2 * S, steps: { customer: { a: 5 * S, i: 2 * S, b: 0, p: 0 } } } });
  meter.snapshot(10 * S);
  const regress = meter.snapshot(4 * S);
  assert.equal(regress.total_ms, 7 * S + 10 * S);
  assert.equal(regress.steps.customer.a, 15 * S);
});

test("sem acompanhamento de etapas nenhum detalhe por etapa é gerado", () => {
  const meter = make({ trackSteps: false });
  meter.setStep("equipment", 5 * S);
  assert.deepEqual(meter.snapshot(10 * S).steps, {});
});

test("checkpoints são adaptativos e espaçados", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 10].map(n => nextCheckpointDelayMs(n, false)), [15000, 30000, 60000, 120000, 120000, 120000]);
  assert.equal(nextCheckpointDelayMs(0, true), 300000);
  // Mesmo em uma sessão de uma hora o envio é de poucas dezenas de requisições, nunca uma por segundo.
  let elapsed = 0, requests = 0;
  while (elapsed < 3600 * S) { elapsed += nextCheckpointDelayMs(requests, false); requests++; }
  assert.ok(requests <= 35);
});

test("política: padrão de 60 s, limites razoáveis e metas coerentes", () => {
  const policy = normalizePolicy({});
  assert.equal(policy.idle_threshold_seconds, 60);
  assert.equal(validatePolicy(policy), null);
  assert.match(validatePolicy({ ...policy, idle_threshold_seconds: 5 }), /inatividade/);
  assert.match(validatePolicy({ ...policy, idle_threshold_seconds: 601 }), /inatividade/);
  assert.match(validatePolicy({ ...policy, abandon_after_seconds: 60 }), /abandono/);
  assert.match(validatePolicy({ ...policy, retention_days: 3 }), /retenção/);
  assert.match(validatePolicy({ ...policy, goal_total_seconds: 10 }), /tempo total/);
  assert.match(validatePolicy({ ...policy, goal_total_seconds: 120, goal_active_seconds: 300 }), /não pode superar/);
  assert.equal(validatePolicy({ ...policy, goal_total_seconds: 300, goal_active_seconds: 120 }), null);
  assert.equal(normalizePolicy({ goal_total_seconds: "" }).goal_total_seconds, null);
  assert.equal(policyChanged(OPENING_POLICY_DEFAULTS, { ...OPENING_POLICY_DEFAULTS, version: 9 }), false);
  assert.equal(policyChanged(OPENING_POLICY_DEFAULTS, { ...OPENING_POLICY_DEFAULTS, track_steps: false }), true);
});

test("formatação de duração em pt-BR", () => {
  assert.equal(formatDuration(45_000), "45 s");
  assert.equal(formatDuration(65_000), "1 min 05 s");
  assert.equal(formatDuration(3_720_000), "1 h 02 min");
  assert.equal(formatDuration(null), "—");
  assert.equal(formatPercent(1, 4), "25%");
  assert.equal(formatPercent(1, 0), "—");
});
