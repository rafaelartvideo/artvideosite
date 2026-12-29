import { useState } from "react";
import { Baby, Delete, Scale, Utensils } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, tabTotals } from "../domain/comanda-flow.mjs";
import { quotePlate } from "../domain/comanda-rules.mjs";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { IconTabs } from "./ui";

type Mode = "weight" | "buffet" | "child";
const MODES = [
  { value: "weight", label: "Por quilo", icon: Scale },
  { value: "buffet", label: "Buffet livre", icon: Utensils },
  { value: "child", label: "Infantil", icon: Baby },
] as const;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0"];
const QUOTE_ERRORS: Record<string, string> = {
  fixed_already_charged: "Esta comanda já tem buffet livre.",
  price_not_configured: "Preço não configurado pelo gerente.",
  invalid_weight: "Informe o peso do prato.",
};

export function ScaleScreen() {
  const { board, organizationId, launches } = useComandas();
  const [cardNumber, setCardNumber] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>("weight");
  const [grams, setGrams] = useState("");
  // Trocar a chave remonta o leitor e devolve o foco a ele para o próximo cliente.
  const [round, setRound] = useState(0);
  // Enquanto envia, leitor e teclado travam: o fim do envio não apaga o cliente seguinte.
  const [sending, setSending] = useState(false);
  const card = board.cards.find((item) => item.number === cardNumber) || null;
  const totals = tabTotals(card?.tab);
  const quote = quotePlate({
    mode,
    grams: Number(grams),
    settings: {
      pricePerKgCents: board.settings.price_per_kg_cents || 0,
      buffetPriceCents: board.settings.buffet_price_cents || 0,
      childPriceCents: board.settings.child_price_cents || 0,
      tareGrams: board.settings.tare_grams || 0,
      capAtBuffet: Boolean(board.settings.cap_at_buffet),
    },
    plateTotalCents: (card?.tab?.items || []).filter((item) => !item.cancelled && item.kind !== "product").reduce((sum, item) => sum + item.total_cents, 0),
    hasFixedPlate: totals.hasFixed,
  }) as { totalCents?: number; netGrams?: number | null; capped?: boolean; error?: string };

  const press = (key: string) => setGrams((current) => (current + key).replace(/^0+/, "").slice(0, 5));

  const launch = async () => {
    if (!card || sending) return;
    setSending(true);
    try {
      const sent = await launches.launch({
        requestId: crypto.randomUUID(), organizationId, queuedAt: Date.now(), cardNumber: card.number, kind: "plate", mode,
        expectedTabId: card.tab?.id || null,
        grams: mode === "weight" ? Number(grams) : null, label: "prato da comanda " + card.number,
      });
      if (sent) notifyAdmin("Comanda " + card.number + ": " + formatCents(quote.totalCents || 0) + " lançado.");
      setCardNumber(null);
      setGrams("");
      setMode("weight");
      setRound((value) => value + 1);
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    } finally {
      setSending(false);
    }
  };

  return <div className="mx-auto grid w-full max-w-4xl gap-4 lg:grid-cols-2">
    <section className="flex flex-col gap-4">
      <CardReader key={round} disabled={sending} onCard={(next) => setCardNumber(next.number)} />
      {card?.blocked && <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm font-bold text-red-700 dark:text-red-300">Comanda {card.number} bloqueada. Entregue outro cartão.</p>}
      {card && !card.blocked && <div className="rounded-xl border border-border bg-card p-4">
        <p className="text-4xl font-black tabular-nums">{card.number}</p>
        <p className="text-sm text-muted-foreground">{card.tab ? "Já consumiu " + formatCents(totals.totalCents) : "Primeiro prato"}</p>
        {launches.pending.some((entry) => entry.cardNumber === card.number) && <p role="alert" className="mt-2 text-sm font-bold text-amber-700 dark:text-amber-300">
          Há lançamento desta comanda aguardando envio. Não lance de novo.
        </p>}
      </div>}
      <IconTabs<Mode> label="Forma de cobrança" value={mode} onChange={setMode} disabled={sending} options={MODES} />
    </section>
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted-foreground">{mode === "weight" ? "Peso na balança (g)" : "Preço fixo"}</p>
          <p className="text-3xl font-black tabular-nums">{mode === "weight" ? (grams || "0") + " g" : "—"}</p>
        </div>
        <div className="text-right">
          <p className="text-xs font-semibold text-muted-foreground">{quote.capped ? "Teto do buffet" : "Valor"}</p>
          <p className="text-3xl font-black tabular-nums text-primary">{formatCents(quote.totalCents || 0)}</p>
        </div>
      </div>
      {mode === "weight" && <>
        <input className="sr-only" aria-label="Peso em gramas" inputMode="numeric" value={grams}
          onChange={(event) => setGrams(event.target.value.replace(/\D/g, "").slice(0, 5))} />
        <div className="grid grid-cols-3 gap-2">
          {KEYS.map((key) => <AdminButton key={key} variant="secondary" size="lg" className="min-h-14 text-xl font-bold" disabled={sending} onClick={() => press(key)}>{key}</AdminButton>)}
          <AdminButton variant="secondary" size="lg" className="min-h-14" disabled={sending} ariaLabel="Apagar" aria-label="Apagar" onClick={() => setGrams((current) => current.slice(0, -1))}>
            <Delete size={20} aria-hidden="true" />
          </AdminButton>
        </div>
      </>}
      {quote.error && (card || mode !== "weight") && <p className="text-sm text-muted-foreground">{QUOTE_ERRORS[quote.error] || "Não foi possível calcular."}</p>}
      <AdminButton size="lg" className="min-h-14 text-base" disabled={sending || !card || card.blocked || Boolean(quote.error)} onClick={launch}>
        {card ? "Lançar na comanda " + card.number : "Leia a comanda"}
      </AdminButton>
    </section>
  </div>;
}
