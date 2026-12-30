import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { QRCodeSVG } from "qrcode.react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { AdminFeedbackHost, LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { formatCents, pixTxid } from "../domain/comanda-flow.mjs";
import { buildPixBrCode } from "../domain/pix-br-code.mjs";
import { fetchPublicComanda } from "../infrastructure/comandas.repository";
import { copyText } from "./copy-text";
import { useComandasSkin } from "./ui";

/** O cliente não tem cadastro nem aplicativo: abre esta página pelo QR do cartão. Só leitura. */
export function PublicComandaPage() {
  useComandasSkin();
  const { token = "" } = useParams();
  const query = useQuery({ queryKey: ["comandas", "public", token], queryFn: () => fetchPublicComanda(token), refetchInterval: 60_000, retry: false });
  const data = query.data;
  const due = data ? Math.max(0, data.total_cents - data.paid_cents) : 0;
  const code = data?.pix?.key && due > 0
    ? buildPixBrCode({ key: data.pix.key, merchantName: data.pix.merchant_name, city: data.pix.city, amountCents: due, txid: pixTxid([data.number]) })
    : null;

  return <main className="admin-crm mx-auto flex min-h-dvh max-w-md flex-col gap-4 bg-background p-4 text-foreground">
    <AdminFeedbackHost />
    {query.isPending && <LoadingState text="Abrindo sua comanda..." />}
    {query.error && !data && <div className="flex flex-col items-center gap-3 py-12 text-center">
      <p role="alert" className="text-sm font-semibold">Não foi possível abrir agora. Tente novamente ou chame um atendente.</p>
      <AdminButton variant="secondary" onClick={() => void query.refetch()}>Tentar de novo</AdminButton>
    </div>}
    {data === null && <p role="alert" className="py-12 text-center text-sm font-semibold">Comanda não encontrada. Chame um atendente.</p>}
    {data && <>
      <header className="rounded-3xl bg-primary p-5 text-center text-primary-foreground">
        <p className="text-sm font-semibold">{data.restaurant_name || "Sua comanda"}</p>
        <p className="text-4xl font-black tabular-nums">{data.number}</p>
      </header>
      {data.blocked
        ? <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-center text-sm font-bold">Este cartão está bloqueado. Procure um atendente.</p>
        : <>
          <section className="rounded-xl border border-border bg-card">
            {data.items.length === 0
              ? <p className="p-4 text-center text-sm text-muted-foreground">Nada lançado ainda.</p>
              : <ul className="divide-y divide-border">
                  {data.items.map((item, index) => <li key={index} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0 break-words">{item.quantity > 1 ? item.quantity + "× " : ""}{item.description}</span>
                    <span className="font-semibold tabular-nums">{formatCents(item.total_cents)}</span>
                  </li>)}
                </ul>}
            <p className="flex justify-between border-t border-border px-4 py-3 text-lg font-black">
              <span>{due === 0 && data.total_cents > 0 ? "Pago" : "A pagar"}</span>
              <span className="tabular-nums">{formatCents(due > 0 ? due : data.total_cents)}</span>
            </p>
          </section>
          {code && <section className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card p-4 text-center">
            <AdminButton size="lg" className="w-full" onClick={() => copyText(code, "Selecione o código abaixo.")}>Copiar código Pix</AdminButton>
            <p className="text-xs text-muted-foreground">Cole em "Pix copia e cola" no app do seu banco. Depois mostre o comprovante ao atendente.</p>
            <div className="rounded-lg bg-[#fff] p-3"><QRCodeSVG value={code} size={192} marginSize={2} title="QR Code Pix" /></div>
            <textarea readOnly aria-label="Código Pix" rows={3} value={code} onFocus={(event) => event.target.select()}
              className="w-full resize-none break-all rounded-lg border border-border bg-muted p-2 text-[10px] text-muted-foreground" />
          </section>}
        </>}
      <AdminButton variant="ghost" onClick={() => void query.refetch()}>Atualizar</AdminButton>
    </>}
  </main>;
}
