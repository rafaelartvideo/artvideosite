// Totais do relatório de custos e da remuneração. Soma em centavos para não acumular erro.
import { roundMoney, sumMoney, variance } from "./cost-formulas.mjs";

const EXPENSES = ["tolls", "parking", "food", "otherExpenses"];
const number = value => Number(value ?? 0) || 0;
const expensesOf = cost => sumMoney(EXPENSES.map(key => cost?.[key] ?? 0));

function totals(rows) {
  const total = sumMoney(rows.map(row => row.cost.total));
  const km = Math.round(rows.reduce((sum, row) => sum + number(row.cost.km), 0) * 1000) / 1000;
  const operations = rows.reduce((sum, row) => sum + number(row.cost.operations), 0);
  return {
    journeys: rows.length,
    total,
    km,
    operations,
    fuel: sumMoney(rows.map(row => row.cost.fuel)),
    pay: sumMoney(rows.map(row => row.cost.pay)),
    expenses: sumMoney(rows.map(row => expensesOf(row.cost))),
    costPerKm: km > 0 ? roundMoney(total / km) : null,
    costPerOperation: operations > 0 ? roundMoney(total / operations) : null,
    // Jornadas sem consumo ou preço cadastrado: o total delas não tem combustível.
    incomplete: rows.filter(row => row.cost.incomplete).length,
  };
}

function groupBy(rows, id, label) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[id])) groups.set(row[id], { id: row[id], label: label(row), rows: [] });
    groups.get(row[id]).rows.push(row);
  }
  return [...groups.values()].map(group => ({ id: group.id, label: group.label, ...totals(group.rows) })).sort((a, b) => b.total - a.total);
}

/** Relatório do período: totais, por motorista, por veículo e previsto x realizado. */
export function summarizeCostReport(rows) {
  // Só entra na comparação quem tem previsão salva: somar os demais distorceria a diferença.
  const compared = rows.filter(row => row.planned && row.planned.total !== null && row.planned.total !== undefined);
  const planned = sumMoney(compared.map(row => row.planned.total));
  // Previsão salva por quem não vê remuneração não a inclui: ela também sai do realizado dessa jornada.
  const actual = sumMoney(compared.map(row => row.planned.pay === null ? sumMoney([row.cost.total, -(row.cost.pay ?? 0)]) : row.cost.total));
  const optimized = rows.filter(row => row.optimization);
  const saved = optimized.filter(row => row.optimization.savedCost !== null && row.optimization.savedCost !== undefined);
  const operations = kind => rows.reduce((sum, row) => sum + number(row.cost[kind]), 0);
  return {
    ...totals(rows),
    pickups: operations("pickups"),
    deliveries: operations("deliveries"),
    byDriver: groupBy(rows, "driver_id", row => row.driver || "Motorista"),
    byVehicle: groupBy(rows, "vehicle_id", row => [row.vehicle, row.plate].filter(Boolean).join(" · ") || "Veículo"),
    comparison: { journeys: compared.length, planned, actual, ...variance(compared.length ? planned : null, compared.length ? actual : null) },
    optimization: {
      journeys: optimized.length,
      km: Math.round(optimized.reduce((sum, row) => sum + number(row.optimization.savedKm), 0) * 1000) / 1000,
      minutes: optimized.reduce((sum, row) => sum + number(row.optimization.savedMinutes), 0),
      cost: saved.length ? sumMoney(saved.map(row => row.optimization.savedCost)) : null,
    },
  };
}

/** Situação da remuneração: aguardando aprovação, a receber e pago. */
export function summarizePay(items, entries) {
  const sum = list => sumMoney(list.map(item => item.amount));
  const open = entries.filter(entry => !["cancelled", "reversed"].includes(entry.status));
  const approvedOutside = items.filter(item => item.status === "approved" && !item.financial_entry_id);
  return {
    awaiting: sum(items.filter(item => item.status === "computed")),
    toLaunch: sum(approvedOutside),
    toReceive: sumMoney([sum(approvedOutside), ...open.map(entry => Math.max(0, number(entry.amount) - number(entry.settled)))]),
    paid: sumMoney(open.map(entry => entry.settled)),
  };
}

const cell = value => {
  const text = String(value ?? "");
  // Nome ou endereço começando por =, +, - ou @ não pode virar fórmula na planilha.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(,\d+)?$/.test(text) ? "'" + text : text;
  return /[";\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
const decimal = value => (value === null || value === undefined ? "" : String(value).replace(".", ","));

/** CSV (separador ";" e vírgula decimal) das jornadas do relatório. */
export function costReportCsv(rows, payVisible) {
  const header = ["Encerrada em", "Motorista", "Veículo", "Placa", "Distância (km)", "Combustível", ...(payVisible ? ["Remuneração"] : []), "Despesas", "Custo total", "Previsto"];
  const lines = rows.map(row => [
    new Date(row.ended_at).toLocaleString("pt-BR"), row.driver, row.vehicle, row.plate, decimal(row.cost.km), decimal(row.cost.fuel),
    ...(payVisible ? [decimal(row.cost.pay)] : []), decimal(expensesOf(row.cost)), decimal(row.cost.total), decimal(row.planned?.total),
  ]);
  return [header, ...lines].map(line => line.map(cell).join(";")).join("\r\n");
}
