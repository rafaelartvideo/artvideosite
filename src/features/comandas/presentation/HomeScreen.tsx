import { useEffect, useState } from "react";
import { BellRing, Clock, PackageX, ReceiptText, ScanLine, type LucideIcon } from "lucide-react";
import { elapsedLabel, formatCents, LATE_AFTER_MS, openFirst, tabTotals } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { Empty, Stat } from "./ui";

export type HomeTile = { id: string; label: string; icon: LucideIcon; tone: string };

export function HomeScreen({ tiles, onOpen, onOpenCard }: { tiles: HomeTile[]; onOpen: (id: string) => void; onOpenCard?: (card: number) => void }) {
  const { board } = useComandas();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const open = (openFirst(board.cards) as typeof board.cards).filter((card) => card.tab).map((card) => {
    const totals = tabTotals(card.tab);
    const paid = totals.totalCents > 0 && totals.dueCents === 0;
    const late = !paid && now - Date.parse(card.tab!.opened_at) > LATE_AFTER_MS;
    return { card, totals, paid, late, status: paid ? "Paga" : card.tab!.bill_requested_at ? "Pediu a conta" : late ? "Demorada" : "Aberta" };
  });
  const tables = new Set(open.map((item) => item.card.tab!.table).filter(Boolean)).size;
  const billTables = [...new Set(open.filter((item) => item.card.tab!.bill_requested_at && !item.paid).map((item) => item.card.tab!.table))];
  const alerts = [
    ...billTables.map((table) => ({ icon: BellRing, text: "Mesa " + table + " pediu a conta" })),
    ...open.filter((item) => item.late && !item.card.tab!.bill_requested_at).map((item) => ({ icon: Clock, text: "Comanda " + item.card.number + " aberta há " + elapsedLabel(item.card.tab!.opened_at, now) })),
    ...board.products.filter((product) => product.available < 1).map((product) => ({ icon: PackageX, text: product.name + " esgotado" })),
    ...board.products.filter((product) => product.available > 0 && product.min_quantity > 0 && product.available <= product.min_quantity)
      .map((product) => ({ icon: PackageX, text: product.name + ": restam " + product.available })),
  ];

  return <div className="mx-auto grid w-full max-w-6xl gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
    <div className="flex min-w-0 flex-col gap-4">
      <dl className="grid grid-cols-3 gap-2">
        <Stat label="Abertas" value={open.length} />
        <Stat label="Mesas" value={tables + "/" + board.tables.length} />
        <Stat label="Em aberto" value={formatCents(open.reduce((sum, item) => sum + item.totals.dueCents, 0))} />
      </dl>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => <button key={tile.id} type="button" onClick={() => onOpen(tile.id)}
          className={"motion-press flex min-h-32 min-w-0 flex-col items-center justify-center gap-2 rounded-3xl p-3 text-center hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 xl:min-h-24 " + tile.tone}>
          <tile.icon size={34} strokeWidth={1.75} aria-hidden="true" />
          <span className="max-w-full break-words text-base font-black leading-tight">{tile.label}</span>
        </button>)}
      </div>
      <section className="hidden flex-col gap-2 md:flex">
        <h2 className="text-sm font-black">Comandas abertas</h2>
        {open.length === 0 && <Empty icon={ScanLine}>Nenhuma comanda em uso.</Empty>}
        <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
          {open.map(({ card, totals, paid, late, status }) => <li key={card.number}>
            <button type="button" disabled={!onOpenCard} onClick={() => onOpenCard?.(card.number)}
              className="motion-press flex w-full items-center gap-3 rounded-2xl border border-emerald-600 bg-emerald-500/10 p-3 text-left enabled:hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-secondary text-base font-black tabular-nums">{card.number}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{card.tab!.table ? "Mesa " + card.tab!.table : "Sem mesa"} · {elapsedLabel(card.tab!.opened_at, now)}</span>
                <span className={"block text-xs font-semibold " + (paid ? "text-emerald-700 dark:text-emerald-300" : late || card.tab!.bill_requested_at ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>{status}</span>
              </span>
              <span className="text-sm font-black tabular-nums">{formatCents(totals.totalCents)}</span>
            </button>
          </li>)}
        </ul>
      </section>
    </div>
    <section className="rounded-2xl border border-border bg-card">
      <h2 className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-black"><ReceiptText size={16} aria-hidden="true" />Avisos</h2>
      {alerts.length === 0 && <p className="px-4 py-4 text-sm text-muted-foreground">Tudo em ordem.</p>}
      <ul className="flex max-h-96 flex-col gap-2 overflow-y-auto p-2 empty:hidden">
        {alerts.map((alert, index) => <li key={index} className="flex items-center gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-sm font-semibold">
          <alert.icon size={16} className="shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" /><span className="min-w-0 break-words">{alert.text}</span>
        </li>)}
      </ul>
    </section>
  </div>;
}
