import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { AdminButton, AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, tabTotals } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { ConsumptionList } from "./ConsumptionList";
import { PixCharge } from "./PixCharge";

type View = "launch" | "consumption" | "pay";
const CATEGORIES = [["drink", "Bebidas"], ["dessert", "Sobremesas"], ["other", "Outros"]] as const;

export function WaiterScreen() {
  const { board, organizationId, repository, refresh, launches } = useComandas();
  const [cardNumber, setCardNumber] = useState<number | null>(null);
  const [view, setView] = useState<View>("launch");
  // Um carrinho por comanda: trocar de cartão não mistura nem apaga o pedido do outro.
  const [carts, setCarts] = useState<Record<number, Record<string, number>>>({});
  const [sending, setSending] = useState(false);
  const cart = (cardNumber !== null && carts[cardNumber]) || {};
  const card = board.cards.find((item) => item.number === cardNumber) || null;

  const open = (number: number) => { setCardNumber(number); setView("launch"); };

  if (!card || card.blocked) {
    const inUse = board.cards.filter((item) => item.tab);
    return <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <CardReader onCard={(next) => open(next.number)} />
      {card?.blocked && <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm font-bold text-red-700 dark:text-red-300">Comanda {card.number} bloqueada.</p>}
      <h2 className="text-sm font-bold text-muted-foreground">Comandas abertas ({inUse.length})</h2>
      {inUse.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhuma comanda em uso.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
        {inUse.map((item) => <button key={item.number} type="button" onClick={() => open(item.number)}
          className="motion-press rounded-xl border border-border bg-card p-3 text-left hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
          <p className="text-2xl font-black tabular-nums">{item.number}</p>
          <p className="text-xs text-muted-foreground">{item.tab!.table ? "Mesa " + item.tab!.table : "Sem mesa"}</p>
          <p className="text-sm font-bold tabular-nums">{formatCents(tabTotals(item.tab).totalCents)}</p>
        </button>)}
      </div>
    </div>;
  }

  const totals = tabTotals(card.tab);
  const lines = board.products.filter((product) => cart[product.id] > 0);
  const cartTotal = lines.reduce((sum, product) => sum + product.price_cents * cart[product.id], 0);
  const setQuantity = (number: number, id: string, quantity: (current: number) => number) =>
    setCarts((current) => ({ ...current, [number]: { ...current[number], [id]: quantity(current[number]?.[id] || 0) } }));
  const change = (id: string, delta: number, max: number) =>
    setQuantity(card.number, id, (current) => Math.min(Math.max(0, current + delta), Math.min(99, max)));

  const send = async () => {
    if (sending) return;
    setSending(true);
    let tabId = card.tab?.id || null;
    let waiting = false;
    for (const product of lines) {
      const quantity = cart[product.id];
      try {
        const result = await launches.launch({
          requestId: crypto.randomUUID(), organizationId, queuedAt: Date.now(), cardNumber: card.number, kind: "product",
          itemId: product.id, quantity, expectedTabId: tabId, label: quantity + "× " + product.name + " na comanda " + card.number,
        });
        if (result) tabId = result;
        else waiting = true;
        setQuantity(card.number, product.id, () => 0);
      } catch (error) {
        notifyAdmin(product.name + ": " + errorText(error), "error");
        void refresh();
        setSending(false);
        return;
      }
    }
    setSending(false);
    if (!waiting) notifyAdmin("Pedido lançado na comanda " + card.number + ".");
    setView("consumption");
  };

  const act = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      notifyAdmin(success);
      await refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
    <header className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border bg-card p-4">
      <div>
        <p className="text-4xl font-black tabular-nums">{card.number}</p>
        <p className="text-sm font-bold tabular-nums">{formatCents(totals.totalCents)}{totals.paidCents > 0 && totals.dueCents === 0 ? " · pago" : ""}</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-40">
          <FSelect label="Mesa" value={card.tab?.table ? String(card.tab.table) : "none"}
            options={[{ value: "none", label: "Sem mesa" }, ...board.tables.map((table) => ({ value: String(table.number), label: "Mesa " + table.number }))]}
            onChange={(event: { target: { value: string } }) => {
              const table = event.target.value === "none" ? null : Number(event.target.value);
              void act(() => repository.setTable(card.number, table), table ? "Comanda na mesa " + table + "." : "Comanda sem mesa.");
            }} />
        </div>
        {card.tab?.table && <AdminButton variant="secondary" disabled={Boolean(card.tab.bill_requested_at)}
          onClick={() => act(() => repository.requestBill(card.tab!.table!), "Conta pedida.")}>
          {card.tab.bill_requested_at ? "Conta pedida" : "Pedir conta"}
        </AdminButton>}
        <AdminButton variant="ghost" disabled={sending} onClick={() => setCardNumber(null)}>Trocar comanda</AdminButton>
      </div>
    </header>

    <AdminSegmentedControl<View> className="grid-cols-3" tabs disabled={sending} ariaLabel="Ações da comanda" value={view} onChange={setView}
      options={[{ value: "launch", label: "Lançar" }, { value: "consumption", label: "Consumo" }, { value: "pay", label: "Cobrar" }]} />

    {view === "launch" && <>
      {board.products.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">O gerente ainda não escolheu os produtos vendidos na comanda.</p>}
      {CATEGORIES.map(([category, title]) => {
        const products = board.products.filter((product) => product.category === category);
        return products.length === 0 ? null : <section key={category} className="flex flex-col gap-2">
          <h2 className="text-sm font-bold text-muted-foreground">{title}</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {products.map((product) => <div key={product.id} className="flex items-center gap-2 rounded-xl border border-border bg-card p-3">
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-bold">{product.name}</p>
                <p className={"text-xs " + (product.available < 1 ? "font-bold text-red-600 dark:text-red-400" : "text-muted-foreground")}>
                  {formatCents(product.price_cents)} · {product.available < 1 ? "Esgotado" : product.available + " disponíveis"}
                </p>
              </div>
              {cart[product.id] > 0 && <>
                <AdminButton variant="secondary" ariaLabel={"Tirar " + product.name} aria-label={"Tirar " + product.name} disabled={sending} onClick={() => change(product.id, -1, product.available)}><Minus size={16} aria-hidden="true" /></AdminButton>
                <span className="w-6 text-center text-base font-black tabular-nums">{cart[product.id]}</span>
              </>}
              <AdminButton ariaLabel={"Adicionar " + product.name} aria-label={"Adicionar " + product.name} disabled={sending || (cart[product.id] || 0) >= product.available}
                onClick={() => change(product.id, 1, product.available)}><Plus size={16} aria-hidden="true" /></AdminButton>
            </div>)}
          </div>
        </section>;
      })}
      {lines.length > 0 && <div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 bg-background pb-2 pt-1 md:bottom-0">
        <AdminButton size="lg" className="min-h-14 w-full text-base" loading={sending} onClick={send}>
          Lançar {lines.reduce((sum, product) => sum + cart[product.id], 0)} {lines.length === 1 && cart[lines[0].id] === 1 ? "item" : "itens"} · {formatCents(cartTotal)}
        </AdminButton>
      </div>}
    </>}
    {view === "consumption" && <ConsumptionList tab={card.tab} />}
    {view === "pay" && (totals.dueCents > 0
      ? <PixCharge cardNumbers={[card.number]} dueCents={totals.dueCents} />
      : <p className="rounded-xl border border-border bg-card p-6 text-center text-sm font-semibold">{totals.totalCents > 0 ? "Comanda paga." : "Nada a cobrar."}</p>)}
  </div>;
}
