import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { centsToInput, parseMoneyToCents } from "../domain/comanda-flow.mjs";
import type { InventoryOption } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";

export function ManagerProducts() {
  const { organizationId, repository } = useComandas();
  const [search, setSearch] = useState("");
  const options = useQuery({
    queryKey: ["comandas", "inventory", organizationId, search.trim()],
    queryFn: () => repository.inventoryOptions(search.trim()),
    placeholderData: (previous: InventoryOption[] | undefined) => previous,
    staleTime: 0,
  });

  return <div className="flex max-w-3xl flex-col gap-3">
    <p className="text-sm text-muted-foreground">Escolha, entre os itens do Estoque, o que o garçom pode lançar. A baixa acontece quando a comanda sai.</p>
    <FInput id="product-search" label="Buscar item do estoque" value={search} onChange={(event: React.ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)} />
    {options.isPending && <LoadingState text="Buscando itens..." />}
    {options.error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{errorText(options.error)}</p>}
    {options.data?.length === 0 && <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhum item ativo no estoque com esse nome. Cadastre em Estoque no CRM.</p>}
    {options.data?.map((item) => <ProductRow key={item.id} item={item} onSaved={() => void options.refetch()} />)}
  </div>;
}

function ProductRow({ item, onSaved }: { item: InventoryOption; onSaved: () => void }) {
  const { repository, refresh } = useComandas();
  const suggested = item.price_cents ?? Math.round((item.sale_price || 0) * 100);
  const [price, setPrice] = useState(() => centsToInput(suggested));
  const [category, setCategory] = useState(item.category || "drink");
  const [active, setActive] = useState(item.configured ? item.active : true);
  const cents = parseMoneyToCents(price);

  const save = async () => {
    try {
      await repository.saveProduct(item.id, cents!, category, active);
      notifyAdmin(item.name + " salvo.");
      onSaved();
      void refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <div className="grid items-end gap-3 rounded-xl border border-border bg-card p-3 sm:grid-cols-[1fr_8rem_9rem_auto]">
    <div className="min-w-0 self-center">
      <p className="break-words text-sm font-bold">{item.name}</p>
      <p className="text-xs text-muted-foreground">Estoque: {Number(item.quantity).toLocaleString("pt-BR")}{item.configured ? (item.active ? " · à venda" : " · pausado") : ""}</p>
    </div>
    <FInput id={"price-" + item.id} label="Preço (R$)" inputMode="decimal" value={price} error={cents === null || cents <= 0 ? "Informe o preço." : undefined}
      onChange={(event: React.ChangeEvent<HTMLInputElement>) => setPrice(event.target.value)} />
    <FSelect label="Grupo" value={category} onChange={(event: { target: { value: string } }) => setCategory(event.target.value as typeof category)}
      options={[{ value: "drink", label: "Bebidas" }, { value: "dessert", label: "Sobremesas" }, { value: "other", label: "Outros" }]} />
    <div className="flex items-center gap-3">
      <FToggle label="À venda" checked={active} onChange={setActive} />
      <AdminButton variant="secondary" disabled={cents === null || cents <= 0} onClick={save}>Salvar</AdminButton>
    </div>
  </div>;
}
