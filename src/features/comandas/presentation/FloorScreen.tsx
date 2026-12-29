import { useEffect, useState } from "react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { elapsedLabel, formatCents, tableState, tabTotals } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { PixCharge } from "./PixCharge";

const STATES: Record<string, { label: string; tone: string; dot: string }> = {
  free: { label: "Livre", tone: "border-border bg-card text-muted-foreground", dot: "bg-border" },
  busy: { label: "Ocupada", tone: "border-primary bg-primary/10 text-foreground", dot: "bg-primary" },
  bill: { label: "Pediu a conta", tone: "border-amber-500 bg-amber-500/10 text-foreground", dot: "bg-amber-500" },
  paid: { label: "Paga", tone: "border-emerald-500 bg-emerald-500/10 text-foreground", dot: "bg-emerald-500" },
  late: { label: "Há mais de 45 min", tone: "border-red-500 bg-red-500/10 text-foreground", dot: "bg-red-500" },
};

function Chairs({ seats, taken, dot }: { seats: number; taken: number; dot: string }) {
  return <div className="flex flex-wrap justify-center gap-1" aria-hidden="true">
    {Array.from({ length: seats }, (_, index) => <span key={index} className={"h-2.5 w-4 rounded-full " + (index < taken ? dot : "bg-border")} />)}
  </div>;
}

export function FloorScreen() {
  const { board, repository, refresh, can } = useComandas();
  const [selected, setSelected] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const open = board.cards.filter((card) => card.tab);
  const tables = board.tables.map((table) => {
    const cards = open.filter((card) => card.tab!.table === table.number);
    return { ...table, cards, ...tableState(cards, now) };
  });
  const occupied = tables.filter((table) => table.state !== "free").length;
  const loose = open.filter((card) => !card.tab!.table);
  const table = tables.find((item) => item.number === selected) || null;
  const dueCards = (table?.cards || []).filter((card) => tabTotals(card.tab).dueCents > 0);
  // Mesa esvaziada fecha de vez: não reabre sozinha quando sentarem outros.
  useEffect(() => {
    if (selected !== null && table?.state === "free") setSelected(null);
  }, [selected, table?.state]);

  const requestBill = async (number: number) => {
    try {
      await repository.requestBill(number);
      notifyAdmin("Conta pedida na mesa " + number + ".");
      await refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <div className="flex w-full flex-col gap-4">
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[["Mesas ocupadas", occupied + " de " + tables.length], ["Pessoas", String(open.length)], ["Sem mesa", String(loose.length)],
        ["Em aberto", formatCents(open.reduce((sum, card) => sum + tabTotals(card.tab).dueCents, 0))]].map(([label, value]) =>
        <div key={label} className="rounded-xl border border-border bg-card p-3">
          <dt className="text-xs font-semibold text-muted-foreground">{label}</dt>
          <dd className="text-2xl font-black tabular-nums">{value}</dd>
        </div>)}
    </dl>
    <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
      {Object.values(STATES).map((state) => <li key={state.label} className="flex items-center gap-1.5"><span className={"h-2.5 w-2.5 rounded-full " + state.dot} />{state.label}</li>)}
    </ul>
    {tables.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhuma mesa cadastrada. O gerente cadastra em Cartões e mesas.</p>}
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
      {tables.map((item) => <button key={item.number} type="button" onClick={() => setSelected(item.number)} disabled={item.state === "free"}
        aria-label={"Mesa " + item.number + ": " + STATES[item.state].label + ", " + item.people + " pessoas"}
        className="motion-press flex flex-col items-center gap-2 rounded-2xl p-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-default">
        <Chairs seats={Math.ceil(item.seats / 2)} taken={Math.ceil(item.people / 2)} dot={STATES[item.state].dot} />
        <span className={"flex aspect-[4/3] w-full flex-col items-center justify-center rounded-2xl border-2 " + STATES[item.state].tone}>
          <span className="text-2xl font-black tabular-nums">{item.number}</span>
          {item.state === "free"
            ? <span className="text-xs">Livre</span>
            : <>
                <span className="text-sm font-bold tabular-nums">{formatCents(item.totalCents)}</span>
                <span className="text-xs">{item.people} · {elapsedLabel(item.since!, now)}</span>
                {item.state !== "busy" && <span className="text-[10px] font-bold uppercase">{{ bill: "Conta", paid: "Paga", late: "Demorada" }[item.state as "bill" | "paid" | "late"]}</span>}
              </>}
        </span>
        <Chairs seats={Math.floor(item.seats / 2)} taken={Math.floor(item.people / 2)} dot={STATES[item.state].dot} />
      </button>)}
    </div>
    {loose.length > 0 && <p className="text-sm text-muted-foreground">Sem mesa: {loose.map((card) => card.number).join(", ")}</p>}

    <AdminDialog open={Boolean(table && table.state !== "free")} onClose={() => setSelected(null)} title={"Mesa " + (table?.number ?? "")} minimizable={false} coverShell>
      {table && <div className="flex flex-col gap-4">
        <ul className="divide-y divide-border rounded-xl border border-border">
          {table.cards.map((card) => <li key={card.number} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="font-bold">Comanda {card.number}</span>
            <span className="text-muted-foreground">{elapsedLabel(card.tab!.opened_at, now)}</span>
            <span className="font-bold tabular-nums">{tabTotals(card.tab).dueCents > 0 ? formatCents(tabTotals(card.tab).dueCents) : "Paga"}</span>
          </li>)}
        </ul>
        {can("serve") && table.state !== "paid" && table.state !== "bill" && <AdminButton variant="secondary" onClick={() => requestBill(table.number)}>Pedir conta</AdminButton>}
        {(can("receive") || can("manage") || can("serve")) && dueCards.length > 0 && <PixCharge cardNumbers={dueCards.map((card) => card.number)} dueCents={table.dueCents} />}
      </div>}
    </AdminDialog>
  </div>;
}
