import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { errorText } from "../application/useComandas";
import { formatCents, pixTxid } from "../domain/comanda-flow.mjs";
import { copyText } from "./copy-text";
import { buildPixBrCode } from "../domain/pix-br-code.mjs";
import { useComandas } from "./context";
import { ConfirmAction } from "./ConfirmAction";

/** Cobrança por chave Pix: o QR leva o valor exato; quem confirma o recebimento é o funcionário. */
export function PixCharge({ cardNumbers, dueCents, onPaid }: { cardNumbers: number[]; dueCents: number; onPaid?: () => void }) {
  const { board, repository, refresh, can } = useComandas();
  const [confirm, setConfirm] = useState<"pix_key" | "manual" | null>(null);
  const { pix_key: key = "", pix_merchant_name: merchantName = "", pix_city: city = "", manual_receipt_enabled: manual } = board.settings;
  if (dueCents <= 0) return null;
  const code = key ? buildPixBrCode({ key, merchantName, city, amountCents: dueCents, txid: pixTxid(cardNumbers) }) : null;

  const register = async (method: "pix_key" | "manual") => {
    try {
      await repository.registerPayment(cardNumbers, method, dueCents);
      notifyAdmin("Recebimento de " + formatCents(dueCents) + " registrado.");
      setConfirm(null);
      await refresh();
      onPaid?.();
    } catch (error) {
      setConfirm(null);
      // Resposta perdida numa tentativa anterior: o banco já registrou e não recebe duas vezes.
      const message = errorText(error);
      notifyAdmin(message.startsWith("Nada a receber") ? "Este valor já consta como recebido." : message, "error");
      void refresh();
    }
  };

  return <section className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4 text-center">
    <p className="text-sm font-semibold text-muted-foreground">A receber</p>
    <p className="text-3xl font-black tabular-nums text-foreground">{formatCents(dueCents)}</p>
    {code
      ? <>
          <div className="rounded-lg bg-[#fff] p-3"><QRCodeSVG value={code} size={208} marginSize={2} title="QR Code Pix" /></div>
          <p className="text-xs text-muted-foreground">O cliente lê o QR no app do banco.</p>
          <AdminButton variant="secondary" onClick={() => copyText(code)}>Copiar código Pix</AdminButton>
        </>
      : <p className="text-sm text-muted-foreground">{can("manage") ? "Cadastre a chave Pix, o nome e a cidade em Gerente." : "A chave Pix ainda não foi cadastrada pelo gerente."}</p>}
    <div className="flex flex-wrap justify-center gap-2">
      {code && can("receive") && <AdminButton variant="success" size="lg" onClick={() => setConfirm("pix_key")}>Confirmar recebimento</AdminButton>}
      {manual && can("manage") && <AdminButton variant="secondary" onClick={() => setConfirm("manual")}>Recebi por fora</AdminButton>}
    </div>
    {confirm && <ConfirmAction
      title="Confirmar recebimento"
      confirmLabel="Recebi"
      variant="success"
      message={confirm === "pix_key"
        ? "Confira no app do banco que o Pix de " + formatCents(dueCents) + " entrou. Confirmar o recebimento?"
        : "Registrar " + formatCents(dueCents) + " como recebido fora do Pix?"}
      onCancel={() => setConfirm(null)}
      onConfirm={() => register(confirm)}
    />}
  </section>;
}
