import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { AdminSubsectionTabs, type AdminSubsectionItem } from "@/shared/ui/admin/AdminSubsectionTabs";
import { LogisticsDashboard } from "./LogisticsPilotWorkspace";
import { CostReportWorkspace } from "./CostReportWorkspace";
import { PayrollWorkspace } from "./PayrollWorkspace";

type View = "operation" | "costs" | "pay";

/** Indicadores da logística: operação, custos e remuneração, conforme a permissão. */
export function LogisticsMetricsWorkspace({ org, since }: { org: string; since?: string }) {
  const { hasPermission } = useAuth();
  const [view, setView] = useState<View>("operation");
  const items: AdminSubsectionItem<View>[] = [
    { id: "operation", label: "Operação" },
    ...(hasPermission("field_tracking.costs.view") ? [{ id: "costs" as const, label: "Custos" }] : []),
    ...(hasPermission("field_tracking.pay.view") ? [{ id: "pay" as const, label: "Remuneração" }] : []),
  ];
  const active = items.some(item => item.id === view) ? view : "operation";
  return <div className="space-y-3">
    {items.length > 1 && <AdminSubsectionTabs<View> value={active} items={items} onChange={setView} ariaLabel="Indicadores da logística" />}
    {active === "costs" ? <CostReportWorkspace org={org} /> : active === "pay" ? <PayrollWorkspace org={org} /> : <LogisticsDashboard org={org} since={since} />}
  </div>;
}
