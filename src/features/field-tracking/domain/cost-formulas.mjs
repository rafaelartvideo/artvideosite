// Fórmulas únicas de custo e remuneração da logística.
// O banco (private.logistics_pay_breakdown e private.logistics_journey_cost) repete estas regras para os
// valores oficiais; os testes usam os mesmos casos nos dois lados. Alterar aqui exige alterar lá.

/** Arredonda para centavos, metade para longe do zero (mesmo critério do numeric do Postgres). */
export function roundMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const cents = Math.round(Number((Math.abs(number) * 100).toFixed(6)));
  return (number < 0 ? -cents : cents) / 100;
}

export const sumMoney = values => roundMoney(values.reduce((total, value) => total + Math.round(Number(value ?? 0) * 100), 0) / 100);
const positive = value => Number.isFinite(Number(value)) && value !== null && value !== "" && Number(value) > 0;
const amount = value => (positive(value) ? Number(value) : 0);

export const PRICE_FUELS = ["gasoline", "ethanol", "diesel", "gnv", "electric"];
export const FUEL_LABELS = {
  gasoline: "Gasolina", ethanol: "Etanol", diesel: "Diesel", gnv: "GNV", electric: "Energia elétrica",
  flex: "Flex", hybrid: "Híbrido", other: "Outro",
};
export const fuelUnit = fuel => (fuel === "gnv" ? "m³" : fuel === "electric" ? "kWh" : "L");

/** Combustível cujo preço vale para o veículo. Flex e híbrido usam gasolina, salvo escolha no cadastro. */
export function priceFuelFor(fuelType, preferred) {
  if (PRICE_FUELS.includes(preferred)) return preferred;
  if (PRICE_FUELS.includes(fuelType)) return fuelType;
  return fuelType === "flex" || fuelType === "hybrid" ? "gasoline" : null;
}

/** Consumo do veículo para o combustível escolhido, em km por unidade. */
export function efficiencyFor(vehicle, priceFuel) {
  if (!vehicle) return { urban: null, highway: null };
  const pick = (urban, highway) => ({
    urban: positive(urban) ? Number(urban) : null,
    highway: positive(highway) ? Number(highway) : null,
  });
  if (priceFuel === "gnv") return pick(vehicle.gnv_urban_kmm3, vehicle.gnv_highway_kmm3);
  if (priceFuel === "electric") return pick(vehicle.electric_kmkwh, vehicle.electric_kmkwh);
  return pick(vehicle.urban_kml, vehicle.highway_kml);
}

/** Quantidade consumida. Sem consumo cadastrado devolve null: nunca é tratado como zero. */
export function fuelQuantity({ km, urban, highway, highwayShare = 0 }) {
  if (!Number.isFinite(km) || km < 0) return null;
  const city = positive(urban) ? Number(urban) : positive(highway) ? Number(highway) : null;
  const road = positive(highway) ? Number(highway) : city;
  if (city === null) return null;
  const share = Math.min(1, Math.max(0, Number(highwayShare) || 0));
  return (km * (1 - share)) / city + (km * share) / road;
}

/**
 * Custos por km do veículo. O custo consolidado já inclui o combustível e substitui o detalhamento; nunca somam.
 */
export function vehicleRates(costs) {
  if (!costs) return { mode: "none", maintenance: 0, tyres: 0, depreciation: 0, other: 0, fixed: 0, consolidated: 0, perKm: 0 };
  if (costs.cost_mode === "consolidated") {
    const consolidated = amount(costs.consolidated_per_km);
    return { mode: "consolidated", maintenance: 0, tyres: 0, depreciation: 0, other: 0, fixed: 0, consolidated, perKm: consolidated };
  }
  const maintenance = amount(costs.maintenance_per_km), tyres = amount(costs.tyres_per_km);
  const depreciation = amount(costs.depreciation_per_km), other = amount(costs.other_per_km);
  const fixed = positive(costs.monthly_fixed) && positive(costs.monthly_km) ? Number(costs.monthly_fixed) / Number(costs.monthly_km) : 0;
  return { mode: "detailed", maintenance, tyres, depreciation, other, fixed, consolidated: 0, perKm: maintenance + tyres + depreciation + other + fixed };
}

/** Minutos que entram no pagamento por hora, conforme o arredondamento e o teto da regra. */
export function billableMinutes(minutes, rounding = "minute", maxMinutes = null) {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  const block = rounding === "hour" ? 60 : rounding === "half" ? 30 : rounding === "quarter" ? 15 : 1;
  const rounded = Math.ceil(Math.floor(minutes) / block) * block;
  return positive(maxMinutes) ? Math.min(rounded, Number(maxMinutes)) : rounded;
}

