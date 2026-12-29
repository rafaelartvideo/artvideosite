import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { AdminSubsectionTabs, type AdminSubsectionItem } from "@/shared/ui/admin/AdminSubsectionTabs";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { defaultPeriod, periodBounds } from "../domain/report-period.mjs";
import { LogisticsDashboard } from "./LogisticsPilotWorkspace";
import { CostReportWorkspace } from "./CostReportWorkspace";
import { PayrollWorkspace } from "./PayrollWorkspace";

type View = "operation" | "costs" | "pay";
export type ReportRange = { from: string; to: string };

/** Indicadores da logística: operação, custos e remuneração, conforme a permissão, no mesmo período. */
export function LogisticsMetricsWorkspace({ org }: { org: string }) {
  const { hasPermission } = useAuth();
  const [view, setView] = useState<View>("operation");
  const [period, setPeriod] = useState<{ from: string; to: string }>(() => defaultPeriod());
  const bounds = periodBounds(period) as ReportRange & { error?: string };
  const items: AdminSubsectionItem<View>[] = [
    { id: "operation", label: "Operação" },
    ...(hasPermission("field_tracking.costs.view") ? [{ id: "costs" as const, label: "Custos" }] : []),
    ...(hasPermission("field_tracking.pay.view") ? [{ id: "pay" as const, label: "Remuneração" }] : []),
  ];
  const active = items.some(item => item.id === view) ? view : "operation";
  return <div className="space-y-3">
    {items.length > 1 && <AdminSubsectionTabs<View> value={active} items={items} onChange={setView} ariaLabel="Indicadores da logística" />}
    <div className="grid grid-cols-2 gap-3 sm:max-w-md">
      <FInput type="date" label="De" value={period.from} max={period.to || undefined} onChange={(e: any) => setPeriod(current => ({ ...current, from: e.target.value }))} />
      <FInput type="date" label="Até" value={period.to} min={period.from || undefined} onChange={(e: any) => setPeriod(current => ({ ...current, to: e.target.value }))} />
    </div>
    {bounds.error ? <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">{bounds.error}</p>
      : active === "costs" ? <CostReportWorkspace org={org} range={bounds} />
      : active === "pay" ? <PayrollWorkspace org={org} range={bounds} />
      : <LogisticsDashboard org={org} range={bounds} />}
  </div>;
}
