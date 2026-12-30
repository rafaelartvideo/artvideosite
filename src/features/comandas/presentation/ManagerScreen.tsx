import { useState } from "react";
import { BarChart3, QrCode, Tags } from "lucide-react";
import { ManagerCards } from "./ManagerCards";
import { ManagerReport } from "./ManagerReport";
import { ManagerSettings } from "./ManagerSettings";
import { IconTabs } from "./ui";

type Tab = "report" | "settings" | "cards";
const TABS = [
  { value: "report", label: "Resumo", icon: BarChart3 },
  { value: "settings", label: "Preços e Pix", icon: Tags },
  { value: "cards", label: "Cartões e mesas", icon: QrCode },
] as const;

export function ManagerScreen() {
  const [tab, setTab] = useState<Tab>("report");
  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
    <IconTabs<Tab> label="Seções do gerente" value={tab} onChange={setTab} options={TABS} />
    {tab === "report" && <ManagerReport />}
    {tab === "settings" && <ManagerSettings />}
    {tab === "cards" && <ManagerCards />}
  </div>;
}
