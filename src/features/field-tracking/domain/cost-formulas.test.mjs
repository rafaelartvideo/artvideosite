import test from "node:test";
import assert from "node:assert/strict";
import {
  billableMinutes, countAddresses, costSummaryText, driverPay, efficiencyFor, fuelQuantity, journeyCost,
  pickPayRule, priceFuelFor, roundMoney, splitConsolidated, variance, vehicleRates,
} from "./cost-formulas.mjs";

const rule = { is_active: true, pickup_amount: 10, delivery_amount: 15 };
const base = {
  km: 54, vehicle: { urban_kml: 12 }, priceFuel: "gasoline", fuelPrice: 6.19,
  vehicleCosts: { cost_mode: "detailed", maintenance_per_km: 0.25 },
  payRule: rule, pickups: 3, deliveries: 4, addresses: 5,
};

test("arredondamento monetário: metade para longe do zero, sem erro de ponto flutuante", () => {
  assert.equal(roundMoney(27.855), 27.86);
  assert.equal(roundMoney(4.5 * 6.19), 27.86);
  assert.equal(roundMoney(1.005), 1.01);
  assert.equal(roundMoney(-1.005), -1.01);
  assert.equal(roundMoney(0.1 + 0.2), 0.3);
  assert.equal(roundMoney("abc"), 0);
});

test("exemplo do pedido: 54 km, 3 coletas e 4 entregas", () => {
  const result = journeyCost(base);
  assert.equal(result.fuel, 27.86);
  assert.equal(result.maintenance, 13.5);
  assert.equal(result.pay, 90);
  assert.equal(result.total, 131.36);
  assert.equal(result.fuelQuantity, 4.5);
  assert.equal(result.costPerKm, 2.43);
  assert.equal(result.costPerOperation, 18.77);
  assert.equal(result.costPerAddress, 26.27);
  assert.equal(result.incomplete, false);
});

test("consumo ou preço ausentes deixam o combustível desconhecido, nunca zero", () => {
  const noPrice = journeyCost({ ...base, fuelPrice: null });
  assert.equal(noPrice.fuel, null);
  assert.equal(noPrice.incomplete, true);
  assert.equal(noPrice.total, 103.5);
  assert.match(noPrice.warnings.join(" "), /Preço do combustível/);
  const noConsumption = journeyCost({ ...base, vehicle: {} });
  assert.equal(noConsumption.fuel, null);
  assert.equal(noConsumption.fuelQuantity, null);
});

test("consumo urbano e rodoviário combinam por trecho; um só vale para os dois", () => {
  assert.equal(fuelQuantity({ km: 100, urban: 10, highway: 20, highwayShare: 0.5 }), 7.5);
  assert.equal(fuelQuantity({ km: 100, urban: null, highway: 20, highwayShare: 0 }), 5);
  assert.equal(fuelQuantity({ km: 100 }), null);
});

test("custo consolidado substitui o detalhamento, nunca soma os dois", () => {
  const rates = vehicleRates({ cost_mode: "consolidated", consolidated_per_km: 0.9, maintenance_per_km: 5, monthly_fixed: 1000, monthly_km: 1000 });
  assert.equal(rates.perKm, 0.9);
  assert.equal(rates.maintenance, 0);
  assert.equal(rates.fixed, 0);
  const result = journeyCost({ ...base, vehicleCosts: { cost_mode: "consolidated", consolidated_per_km: 0.9, maintenance_per_km: 5 } });
  // 54 km × 0,90 = 48,60 já com combustível: 27,86 aparece à parte e 20,74 ficam como demais custos.
  assert.equal(result.fuel, 27.86);
  assert.equal(result.consolidated, 20.74);
  assert.equal(result.maintenance, 0);
  assert.equal(result.vehicleTotal, 48.6);
  assert.equal(result.vehicleCostPerKm, 0.9);
  assert.equal(result.total, 138.6);
});

test("consolidado sem consumo ou preço continua completo, sem separar o combustível", () => {
  const result = journeyCost({ ...base, fuelPrice: null, vehicleCosts: { cost_mode: "consolidated", consolidated_per_km: 0.9 } });
  assert.equal(result.fuel, null);
  assert.equal(result.consolidated, 48.6);
  assert.equal(result.vehicleTotal, 48.6);
  assert.equal(result.incomplete, false);
  assert.match(result.warnings.join(" "), /dentro do custo consolidado/);
});

test("combustível acima do consolidado vale o combustível, sem resto e com aviso", () => {
  const result = journeyCost({ ...base, vehicleCosts: { cost_mode: "consolidated", consolidated_per_km: 0.3 } });
  assert.equal(result.consolidated, 0);
  assert.equal(result.vehicleTotal, 27.86);
  assert.match(result.warnings.join(" "), /supera o custo consolidado/);
  assert.deepEqual(splitConsolidated(10, 12), { remainder: 0, exceeded: true });
  assert.deepEqual(splitConsolidated(10, null), { remainder: 10, exceeded: false });
});

