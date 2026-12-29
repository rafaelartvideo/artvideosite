import { useState } from "react";
import { AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";
import { ManagerCards } from "./ManagerCards";
import { ManagerProducts } from "./ManagerProducts";
import { ManagerReport } from "./ManagerReport";
import { ManagerSettings } from "./ManagerSettings";

type Tab = "report" | "settings" | "products" | "cards";

export function ManagerScreen() {
  const [tab, setTab] = useState<Tab>("report");
  return <div className="flex w-full flex-col gap-4">
    <AdminSegmentedControl<Tab> className="grid-cols-2 sm:grid-cols-4" tabs ariaLabel="Seções do gerente" value={tab} onChange={setTab}
      options={[{ value: "report", label: "Resumo" }, { value: "settings", label: "Preços e Pix" }, { value: "products", label: "Produtos" }, { value: "cards", label: "Cartões e mesas" }]} />
    {tab === "report" && <ManagerReport />}
    {tab === "settings" && <ManagerSettings />}
    {tab === "products" && <ManagerProducts />}
    {tab === "cards" && <ManagerCards />}
  </div>;
}
