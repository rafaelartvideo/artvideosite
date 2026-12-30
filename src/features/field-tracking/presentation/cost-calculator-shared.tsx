import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FCurrencyInput, FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { costSummaryText, FUEL_LABELS, fuelUnit, journeyCost, pickPayRule, PRICE_FUELS, priceFuelFor } from "../domain/cost-formulas.mjs";
import { listFleet } from "../infrastructure/logistics.repository";
import { currentFuelPrice, emptyVehicleCosts, getVehicleCosts, listCostVehicles, listFuelPrices, listPayRules, saveSimulation, type Simulation } from "../infrastructure/logistics-costs.repository";
import { CostBreakdown, decimal, duration, money, optionalNumber, Stat, unitMoney } from "./cost-ui";

export type Assumptions = { priceFuel: string; fuelPrice: string; consumption: string; highwayShare: string; tolls: string; parking: string; food: string; otherExpenses: string };
export const emptyAssumptions: Assumptions = { priceFuel: "", fuelPrice: "", consumption: "", highwayShare: "", tolls: "", parking: "", food: "", otherExpenses: "" };
export type CostQuantities = { km: number; minutes: number | null; pickups: number; deliveries: number; services: number; journeys?: number; addresses: number };

/** Cadastros usados no cálculo (motorista, veículo, preços e regra de remuneração) e a função de cálculo. */
export function useCostContext(org: string, driverId: string, vehicleId: string, assumptions: Assumptions) {
  const { hasPermission } = useAuth();
  const payHidden = !hasPermission("field_tracking.pay.view");
  const fleet = useQuery({ queryKey: ["logistics-fleet", org], queryFn: () => listFleet(org), staleTime: 60000, retry: false });
  const vehicles = useQuery({ queryKey: ["logistics-cost-vehicles", org], queryFn: () => listCostVehicles(org), staleTime: 60000, retry: false });
  const prices = useQuery({ queryKey: ["logistics-fuel-prices", org], queryFn: () => listFuelPrices(org), staleTime: 60000, retry: false });
  const costs = useQuery({ queryKey: ["logistics-vehicle-costs", org, vehicleId], queryFn: () => getVehicleCosts(org, vehicleId), enabled: Boolean(vehicleId), retry: false });
  const rules = useQuery({ queryKey: ["logistics-pay-rules", org, driverId], queryFn: () => listPayRules(org, driverId), enabled: Boolean(driverId) && !payHidden, retry: false });

  const vehicle = vehicles.data?.find(item => item.id === vehicleId) ?? null;
  const vehicleCosts = costs.data ?? emptyVehicleCosts;
  const priceFuel = (assumptions.priceFuel || (vehicle ? priceFuelFor(vehicle.fuel_type, vehicleCosts.price_fuel) : null)) as string | null;
  const stored = currentFuelPrice(prices.data ?? [], priceFuel);
  const fuelPrice = optionalNumber(assumptions.fuelPrice) || stored?.price || null;
  const payRule = driverId ? pickPayRule(rules.data ?? [], new Date().toISOString()) : null;
  const drivers = (fleet.data?.drivers ?? []).map(driver => ({ id: driver.id, name: fleet.data?.employees.find(e => e.id === driver.employee_id)?.full_name ?? "Motorista", active: driver.is_active }));

  const compute = (quantities: CostQuantities) => journeyCost({
    ...quantities,
    vehicle: vehicle ? { ...vehicle, electric_kmkwh: vehicleCosts.electric_kmkwh } : null,
    vehicleCosts: vehicle ? vehicleCosts : null,
    priceFuel, fuelPrice,
    consumption: optionalNumber(assumptions.consumption),
    highwayShare: (optionalNumber(assumptions.highwayShare) ?? 0) / 100,
    payRule, payHidden,
    tolls: optionalNumber(assumptions.tolls) ?? 0, parking: optionalNumber(assumptions.parking) ?? 0,
    food: optionalNumber(assumptions.food) ?? 0, otherExpenses: optionalNumber(assumptions.otherExpenses) ?? 0,
  }) as Record<string, any>;

  return { fleet, vehicles: vehicles.data ?? [], drivers, vehicle, priceFuel, fuelPrice, storedPrice: stored, payHidden, compute, loading: fleet.isPending || vehicles.isPending };
}
export type CostContext = ReturnType<typeof useCostContext>;

export function DriverVehicleFields({ context, driverId, vehicleId, onDriver, onVehicle, disabled = false }: { context: CostContext; driverId: string; vehicleId: string; onDriver: (id: string) => void; onVehicle: (id: string) => void; disabled?: boolean }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <FSelect label="Motorista" disabled={disabled} loading={context.fleet.isFetching} value={driverId} options={[{ value: "", label: "Selecione" }, ...context.drivers.filter(d => d.active || d.id === driverId).map(d => ({ value: d.id, label: d.name }))]} onChange={(e: any) => onDriver(e.target.value)} />
    <FSelect label="Veículo" disabled={disabled} value={vehicleId} options={[{ value: "", label: "Selecione" }, ...context.vehicles.filter(v => v.is_active || v.id === vehicleId).map(v => ({ value: v.id, label: v.name + " · " + v.plate }))]} onChange={(e: any) => onVehicle(e.target.value)} />
  </div>;
}

