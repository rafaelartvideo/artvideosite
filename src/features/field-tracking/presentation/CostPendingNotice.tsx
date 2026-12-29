import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { costPending, reprocessShiftCosts } from "../infrastructure/logistics-costs.repository";
import { dateTime } from "./cost-ui";

/** Jornadas encerradas cujo cálculo automático falhou. Some quando não há pendência. */
export function CostPendingNotice({ org }: { org: string }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const canReprocess = hasPermission("field_tracking.costs.edit") || (hasPermission("field_tracking.pay.view") && hasPermission("field_tracking.pay.approve"));
  const query = useQuery({ queryKey: ["logistics-cost-pending", org], queryFn: () => costPending(org), retry: false, staleTime: 60000 });
  const [busy, setBusy] = useState("");
  const rows = query.data ?? [];
  if (!rows.length) return null;
  const reprocess = async (shift: string) => {
    if (busy) return;
    setBusy(shift);
    try {
      const result = await reprocessShiftCosts(org, shift);
      if (!result.ok) throw new Error("O cálculo falhou novamente: " + (result.error ?? "erro não informado"));
      notifyAdmin("Jornada reprocessada.", "success");
      await Promise.all(["logistics-cost-pending", "logistics-cost-report", "logistics-pay-overview", "logistics-journey-finance"]
        .map(key => queryClient.invalidateQueries({ queryKey: [key, org] })));
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
      void query.refetch();
    } finally {
      setBusy("");
    }
  };
  return <Section title={`Cálculo pendente (${rows.length})`} description="O cálculo automático não terminou nestas jornadas. A jornada foi encerrada normalmente; reprocessar não duplica valores.">
    <ul className="divide-y divide-border text-sm">{rows.map(row => <li key={row.shift_id} className="flex flex-wrap items-center gap-2 py-2">
      <span className="min-w-0 flex-1 basis-full sm:basis-0">{row.driver ?? "Motorista"}{row.plate ? " · " + row.plate : ""}
        <span className="block break-words text-xs text-muted-foreground">{dateTime(row.ended_at)}{row.attempts ? ` · ${row.attempts} tentativa(s)` : ""}{row.error ? " · " + row.error : ""}</span>
      </span>
      {canReprocess && <AdminButton size="sm" variant="secondary" loading={busy === row.shift_id} disabled={Boolean(busy)} onClick={() => void reprocess(row.shift_id)}>Reprocessar</AdminButton>}
    </li>)}</ul>
  </Section>;
}
