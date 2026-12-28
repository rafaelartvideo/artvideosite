import test from "node:test";
import assert from "node:assert/strict";
import { applySequenceRules, optimizationWindow, stopNumbers } from "./route-optimization.mjs";

const stop = (id, extra = {}) => ({ id, address: id, kind: "delivery", priority: 0, ...extra });
const ids = result => result.stops.map(item => item.id);

test("paradas no mesmo endereço compartilham o número e ficam juntas", () => {
  const stops = [stop("a", { address: "Rua 1, 10" }), stop("b", { address: "Rua 2" }), stop("c", { address: "rua 1 10" })];
  assert.deepEqual(stopNumbers(stops), [1, 2, 1]);
  assert.deepEqual(ids(applySequenceRules(stops)), ["a", "c", "b"]);
});

test("coordenadas próximas contam como o mesmo endereço", () => {
  const stops = [stop("a", { latitude: -10.91111, longitude: -37.05001 }), stop("b", { latitude: -10.91112, longitude: -37.05002 })];
  assert.deepEqual(stopNumbers(stops), [1, 1]);
});

test("entrega nunca fica antes da coleta de que depende", () => {
  const stops = [stop("entrega", { dependsKey: "os1" }), stop("outra"), stop("coleta", { kind: "pickup", dependsKey: "os1" })];
  assert.deepEqual(ids(applySequenceRules(stops)), ["outra", "coleta", "entrega"]);
});

test("urgentes vão para o início, preservando a ordem sugerida entre si", () => {
  const stops = [stop("a"), stop("b", { priority: 2 }), stop("c", { priority: 1 }), stop("d", { priority: 2 })];
  assert.deepEqual(ids(applySequenceRules(stops)), ["b", "d", "a", "c"]);
});

test("ordem sem regras a aplicar não muda nem gera aviso", () => {
  const result = applySequenceRules([stop("a"), stop("b")]);
  assert.deepEqual(ids(result), ["a", "b"]);
  assert.deepEqual(result.notes, []);
});

test("parada sem horário recebe janela de um dia a partir da saída", () => {
  const departure = "2026-12-28T12:00:00.000Z";
  const open = optimizationWindow({}, departure);
  assert.equal(open.window_start, departure);
  assert.ok(Date.parse(open.window_end) - Date.parse(departure) <= 86_400_000);
  const set = optimizationWindow({ window_start: "2026-12-28T13:00:00Z", window_end: "2026-12-28T14:00:00Z" }, departure);
  assert.equal(set.window_end, "2026-12-28T14:00:00Z");
});
