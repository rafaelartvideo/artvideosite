import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { History } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FCurrencyInput } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { FUEL_LABELS, fuelUnit, PRICE_FUELS } from "../domain/cost-formulas.mjs";
import { addFuelPrice, currentFuelPrice, listFuelPrices } from "../infrastructure/logistics-costs.repository";
import { dateTime, unitMoney } from "./cost-ui";

const label = (fuel: string) => (FUEL_LABELS as any)[fuel] as string;

export function FuelPricesDialog({ org, open, onClose }: { org: string; open: boolean; onClose: () => void }) {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("field_tracking.costs.edit");
  const queryClient = useQueryClient();
  const prices = useQuery({ queryKey: ["logistics-fuel-prices", org], queryFn: () => listFuelPrices(org), enabled: open, retry: false });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false), [history, setHistory] = useState(false);
  const current = (fuel: string) => currentFuelPrice(prices.data ?? [], fuel)?.price ?? null;
  const changed = (PRICE_FUELS as string[]).filter(fuel => Number(draft[fuel]) > 0 && Number(draft[fuel]) !== current(fuel));
  const close = () => { setDraft({}); setHistory(false); onClose(); };
  const save = async () => {
    if (busy || !changed.length) return;
    setBusy(true);
    try {
      for (const fuel of changed) await addFuelPrice(org, { fuel, unit_price: Number(draft[fuel]) });
      setDraft({});
      notifyAdmin("Preços atualizados.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      // Uma falha no meio deixa parte dos preços gravada: a tela sempre volta a ler o banco.
      await queryClient.invalidateQueries({ queryKey: ["logistics-fuel-prices", org] });
      setBusy(false);
    }
  };
  const past = (prices.data ?? []).filter(price => price.vehicle_id === null && price.unit_price != null).slice(0, 50);
  return <AdminDialog open={open} onClose={close} title="Preços dos combustíveis" className="max-w-xl h-[min(520px,calc(100dvh-2rem))]"
    headerActions={<AdminButton variant="secondary" size="sm" aria-pressed={history} aria-label="Histórico de preços" onClick={() => setHistory(value => !value)}>
      <History size={15} /><span className="hidden sm:inline">Histórico de preços</span>
    </AdminButton>}
    footer={history
      ? <AdminButton variant="secondary" onClick={() => setHistory(false)}>Voltar aos preços</AdminButton>
      : canEdit
        ? <AdminButton loading={busy} disabled={busy || !changed.length} onClick={() => void save()}>Salvar</AdminButton>
        : <AdminButton variant="secondary" onClick={close}>Fechar</AdminButton>}>
    {prices.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar os preços.</p><AdminButton variant="secondary" onClick={() => void prices.refetch()}>Tentar novamente</AdminButton></div>
      : !prices.data ? <LoadingState text="Consultando preços..." />
      : history ? (past.length ? <ul className="divide-y divide-border text-sm">{past.map(price => <li key={price.id} className="flex items-center justify-between gap-3 py-2">
        <span className="min-w-0"><span className="block truncate font-medium">{label(price.fuel)}</span><span className="text-xs text-muted-foreground">{dateTime(price.effective_from)}</span></span>
        <span className="shrink-0 tabular-nums">{unitMoney(price.unit_price)}/{fuelUnit(price.fuel)}</span>
      </li>)}</ul> : <p className="text-sm text-muted-foreground">Nenhum preço cadastrado.</p>)
      : <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        {(PRICE_FUELS as string[]).map(fuel => {
          const updated = prices.data.find(price => price.vehicle_id === null && price.fuel === fuel);
          return <FCurrencyInput key={fuel} decimalPlaces={3} disabled={!canEdit || busy} label={`${label(fuel)} (R$/${fuelUnit(fuel)})`}
            hint={updated ? `Atualizado em ${dateTime(updated.effective_from)}` : "Sem preço cadastrado"}
            value={draft[fuel] ?? current(fuel) ?? ""} onChange={(e) => setDraft(value => ({ ...value, [fuel]: e.target.value }))} />;
        })}
      </div>}
  </AdminDialog>;
}
