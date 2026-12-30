import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, Package, PackagePlus, Pencil, Plus } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { centsToInput, formatCents, parseMoneyToCents, parseQuantity, stockState } from "../domain/comanda-flow.mjs";
import type { StockItem, StockMovement } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";
import { ALL_CATEGORIES, CATEGORIES, CategoryTiles, categoryOf, Empty } from "./ui";

type ChangeEvent = React.ChangeEvent<HTMLInputElement>;
type Filter = "all" | StockItem["category"];
type Dialog = { kind: "edit"; item: StockItem | null } | { kind: "in" | "adjust"; item: StockItem };

const FILTERS = [ALL_CATEGORIES, ...CATEGORIES] as const;
const MOVES: Record<StockMovement["kind"], string> = { in: "Entrada", adjust: "Contagem", sale: "Venda", cancel: "Devolvido" };

export function StockScreen() {
  const { organizationId, repository, refresh } = useComandas();
  const [filter, setFilter] = useState<Filter>("all");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const stock = useQuery({ queryKey: ["comandas", "stock", organizationId], queryFn: () => repository.stock(), staleTime: 0, refetchInterval: 20_000 });
  const all = stock.data?.items || [];
  const items = all.filter((item) => filter === "all" || item.category === filter);
  const counts = all.reduce<Record<string, number>>((result, item) => ({ ...result, [item.category]: (result[item.category] || 0) + 1 }), { all: all.length });
  const done = (message: string) => {
    setDialog(null);
    notifyAdmin(message);
    void stock.refetch();
    void refresh();
  };

  return <div className="mx-auto grid w-full max-w-6xl gap-3 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
    <div className="flex min-w-0 flex-col gap-3">
    <CategoryTiles<Filter> label="Grupo de produtos" value={filter} onChange={setFilter} options={FILTERS} counts={counts} className="grid-cols-3 xl:grid-cols-6" />
    <AdminButton size="lg" className="min-h-14 w-full text-base" onClick={() => setDialog({ kind: "edit", item: null })}>
      <Plus size={20} aria-hidden="true" />Novo produto
    </AdminButton>
    {stock.isPending && <LoadingState text="Abrindo o estoque..." />}
    {stock.error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{errorText(stock.error)}</p>}
    {stock.data && items.length === 0 && <Empty icon={Package}>Nenhum produto aqui ainda.</Empty>}

    <ul className="grid gap-2 xl:grid-cols-2">
      {items.map((item) => {
        const { icon: Icon, tone } = categoryOf(item.category);
        const state = stockState(item);
        return <li key={item.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-3">
          <div className="flex items-center gap-3">
            <span className={"flex h-11 w-11 shrink-0 items-center justify-center rounded-xl " + tone}><Icon size={22} aria-hidden="true" /></span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-black">{item.name}</p>
              <p className="text-xs text-muted-foreground">{formatCents(item.price_cents)}{item.is_active ? "" : " · pausado"}</p>
            </div>
            <div className="text-right">
              <p className={"text-2xl font-black tabular-nums " + (state === "out" ? "text-red-600 dark:text-red-400" : state === "low" ? "text-amber-700 dark:text-amber-300" : "")}>{item.quantity}</p>
              <p className="text-xs text-muted-foreground">{state === "out" ? "esgotado" : state === "low" ? "acabando" : "em estoque"}</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <AdminButton variant="secondary" onClick={() => setDialog({ kind: "in", item })}><PackagePlus size={16} aria-hidden="true" />Entrada</AdminButton>
            <AdminButton variant="secondary" onClick={() => setDialog({ kind: "adjust", item })}><ClipboardCheck size={16} aria-hidden="true" />Contagem</AdminButton>
            <AdminButton variant="secondary" onClick={() => setDialog({ kind: "edit", item })}><Pencil size={16} aria-hidden="true" />Editar</AdminButton>
          </div>
        </li>;
      })}
    </ul>
    </div>

    {stock.data && stock.data.movements.length > 0 && <section className="rounded-2xl border border-border bg-card">
      <h3 className="border-b border-border px-4 py-2 text-sm font-bold">Últimas movimentações</h3>
      <ul className="divide-y divide-border">
        {stock.data.movements.map((move) => <li key={move.id} className="flex items-center gap-3 px-4 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold">{move.name}</p>
            <p className="break-words text-xs text-muted-foreground">
              {MOVES[move.kind]} · {move.by} · {new Date(move.created_at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
              {move.note ? " · " + move.note : ""}
            </p>
          </div>
          <span className="font-black tabular-nums">{move.delta > 0 ? "+" + move.delta : move.delta}</span>
          <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{move.resulting}</span>
        </li>)}
      </ul>
    </section>}

    {dialog?.kind === "edit" && <ProductDialog item={dialog.item} onClose={() => setDialog(null)} onDone={done} />}
    {dialog && dialog.kind !== "edit" && <MoveDialog kind={dialog.kind} item={dialog.item} onClose={() => setDialog(null)} onDone={done} />}
  </div>;
}

function ProductDialog({ item, onClose, onDone }: { item: StockItem | null; onClose: () => void; onDone: (message: string) => void }) {
  const { repository } = useComandas();
  const [name, setName] = useState(item?.name || "");
  const [category, setCategory] = useState<StockItem["category"]>(item?.category || "drink");
  const [price, setPrice] = useState(() => (item ? centsToInput(item.price_cents) : ""));
  const [initial, setInitial] = useState("");
  const [minimum, setMinimum] = useState(String(item?.min_quantity || ""));
  const [active, setActive] = useState(item ? item.is_active : true);
  const cents = parseMoneyToCents(price);
  const initialQuantity = initial === "" ? 0 : parseQuantity(initial);
  const minQuantity = minimum === "" ? 0 : parseQuantity(minimum);
  const invalid = !name.trim() || !cents || initialQuantity === null || minQuantity === null;

  const save = async () => {
    try {
      await repository.saveStockItem({
        id: item?.id || null, name: name.trim(), category, price_cents: cents!, min_quantity: minQuantity!, is_active: active, initial_quantity: initialQuantity!,
      });
      onDone(name.trim() + " salvo.");
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <AdminDialog open onClose={onClose} title={item ? "Editar produto" : "Novo produto"} minimizable={false} coverShell>
    <div className="flex flex-col gap-3">
      <FInput id="product-name" label="Nome" maxLength={80} autoFocus value={name} onChange={(event: ChangeEvent) => setName(event.target.value)} />
      <CategoryTiles<StockItem["category"]> label="Grupo" value={category} onChange={setCategory} options={CATEGORIES} className="grid-cols-3" />
      <FInput id="product-price" label="Preço de venda (R$)" inputMode="decimal" value={price} onChange={(event: ChangeEvent) => setPrice(event.target.value)}
        error={price && !cents ? "Use o formato 6,50." : undefined} />
      {!item && <FInput id="product-initial" label="Quantidade em estoque agora" inputMode="numeric" value={initial}
        onChange={(event: ChangeEvent) => setInitial(event.target.value.replace(/\D/g, ""))} />}
      <FInput id="product-minimum" label="Avisar quando chegar em" inputMode="numeric" hint="Opcional." value={minimum}
        onChange={(event: ChangeEvent) => setMinimum(event.target.value.replace(/\D/g, ""))} />
      <FToggle label="À venda" checked={active} onChange={setActive} />
      <AdminButton size="lg" className="min-h-14 w-full" disabled={invalid} onClick={save}>Salvar</AdminButton>
    </div>
  </AdminDialog>;
}

function MoveDialog({ kind, item, onClose, onDone }: { kind: "in" | "adjust"; item: StockItem; onClose: () => void; onDone: (message: string) => void }) {
  const { repository } = useComandas();
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  // O mesmo identificador em toda tentativa: se a resposta se perder, repetir não soma duas vezes.
  const [requestId] = useState(() => crypto.randomUUID());
  const quantity = parseQuantity(value);
  const invalid = quantity === null || (kind === "in" && quantity < 1);

  const save = async () => {
    try {
      const total = await repository.stockMove(item.id, kind, quantity!, requestId, note.trim() || null, item.quantity);
      onDone(item.name + ": " + total + " em estoque.");
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <AdminDialog open onClose={onClose} title={(kind === "in" ? "Entrada de " : "Contagem de ") + item.name} minimizable={false} coverShell>
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">Hoje: {item.quantity} em estoque.</p>
      <FInput id="move-quantity" label={kind === "in" ? "Quantas unidades chegaram" : "Quantas unidades existem de verdade"} inputMode="numeric" autoFocus value={value}
        onChange={(event: ChangeEvent) => setValue(event.target.value.replace(/\D/g, ""))} />
      <FInput id="move-note" label="Observação" hint="Opcional." maxLength={200} value={note} onChange={(event: ChangeEvent) => setNote(event.target.value)} />
      <AdminButton size="lg" className="min-h-14 w-full" disabled={invalid} onClick={save}>
        {kind === "in" ? "Somar ao estoque" : "Gravar contagem"}
      </AdminButton>
    </div>
  </AdminDialog>;
}
