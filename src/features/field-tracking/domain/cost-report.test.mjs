import test from "node:test";
import assert from "node:assert/strict";
import { costReportCsv, summarizeCostReport, summarizePay } from "./cost-report.mjs";

const row = (driver, total, extra = {}) => ({
  ended_at: "2026-12-28T12:00:00Z", driver_id: driver, driver, vehicle_id: "v1", vehicle: "Van", plate: "ABC1D23", planned: null,
  cost: { total, km: 10, fuel: 0.1, pay: 0.2, operations: 2, pickups: 1, deliveries: 1, tolls: 1, parking: 0, food: 0, otherExpenses: 0, ...extra },
});

test("totais somam em centavos e calculam médias", () => {
  const report = summarizeCostReport([row("a", 0.1), row("a", 0.2), row("b", 100)]);
  assert.equal(report.total, 100.3);
  assert.equal(report.fuel, 0.3);
  assert.equal(report.pay, 0.6);
  assert.equal(report.km, 30);
  assert.equal(report.costPerKm, 3.34);
  assert.equal(report.costPerOperation, 16.72);
  assert.equal(report.pickups, 3);
  assert.deepEqual(report.byDriver.map(group => [group.label, group.total, group.journeys]), [["b", 100, 1], ["a", 0.3, 2]]);
});

test("previsto x realizado só compara jornadas com previsão", () => {
  const report = summarizeCostReport([{ ...row("a", 110), planned: { total: 100 } }, row("b", 500)]);
  assert.deepEqual(report.comparison, { journeys: 1, planned: 100, actual: 110, difference: 10, percent: 10 });
  assert.equal(summarizeCostReport([row("b", 500)]).comparison.difference, null);
});

test("remuneração separa aguardando, a receber e pago, com pagamento parcial", () => {
  const items = [
    { status: "computed", amount: 10 }, { status: "approved", amount: 20 },
    { status: "approved", amount: 90, financial_entry_id: "e1" }, { status: "cancelled", amount: 999 },
  ];
  assert.deepEqual(summarizePay(items, [{ amount: 90, settled: 30, status: "approved" }]), { awaiting: 10, toLaunch: 20, toReceive: 80, paid: 30 });
});

test("CSV usa vírgula decimal, não vira fórmula e oculta remuneração", () => {
  const csv = costReportCsv([row("=SOMA(1)", 12.5)], false);
  assert.match(csv, /;'=SOMA\(1\);/);
  assert.match(csv, /;12,5;/);
  assert.doesNotMatch(csv, /Remuneração/);
});
