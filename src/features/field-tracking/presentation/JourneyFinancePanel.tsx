import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/shared/ui/primitives/table";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { PAY_KIND_LABELS, sumMoney, variance } from "../domain/cost-formulas.mjs";
import { journeyFinance, type JourneyFinance } from "../infrastructure/logistics-costs.repository";
import { BlockTitle, CostBreakdown, dateTime, decimal, duration, money } from "./cost-ui";

export const PAY_STATUS_LABELS: Record<string, string> = { predicted: "Previsto", computed: "Aguardando aprovação", approved: "Aprovado", cancelled: "Cancelado" };
const EXPENSE_KEYS = ["tolls", "parking", "food", "otherExpenses"] as const;
const HEAD = "!h-auto !px-2 !py-1 !text-[10px] !font-bold uppercase !text-muted-foreground max-sm:!px-1";
const CELL = "!px-2 !py-1 max-sm:!px-1";
const NUMBER = CELL + " text-right tabular-nums";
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
  return <Table className="mobile-table-preserve text-sm max-sm:text-[11px]">
    <TableHeader><TableRow>{["Item", "Previsto", "Realizado", "Diferença"].map((head, index) => <TableHead key={head} className={HEAD + (index ? " text-right" : "")}>{head}</TableHead>)}</TableRow></TableHeader>
    <TableBody>
      {rows.map(([label, before, after, format, hint]) => {
        const change = variance(before, after) as { difference: number | null; percent: number | null };
        return <TableRow key={label}>
          <TableCell className={CELL + " !whitespace-normal font-medium"}>{label}{hint && <span className="ml-1.5 hidden text-[11px] font-normal text-muted-foreground sm:inline">{hint}</span>}</TableCell>
          <TableCell className={NUMBER}>{format(before)}</TableCell>
          <TableCell className={NUMBER}>{format(after)}</TableCell>
          <TableCell className={NUMBER}>{change.difference === null ? "—" : <>{signed(change.difference, format)}{change.percent !== null && <span className="ml-1.5 hidden text-[11px] text-muted-foreground sm:inline">{signed(change.percent, value => decimal(value) + "%")}</span>}</>}</TableCell>
        </TableRow>;
      })}
    </TableBody>
  </Table>;
}

function OptimizationComparison({ finance }: { finance: JourneyFinance }) {
  const data = finance.optimization!, actual = finance.actual;
  const km = (value: number | null) => value == null ? "—" : decimal(value) + " km";
  const rows: [string, string, string, string, string][] = [
    ["Distância", km(data.originalKm), km(data.optimizedKm), km(data.savedKm), km(actual.km)],
    ["Tempo de direção", duration(data.originalMinutes), duration(data.optimizedMinutes), data.savedMinutes != null && data.savedMinutes < 0 ? "−" + duration(-data.savedMinutes) : duration(data.savedMinutes), duration(actual.minutes)],
    ...(data.originalCost != null ? [["Custo do percurso", money(data.originalCost), money(data.optimizedCost), money(data.savedCost), "—"] as [string, string, string, string, string]] : []),
  ];
  return <section className="space-y-1">
    <BlockTitle>Rota otimizada</BlockTitle>
    <Table className="mobile-table-preserve text-sm max-sm:text-[11px]">
      <TableHeader><TableRow>{["Item", "Original", "Otimizada", "Economia", "Realizado"].map((head, index) => <TableHead key={head} className={HEAD + (index ? " text-right" : "")}>{head}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.map(([label, ...values]) => <TableRow key={label}>
        <TableCell className={CELL + " !whitespace-normal font-medium"}>{label}</TableCell>
        {values.map((value, index) => <TableCell key={index} className={NUMBER}>{value}</TableCell>)}
      </TableRow>)}</TableBody>
    </Table>
    <p className="text-[11px] text-muted-foreground">A economia é uma estimativa. O tempo realizado inclui as paradas; o da rota, só a direção.</p>
  </section>;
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
  const pay = finance.pay_visible ? actual.payItems : [];
  return <div className="space-y-4">
    <section className="space-y-1">
      <BlockTitle note={finance.planned_at ? "Previsão salva em " + dateTime(finance.planned_at) : "Sem previsão salva para esta jornada."}>Previsto x realizado</BlockTitle>
      <Comparison finance={finance} />
      {actual.fuelReceipts > 0 && actual.fuelSource === "estimated" && <p className="text-[11px] text-muted-foreground">Há {money(actual.fuelReceipts)} em abastecimentos na jornada. O tanque abastecido não é somado inteiro ao custo: vale o consumo estimado.</p>}
      {actual.ratesSource === "current" && !actual.open && <p className="text-[11px] text-muted-foreground">Calculado com os custos atuais do veículo: a jornada não guardou os valores da época.</p>}
    </section>
    {finance.optimization && <OptimizationComparison finance={finance} />}
    <div className={"grid items-start gap-4 " + (pay.length ? "sm:grid-cols-2" : "")}>
      <section className="space-y-1"><BlockTitle>Composição do custo realizado</BlockTitle><CostBreakdown result={actual} /></section>
      {pay.length > 0 && <section className="space-y-1">
        <BlockTitle note={PAY_STATUS_LABELS[actual.payStatus ?? ""]}>Remuneração da jornada</BlockTitle>
        <ul className="divide-y divide-border text-sm">
          {pay.map((item, index) => <li key={item.id ?? index} className={"flex items-start justify-between gap-3 py-1 " + (item.status === "cancelled" ? "text-muted-foreground line-through" : "")}>
            <span className="min-w-0">{item.description || (PAY_KIND_LABELS as any)[item.kind] || item.kind}<span className="block text-[11px] text-muted-foreground">{decimal(item.quantity, 3)} × {money(item.unitAmount)}{item.reason ? " · " + item.reason : ""}</span></span>
            <span className="shrink-0 font-medium tabular-nums">{money(item.amount)}</span>
          </li>)}
        </ul>
      </section>}
    </div>
  </div>;
}
