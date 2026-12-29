import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ban, CheckCircle2, CircleAlert, XCircle } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, tabTotals } from "../domain/comanda-flow.mjs";
import { useComandas } from "./context";
import { CardReader } from "./CardReader";
import { ConsumptionList } from "./ConsumptionList";
import { PixCharge } from "./PixCharge";

const RED = "border-red-500 bg-red-500/10 text-red-700 dark:text-red-300";
const GREEN = "border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
const AMBER = "border-amber-500 bg-amber-500/10 text-amber-800 dark:text-amber-300";
const PANELS = {
  ok: { tone: GREEN, icon: CheckCircle2, title: "PAGO · pode sair" },
  empty: { tone: GREEN, icon: CheckCircle2, title: "Sem consumo · pode sair" },
  owes: { tone: RED, icon: XCircle, title: "FALTA PAGAR" },
  refund: { tone: AMBER, icon: CircleAlert, title: "Pagou a mais · conferir devolução" },
  check: { tone: AMBER, icon: CircleAlert, title: "Sem prato · conferir antes de liberar" },
  blocked: { tone: RED, icon: Ban, title: "COMANDA BLOQUEADA" },
};

export function ExitScreen() {
  const { board, organizationId, repository, refresh } = useComandas();
  const [cardNumber, setCardNumber] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [round, setRound] = useState(0);
  const card = board.cards.find((item) => item.number === cardNumber) || null;
  const totals = tabTotals(card?.tab);
  // A situação vem sempre do servidor; o consumo na chave faz a consulta repetir quando algo muda.
  const status = useQuery({
    queryKey: ["comandas", "exit", organizationId, cardNumber, card?.blocked, totals.totalCents, totals.paidCents],
    queryFn: () => repository.exitStatus(cardNumber!),
    enabled: cardNumber !== null,
    staleTime: 0,
    gcTime: 0,
  });

  const offline = status.fetchStatus === "paused";
  const [releasing, setReleasing] = useState(false);
  const next = () => { setCardNumber(null); setNote(""); setRound((value) => value + 1); };
  const value = offline ? undefined : status.data?.status;
  const serverDue = (status.data?.total_cents || 0) - (status.data?.paid_cents || 0);
  const needsNote = value === "check" || value === "refund";

  const release = async () => {
    setReleasing(true);
    try {
      const result = await repository.release(cardNumber!, needsNote ? note : null);
      notifyAdmin(result.stock_shortfall
        ? "Comanda " + cardNumber + " liberada. O estoque ficou menor que o vendido; o gerente verá no resumo."
        : "Comanda " + cardNumber + " liberada.", result.stock_shortfall ? "warning" : "success");
      next();
      void refresh();
    } catch (error) {
      notifyAdmin(errorText(error), "error");
      void refresh();
    } finally {
      setReleasing(false);
    }
  };

  const panel = value ? PANELS[value] : null;
  return <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
    <CardReader key={round} disabled={releasing} onCard={(found) => { setCardNumber(found.number); setNote(""); void refresh(); }} />
    {cardNumber !== null && status.isPending && !offline && <LoadingState text="Conferindo a comanda..." />}
    {cardNumber !== null && offline && <p role="alert" className={"rounded-xl border-2 p-5 text-center text-sm font-bold " + RED}>Sem internet. Não libere sem conferir.</p>}
    {cardNumber !== null && status.error && <p role="alert" className={"rounded-xl border-2 p-5 text-center text-sm font-bold " + RED}>{errorText(status.error)} Não libere sem conferir.</p>}
    {cardNumber !== null && panel && !status.error && <div role="status" className={"flex flex-col items-center gap-2 rounded-2xl border-2 p-8 text-center " + panel.tone}>
      <panel.icon size={56} aria-hidden="true" />
      <p className="text-2xl font-black">{panel.title}</p>
      <p className="text-sm font-semibold">Comanda {cardNumber}{card?.tab?.table ? " · mesa " + card.tab.table : ""}</p>
      {value === "owes" && <p className="text-4xl font-black tabular-nums">{formatCents(serverDue)}</p>}
      {value === "refund" && <p className="text-2xl font-black tabular-nums">Devolver {formatCents((status.data!.paid_cents || 0) - (status.data!.total_cents || 0))}</p>}
    </div>}
    {cardNumber !== null && !status.error && needsNote && <FInput id="exit-note" label="Anotação da conferência" required value={note} hint="Fica registrada com o seu nome."
      onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNote(event.target.value)} />}
    {cardNumber !== null && !status.error && (value === "ok" || needsNote) && <AdminButton size="lg" variant="success" className="min-h-14 text-base"
      loading={releasing} disabled={needsNote && note.trim().length < 5} onClick={release}>Liberar saída</AdminButton>}
    {/* O QR só aparece quando o valor dele é o mesmo que o servidor mostrou em vermelho. */}
    {cardNumber !== null && value === "owes" && card && (serverDue === totals.dueCents
      ? <PixCharge cardNumbers={[card.number]} dueCents={serverDue} />
      : <LoadingState text="Atualizando o valor..." />)}
    {card?.tab && <ConsumptionList tab={card.tab} />}
    {cardNumber !== null && <AdminButton variant="ghost" disabled={releasing} onClick={next}>Próximo cliente</AdminButton>}
  </div>;
}
