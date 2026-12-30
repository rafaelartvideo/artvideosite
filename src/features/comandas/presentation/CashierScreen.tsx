import { useState } from "react";
import { Scale, Wallet } from "lucide-react";
import { useComandas } from "./context";
import { Payment } from "./Payment";
import { ScaleScreen } from "./ScaleScreen";
import { IconTabs } from "./ui";

type View = "weigh" | "receive";
const VIEWS = [
  { value: "weigh", label: "Pesar", icon: Scale },
  { value: "receive", label: "Receber", icon: Wallet },
] as const;

/** Balança e pagamento no mesmo posto. Só uma das duas fica montada: há um leitor de cartão por vez. */
export function CashierScreen() {
  const { can } = useComandas();
  const [view, setView] = useState<View>("weigh");
  return <div className="flex flex-col gap-3">
    {can("receive") && <div className="mx-auto w-full max-w-md"><IconTabs<View> label="Caixa" value={view} onChange={setView} options={VIEWS} /></div>}
    {view === "receive" && can("receive") ? <Payment cashier /> : <ScaleScreen />}
  </div>;
}