/** Regra vigente na data: a de início mais recente até ela; no empate, a última registrada. */
export function pickPayRule(rules, at) {
  const moment = Date.parse(at);
  return [...(rules ?? [])]
    .filter(rule => Date.parse(rule.valid_from) <= moment)
    .sort((a, b) => Date.parse(b.valid_from) - Date.parse(a.valid_from) || Date.parse(b.created_at) - Date.parse(a.created_at))[0] ?? null;
}

export const PAY_KIND_LABELS = {
  pickup: "Coletas", delivery: "Entregas", service: "Serviços", journey: "Fixo por jornada",
  km: "Por quilômetro", hour: "Por hora", adjustment: "Ajuste",
};

/**
 * Remuneração prevista de uma jornada. `km` e `minutes` nulos significam "sem comprovação" e não geram linha.
 */
export function driverPay(rule, { pickups = 0, deliveries = 0, services = 0, journeys = 1, km = null, minutes = null } = {}) {
  if (!rule || rule.is_active === false) return { items: [], total: 0 };
  const items = [];
  const push = (kind, quantity, unit, value) => { if (value > 0) items.push({ kind, quantity, unitAmount: unit, amount: value }); };
  push("pickup", pickups, amount(rule.pickup_amount), roundMoney(pickups * amount(rule.pickup_amount)));
  push("delivery", deliveries, amount(rule.delivery_amount), roundMoney(deliveries * amount(rule.delivery_amount)));
  push("service", services, amount(rule.service_amount), roundMoney(services * amount(rule.service_amount)));
  push("journey", journeys, amount(rule.journey_amount), roundMoney(journeys * amount(rule.journey_amount)));
  if (Number.isFinite(km) && km > 0) push("km", Math.round(km * 1000) / 1000, amount(rule.km_amount), roundMoney((Math.round(km * 1000) / 1000) * amount(rule.km_amount)));
  const billable = billableMinutes(minutes, rule.hour_rounding, rule.hour_max_minutes);
  if (billable > 0) push("hour", Math.round((billable / 60) * 10000) / 10000, amount(rule.hour_amount), roundMoney((billable * amount(rule.hour_amount)) / 60));
  return { items, total: sumMoney(items.map(item => item.amount)) };
}

/** Endereços distintos atendidos (sem diferenciar maiúsculas, acentos, pontuação e espaços). */
export function countAddresses(addresses) {
  const key = value => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR").replace(/[^a-z0-9]+/g, " ").trim();
  return new Set((addresses ?? []).map(key).filter(Boolean)).size;
}

/**
 * Parcelas do veículo no modo consolidado: o valor por km cobre tudo, inclusive o combustível. O combustível
 * estimado é mostrado à parte e o restante vira "demais custos". Se o combustível sozinho passar do consolidado,
 * vale o combustível e não sobra resto. Nunca soma o mesmo custo duas vezes.
 */
export function splitConsolidated(consolidatedTotal, fuel) {
  const total = roundMoney(consolidatedTotal);
  if (fuel === null || fuel === undefined) return { remainder: total, exceeded: false };
  return { remainder: fuel > total ? 0 : sumMoney([total, -fuel]), exceeded: fuel > total };
}

/**
 * Custo de uma jornada a partir de entradas explícitas. Cada parcela é arredondada para centavos e o total é a
 * soma das parcelas exibidas. Consumo ou preço ausentes deixam o combustível desconhecido (e o total incompleto).
 */