/** Ajustes que valem só para esta simulação; o cadastro não muda. */
export function AssumptionFields({ context, value, onChange }: { context: CostContext; value: Assumptions; onChange: (next: Assumptions) => void }) {
  const set = (patch: Partial<Assumptions>) => onChange({ ...value, ...patch });
  const unit = fuelUnit(context.priceFuel);
  const number = (key: keyof Assumptions, label: string, step = "0.01", placeholder = "0") =>
    <FInput type="number" min="0" step={step} label={label} placeholder={placeholder} value={value[key]} onChange={(e: any) => set({ [key]: e.target.value })} />;
  const amount = (key: keyof Assumptions, label: string) =>
    <FCurrencyInput label={label} value={value[key]} onChange={(e) => set({ [key]: e.target.value })} />;
  return <div className="grid gap-3 sm:grid-cols-2">
    <FSelect label="Combustível" value={value.priceFuel} options={[{ value: "", label: context.priceFuel && !value.priceFuel ? `Do veículo (${(FUEL_LABELS as any)[context.priceFuel]})` : "Do veículo" }, ...PRICE_FUELS.map((id: string) => ({ value: id, label: (FUEL_LABELS as any)[id] }))]} onChange={(e: any) => set({ priceFuel: e.target.value })} />
    <FCurrencyInput decimalPlaces={3} label={`Preço por ${unit}`} value={value.fuelPrice} onChange={(e) => set({ fuelPrice: e.target.value })}
      hint={context.storedPrice ? `Vazio usa o cadastrado: ${unitMoney(context.storedPrice.price)}` : "Sem preço cadastrado pela empresa"} />
    {number("consumption", `Consumo (km/${unit})`, "0.1", "Do veículo")}
    {number("highwayShare", "Trecho em rodovia (%)", "1")}
    {amount("tolls", "Pedágios")}
    {amount("parking", "Estacionamento")}
    {amount("food", "Alimentação")}
    {amount("otherExpenses", "Outras despesas")}
  </div>;
}

export function CostResult({ org, result, title, mode, inputs, driverId, vehicleId, shiftId = null, actions }: { org: string; result: Record<string, any>; title: string; mode: Simulation["mode"]; inputs: Record<string, unknown>; driverId: string; vehicleId: string; shiftId?: string | null; actions?: ReactNode }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(costSummaryText(result, title));
      notifyAdmin("Resultado copiado.", "success");
    } catch {
      notifyAdmin("Não foi possível copiar o resultado.", "error");
    }
  };
  const save = async () => {
    if (!name?.trim() || busy) return;
    setBusy(true);
    try {
      const { payItems, warnings, ...stored } = result;
      await saveSimulation(org, { name: name.trim(), mode, inputs, result: stored, includes_pay: result.pay !== null, shift_id: shiftId, driver_id: driverId || null, vehicle_id: vehicleId || null });
      await queryClient.invalidateQueries({ queryKey: ["logistics-cost-simulations", org] });
      setName(null);
      notifyAdmin("Simulação salva. Nenhum lançamento foi criado.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return <Section title="Resultado">
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Custo total" value={money(result.total)} hint={result.incomplete ? "Sem combustível" : undefined} tone={result.incomplete ? "warning" : undefined} />
        <Stat label="Distância" value={decimal(result.km) + " km"} />
        <Stat label="Tempo estimado" value={duration(result.minutes)} />
        <Stat label="Consumo estimado" value={result.fuelQuantity === null ? "—" : decimal(result.fuelQuantity) + " " + result.fuelUnit} />
        <Stat label="Custo por km" value={money(result.costPerKm)} />
        <Stat label="Por operação" value={money(result.costPerOperation)} hint={result.operations + " operações"} />
        <Stat label="Por endereço" value={money(result.costPerAddress)} hint={result.addresses + " endereços"} />
        <Stat label="Remuneração" value={money(result.pay)} />
      </div>
      <CostBreakdown result={result} />
      {result.warnings.length > 0 && <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">{result.warnings.map((warning: string) => <li key={warning}>{warning}</li>)}</ul>}
      {name === null
        ? <div className="flex flex-wrap justify-end gap-2">
          <AdminButton variant="secondary" onClick={() => void copy()}>Copiar resultado</AdminButton>
          <AdminButton variant="secondary" onClick={() => setName(title.slice(0, 120))}>Salvar simulação</AdminButton>
          {actions}
        </div>
        : <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1"><FInput label="Nome da simulação" maxLength={120} value={name} onChange={(e: any) => setName(e.target.value)} /></div>
          <AdminButton variant="secondary" disabled={busy} onClick={() => setName(null)}>Cancelar</AdminButton>
          <AdminButton loading={busy} disabled={busy || !name.trim()} onClick={() => void save()}>Salvar</AdminButton>
        </div>}
    </div>
  </Section>;
}
