import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { PAY_KIND_LABELS, sumMoney, variance } from "../domain/cost-formulas.mjs";
import { journeyFinance, type JourneyFinance } from "../infrastructure/logistics-costs.repository";
import { CostBreakdown, dateTime, decimal, duration, money } from "./cost-ui";

export const PAY_STATUS_LABELS: Record<string, string> = { predicted: "Previsto", computed: "Aguardando aprovação", approved: "Aprovado", cancelled: "Cancelado" };
const EXPENSE_KEYS = ["tolls", "parking", "food", "otherExpenses"] as const;
const expensesOf = (cost: any) => cost ? sumMoney(EXPENSE_KEYS.map(key => cost[key] ?? 0)) : null;

function Comparison({ finance }: { finance: JourneyFinance }) {
  const planned: any = finance.planned, actual: any = finance.actual;
  const rows: [string, number | null, number | null, (value: any) => string, string?][] = [
    ["Distância", planned?.km ?? null, actual.km, value => value == null ? "—" : decimal(value) + " km",
      actual.kmSource === "gps" ? "Medida pelo GPS" : actual.kmSource === "odometer" ? "Pelo hodômetro" : "Sem distância registrada"],
    ["Tempo", planned?.minutes ?? null, actual.minutes, duration, actual.open ? "Jornada em andamento" : "Período da jornada"],
    ["Combustível", planned?.fuel ?? null, actual.fuel, money,
      actual.fuelSource === "receipts" ? "Comprovado por abastecimento" : actual.fuelSource === "estimated" ? "Estimado pelo consumo" : "Sem base de cálculo"],
    ...(finance.pay_visible ? [["Remuneração", planned?.pay ?? null, actual.pay, money, PAY_STATUS_LABELS[actual.payStatus ?? ""] ?? "Sem regra"] as [string, number | null, number | null, (value: any) => string, string]] : []),
    ["Despesas", expensesOf(planned), expensesOf(actual), money, "Comprovadas por despesas registradas"],
    ["Custo total", planned?.total ?? null, actual.total, money, finance.pay_visible ? undefined : "Sem remuneração"],
  ];
  const signed = (value: number, format: (value: any) => string) => (value > 0 ? "+" : value < 0 ? "−" : "") + format(Math.abs(value));
  return <div className="overflow-x-auto">
    <table className="mobile-table-preserve w-full text-sm max-sm:[&_td]:!px-1 max-sm:[&_td]:!text-[11px] max-sm:[&_th]:!px-1 max-sm:[&_th]:!text-[10px] max-sm:[&_th]:!tracking-normal">
      <thead><tr className="text-left text-[10px] font-bold uppercase text-muted-foreground"><th className="py-1.5">Item</th><th className="py-1.5 text-right">Previsto</th><th className="py-1.5 text-right">Realizado</th><th className="py-1.5 text-right">Diferença</th></tr></thead>
      <tbody className="divide-y divide-border">
        {rows.map(([label, before, after, format, hint]) => {
          const change = variance(before, after) as { difference: number | null; percent: number | null };
          return <tr key={label}>
            <th scope="row" className="py-1.5 pr-2 text-left font-medium">{label}{hint && <span className="hidden text-[11px] font-normal text-muted-foreground sm:block">{hint}</span>}</th>
            <td className="py-1.5 text-right tabular-nums">{format(before)}</td>
            <td className="py-1.5 text-right tabular-nums">{format(after)}</td>
            <td className="py-1.5 text-right tabular-nums">{change.difference === null ? "—" : <>{signed(change.difference, format)}{change.percent !== null && <span className="block text-[11px] text-muted-foreground">{signed(change.percent, value => decimal(value) + "%")}</span>}</>}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

function OptimizationComparison({ finance }: { finance: JourneyFinance }) {
  const data = finance.optimization!, actual = finance.actual;
  const km = (value: number | null) => value == null ? "—" : decimal(value) + " km";
  return <Section title="Rota otimizada" description="Distância e tempo pelas ruas antes e depois de otimizar, comparados com o que foi percorrido.">
    <div className="overflow-x-auto">
      <table className="mobile-table-preserve w-full text-sm max-sm:[&_td]:!px-0.5 max-sm:[&_td]:!text-[11px] max-sm:[&_th]:!px-0.5 max-sm:[&_th]:!text-[10px] max-sm:[&_th]:!tracking-normal">
        <thead><tr className="text-left text-[10px] font-bold uppercase text-muted-foreground"><th className="py-1.5">Item</th><th className="py-1.5 text-right">Original</th><th className="py-1.5 text-right">Otimizada</th><th className="py-1.5 text-right">Economia</th><th className="py-1.5 text-right">Realizado</th></tr></thead>
        <tbody className="divide-y divide-border tabular-nums">
          <tr><th scope="row" className="py-1.5 text-left font-medium">Distância</th><td className="py-1.5 text-right">{km(data.originalKm)}</td><td className="py-1.5 text-right">{km(data.optimizedKm)}</td><td className="py-1.5 text-right">{km(data.savedKm)}</td><td className="py-1.5 text-right">{km(actual.km)}</td></tr>
          <tr><th scope="row" className="py-1.5 text-left font-medium">Tempo de direção</th><td className="py-1.5 text-right">{duration(data.originalMinutes)}</td><td className="py-1.5 text-right">{duration(data.optimizedMinutes)}</td><td className="py-1.5 text-right">{data.savedMinutes != null && data.savedMinutes < 0 ? "−" + duration(-data.savedMinutes) : duration(data.savedMinutes)}</td><td className="py-1.5 text-right">{duration(actual.minutes)}</td></tr>
          {data.originalCost != null && <tr><th scope="row" className="py-1.5 text-left font-medium">Custo do percurso</th><td className="py-1.5 text-right">{money(data.originalCost)}</td><td className="py-1.5 text-right">{money(data.optimizedCost)}</td><td className="py-1.5 text-right">{money(data.savedCost)}</td><td className="py-1.5 text-right">—</td></tr>}
        </tbody>
      </table>
    </div>
    <p className="mt-2 text-xs text-muted-foreground">A economia é uma estimativa. O tempo realizado inclui as paradas; o da rota, só a direção.</p>
  </Section>;
}

/** Previsto x realizado de uma jornada, com a composição do custo e da remuneração. */
export function JourneyFinancePanel({ org, shiftId }: { org: string; shiftId: string }) {
  const { hasPermission } = useAuth();
  const allowed = hasPermission("field_tracking.costs.view");
  const query = useQuery({ queryKey: ["logistics-journey-finance", org, shiftId], queryFn: () => journeyFinance(org, shiftId), enabled: allowed && Boolean(shiftId), retry: false, staleTime: 30000 });
  if (!allowed) return null;
  if (query.isPending) return <LoadingState text="Calculando custos da jornada..." delayMs={500} />;
  if (query.isError) return <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível calcular os custos desta jornada.</p><AdminButton variant="secondary" size="sm" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>;
  const finance = query.data;
  const actual = finance.actual;
  return <div className="space-y-3">
    <Section title="Previsto x realizado" description={finance.planned_at ? "Previsão salva em " + dateTime(finance.planned_at) : "Sem previsão salva para esta jornada."}>
      <Comparison finance={finance} />
      {actual.fuelReceipts > 0 && actual.fuelSource === "estimated" && <p className="mt-2 text-xs text-muted-foreground">Há {money(actual.fuelReceipts)} em abastecimentos na jornada. O tanque abastecido não é somado inteiro ao custo: vale o consumo estimado.</p>}
      {actual.ratesSource === "current" && !actual.open && <p className="mt-2 text-xs text-muted-foreground">Calculado com os custos atuais do veículo: a jornada não guardou os valores da época.</p>}
    </Section>
    {finance.optimization && <OptimizationComparison finance={finance} />}
    <Section title="Composição do custo realizado"><CostBreakdown result={actual} /></Section>
    {finance.pay_visible && actual.payItems.length > 0 && <Section title="Remuneração da jornada" description={PAY_STATUS_LABELS[actual.payStatus ?? ""]}>
      <ul className="divide-y divide-border text-sm">
        {actual.payItems.map((item, index) => <li key={item.id ?? index} className={"flex items-start justify-between gap-3 py-1.5 " + (item.status === "cancelled" ? "text-muted-foreground line-through" : "")}>
          <span className="min-w-0">{item.description || (PAY_KIND_LABELS as any)[item.kind] || item.kind}<span className="block text-[11px] text-muted-foreground">{decimal(item.quantity, 3)} × {money(item.unitAmount)}{item.reason ? " · " + item.reason : ""}</span></span>
          <span className="shrink-0 font-medium tabular-nums">{money(item.amount)}</span>
        </li>)}
      </ul>
    </Section>}
  </div>;
}
