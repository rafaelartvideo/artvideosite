import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { ArrowLeftRight, Baby, CheckCircle2, ChevronLeft, Minus, Plus, PlusCircle, QrCode, Receipt, ScanLine, Utensils } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { elapsedLabel, formatCents, openFirst, plateOf, tabTotals } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { ConfirmAction } from "./ConfirmAction";
import { ConsumptionList } from "./ConsumptionList";
import { Payment } from "./Payment";
import { CATEGORIES, CategoryTiles, categoryOf, Empty, IconTabs } from "./ui";

type View = "launch" | "consumption" | "pay";
type Category = typeof CATEGORIES[number]["value"];
const VIEWS = [
  { value: "launch", label: "Lançar", icon: PlusCircle },
  { value: "consumption", label: "Consumo", icon: Receipt },
  { value: "pay", label: "Cobrar", icon: QrCode },
] as const;

export function WaiterScreen() {
  const { board, organizationId, repository, refresh, launches } = useComandas();
  // Vindo da lista do Início, a comanda já abre escolhida.
  const [params] = useSearchParams();
  const [cardNumber, setCardNumber] = useState<number | null>(() => Number(params.get("comanda")) || null);
  const [category, setCategory] = useState<Category | null>(null);
  const [view, setView] = useState<View>("launch");
  // Um carrinho por comanda: trocar de cartão não mistura nem apaga o pedido do outro.
  const [carts, setCarts] = useState<Record<number, Record<string, number>>>({});
  const [sending, setSending] = useState(false);
  const [fixedMode, setFixedMode] = useState<"buffet" | "child" | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const cart = (cardNumber !== null && carts[cardNumber]) || {};
  const card = board.cards.find((item) => item.number === cardNumber) || null;

  const open = (number: number) => { setCardNumber(number); setView("launch"); setCategory(null); };

  if (!card || card.blocked) {
    const list = openFirst(board.cards) as typeof board.cards;
    const inUse = list.filter((item) => item.tab).length;
    return <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <CardReader onCard={(next) => open(next.number)} />
      {card?.blocked && <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm font-bold text-red-700 dark:text-red-300">Comanda {card.number} bloqueada.</p>}
      <h2 className="text-sm font-bold text-muted-foreground">{inUse} {inUse === 1 ? "comanda aberta" : "comandas abertas"}</h2>
      {list.length === 0 && <Empty icon={ScanLine}>Nenhuma comanda cadastrada.</Empty>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {list.map((item) => {
          const plate = plateOf(item.tab);
          return <button key={item.number} type="button" onClick={() => open(item.number)}
            className={"motion-press flex min-w-0 flex-col rounded-2xl border-2 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 "
              + (item.tab ? "border-emerald-600 bg-emerald-500/15" : "border-border bg-card text-muted-foreground hover:border-primary")}>
            <span className="text-2xl font-black tabular-nums">{item.number}</span>
            {item.tab ? <>
              <span className="text-xs font-semibold">{item.tab.table ? "Mesa " + item.tab.table : "Sem mesa"} · {elapsedLabel(item.tab.opened_at, now)}</span>
              <span className="text-sm font-black tabular-nums">{formatCents(tabTotals(item.tab).totalCents)}</span>
              <span className={"text-xs font-bold " + (plate ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>{plate ? plate.label : "Sem prato"}{tabTotals(item.tab).totalCents > 0 && tabTotals(item.tab).dueCents === 0 ? " · Paga" : ""}</span>
            </> : <span className="text-xs">Livre</span>}
          </button>;
        })}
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

  const plate = plateOf(card.tab);
  const platePending = launches.pending.some((entry) => entry.cardNumber === card.number && entry.kind === "plate");
  const fixedPrices = { buffet: board.settings.buffet_price_cents || 0, child: board.settings.child_price_cents || 0 };
  const fixedNames = { buffet: "Buffet livre", child: "Buffet infantil" };

  const launchFixed = async (mode: "buffet" | "child") => {
    setSending(true);
    try {
      const sent = await launches.launch({
        requestId: crypto.randomUUID(), organizationId, queuedAt: Date.now(), cardNumber: card.number, kind: "plate", mode,
        grams: null, expectedTabId: card.tab?.id || null, label: fixedNames[mode] + " na comanda " + card.number,
      });
      if (sent) notifyAdmin(fixedNames[mode] + " lançado na comanda " + card.number + ".");
    } catch (error) {
      notifyAdmin(errorText(error), "error");
      void refresh();
    } finally {
      setSending(false);
      setFixedMode(null);
    }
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

  const counts = board.products.reduce<Record<string, number>>((result, product) => ({ ...result, [product.category]: (result[product.category] || 0) + 1 }), {});
  const groups = CATEGORIES.filter((item) => counts[item.value]);
  // Com um grupo só não há o que escolher: os produtos aparecem direto.
  const selected = groups.length > 1 && category && counts[category] ? category : null;
  const choosing = groups.length > 1 && !selected;
  const shown = board.products.filter((product) => !selected || product.category === selected);
  const units = lines.reduce((sum, product) => sum + cart[product.id], 0);

  // Computador: produtos à esquerda e o pedido num painel à direita. Celular: tudo em uma coluna.
  return <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-4">
    <header className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 lg:col-start-2">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-muted-foreground">Comanda</p>
          <p className="text-4xl font-black leading-none tabular-nums">{card.number}</p>
        </div>
        <AdminButton variant="ghost" disabled={sending} onClick={() => setCardNumber(null)}><ArrowLeftRight size={16} aria-hidden="true" />Trocar</AdminButton>
        <div className="text-right">
          <p className="text-xs font-semibold text-muted-foreground">{totals.paidCents > 0 && totals.dueCents === 0 ? "Pago" : "Consumo"}</p>
          <p className="text-2xl font-black tabular-nums">{formatCents(totals.totalCents)}</p>
        </div>
      </div>
      {plate
        ? <p className="flex items-center gap-2 rounded-xl border border-emerald-600 bg-emerald-500/15 px-3 py-2 text-sm font-bold">
            <CheckCircle2 size={18} className="shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
            <span className="min-w-0 flex-1">Prato já registrado: {plate.label}</span>
            <span className="tabular-nums">{formatCents(plate.totalCents)}</span>
          </p>
        : platePending
          ? <p role="alert" className="text-sm font-bold text-amber-700 dark:text-amber-300">Prato aguardando envio. Não lance de novo.</p>
          : <div className="grid grid-cols-2 gap-2">
              {(["buffet", "child"] as const).map((mode) => <AdminButton key={mode} variant={mode === "buffet" ? "primary" : "secondary"} className="min-h-14 flex-col"
                disabled={sending || fixedPrices[mode] <= 0} onClick={() => setFixedMode(mode)}>
                <span className="flex items-center gap-1.5">{mode === "buffet" ? <Utensils size={16} aria-hidden="true" /> : <Baby size={16} aria-hidden="true" />}{fixedNames[mode]}</span>
                <span className="text-xs tabular-nums opacity-80">{formatCents(fixedPrices[mode])}</span>
              </AdminButton>)}
            </div>}
      {fixedMode && <ConfirmAction
        title={fixedNames[fixedMode] + " na comanda " + card.number}
        message={"Lançar " + fixedNames[fixedMode] + " de " + formatCents(fixedPrices[fixedMode]) + " na comanda " + card.number + "?"}
        confirmLabel="Lançar"
        onCancel={() => setFixedMode(null)}
        onConfirm={() => launchFixed(fixedMode)}
      />}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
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
      </div>
    </header>

    <div className="lg:col-start-2"><IconTabs<View> disabled={sending} label="Ações da comanda" value={view} onChange={setView} options={VIEWS} /></div>

    <section aria-label="Produtos" className={"min-w-0 flex-col gap-3 lg:col-start-1 lg:row-span-3 lg:row-start-1 lg:flex " + (view === "launch" ? "flex" : "hidden")}>
      {board.products.length === 0 && <Empty icon={Utensils}>Nenhum produto à venda. O gerente cadastra em Estoque.</Empty>}
      {groups.length > 1 && <CategoryTiles<Category> label="Grupos" value={selected} onChange={(next) => setCategory(next === selected ? null : next)}
        options={groups} counts={counts} className={"grid-cols-2 lg:grid-cols-5 " + (selected ? "hidden lg:grid" : "[&>button]:min-h-28 lg:[&>button]:min-h-20")} />}
      {selected && <AdminButton variant="ghost" className="self-start lg:hidden" onClick={() => setCategory(null)}>
        <ChevronLeft size={18} aria-hidden="true" />{categoryOf(selected).label}
      </AdminButton>}
      <ul className={"grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 lg:grid " + (choosing ? "hidden" : "grid")}>
        {shown.map((product) => {
          const { icon: Icon, tone } = categoryOf(product.category);
          const quantity = cart[product.id] || 0;
          const soldOut = product.available < 1;
          return <li key={product.id} className={"relative flex flex-col overflow-hidden rounded-2xl border-2 bg-card " + (quantity ? "border-primary" : "border-border")}>
            <button type="button" aria-label={"Adicionar " + product.name} disabled={sending || quantity >= product.available} onClick={() => change(product.id, 1, product.available)}
              className="motion-press flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-default">
              <span className={"flex h-20 w-full items-center justify-center " + tone + (soldOut ? " opacity-50" : "")}><Icon size={36} strokeWidth={1.5} aria-hidden="true" /></span>
              <span className="flex flex-1 flex-col gap-0.5 p-3">
                <span className="break-words text-sm font-black leading-tight">{product.name}</span>
                <span className="mt-auto text-sm font-bold tabular-nums">{formatCents(product.price_cents)}</span>
                <span className={"text-xs " + (soldOut ? "font-bold text-red-600 dark:text-red-400" : "text-muted-foreground")}>{soldOut ? "Esgotado" : product.available + " disponíveis"}</span>
              </span>
            </button>
            {quantity > 0 && <>
              <span className="pointer-events-none absolute right-2 top-2 flex h-8 min-w-8 items-center justify-center rounded-full bg-primary px-2 text-sm font-black text-primary-foreground">{quantity}</span>
              <button type="button" aria-label={"Tirar " + product.name} disabled={sending} onClick={() => change(product.id, -1, product.available)}
                className="motion-press absolute left-2 top-2 flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary lg:hidden">
                <Minus size={16} aria-hidden="true" />
              </button>
            </>}
          </li>;
        })}
      </ul>
    </section>

    <div className="flex min-w-0 flex-col gap-3 lg:col-start-2">
      {view === "launch" && <>
        <section aria-label="Pedido" className="hidden rounded-2xl border border-border bg-card lg:block">
          {lines.length === 0 ? <p className="p-4 text-center text-sm text-muted-foreground">Toque nos produtos para montar o pedido.</p> : <ul className="divide-y divide-border">
            {lines.map((product) => <li key={product.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="break-words text-sm font-bold">{product.name}</p>
                <p className="text-xs tabular-nums text-muted-foreground">{formatCents(product.price_cents * cart[product.id])}</p>
              </div>
              <AdminButton variant="secondary" ariaLabel={"Tirar um " + product.name} aria-label={"Tirar um " + product.name} disabled={sending} onClick={() => change(product.id, -1, product.available)}><Minus size={14} aria-hidden="true" /></AdminButton>
              <span className="w-6 text-center text-sm font-black tabular-nums">{cart[product.id]}</span>
              <AdminButton variant="secondary" ariaLabel={"Somar um " + product.name} aria-label={"Somar um " + product.name} disabled={sending || cart[product.id] >= product.available} onClick={() => change(product.id, 1, product.available)}><Plus size={14} aria-hidden="true" /></AdminButton>
            </li>)}
          </ul>}
        </section>
        {lines.length > 0 && <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 bg-background pb-2 pt-1 md:bottom-0 lg:static lg:p-0">
          <AdminButton size="lg" className="min-h-14 w-full text-base" loading={sending} onClick={send}>
            Lançar {units} {units === 1 ? "item" : "itens"} · {formatCents(cartTotal)}
          </AdminButton>
        </div>}
      </>}
      {view === "consumption" && <ConsumptionList tab={card.tab} />}
      {view === "pay" && (totals.dueCents > 0
        ? <Payment key={card.number} initial={[card.number]} />
        : <p className="rounded-2xl border border-border bg-card p-6 text-center text-sm font-semibold">{totals.totalCents > 0 ? "Comanda paga." : "Nada a cobrar."}</p>)}
    </div>
  </div>;
}
