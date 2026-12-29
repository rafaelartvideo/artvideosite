import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { efficiencyFor, FUEL_LABELS, fuelUnit, PRICE_FUELS, priceFuelFor, roundMoney, vehicleRates } from "../domain/cost-formulas.mjs";
import { currentFuelPrice, emptyVehicleCosts, getVehicleCosts, listFuelPrices, saveVehicleCosts, type VehicleCosts } from "../infrastructure/logistics-costs.repository";
import { money, optionalNumber } from "./cost-ui";

type Vehicle = { id: string; fuel_type: string | null; urban_kml: number | null; highway_kml: number | null; gnv_urban_kmm3: number | null; gnv_highway_kmm3: number | null };
const PER_KM = [["maintenance_per_km", "Manutenção por km (R$)"], ["tyres_per_km", "Pneus por km (R$)"], ["depreciation_per_km", "Depreciação por km (R$)"], ["other_per_km", "Outros custos por km (R$)"]] as const;
const NUMERIC = [...PER_KM.map(([key]) => key), "monthly_fixed", "monthly_km", "consolidated_per_km", "electric_kmkwh", "battery_kwh"] as const;
type Draft = Record<string, string>;
const toDraft = (costs: VehicleCosts): Draft => Object.fromEntries(Object.entries(costs).map(([key, value]) => [key, value == null ? "" : String(value)]));
const fromDraft = (draft: Draft): VehicleCosts => ({
  ...(Object.fromEntries(NUMERIC.map(key => [key, optionalNumber(draft[key])])) as any),
  price_fuel: draft.price_fuel || null,
  cost_mode: draft.cost_mode === "consolidated" ? "consolidated" : "detailed",
});

