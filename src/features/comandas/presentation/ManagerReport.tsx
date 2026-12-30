import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { Stat } from "./ui";

const METHODS: Record<string, string> = { pix_key: "Pix (chave)", pix: "Pix automático", manual: "Por fora", cash: "Dinheiro", debit: "Débito", credit: "Crédito" };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

function Block({ title, empty, rows }: { title: string; empty: string; rows: [string, string, string][] }) {
  return <section className="rounded-xl border border-border bg-card">
    <h3 className="border-b border-border px-4 py-2 text-sm font-bold">{title}</h3>
    {rows.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y divide-border">
      {rows.map(([name, detail, value], index) => <li key={index} className="flex items-center gap-3 px-4 py-2 text-sm">
        <span className="min-w-0 flex-1 break-words font-semibold">{name}</span>
        <span className="text-muted-foreground">{detail}</span>
        <span className="font-bold tabular-nums">{value}</span>
      </li>)}
    </ul>}
  </section>;
}

export function ManagerReport() {
  const { organizationId, repository } = useComandas();
  const [day, setDay] = useState(today);
  const report = useQuery({ queryKey: ["comandas", "report", organizationId, day], queryFn: () => repository.report(day), enabled: Boolean(day), staleTime: 0 });
  const data = report.data;
  const received = data?.received.reduce((sum, item) => sum + item.cents, 0) || 0;

  return <div className="flex flex-col gap-4">
    <div className="max-w-48"><FInput id="report-day" label="Dia" type="date" value={day} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setDay(event.target.value)} /></div>
    {report.isPending && day && <LoadingState text="Somando o dia..." />}
    {report.error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{errorText(report.error)}</p>}
    {data && <>
      {data.needs_review.length > 0 && <Block title="Recebimentos para conferir" empty=""
        rows={data.needs_review.map((item) => ["Comanda " + item.card, new Date(item.confirmed_at).toLocaleString("pt-BR"), formatCents(item.cents)])} />}
      {!!data.exit_alerts?.length && <Block title="Conferências da saída" empty=""
        rows={data.exit_alerts.map((item) => ["Comanda " + item.card, item.note + " · " + new Date(item.closed_at).toLocaleTimeString("pt-BR"),
          item.paid > item.total ? "Devolver " + formatCents(item.paid - item.total) : formatCents(item.total)])} />}
      <dl className="grid grid-cols-3 gap-2">
        <Stat label="Recebido" value={formatCents(received)} />
        <Stat label="Encerradas" value={data.closed_tabs} />
        <Stat label="Cancelados" value={data.cancelled.length} />
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <Block title="Por forma de recebimento" empty="Nada recebido no dia."
          rows={data.received.map((item) => [METHODS[item.method] || item.method, item.count + "×", formatCents(item.cents)])} />
        <Block title="O que saiu" empty="Nada lançado no dia."
          rows={data.items.map((item) => [item.name, item.grams ? (item.grams / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 }) + " kg" : item.quantity + "×", formatCents(item.cents)])} />
        <Block title="Lançamentos por funcionário" empty="Sem lançamentos."
          rows={data.staff.map((item) => [item.name, item.launches + "×", formatCents(item.cents)])} />
        <Block title="Cancelados" empty="Nenhum cancelamento."
          rows={data.cancelled.map((item) => [item.description + " — " + item.reason, item.by, formatCents(item.cents)])} />
      </div>
    </>}
  </div>;
}