test("modo detalhado informa o custo do veículo por km já com combustível", () => {
  assert.equal(journeyCost(base).vehicleCostPerKm, 0.77);
});

test("rateio fixo usa a quilometragem média mensal", () => {
  const result = journeyCost({ ...base, vehicleCosts: { cost_mode: "detailed", monthly_fixed: 900, monthly_km: 1800, tyres_per_km: 0.1, depreciation_per_km: 0.2, other_per_km: 0.05 } });
  assert.equal(result.fixed, 27);
  assert.equal(result.tyres, 5.4);
  assert.equal(result.depreciation, 10.8);
  assert.equal(result.vehicleOther, 2.7);
});

test("remuneração combina operação, jornada, km e hora", () => {
  const pay = driverPay(
    { pickup_amount: 8, delivery_amount: 12, service_amount: 20, journey_amount: 50, km_amount: 0.4567, hour_amount: 18, hour_rounding: "quarter" },
    { pickups: 2, deliveries: 1, services: 1, km: 33.333, minutes: 131 },
  );
  assert.deepEqual(pay.items.map(item => [item.kind, item.amount]), [["pickup", 16], ["delivery", 12], ["service", 20], ["journey", 50], ["km", 15.22], ["hour", 40.5]]);
  assert.equal(pay.total, 153.72);
});

test("km e horas sem comprovação não geram pagamento; regra inativa não paga", () => {
  const all = { journey_amount: 0, km_amount: 1, hour_amount: 10, is_active: true };
  assert.equal(driverPay(all, { km: null, minutes: null }).total, 0);
  assert.equal(driverPay({ ...rule, is_active: false }, { pickups: 5 }).total, 0);
  assert.equal(driverPay(null, { pickups: 5 }).total, 0);
});

test("arredondamento e teto das horas", () => {
  assert.equal(billableMinutes(61, "minute"), 61);
  assert.equal(billableMinutes(61, "quarter"), 75);
  assert.equal(billableMinutes(61, "half"), 90);
  assert.equal(billableMinutes(61, "hour"), 120);
  assert.equal(billableMinutes(2000, "minute", 600), 600);
  assert.equal(billableMinutes(-5, "hour"), 0);
});

test("vigência: vale a regra mais recente até a data; mudança futura não afeta o passado", () => {
  const rules = [
    { id: "a", valid_from: "2026-01-01T03:00:00Z", created_at: "2026-01-01T10:00:00Z" },
    { id: "b", valid_from: "2026-03-01T03:00:00Z", created_at: "2026-02-20T10:00:00Z" },
    { id: "c", valid_from: "2026-03-01T03:00:00Z", created_at: "2026-02-21T10:00:00Z" },
  ];
  assert.equal(pickPayRule(rules, "2026-02-10T12:00:00Z").id, "a");
  assert.equal(pickPayRule(rules, "2026-03-02T12:00:00Z").id, "c");
  assert.equal(pickPayRule(rules, "2025-12-31T12:00:00Z"), null);
});

test("combustível e consumo por tipo de veículo", () => {
  assert.equal(priceFuelFor("flex"), "gasoline");
  assert.equal(priceFuelFor("flex", "ethanol"), "ethanol");
  assert.equal(priceFuelFor("electric"), "electric");
  assert.equal(priceFuelFor("other"), null);
  assert.deepEqual(efficiencyFor({ gnv_urban_kmm3: 13, urban_kml: 9 }, "gnv"), { urban: 13, highway: null });
  assert.deepEqual(efficiencyFor({ electric_kmkwh: 6 }, "electric"), { urban: 6, highway: 6 });
});

test("permissão sem remuneração: parcela oculta e sinalizada", () => {
  const result = journeyCost({ ...base, payHidden: true });
  assert.equal(result.pay, null);
  assert.equal(result.total, 41.36);
  assert.match(result.warnings.join(" "), /oculta/);
});

test("endereços distintos e diferença previsto x realizado", () => {
  assert.equal(countAddresses(["Rua A, 10", "rua a 10", "Av. São João, 5", "av sao joao 5", ""]), 2);
  assert.deepEqual(variance(100, 112.5), { difference: 12.5, percent: 12.5 });
  assert.deepEqual(variance(0, 10), { difference: 10, percent: null });
  assert.deepEqual(variance(null, 10), { difference: null, percent: null });
});

test("resumo copiável traz os totais", () => {
  const text = costSummaryText(journeyCost(base));
  assert.match(text, /Custo total: R\$\s131,36/);
  assert.match(text, /Combustível: R\$\s27,86/);
});
