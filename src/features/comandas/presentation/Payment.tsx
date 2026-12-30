import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Banknote, CheckCircle2, CreditCard, Plus, QrCode, WalletCards, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, parseMoneyToCents, pixTxid, tabTotals } from "../domain/comanda-flow.mjs";
import { buildPixBrCode } from "../domain/pix-br-code.mjs";
import type { ComandaCard } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { ConfirmAction } from "./ConfirmAction";
import { copyText } from "./copy-text";
import { IconTabs } from "./ui";

type Method = "pix_key" | "cash" | "debit" | "credit";
const METHODS = [
  { value: "pix_key", label: "Pix", icon: QrCode },
  { value: "cash", label: "Dinheiro", icon: Banknote },
  { value: "debit", label: "Débito", icon: CreditCard },
  { value: "credit", label: "Crédito", icon: WalletCards },
] as const;
const NAMES: Record<Method, string> = { pix_key: "Pix", cash: "dinheiro", debit: "cartão de débito", credit: "cartão de crédito" };
const dueOf = (card: ComandaCard) => tabTotals(card.tab).dueCents as number;

/**
 * Pagamento de uma ou várias comandas juntas. No caixa: Pix, dinheiro, débito ou crédito. Fora dele
 * (garçom e salão): só Pix. O valor é conferido de novo no banco na hora de registrar.
 */
