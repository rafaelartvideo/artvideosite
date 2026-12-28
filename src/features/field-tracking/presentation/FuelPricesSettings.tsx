import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { FUEL_LABELS, fuelUnit, PRICE_FUELS } from "../domain/cost-formulas.mjs";
import { addFuelPrice, currentFuelPrice, listCostVehicles, listFuelPrices } from "../infrastructure/logistics-costs.repository";
import { dateTime, money, optionalNumber } from "./cost-ui";

const label = (fuel: string) => (FUEL_LABELS as any)[fuel] as string;

export function FuelPricesSettings({ org }: { org: string }) {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("field_tracking.costs.edit");
  const queryClient = useQueryClient();
  const prices = useQuery({ queryKey: ["logistics-fuel-prices", org], queryFn: () => listFuelPrices(org), retry: false });
  const vehicles = useQuery({ queryKey: ["logistics-cost-vehicles", org], queryFn: () => listCostVehicles(org), retry: false, staleTime: 60000 });
  const [company, setCompany] = useState<Record<string, string>>({});
  const [vehicle, setVehicle] = useState(""), [vehicleFuel, setVehicleFuel] = useState("gasoline"), [vehiclePrice, setVehiclePrice] = useState("");
  const [busy, setBusy] = useState(false), [history, setHistory] = useState(false);
  if (prices.isError) return <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar os preços.</p><AdminButton variant="secondary" onClick={() => void prices.refetch()}>Tentar novamente</AdminButton></div>;
  if (!prices.data) return <LoadingState text="Consultando preços..." delayMs={500} />;
  const run = async (action: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["logistics-fuel-prices", org] });
      notifyAdmin(message, "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  const changed = PRICE_FUELS.filter((fuel: string) => (optionalNumber(company[fuel]) ?? 0) > 0);
  const saveCompany = () => run(async () => {
    for (const fuel of changed) await addFuelPrice(org, { fuel, vehicle_id: null, unit_price: optionalNumber(company[fuel]) });
    setCompany({});
  }, "Preços atualizados.");
  const vehicleName = (id: string | null) => { const found = vehicles.data?.find(item => item.id === id); return found ? `${found.name} · ${found.plate}` : "Veículo"; };
  const exceptions = [...new Set(prices.data.filter(price => price.vehicle_id).map(price => `${price.vehicle_id}|${price.fuel}`))]
    .map(key => { const [id, fuel] = key.split("|"); return { id, fuel, current: currentFuelPrice(prices.data, fuel, id) }; })
    .filter(item => item.current?.source === "vehicle");
  return <div className="space-y-3">
    <Section title="Combustíveis e custos" description="Preço da empresa. Cada alteração fica no histórico.">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {PRICE_FUELS.map((fuel: string) => {
            const current = currentFuelPrice(prices.data, fuel, null);
            const updated = prices.data.find(price => price.vehicle_id === null && price.fuel === fuel);
            return <FInput key={fuel} type="number" min="0" step="0.001" disabled={!canEdit || busy} label={`${label(fuel)} (R$/${fuelUnit(fuel)})`}
              placeholder={current ? current.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "Não informado"}
              hint={updated ? `Atual: ${money(current?.price)} · atualizado em ${dateTime(updated.effective_from)}` : "Sem preço cadastrado"}
              value={company[fuel] ?? ""} onChange={(e: any) => setCompany({ ...company, [fuel]: e.target.value })} />;
          })}
        </div>
        {canEdit && <div className="flex justify-end"><AdminButton loading={busy} disabled={busy || !changed.length} onClick={() => void saveCompany()}>Atualizar preços</AdminButton></div>}
      </div>
    </Section>
    <Section title="Preço específico por veículo">
      <div className="space-y-3">
        {exceptions.length ? <ul className="divide-y divide-border text-sm">{exceptions.map(item => <li key={item.id + item.fuel} className="flex items-center justify-between gap-2 py-2">
          <span className="min-w-0"><span className="block truncate font-medium">{vehicleName(item.id)}</span><span className="text-xs text-muted-foreground">{label(item.fuel)} · {money(item.current?.price)}/{fuelUnit(item.fuel)}</span></span>
          {canEdit && <AdminButton variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => addFuelPrice(org, { fuel: item.fuel, vehicle_id: item.id, unit_price: null }), "Veículo voltou ao preço da empresa.")}>Remover</AdminButton>}
        </li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhum veículo com preço próprio.</p>}
        {canEdit && <div className="grid gap-3 sm:grid-cols-3">
          <FSelect label="Veículo" value={vehicle} options={[{ value: "", label: "Selecione" }, ...(vehicles.data ?? []).map(item => ({ value: item.id, label: `${item.name} · ${item.plate}` }))]} onChange={(e: any) => setVehicle(e.target.value)} />
          <FSelect label="Combustível" value={vehicleFuel} options={PRICE_FUELS.map((fuel: string) => ({ value: fuel, label: label(fuel) }))} onChange={(e: any) => setVehicleFuel(e.target.value)} />
          <FInput type="number" min="0" step="0.001" label={`Preço (R$/${fuelUnit(vehicleFuel)})`} value={vehiclePrice} onChange={(e: any) => setVehiclePrice(e.target.value)} />
        </div>}
        {canEdit && <div className="flex justify-end"><AdminButton variant="secondary" disabled={busy || !vehicle || !(Number(vehiclePrice) > 0)} onClick={() => void run(async () => { await addFuelPrice(org, { fuel: vehicleFuel, vehicle_id: vehicle, unit_price: optionalNumber(vehiclePrice) }); setVehiclePrice(""); }, "Preço do veículo salvo.")}>Salvar preço do veículo</AdminButton></div>}
      </div>
    </Section>
    <AdminButton variant="secondary" size="sm" onClick={() => setHistory(open => !open)}>{history ? "Ocultar histórico" : "Histórico de preços"}</AdminButton>
    {history && <ul className="divide-y divide-border text-xs">{prices.data.slice(0, 50).map(price => <li key={price.id} className="flex justify-between gap-2 py-1.5">
      <span>{label(price.fuel)}{price.vehicle_id ? ` · ${vehicleName(price.vehicle_id)}` : ""}</span>
      <span className="text-muted-foreground">{price.unit_price == null ? "exceção removida" : money(price.unit_price)} · {dateTime(price.effective_from)}</span>
    </li>)}</ul>}
  </div>;
}
