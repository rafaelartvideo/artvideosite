import { useState } from "react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { centsToInput, parseMoneyToCents } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";

type ChangeEvent = React.ChangeEvent<HTMLInputElement>;

export function ManagerSettings() {
  const { board, repository, refresh } = useComandas();
  // O formulário parte do que está salvo ao abrir a aba; atualizações do tempo real não apagam a digitação.
  const [form, setForm] = useState(() => {
    const s = board.settings;
    return {
      kg: centsToInput(s.price_per_kg_cents), buffet: centsToInput(s.buffet_price_cents), child: centsToInput(s.child_price_cents),
      tare: String(s.tare_grams || 0), cap: Boolean(s.cap_at_buffet), manual: Boolean(s.manual_receipt_enabled),
      restaurant: s.restaurant_name || "", pixKey: s.pix_key || "", pixName: s.pix_merchant_name || "", pixCity: s.pix_city || "",
    };
  });
  const field = (name: keyof typeof form) => ({
    id: "comanda-cfg-" + name,
    value: form[name] as string,
    onChange: (event: ChangeEvent) => setForm((current) => ({ ...current, [name]: event.target.value })),
  });
  const prices = { kg: parseMoneyToCents(form.kg), buffet: parseMoneyToCents(form.buffet), child: parseMoneyToCents(form.child) };
  const tare = /^\d{1,4}$/.test(form.tare) && Number(form.tare) <= 3000 ? Number(form.tare) : null;
  const invalid = prices.kg === null || prices.buffet === null || prices.child === null || tare === null;
  const priceError = (value: number | null) => (value === null ? "Use o formato 59,90." : undefined);

  const save = async () => {
    try {
      await repository.saveSettings({
        price_per_kg_cents: prices.kg!, buffet_price_cents: prices.buffet!, child_price_cents: prices.child!, tare_grams: tare!,
        cap_at_buffet: form.cap, manual_receipt_enabled: form.manual, restaurant_name: form.restaurant,
        pix_key: form.pixKey, pix_merchant_name: form.pixName, pix_city: form.pixCity,
      });
      await refresh();
      notifyAdmin("Preços e Pix salvos.");
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  return <div className="flex max-w-3xl flex-col gap-4">
    <section className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
      <h3 className="text-sm font-bold sm:col-span-2">Preços</h3>
      <FInput label="Preço do quilo (R$)" inputMode="decimal" error={priceError(prices.kg)} {...field("kg")} />
      <FInput label="Buffet livre (R$)" inputMode="decimal" error={priceError(prices.buffet)} {...field("buffet")} />
      <FInput label="Buffet infantil (R$)" inputMode="decimal" error={priceError(prices.child)} {...field("child")} />
      <FInput label="Peso do prato vazio (g)" inputMode="numeric" hint="Descontado de cada pesagem." error={tare === null ? "De 0 a 3000." : undefined} {...field("tare")} />
      <div className="sm:col-span-2">
        <FToggle label="Limitar o quilo ao preço do buffet" description="O cliente nunca paga mais por peso do que pagaria no buffet livre."
          checked={form.cap} onChange={(cap) => setForm((current) => ({ ...current, cap }))} />
      </div>
    </section>
    <section className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2">
      <h3 className="text-sm font-bold sm:col-span-2">Restaurante e Pix</h3>
      <FInput label="Nome do restaurante" maxLength={80} {...field("restaurant")} />
      <FInput label="Chave Pix" maxLength={77} hint="CNPJ, telefone, e-mail ou chave aleatória do recebedor." {...field("pixKey")} />
      <FInput label="Nome do recebedor" maxLength={25} {...field("pixName")} />
      <FInput label="Cidade do recebedor" maxLength={15} {...field("pixCity")} />
      <div className="sm:col-span-2">
        <FToggle label="Permitir registrar recebimento por fora" description="Para o gerente, quando o cliente não conseguir pagar por Pix."
          checked={form.manual} onChange={(manual) => setForm((current) => ({ ...current, manual }))} />
      </div>
    </section>
    <AdminButton size="lg" disabled={invalid} onClick={save}>Salvar</AdminButton>
  </div>;
}