export function VehicleCostsSection({ org, vehicle }: { org: string; vehicle: Vehicle }) {
  const { hasPermission } = useAuth();
  const canView = hasPermission("field_tracking.costs.view"), canEdit = canView && hasPermission("field_tracking.costs.edit");
  const queryClient = useQueryClient();
  const costs = useQuery({ queryKey: ["logistics-vehicle-costs", org, vehicle.id], queryFn: () => getVehicleCosts(org, vehicle.id), enabled: canView, retry: false });
  const prices = useQuery({ queryKey: ["logistics-fuel-prices", org], queryFn: () => listFuelPrices(org), enabled: canView, retry: false, staleTime: 60000 });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (costs.isSuccess) setDraft(toDraft(costs.data ?? emptyVehicleCosts)); }, [costs.isSuccess, costs.data]);
  if (!canView) return <p className="text-sm text-muted-foreground">Sem permissão para ver os custos operacionais.</p>;
  if (costs.isError) return <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar os custos.</p><AdminButton variant="secondary" onClick={() => void costs.refetch()}>Tentar novamente</AdminButton></div>;
  if (!draft) return <LoadingState text="Consultando custos..." delayMs={500} />;
  const set = (patch: Draft) => setDraft({ ...draft, ...patch });
  const value = fromDraft(draft);
  const fuel = priceFuelFor(vehicle.fuel_type, value.price_fuel) as string | null;
  const efficiency = efficiencyFor({ ...vehicle, electric_kmkwh: value.electric_kmkwh }, fuel).urban as number | null;
  const price = currentFuelPrice(prices.data ?? [], fuel, vehicle.id);
  const rates = vehicleRates(value) as { perKm: number };
  const fuelPerKm = efficiency && price ? price.price / efficiency : null;
  const consolidated = draft.cost_mode === "consolidated";
  // Consolidado já contém o combustível; no detalhado ele é somado às demais parcelas.
  const perKm = consolidated ? Math.max(rates.perKm, fuelPerKm ?? 0) : rates.perKm + (fuelPerKm ?? 0);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await saveVehicleCosts(org, vehicle.id, value);
      await queryClient.invalidateQueries({ queryKey: ["logistics-vehicle-costs", org, vehicle.id] });
      notifyAdmin("Custos do veículo salvos.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return <div className="space-y-3">
    <Section title="Custos operacionais">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <FSelect label="Forma de cálculo" disabled={!canEdit} value={draft.cost_mode || "detailed"} options={[{ value: "detailed", label: "Detalhado" }, { value: "consolidated", label: "Custo consolidado por km" }]} onChange={(e: any) => set({ cost_mode: e.target.value })} />
          <FSelect label="Combustível usado no cálculo" disabled={!canEdit} value={draft.price_fuel || ""} options={[{ value: "", label: fuel && !draft.price_fuel ? `Automático (${(FUEL_LABELS as any)[fuel]})` : "Automático" }, ...PRICE_FUELS.map((id: string) => ({ value: id, label: (FUEL_LABELS as any)[id] }))]} onChange={(e: any) => set({ price_fuel: e.target.value })} />
          {fuel === "electric" && <>
            <FInput type="number" min="0" step="0.1" label="Consumo elétrico (km/kWh)" disabled={!canEdit} value={draft.electric_kmkwh} onChange={(e: any) => set({ electric_kmkwh: e.target.value })} />
            <FInput type="number" min="0" step="0.1" label="Capacidade da bateria (kWh)" disabled={!canEdit} value={draft.battery_kwh} onChange={(e: any) => set({ battery_kwh: e.target.value })} />
          </>}
        </div>
        {consolidated
          ? <FInput type="number" min="0" step="0.0001" label="Custo consolidado por km, com combustível (R$)" hint="Cobre combustível, manutenção, pneus, depreciação, outros e custos fixos." disabled={!canEdit} value={draft.consolidated_per_km} onChange={(e: any) => set({ consolidated_per_km: e.target.value })} />
          : <div className="grid gap-3 sm:grid-cols-2">
            {PER_KM.map(([key, label]) => <FInput key={key} type="number" min="0" step="0.0001" label={label} disabled={!canEdit} value={draft[key]} onChange={(e: any) => set({ [key]: e.target.value })} />)}
            <FInput type="number" min="0" step="0.01" label="Custos fixos mensais (R$)" hint="Opcional" disabled={!canEdit} value={draft.monthly_fixed} onChange={(e: any) => set({ monthly_fixed: e.target.value })} />
            <FInput type="number" min="0" step="1" label="Quilometragem média mensal" hint="Usada para ratear os custos fixos" disabled={!canEdit} value={draft.monthly_km} onChange={(e: any) => set({ monthly_km: e.target.value })} />
          </div>}
        {canEdit && <div className="flex justify-end"><AdminButton loading={busy} disabled={busy} onClick={() => void save()}>Salvar custos</AdminButton></div>}
      </div>
    </Section>
    <Section title="Prévia do custo por km">
      <dl className="space-y-1 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Combustível{price ? ` (${money(price.price)}/${fuelUnit(fuel)})` : ""}</dt><dd>{fuelPerKm === null ? "—" : money(roundMoney(fuelPerKm))}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{consolidated ? "Demais custos do veículo" : "Desgaste e custos do veículo"}</dt><dd>{money(roundMoney(consolidated ? Math.max(0, rates.perKm - (fuelPerKm ?? 0)) : rates.perKm))}</dd></div>
        <div className="flex justify-between gap-3 border-t border-border pt-1 font-semibold"><dt>Custo do veículo por km</dt><dd>{money(roundMoney(perKm))}{!consolidated && fuelPerKm === null ? " sem combustível" : ""}</dd></div>
      </dl>
      {fuelPerKm === null && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{consolidated ? "Cadastre o consumo do veículo e o preço do combustível para ver o combustível separado." : "Cadastre o consumo do veículo e o preço do combustível para incluir o combustível."}</p>}
      {consolidated && fuelPerKm !== null && rates.perKm > 0 && fuelPerKm > rates.perKm && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">O combustível por km supera o custo consolidado: revise o valor.</p>}
    </Section>
  </div>;
}