export function Payment({ initial = [], cashier = false, reader = true }: { initial?: number[]; cashier?: boolean; reader?: boolean }) {
  const { board, repository, refresh, can } = useComandas();
  const [selected, setSelected] = useState<number[]>(initial);
  const [method, setMethod] = useState<Method>("pix_key");
  const [given, setGiven] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState("");

  const due = board.cards.filter((card) => !card.blocked && dueOf(card) > 0);
  // Comanda paga em outro aparelho some sozinha da soma.
  const chosen = due.filter((card) => selected.includes(card.number));
  const others = due.filter((card) => !selected.includes(card.number));
  const numbers = chosen.map((card) => card.number);
  const dueCents = chosen.reduce((sum, card) => sum + dueOf(card), 0);
  const label = (numbers.length === 1 ? "comanda " : "comandas ") + numbers.join(", ");

  const add = (card: ComandaCard) => {
    setDone("");
    if (card.blocked) return notifyAdmin("Comanda " + card.number + " bloqueada.", "error");
    if (dueOf(card) <= 0) return notifyAdmin("Comanda " + card.number + " não tem nada a pagar.", "error");
    setSelected((current) => current.includes(card.number) ? current : [...current, card.number]);
  };

  const { pix_key: key = "", pix_merchant_name: merchantName = "", pix_city: city = "" } = board.settings;
  const code = key && dueCents > 0 ? buildPixBrCode({ key, merchantName, city, amountCents: dueCents, txid: pixTxid(numbers) }) : null;
  const givenCents = method === "cash" && given.trim() ? parseMoneyToCents(given) : null;
  const short = method === "cash" && given.trim() !== "" && (givenCents === null || givenCents < dueCents);

  const register = async () => {
    try {
      await repository.registerPayment(numbers, method, dueCents);
      const text = formatCents(dueCents) + " recebido em " + NAMES[method] + " · " + label + ".";
      notifyAdmin(text);
      setDone(text);
      setSelected([]);
      setGiven("");
      setConfirming(false);
      await refresh();
    } catch (error) {
      setConfirming(false);
      // Resposta perdida numa tentativa anterior: o banco já registrou e não recebe duas vezes.
      const message = errorText(error);
      notifyAdmin(message.startsWith("Nada a receber") ? "Este valor já consta como recebido." : message, "error");
      void refresh();
    }
  };

  return <div className={"flex w-full flex-col gap-3 " + (cashier ? "mx-auto max-w-5xl lg:grid lg:grid-cols-2 lg:items-start" : "")}>
    <section aria-label="Comandas do pagamento" className="flex flex-col gap-3">
      {reader && <CardReader onCard={add} disabled={confirming} autoFocus={cashier} />}
      {chosen.length > 0 && <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
        {chosen.map((card) => <li key={card.number} className="flex items-center gap-3 px-3 py-2">
          <span className="text-2xl font-black tabular-nums">{card.number}</span>
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{card.tab!.table ? "Mesa " + card.tab!.table : "Sem mesa"}</span>
          <span className="text-sm font-black tabular-nums">{formatCents(dueOf(card))}</span>
          <AdminButton variant="ghost" ariaLabel={"Tirar comanda " + card.number} aria-label={"Tirar comanda " + card.number}
            onClick={() => setSelected((current) => current.filter((number) => number !== card.number))}><X size={16} aria-hidden="true" /></AdminButton>
        </li>)}
      </ul>}
      {others.length > 0 && <div className="flex flex-col gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">{chosen.length > 0 ? "Juntar outra comanda" : "Comandas a receber"}</h3>
        <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto">
          {others.map((card) => <AdminButton key={card.number} variant="secondary" className="min-h-11" onClick={() => add(card)}>
            <Plus size={14} aria-hidden="true" />{card.number} · {formatCents(dueOf(card))}
          </AdminButton>)}
        </div>
      </div>}
    </section>

    {chosen.length === 0
      ? <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {done
            ? <><CheckCircle2 size={40} className="text-emerald-600" aria-hidden="true" /><p role="status" className="font-bold text-foreground">{done}</p></>
            : <p>{due.length === 0 ? "Nenhuma comanda a receber." : "Escolha uma ou mais comandas."}</p>}
        </div>
      : <section aria-label="Pagamento" className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card p-4 text-center">
          <p className="text-sm font-semibold text-muted-foreground">A receber · {label}</p>
          <p className="text-4xl font-black tabular-nums">{formatCents(dueCents)}</p>
          {cashier && can("receive") && <div className="w-full"><IconTabs<Method> label="Forma de pagamento" value={method} onChange={setMethod} options={METHODS} /></div>}
          {method === "pix_key" && (code
            ? <>
                <div className="rounded-lg bg-[#fff] p-3"><QRCodeSVG value={code} size={208} marginSize={2} title="QR Code Pix" /></div>
                <p className="text-xs text-muted-foreground">O cliente lê o QR no app do banco.</p>
                <AdminButton variant="secondary" onClick={() => copyText(code)}>Copiar código Pix</AdminButton>
              </>
            : <p className="text-sm text-muted-foreground">{can("manage") ? "Cadastre a chave Pix, o nome e a cidade em Gerente." : "A chave Pix ainda não foi cadastrada pelo gerente."}</p>)}
          {method === "cash" && <div className="w-full max-w-xs text-left">
            <FInput id="comanda-dinheiro" label="Valor entregue pelo cliente (R$)" inputMode="decimal" value={given}
              hint="Deixe vazio se for o valor exato."
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => setGiven(event.target.value)} />
            {givenCents !== null && <p role="status" className="mt-2 text-center text-lg font-black tabular-nums">
              {givenCents >= dueCents ? "Troco " + formatCents(givenCents - dueCents) : "Falta " + formatCents(dueCents - givenCents)}
            </p>}
          </div>}
          {(method === "debit" || method === "credit") && <p className="text-sm text-muted-foreground">Passe o cartão na maquininha e confirme depois de aprovado.</p>}
          {can("receive")
            ? <AdminButton variant="success" size="lg" className="min-h-14 w-full text-base" disabled={short || (method === "pix_key" && !code)}
                onClick={() => setConfirming(true)}>{method === "pix_key" ? "Confirmar Pix recebido" : "Receber em " + NAMES[method]}</AdminButton>
            : <p className="text-sm font-semibold">O caixa confirma o recebimento.</p>}
        </section>}

    {confirming && <ConfirmAction
      title="Confirmar recebimento"
      confirmLabel="Recebi"
      variant="success"
      message={method === "pix_key"
        ? "Confira no app do banco que o Pix de " + formatCents(dueCents) + " entrou (" + label + "). Confirmar?"
        : "Registrar " + formatCents(dueCents) + " em " + NAMES[method] + " (" + label + ")?"}
      onCancel={() => setConfirming(false)}
      onConfirm={register}
    />}
  </div>;
}
