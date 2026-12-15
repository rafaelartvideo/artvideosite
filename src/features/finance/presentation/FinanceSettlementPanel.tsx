import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { formatCurrency } from "@/shared/domain/formatters";
import { FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { financeServiceOrderLabel, formatFinanceOriginLabel } from "../domain/finance-origin-label.mjs";
import { getSettlementInstallmentAllocations } from "../domain/finance-reported-receipts";
import type { FinancialEntryDetail } from "../domain/finance.types";
import { FinanceServiceOrderLink } from "./FinanceServiceOrderLink";
import { FinancePasswordInput } from "./FinancePasswordInput";

function formatDateTime(value?: string | null) {
  return value ? new Date(value).toLocaleString("pt-BR") : "—";
}

function statusLabel(status: string) {
  return ({ scheduled: "Aguardando liquidação", posted: "Liquidada", reversed: "Cancelada" } as Record<string, string>)[status] || status;
}

export function FinanceSettlementPanel({
  detail, canReverse, reversePending, error, onReverse, initialCancel = false,
}: {
  detail: FinancialEntryDetail;
  canReverse: boolean;
  initialCancel?: boolean;
  reversePending: boolean;
  error?: unknown;
  onReverse: (settlementId: string, reason: string, password: string) => Promise<void>;
}) {
  const cancellable = detail.settlements.filter(item => item.settlement_status !== "reversed");
  const [reverseId, setReverseId] = useState<string | null>(() => initialCancel && canReverse && cancellable.length === 1 ? cancellable[0].id : null);
  const originReference = detail.origin_type === "service_order"
    ? financeServiceOrderLabel(detail.source_details?.os_number || detail.origin_reference)
    : formatFinanceOriginLabel(detail.origin_reference || (detail.origin_type === "manual" ? "Lançamento manual" : "Financeiro"));
  const [reverseReason, setReverseReason] = useState("");
  const [reverseReasonError, setReverseReasonError] = useState("");
  const [password,setPassword]=useState("");
  const [cancelError,setCancelError]=useState("");
  useEffect(() => {
    if (error) notifyAdmin(systemErrorMessage(error), "error");
  }, [error]);

  const reverse = async () => {
    const reason = reverseReason.trim();
    if (!reverseId || reversePending || !canReverse || !cancellable.some(item => item.id === reverseId)) return;
    if (!reason) { setReverseReasonError("Informe o motivo do cancelamento."); return; }
    if(!password){setCancelError("Informe a senha de cancelamento.");return;}
    try {
      setReverseReasonError("");
      setCancelError("");
      await onReverse(reverseId, reason, password);
      setPassword("");
      setReverseId(null);
      setReverseReason("");
    } catch (error) {
      setPassword("");
      setCancelError(systemErrorMessage(error,"Não foi possível cancelar a baixa."));
    }
  };

  return <>
    {initialCancel && canReverse && cancellable.length > 1 && <p className="mb-3 text-xs text-muted-foreground">Selecione a baixa que deseja cancelar.</p>}
    <FinanceTableSurface>
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-border bg-muted/50 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-3 text-left">Data / histórico</th>
              <th scope="col" className="px-4 py-3 text-left">Pagamento / origem do dinheiro</th>
              <th scope="col" className="px-4 py-3 text-right">Principal</th>
              <th scope="col" className="px-4 py-3 text-right">Valor da baixa</th>
              <th scope="col" className="px-4 py-3 text-left">Situação</th>
              <th scope="col" className="px-4 py-3 text-left">Ações</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {detail.settlements.length === 0
              ? <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">Nenhuma baixa registrada para esta conta.</td></tr>
              : detail.settlements.map(item => <tr key={item.id} className="align-top transition-colors hover:bg-muted/30">
                <td className="px-4 py-3">
                  <p className="font-semibold tabular-nums text-foreground">{formatDateTime(item.occurred_at)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.settlement_status === "scheduled" ? "Previsão: " + formatDateTime(item.expected_settlement_at) : item.posted_at ? "Liquidada: " + formatDateTime(item.posted_at) : "Movimentação financeira"}
                  </p>
                  <p className="mt-2 text-xs font-semibold text-foreground">{(() => {
                    const rows=getSettlementInstallmentAllocations(item,detail.events);
                    return rows.map(row=>{
                      const installment=detail.installments.find(i=>i.id===row.installment_id);
                      return installment ? `Parcela ${installment.installment_number}/${installment.total_installments} · ${formatCurrency(Number(row.principal||0))}` : "Parcela não identificada";
                    }).join(" | ");
                  })()}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Baixa registrada por</p>
                  <p className="text-xs font-semibold text-foreground">{item.created_by ? detail.actor_names?.[item.created_by] || "Responsável não identificado" : "Integração automática"}</p>
                  {item.reversal_reason && <p className="mt-1 max-w-[220px] text-xs text-destructive">Cancelamento: {item.reversal_reason}</p>}
                  {item.reversed_at && <p className="mt-1 text-xs text-muted-foreground">Cancelada em {formatDateTime(item.reversed_at)} · {item.reversed_by ? detail.actor_names?.[item.reversed_by] || "Responsável não identificado" : "Integração"}</p>}
                </td>
                <td className="px-4 py-3">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Forma de pagamento</p>
                  <p className="font-semibold text-foreground">{item.payment_method_name_snapshot || "—"}</p>
                  <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{detail.entry_type === "receivable" ? "Recebido de" : "Pago para"}</p>
                  <p className="text-xs font-medium text-foreground">{detail.counterpart_name_snapshot || "Não informado"}</p>
                  <p className="mt-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{detail.entry_type === "receivable" ? "Conta de destino" : "Conta de origem"}</p>
                  <p className="text-xs font-semibold text-foreground">{item.financial_account_name_snapshot || "Não informada"}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">Referência: {detail.origin_type === "service_order" ? <FinanceServiceOrderLink orderId={detail.origin_reference} number={detail.source_details?.os_number} /> : originReference}</p>
                </td>
                <td className="px-4 py-3 text-right font-medium tabular-nums text-foreground">{formatCurrency(item.principal_amount)}</td>
                <td className="px-4 py-3 text-right">
                  <p className="font-bold tabular-nums text-foreground">{formatCurrency(item.gross_amount)}</p>
                  <p className="mt-1 text-xs tabular-nums text-muted-foreground">Juros {formatCurrency(item.interest_amount)} · Multa {formatCurrency(item.penalty_amount)}</p>
                  {(Number(item.other_additions) > 0 || Number(item.discount_amount) > 0) && <p className="mt-1 text-xs tabular-nums text-muted-foreground">Acréscimos {formatCurrency(item.other_additions)} · Desconto {formatCurrency(item.discount_amount)}</p>}
                  {Number(item.fee_amount) > 0 && <p className="mt-1 text-xs tabular-nums text-muted-foreground">Taxa {formatCurrency(item.fee_amount)} · Líquido {formatCurrency(item.net_amount)}</p>}
                </td>
                <td className="px-4 py-3">
                  <span className={"inline-flex rounded-full border px-2 py-1 text-[10px] font-bold uppercase " + STATUS_TONE_CLASSES[item.settlement_status === "posted" ? "success" : item.settlement_status === "scheduled" ? "waiting" : "danger"].badge}>{statusLabel(item.settlement_status)}</span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap justify-start gap-2">
                    {item.settlement_status !== "reversed" && canReverse && <AdminButton size="sm" variant="danger" disabled={reversePending} onClick={() => { setReverseId(item.id); setReverseReason(""); setReverseReasonError(""); setPassword(""); setCancelError(""); }}><RotateCcw size={14} /> Cancelar baixa</AdminButton>}
                  </div>
                </td>
              </tr>)}
          </tbody>
        </table>
    </FinanceTableSurface>


    {reverseId && <AdminDialog open onClose={() => { if (!reversePending) { setReverseId(null); setReverseReason(""); setReverseReasonError(""); setPassword(""); setCancelError(""); } }} title="Cancelar baixa" description="A baixa original ficará no histórico e o saldo da conta será recalculado." className="max-w-lg" footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><AdminButton variant="secondary" onClick={() => { if (!reversePending) { setReverseId(null); setReverseReason(""); setReverseReasonError(""); setPassword(""); setCancelError(""); } }}>Voltar</AdminButton><AdminButton variant="danger" onClick={reverse} loading={reversePending} loadingText="Cancelando...">Confirmar cancelamento</AdminButton></div>}><div className="space-y-3"><FTextarea label="Motivo do cancelamento" required error={reverseReasonError} value={reverseReason} disabled={reversePending} onChange={(event: any) => { setReverseReasonError(""); setReverseReason(event.target.value); }} /><FinancePasswordInput label="Senha de cancelamento" autoComplete="off" value={password} disabled={reversePending} onChange={value=>{setPassword(value);setCancelError("");}} error={cancelError}/></div></AdminDialog>}
  </>;
}
