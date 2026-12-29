import { supabase } from "@/lib/supabase";

// As tabelas e funções de custos ainda não estão nos tipos gerados.
const db = supabase as any;

export type PayRule = {
  id: string; driver_id: string; valid_from: string; is_active: boolean; created_at: string; created_by: string | null;
  pickup_amount: number | null; delivery_amount: number | null; service_amount: number | null; journey_amount: number | null;
  km_amount: number | null; hour_amount: number | null; hour_rounding: "minute" | "quarter" | "half" | "hour";
  hour_max_minutes: number | null; notes: string | null;
};
export type PayRuleInput = Omit<PayRule, "id" | "driver_id" | "created_at" | "created_by">;

export type VehicleCosts = {
  price_fuel: string | null; cost_mode: "detailed" | "consolidated";
  maintenance_per_km: number | null; tyres_per_km: number | null; depreciation_per_km: number | null; other_per_km: number | null;
  monthly_fixed: number | null; monthly_km: number | null; consolidated_per_km: number | null;
  electric_kmkwh: number | null; battery_kwh: number | null;
};
export const emptyVehicleCosts: VehicleCosts = {
  price_fuel: null, cost_mode: "detailed", maintenance_per_km: null, tyres_per_km: null, depreciation_per_km: null,
  other_per_km: null, monthly_fixed: null, monthly_km: null, consolidated_per_km: null, electric_kmkwh: null, battery_kwh: null,
};

export type FuelPrice = { id: string; fuel: string; vehicle_id: string | null; unit_price: number | null; effective_from: string; created_at: string };

export type CostVehicle = {
  id: string; name: string; plate: string; fuel_type: string | null; owner_driver_id: string | null; is_active: boolean;
  urban_kml: number | null; highway_kml: number | null; gnv_urban_kmm3: number | null; gnv_highway_kmm3: number | null;
};

export type CostLineSet = {
  km: number | null; minutes: number | null; fuel: number | null; fuelQuantity: number | null; fuelUnit: string;
  maintenance: number; tyres: number; depreciation: number; vehicleOther: number; fixed: number; consolidated: number;
  pay: number | null; tolls: number; parking: number; food: number; otherExpenses: number; vehicleTotal: number; total: number;
  operations: number; addresses: number; vehicleCostPerKm: number | null; costPerKm: number | null; costPerOperation: number | null; costPerAddress: number | null;
  incomplete: boolean;
};
export type ActualCost = CostLineSet & {
  kmSource: "gps" | "odometer" | "none"; open: boolean; fuelSource: "estimated" | "receipts" | "none"; fuelReceipts: number;
  maintenanceReceipts: number; ratesSource: "snapshot" | "current"; payStatus: "predicted" | "computed" | "approved" | null;
  payItems: Array<{ id?: string; kind: string; quantity: number; unitAmount: number; amount: number; description?: string; status: string; reason?: string | null }>;
};
export type RouteOptimizationSummary = {
  originalKm: number; optimizedKm: number; savedKm: number; originalMinutes: number | null; optimizedMinutes: number | null; savedMinutes: number | null;
  originalCost: number | null; optimizedCost: number | null; savedCost: number | null; provider: string; createdAt: string;
};
export type JourneyFinance = { actual: ActualCost; planned: Partial<CostLineSet> | null; planned_at: string | null; pay_visible: boolean; optimization: RouteOptimizationSummary | null };

export type PayItem = {
  id: string; driver_id: string; shift_id: string; kind: string; quantity: number; unit_amount: number; amount: number;
  description: string; reason: string | null; status: "computed" | "approved" | "cancelled"; earned_at: string; financial_entry_id: string | null;
};
export type PayEntry = { id: string; amount: number; settled: number; status: string; description: string; created_at: string };
export type PayOverview = { items: PayItem[]; entries: PayEntry[]; drivers: { id: string; name: string | null }[] };

export type CostReportRow = {
  shift_id: string; ended_at: string; driver_id: string; driver: string | null; vehicle_id: string; vehicle: string | null; plate: string | null;
  cost: ActualCost; planned: Partial<CostLineSet> | null;
  optimization: Pick<RouteOptimizationSummary, "savedKm" | "savedMinutes" | "savedCost"> | null;
};
export type CostReport = { rows: CostReportRow[]; journeys: number; pay_visible: boolean };

async function rows<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}
const call = <T>(name: string, args: Record<string, unknown>) => rows<T>(db.rpc(name, args));

export const listPayRules = (org: string, driver: string) => rows<PayRule[]>(db.from("logistics_driver_pay_rules")
  .select("*").eq("organization_id", org).eq("driver_id", driver).order("valid_from", { ascending: false }).order("created_at", { ascending: false }).limit(50));
export const savePayRule = (org: string, driver: string, rule: PayRuleInput) => call<string>("save_driver_pay_rule_v1", { p_org: org, p_driver: driver, p_rule: rule });