export function journeyCost(input) {
  const km = Math.max(0, Number(input.km) || 0);
  const minutes = Number.isFinite(Number(input.minutes)) && input.minutes !== null && input.minutes !== "" ? Math.max(0, Number(input.minutes)) : null;
  const rates = vehicleRates(input.vehicleCosts);
  const priceFuel = input.priceFuel ?? null;
  const efficiency = efficiencyFor(input.vehicle, priceFuel);
  const urban = positive(input.consumption) ? Number(input.consumption) : efficiency.urban;
  const highway = positive(input.consumption) ? Number(input.consumption) : efficiency.highway;
  const quantity = fuelQuantity({ km, urban, highway, highwayShare: input.highwayShare });
  const fuelCost = km === 0 ? 0 : quantity !== null && positive(input.fuelPrice) ? roundMoney(quantity * Number(input.fuelPrice)) : null;

  const consolidated = rates.mode === "consolidated" && rates.consolidated > 0;
  const split = consolidated ? splitConsolidated(km * rates.consolidated, fuelCost) : null;
  const parts = {
    fuel: fuelCost,
    maintenance: roundMoney(km * rates.maintenance),
    tyres: roundMoney(km * rates.tyres),
    depreciation: roundMoney(km * rates.depreciation),
    vehicleOther: roundMoney(km * rates.other),
    fixed: roundMoney(km * rates.fixed),
    consolidated: split ? split.remainder : 0,
  };
  const pay = input.payHidden
    ? null
    : driverPay(input.payRule, {
      pickups: input.pickups, deliveries: input.deliveries, services: input.services,
      journeys: input.journeys ?? 1, km, minutes,
    });
  const extras = {
    tolls: roundMoney(input.tolls), parking: roundMoney(input.parking),
    food: roundMoney(input.food), otherExpenses: roundMoney(input.otherExpenses),
  };
  const vehicleTotal = sumMoney(Object.values(parts));
  const total = sumMoney([vehicleTotal, pay?.total ?? 0, ...Object.values(extras)]);
  const operations = (Number(input.pickups) || 0) + (Number(input.deliveries) || 0) + (Number(input.services) || 0);
  const addresses = Number(input.addresses) || 0;

  const warnings = [];
  const fuelGap = km > 0 && quantity === null ? "Consumo do veículo não cadastrado" : km > 0 && !positive(input.fuelPrice) ? "Preço do combustível não informado" : null;
  if (fuelGap) warnings.push(consolidated ? `${fuelGap}: o combustível está dentro do custo consolidado, sem valor separado.` : `${fuelGap}: combustível fora do total.`);
  if (split?.exceeded) warnings.push("O combustível estimado supera o custo consolidado por km do veículo: revise o valor cadastrado.");
  if (rates.mode === "none") warnings.push("Custos por km do veículo não cadastrados.");
  if (input.payHidden) warnings.push("Remuneração oculta por permissão: não entra no total.");
  else if (!input.payRule) warnings.push("Motorista sem regra de remuneração vigente.");

  return {
    km: Math.round(km * 1000) / 1000, minutes, fuelQuantity: quantity === null ? null : Math.round(quantity * 1000) / 1000,
    fuelUnit: fuelUnit(priceFuel), ...parts, pay: pay ? pay.total : null, payItems: pay?.items ?? [], ...extras,
    vehicleTotal, total, incomplete: fuelCost === null && !consolidated,
    vehicleCostPerKm: km > 0 ? roundMoney(vehicleTotal / km) : null,
    costPerKm: km > 0 ? roundMoney(total / km) : null,
    costPerOperation: operations > 0 ? roundMoney(total / operations) : null,
    costPerAddress: addresses > 0 ? roundMoney(total / addresses) : null,
    operations, addresses, warnings,
  };
}

/** Diferença entre previsto e realizado, em valor e percentual (null quando não há base). */
export function variance(planned, actual) {
  if (planned === null || planned === undefined || actual === null || actual === undefined) return { difference: null, percent: null };
  const difference = roundMoney(Number(actual) - Number(planned));
  return { difference, percent: Number(planned) === 0 ? null : Math.round((difference / Number(planned)) * 1000) / 10 };
}

export const COST_LINES = [
  ["fuel", "Combustível"], ["maintenance", "Manutenção"], ["tyres", "Pneus"], ["depreciation", "Depreciação"],
  ["vehicleOther", "Outros custos do veículo"], ["fixed", "Rateio de custos fixos"], ["consolidated", "Demais custos do veículo (consolidado)"],
  ["pay", "Remuneração do motorista"], ["tolls", "Pedágios"], ["parking", "Estacionamento"],
  ["food", "Alimentação"], ["otherExpenses", "Outras despesas"],
];

const currency = value => (value === null || value === undefined ? "—" : Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const decimal = value => (value === null || value === undefined ? "—" : Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 1 }));

/** Resumo em texto para a ação "Copiar resultado". */
export function costSummaryText(result, title = "Cálculo de custo") {
  const lines = [
    title,
    `Distância: ${decimal(result.km)} km`,
    `Tempo estimado: ${result.minutes === null ? "—" : `${Math.round(result.minutes)} min`}`,
    `Consumo estimado: ${result.fuelQuantity === null ? "—" : `${decimal(result.fuelQuantity)} ${result.fuelUnit}`}`,
    ...COST_LINES.filter(([key]) => result[key] === null || result[key] > 0).map(([key, label]) => `${label}: ${currency(result[key])}`),
    `Custo operacional do veículo: ${currency(result.vehicleTotal)}`,
    `Custo do veículo por km (com combustível): ${currency(result.vehicleCostPerKm)}`,
    `Custo total: ${currency(result.total)}${result.incomplete ? " (sem combustível)" : ""}`,
    `Custo por km: ${currency(result.costPerKm)}`,
    `Custo médio por operação: ${currency(result.costPerOperation)}`,
    `Custo médio por endereço: ${currency(result.costPerAddress)}`,
  ];
  return lines.join("\n");
}
