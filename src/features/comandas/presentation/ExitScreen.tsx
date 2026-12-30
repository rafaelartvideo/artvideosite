import { useState } from "react";
import { Ban, CheckCircle2, CircleAlert, XCircle } from "lucide-react";
import { LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { elapsedLabel, formatCents, isNetworkError } from "../domain/comanda-flow.mjs";
import type { ComandaCard, ExitResult } from "../infrastructure/comandas.repository";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { ConsumptionList } from "./ConsumptionList";

const RED = "border-red-500 bg-red-500/10 text-red-700 dark:text-red-300";
const GREEN = "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
const AMBER = "border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300";
const PANELS = {
  ok: { tone: GREEN, icon: CheckCircle2, title: "PAGO · pode sair" },
  // Quem entra pega a comanda e se serve: sem nada lançado é provável que faltou registrar.
  empty: { tone: AMBER, icon: CircleAlert, title: "Nada lançado · conferir" },
  owes: { tone: RED, icon: XCircle, title: "FALTA PAGAR" },
  refund: { tone: AMBER, icon: CircleAlert, title: "Pago a mais · conferir devolução" },
  check: { tone: AMBER, icon: CircleAlert, title: "Pago, mas sem prato · conferir" },
  blocked: { tone: RED, icon: Ban, title: "COMANDA BLOQUEADA" },
};
type Reading = { number: number; tab: ComandaCard["tab"]; result?: ExitResult; error?: string };

/** Sem botão: a leitura confere e, se está paga, o banco já libera o cartão para o próximo cliente. */
export function ExitScreen() {
  const { repository, refresh } = useComandas();
  const [reading, setReading] = useState<Reading | null>(null);
  const [busy, setBusy] = useState(false);
  // Trocar a chave remonta o leitor e devolve o foco a ele para o próximo cliente.
  const [round, setRound] = useState(0);

  const read = async (card: ComandaCard) => {
    setBusy(true);
    // O consumo é guardado antes: depois de liberada a comanda sai do painel.
    const base = { number: card.number, tab: card.tab };
    setReading(base);
    try {
      setReading({ ...base, result: await repository.exit(card.number) });
      void refresh();
    } catch (error) {
      setReading({ ...base, error: isNetworkError(error) ? "Sem internet." : errorText(error) });
    } finally {
      setBusy(false);
      setRound((value) => value + 1);
    }
  };

  const result = reading?.result;
  const panel = result ? PANELS[result.status] : null;
  // "Nada lançado" só libera quando havia atendimento aberto; cartão sem uso não tem o que liberar.
  const released = Boolean(result?.opened_at) && result?.status !== "owes";
  const total = result?.total_cents || 0;
  const paid = result?.paid_cents || 0;

  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
    <CardReader key={round} disabled={busy} onCard={read} />
    {busy && <LoadingState text="Conferindo a comanda..." />}
    {reading?.error && <p role="alert" className={"rounded-xl border-2 p-5 text-center text-sm font-bold " + RED}>
      {reading.error} Não libere sem conferir: leia a comanda {reading.number} de novo.
    </p>}
    {reading && result && panel && <div role="status" className={"flex flex-col items-center gap-2 rounded-2xl border-2 p-8 text-center " + panel.tone}>
      <panel.icon size={56} aria-hidden="true" />
      <p className="text-2xl font-black">{panel.title}</p>
      <p className="text-sm font-semibold">Comanda {reading.number}{result.table ? " · mesa " + result.table : ""}
        {result.opened_at ? " · " + elapsedLabel(result.opened_at, result.closed_at ? Date.parse(result.closed_at) : Date.now()) : ""}</p>
      {result.status === "ok" && <p className="text-4xl font-black tabular-nums">{formatCents(paid)}</p>}
      {result.status === "owes" && <p className="text-4xl font-black tabular-nums">{formatCents(total - paid)}</p>}
      {result.status === "refund" && <p className="text-2xl font-black tabular-nums">Devolver {formatCents(paid - total)}</p>}
      {released && <p className="text-sm font-bold">{result.repeated ? "Já liberada há instantes." : "Comanda liberada para o próximo cliente."}</p>}
    </div>}
    {result?.status === "owes" && <p className="rounded-2xl border border-border bg-card p-4 text-center text-sm font-semibold">O pagamento é no caixa, com o garçom (Pix) ou pelo QR do cartão. Depois leia a comanda de novo.</p>}
    {reading?.tab && result && <ConsumptionList tab={reading.tab} readOnly />}
  </div>;
}
