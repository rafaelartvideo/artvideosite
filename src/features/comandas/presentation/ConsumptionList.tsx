import { useState } from "react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, tabTotals } from "../domain/comanda-flow.mjs";
import type { ComandaTab } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";

export function ConsumptionList({ tab, readOnly = false }: { tab: ComandaTab | null; readOnly?: boolean }) {
  const { repository, refresh, can } = useComandas();
  const [cancelling, setCancelling] = useState<{ id: string; description: string; total_cents: number } | null>(null);
  const [reason, setReason] = useState("");
  const totals = tabTotals(tab);
  if (!tab?.items.length) return <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nada lançado ainda.</p>;

  const cancel = async () => {
    try {
      await repository.cancelItem(cancelling!.id, reason);
      setCancelling(null);
      setReason("");
      await refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <div className="rounded-xl border border-border bg-card">
    <ul className="divide-y divide-border">
      {tab.items.map((item) => <li key={item.id} className="flex items-center gap-3 px-4 py-3">
        <div className={"min-w-0 flex-1" + (item.cancelled ? " text-muted-foreground line-through" : "")}>
          <p className="break-words text-sm font-semibold">{item.quantity > 1 ? item.quantity + "× " : ""}{item.description}</p>
          <p className="text-xs text-muted-foreground">
            {new Date(item.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · {item.by}
            {item.cancelled && item.cancel_reason ? " · " + item.cancel_reason : ""}
          </p>
        </div>
        <span className={"text-sm font-bold tabular-nums" + (item.cancelled ? " text-muted-foreground line-through" : "")}>{formatCents(item.total_cents)}</span>
        {!readOnly && can("manage") && !item.cancelled && <AdminButton variant="ghost" size="sm" onClick={() => { setReason(""); setCancelling(item); }}>Cancelar</AdminButton>}
      </li>)}
    </ul>
    <dl className="grid gap-1 border-t border-border px-4 py-3 text-sm">
      {totals.paidCents > 0 && <div className="flex justify-between text-muted-foreground"><dt>Já pago</dt><dd className="tabular-nums">{formatCents(totals.paidCents)}</dd></div>}
      <div className="flex justify-between text-base font-black"><dt>Total</dt><dd className="tabular-nums">{formatCents(totals.totalCents)}</dd></div>
    </dl>
    <AdminDialog open={cancelling !== null} onClose={() => setCancelling(null)} title="Cancelar lançamento" minimizable={false} coverShell
      description={cancelling ? cancelling.description + " · " + formatCents(cancelling.total_cents) : undefined}
      footer={<AdminButton variant="danger" disabled={reason.trim().length < 5} onClick={cancel}>Cancelar lançamento</AdminButton>}>
      <FInput id="cancel-reason" label="Motivo" required value={reason} hint="Fica registrado com o seu nome."
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => setReason(event.target.value)} />
    </AdminDialog>
  </div>;
}
