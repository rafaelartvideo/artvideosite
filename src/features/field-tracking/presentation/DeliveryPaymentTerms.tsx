import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FCurrencyInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatCurrency } from "@/shared/domain/formatters";
import { deliveryTermsError, deliveryTermsPayload } from "@/features/orders/domain/delivery-payment.mjs";
import { getDeliveryPaymentOptions, setDeliveryPaymentTerms, type DeliveryPaymentOptions, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";

/** amount nulo: ainda não preenchido com o saldo da OS. */
export type DeliveryTermsForm = { amount: string | null; cash: string; max: string };
export const emptyDeliveryTerms: DeliveryTermsForm = { amount: null, cash: "", max: "1" };

const money = (value: number) => formatCurrency(value);

export function useDeliveryPaymentOptions(org: string, orderId: string, enabled: boolean) {
  return useQuery({ queryKey: ["logistics-payment-options", org, orderId], queryFn: () => getDeliveryPaymentOptions(org, orderId), enabled, staleTime: 0, retry: false });
}

export function deliveryTermsFormError(form: DeliveryTermsForm, options?: DeliveryPaymentOptions) {
  return options ? deliveryTermsError(form, options) : "Aguarde a consulta do saldo da OS.";
}

export function DeliveryPaymentTermsFields({ form, onChange, options, loadError, disabled }: {
  form: DeliveryTermsForm; onChange: (form: DeliveryTermsForm) => void; options?: DeliveryPaymentOptions; loadError?: unknown; disabled?: boolean;
}) {
  useEffect(() => {
    if (options && form.amount === null) onChange({ ...form, amount: options.suggested_amount > 0 ? options.suggested_amount.toFixed(2) : "" });
  }, [options, form.amount]);
  const error = options && form.amount !== null ? deliveryTermsError(form, options) : "";
  return <div className="min-w-0 space-y-2" aria-label="Condições do pagamento na entrega">
    {loadError ? <p role="alert" className="text-xs font-semibold text-destructive">{systemErrorMessage(loadError)}</p> : null}
    <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
      <FCurrencyInput label="Valor do pagamento" required value={form.amount ?? ""} disabled={disabled || !options} loading={!options && !loadError}
        onChange={(event) => onChange({ ...form, amount: event.target.value })} />
      <FCurrencyInput label="Valor à vista" value={form.cash} disabled={disabled || !options}
        onChange={(event) => onChange({ ...form, cash: event.target.value })} />
      <FSelect label="Máximo de parcelas" value={form.max} disabled={disabled || !options}
        onChange={(event: { target: { value: string } }) => onChange({ ...form, max: event.target.value })}
        options={(options?.installments ?? [1]).map((count) => ({ value: String(count), label: count === 1 ? "Somente à vista (1x)" : "Até " + count + "x" }))} />
    </div>
    {error ? <p role="alert" className="text-xs font-semibold text-destructive">{error}</p>
      : options ? <p className="text-[11px] leading-relaxed text-muted-foreground">Saldo da OS: {money(options.suggested_amount)}. {options.can_discount ? "Desconto máximo à vista: " + money(options.max_discount) + "." : "Valor à vista com desconto exige permissão para concluir OS."}</p> : null}
  </div>;
}

/** Condições e recebimento de uma entrega já solicitada. */
export function DeliveryPaymentStatus({ org, job, canEdit }: { org: string; job: LogisticsJob; canEdit: boolean }) {
  const [form, setForm] = useState<DeliveryTermsForm | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const options = useDeliveryPaymentOptions(org, job.order_id ?? "", Boolean(form && job.order_id));
  const qc = useQueryClient();
  const received = job.payment_received;
  const open = !["delivered", "received", "cancelled", "collected"].includes(job.status);
  const save = async () => {
    if (!form || busy || deliveryTermsFormError(form, options.data)) return;
    setBusy(true); setError("");
    try {
      await setDeliveryPaymentTerms(org, job.id, deliveryTermsPayload(form));
      await qc.invalidateQueries({ queryKey: ["logistics-jobs", org] });
      setForm(null);
    } catch (e) { setError(systemErrorMessage(e)); } finally { setBusy(false); }
  };
  return <div className="min-w-0 space-y-2 text-xs">
    <p className="font-semibold text-amber-700 dark:text-amber-300">Pagamento na entrega{job.payment_amount != null ? ": " + money(Number(job.payment_amount)) : ": o motorista anexa o comprovante."}
      {job.payment_cash_amount != null ? " · à vista " + money(Number(job.payment_cash_amount)) : ""}
      {(job.payment_max_installments ?? 1) > 1 ? " · até " + job.payment_max_installments + "x" : ""}</p>
    {received && <p className="break-words text-foreground">Recebido pelo motorista: <strong>{money(Number(received.amount))}</strong> · {received.method_name} · {received.installments}x · {received.condition === "cash" ? "valor à vista" : "valor normal"}</p>}
    {received?.conflict && <p role="alert" className="font-semibold text-destructive">{received.late ? "Informado depois do encerramento da entrega." : "Não confere com as condições atuais."} Confira na conclusão da OS.</p>}
    {!received && open && canEdit && job.order_id && (form ? <>
      <DeliveryPaymentTermsFields form={form} onChange={setForm} options={options.data} loadError={options.error} disabled={busy} />
      {error && <p role="alert" className="font-semibold text-destructive">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <AdminButton type="button" variant="secondary" size="sm" disabled={busy} onClick={() => { setForm(null); setError(""); }}>Cancelar</AdminButton>
        <AdminButton type="button" size="sm" loading={busy} disabled={busy || Boolean(deliveryTermsFormError(form, options.data))} onClick={() => void save()}>Salvar valores</AdminButton>
      </div>
    </> : <AdminButton type="button" variant="tertiary" size="sm" onClick={() => setForm({
      amount: job.payment_amount != null ? Number(job.payment_amount).toFixed(2) : null,
      cash: job.payment_cash_amount != null ? Number(job.payment_cash_amount).toFixed(2) : "",
      max: String(job.payment_max_installments ?? 1),
    })}>{job.payment_amount != null ? "Alterar valores" : "Informar valores"}</AdminButton>)}
  </div>;
}
