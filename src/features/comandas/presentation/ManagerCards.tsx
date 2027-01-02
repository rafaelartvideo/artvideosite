import { printHtmlDirect } from "@/features/print-center/application/document-print-direct";
import { useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { useComandas } from "./context";
import { ConfirmAction } from "./ConfirmAction";

type ChangeEvent = React.ChangeEvent<HTMLInputElement>;
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => "&#" + char.charCodeAt(0) + ";");
const PRINT_STYLE = "body{margin:0;font-family:Arial,sans-serif}main{display:flex;flex-wrap:wrap;gap:4mm;padding:6mm}"
  + "figure{box-sizing:border-box;width:54mm;height:86mm;margin:0;border:1px dashed #999;border-radius:3mm;display:flex;flex-direction:column;"
  + "align-items:center;justify-content:center;gap:3mm;break-inside:avoid;text-align:center}figure strong{font-size:30pt}figure span{font-size:9pt}";

export function ManagerCards() {
  const { board, repository, refresh, organizationId } = useComandas();
  const [cards, setCards] = useState(String(board.cards.length || 100));
  const [tables, setTables] = useState(String(board.tables.length || 20));
  const [from, setFrom] = useState("1");
  const [to, setTo] = useState("20");
  const [target, setTarget] = useState("");
  const [destination, setDestination] = useState("");
  const [blocking, setBlocking] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);
  const restaurant = board.settings.restaurant_name || "";
  const range = board.cards.filter((card) => card.number >= Number(from) && card.number <= Number(to)).slice(0, 200);
  const chosen = board.cards.find((card) => card.number === Number(target)) || null;
  const blocked = board.cards.filter((card) => card.blocked);

  const act = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      await refresh();
      notifyAdmin(success);
      setTarget("");
      setDestination("");
    } catch (error) {
      notifyAdmin(errorText(error), "error");
    }
  };

  const print = async () => {
    if (!printRef.current) return;
    try{
      await printHtmlDirect({org:organizationId,name:"Cartões de comandas "+from+" a "+to,kind:"a4",html:"<!doctype html><title>Comandas</title><style>"+PRINT_STYLE+"</style><main>"+printRef.current.innerHTML+"</main>"});
      notifyAdmin("Cartões enviados à fila de impressão.","success");
    }catch(error){notifyAdmin(errorText(error),"error");}
  };

  return <div className="flex max-w-3xl flex-col gap-4">
    <section className="grid items-end gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
      <h3 className="text-sm font-bold sm:col-span-3">Quantidade ({board.cards.length} comandas e {board.tables.length} mesas cadastradas)</h3>
      <FInput id="setup-cards" label="Comandas" inputMode="numeric" value={cards} onChange={(event: ChangeEvent) => setCards(event.target.value.replace(/\D/g, ""))} />
      <FInput id="setup-tables" label="Mesas" inputMode="numeric" value={tables} onChange={(event: ChangeEvent) => setTables(event.target.value.replace(/\D/g, ""))} />
      <AdminButton disabled={!cards || !tables} onClick={() => act(() => repository.setup(Number(cards), Number(tables)), "Cadastro atualizado.")}>Criar o que falta</AdminButton>
    </section>

    <section className="grid items-end gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
      <h3 className="text-sm font-bold sm:col-span-3">Imprimir cartões com QR (até 200 por vez)</h3>
      <FInput id="print-from" label="Da comanda" inputMode="numeric" value={from} onChange={(event: ChangeEvent) => setFrom(event.target.value.replace(/\D/g, ""))} />
      <FInput id="print-to" label="Até" inputMode="numeric" value={to} onChange={(event: ChangeEvent) => setTo(event.target.value.replace(/\D/g, ""))} />
      <AdminButton variant="secondary" disabled={range.length === 0} onClick={print}>Imprimir {range.length}</AdminButton>
      <div ref={printRef} hidden>
        {range.map((card) => <figure key={card.number}>
          <span dangerouslySetInnerHTML={{ __html: escapeHtml(restaurant) }} />
          <strong>{card.number}</strong>
          <QRCodeSVG value={window.location.origin + "/comanda/" + card.token} size={150} marginSize={1} />
          <span>Leia o QR para ver o consumo e pagar</span>
        </figure>)}
      </div>
    </section>

    <section className="grid items-end gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-3">
      <h3 className="text-sm font-bold sm:col-span-3">Cartão perdido</h3>
      <FInput id="lost-card" label="Comanda" inputMode="numeric" value={target} onChange={(event: ChangeEvent) => { setTarget(event.target.value.replace(/\D/g, "")); setDestination(""); }} />
      <FInput id="lost-destination" label="Passar o consumo para" inputMode="numeric" value={destination} disabled={!chosen?.tab}
        hint={chosen?.tab ? "Cartão livre que o cliente vai receber." : "Só quando há consumo."}
        onChange={(event: ChangeEvent) => setDestination(event.target.value.replace(/\D/g, ""))} />
      {chosen?.blocked
        ? <AdminButton variant="secondary" onClick={() => act(() => repository.unblockCard(chosen.number), "Comanda " + chosen.number + " desbloqueada.")}>Desbloquear</AdminButton>
        : <AdminButton variant="danger" disabled={!chosen || (Boolean(chosen.tab) && !destination)}
            onClick={() => setBlocking(true)}>Bloquear</AdminButton>}
      {blocked.length > 0 && <p className="text-sm text-muted-foreground sm:col-span-3">Bloqueadas: {blocked.map((card) => card.number).join(", ")}</p>}
    </section>
    {blocking && chosen && <ConfirmAction
      title={"Bloquear a comanda " + chosen.number}
      message={chosen.tab ? "O consumo passa para a comanda " + destination + " e este cartão deixa de funcionar." : "Este cartão deixa de funcionar até ser desbloqueado."}
      confirmLabel="Bloquear"
      variant="danger"
      onCancel={() => setBlocking(false)}
      onConfirm={async () => {
        await act(() => repository.blockCard(chosen.number, chosen.tab ? Number(destination) : null), "Comanda " + chosen.number + " bloqueada.");
        setBlocking(false);
      }}
    />}
  </div>;
}