export async function getVehicleCosts(org: string, vehicle: string): Promise<VehicleCosts | null> {
  return rows<VehicleCosts | null>(db.from("logistics_vehicle_costs").select(Object.keys(emptyVehicleCosts).join(",")).eq("organization_id", org).eq("vehicle_id", vehicle)
    .order("effective_from", { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle());
}
// Cada gravação é uma nova versão: os valores de jornadas já encerradas não mudam.
export const saveVehicleCosts = (org: string, vehicle: string, costs: VehicleCosts) =>
  rows(db.from("logistics_vehicle_costs").insert({ ...costs, organization_id: org, vehicle_id: vehicle }));

export const listCostVehicles = (org: string) => rows<CostVehicle[]>(db.from("logistics_vehicles")
  .select("id,name,plate,fuel_type,owner_driver_id,is_active,urban_kml,highway_kml,gnv_urban_kmm3,gnv_highway_kmm3").eq("organization_id", org).order("name").limit(500));

export const listFuelPrices = (org: string) => rows<FuelPrice[]>(db.from("logistics_fuel_prices")
  .select("id,fuel,vehicle_id,unit_price,effective_from,created_at").eq("organization_id", org).order("effective_from", { ascending: false }).order("created_at", { ascending: false }).limit(500));
export const addFuelPrice = (org: string, input: { fuel: string; vehicle_id: string | null; unit_price: number | null }) =>
  rows(db.from("logistics_fuel_prices").insert({ ...input, organization_id: org }));

/** Preço vigente: exceção do veículo, senão o da empresa (mesma precedência do banco). */
export function currentFuelPrice(prices: FuelPrice[], fuel: string | null, vehicleId: string | null, at = Date.now()) {
  if (!fuel) return null;
  const effective = prices.filter(price => price.fuel === fuel && Date.parse(price.effective_from) <= at);
  const latest = (vehicle: string | null) => effective.filter(price => price.vehicle_id === vehicle)
    .sort((a, b) => Date.parse(b.effective_from) - Date.parse(a.effective_from) || Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  const own = vehicleId ? latest(vehicleId) : undefined;
  if (own?.unit_price != null) return { price: Number(own.unit_price), source: "vehicle" as const };
  const company = latest(null);
  return company?.unit_price != null ? { price: Number(company.unit_price), source: "company" as const } : null;
}

export type Simulation = { id: string; name: string; mode: "journey" | "route" | "manual"; inputs: any; result: any; includes_pay: boolean; shift_id: string | null; driver_id: string | null; vehicle_id: string | null; created_at: string };
export const listSimulations = (org: string) => rows<Simulation[]>(db.from("logistics_cost_simulations").select("*").eq("organization_id", org).order("created_at", { ascending: false }).limit(30));
export const saveSimulation = (org: string, input: Omit<Simulation, "id" | "created_at">) => rows(db.from("logistics_cost_simulations").insert({ ...input, organization_id: org }));
export const deleteSimulation = (org: string, id: string) => rows(db.from("logistics_cost_simulations").delete().eq("organization_id", org).eq("id", id));

export const journeyFinance = (org: string, shift: string) => call<JourneyFinance>("logistics_journey_finance_v1", { p_org: org, p_shift: shift });
export const saveJourneyPlan = (org: string, shift: string, planned: Record<string, unknown>) => call<null>("save_logistics_journey_plan_v1", { p_org: org, p_shift: shift, p_planned: planned });
export const costReport = (org: string, from: string, to: string) => call<CostReport>("logistics_cost_report_v1", { p_org: org, p_from: from, p_to: to });

export const payOverview = (org: string, from: string, to: string, driver: string | null = null) => call<PayOverview>("logistics_pay_overview_v1", { p_org: org, p_from: from, p_to: to, p_driver: driver });
export const approvePayItems = (org: string, items: string[], approve: boolean, reason: string | null = null) => call<number>("logistics_approve_pay_items_v1", { p_org: org, p_items: items, p_approve: approve, p_reason: reason });
export const cancelPayItem = (org: string, item: string, reason: string) => call<null>("logistics_cancel_pay_item_v1", { p_org: org, p_item: item, p_reason: reason });
export const addPayAdjustment = (org: string, shift: string, amount: number, reason: string, id: string) => call<string>("logistics_add_pay_adjustment_v1", { p_org: org, p_shift: shift, p_amount: amount, p_reason: reason, p_id: id });
export const createPayPayable = (org: string, items: string[], category: string, due: string) => call<string>("logistics_create_pay_payable_v1", { p_org: org, p_items: items, p_category: category, p_due: due });

export type PendingCost = { shift_id: string; ended_at: string; driver: string | null; plate: string | null; error: string | null; attempts: number; failed_at: string | null };
export const costPending = (org: string) => call<PendingCost[]>("logistics_cost_pending_v1", { p_org: org });
export const reprocessShiftCosts = (org: string, shift: string) => call<{ ok: boolean; added: number; error?: string }>("logistics_reprocess_shift_costs_v1", { p_org: org, p_shift: shift });

export type RouteOptimizationInput = {
  id: string; shift_id?: string; driver_id?: string; vehicle_id?: string; source: "route_plan" | "cost_planner"; provider: string;
  original_km: number; optimized_km: number; original_minutes: number; optimized_minutes: number; stops_original: string[]; stops_optimized: string[];
};
export const saveRouteOptimization = (org: string, data: RouteOptimizationInput) => call<string>("save_route_optimization_v1", { p_org: org, p_data: data });

export type ManualJobInput = {
  id: string; operation: "pickup" | "delivery" | "service"; contact: string; phone: string; description: string; address: string;
  window_start: string; window_end: string; notes: string; priority: number; generates_pay: boolean; requires_evidence: boolean;
};
export const createManualJob = (org: string, job: ManualJobInput) => call<string>("create_manual_logistics_job_v1", { p_org: org, p_job: job });
