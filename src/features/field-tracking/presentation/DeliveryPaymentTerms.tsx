import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { FCurrencyInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { Switch } from "@/shared/ui/primitives/switch";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { formatCurrency } from "@/shared/domain/formatters";
import { deliveryTermsError, deliveryTermsPayload } from "@/features/orders/domain/delivery-payment.mjs";
import { getDeliveryPaymentOptions, setDeliveryPaymentTerms, type DeliveryPaymentOptions, type LogisticsJob } from "../infrastructure/logistics-jobs.repository";

/** amount nulo: ainda não preenchido com o saldo da OS. saved: o que já está gravado, na edição. */
export type DeliveryTermsForm = { amount: string | null; cash: string; max: string; saved?: { amount: string; cash: string } };
export const emptyDeliveryTerms: DeliveryTermsForm = { amount: null, cash: "", max: "1" };

const money = (value: number) => formatCurrency(value);

export function useDeliveryPaymentOptions(org: string, orderId: string, enabled: boolean) {
  return useQuery({ queryKey: ["logistics-payment-options", org, orderId], queryFn: () => getDeliveryPaymentOptions(org, orderId), enabled, staleTime: 0, retry: false });
}

export function deliveryTermsFormError(form: DeliveryTermsForm, options?: DeliveryPaymentOptions) {
  return options ? deliveryTermsError(form, options, { requireCash: true }) : "Aguarde a consulta do saldo da OS.";
}

export function DeliveryPaymentTermsFields({ form, onChange, options, loadError, disabled }: {
  form: DeliveryTermsForm; onChange: (form: DeliveryTermsForm) => void; options?: DeliveryPaymentOptions; loadError?: unknown; disabled?: boolean;
}) {
  const balance = options?.suggested_amount ?? null;
  useEffect(() => {
    if (options && form.amount === null) {
      const amount = balance !== null && balance > 0 ? balance.toFixed(2) : "";
      onChange({ ...form, amount, cash: form.cash || amount });
    }
  }, [options, form.amount]);
  const error = options && form.amount !== null ? deliveryTermsError(form, options, { requireCash: true }) : "";
  const restricted = Boolean(options && !options.can_discount);
  return <div className="min-w-0 space-y-2" aria-label="Condições do pagamento na entrega">
    {loadError ? <p role="alert" className="text-xs font-semibold text-destructive">{systemErrorMessage(loadError)}</p> : null}
    <FCurrencyInput label="Valor do pagamento" required value={form.amount ?? ""} loading={!options && !loadError}
      disabled={disabled || !options || (restricted && (balance === null || form.amount === balance.toFixed(2)))}
      onChange={(event) => onChange({ ...form, amount: event.target.value, cash: !form.cash || form.cash === form.amount ? event.target.value : form.cash })} />
    <div className="grid min-w-0 grid-cols-1 gap-3 min-[360px]:grid-cols-2">
      <FCurrencyInput label="Valor à vista" required value={form.cash} disabled={disabled || !options || restricted}
        onChange={(event) => onChange({ ...form, cash: event.target.value })} />
      <FSelect label="Máximo de parcelas" value={form.max} disabled={disabled || !options}
        onChange={(event: { target: { value: string } }) => onChange({ ...form, max: event.target.value })}
        options={(options?.installments ?? [1]).map((count) => ({ value: String(count), label: count === 1 ? "1 parcela" : count + " parcelas" }))} />
    </div>
    {error ? <p role="alert" className="text-xs font-semibold text-destructive">{error}</p> : null}
    {options ? <p className="text-[11px] leading-relaxed text-muted-foreground">Condições de pagamento disponibilizadas ao motorista.
      {balance !== null ? " Saldo a receber: " + money(balance) + (options.paid > 0 ? " (já recebido: " + money(options.paid) + ")" : "") + "." : ""}
      {restricted ? " Cobrar menos ou dar desconto exige permissão para concluir OS." : " Desconto máximo à vista: " + money(options.max_discount) + "."}</p> : null}
  </div>;
}

/** Cartão da solicitação: a chave liga a cobrança e mostra os campos. */
export function DeliveryPaymentTermsSection({ checked, onCheckedChange, disabled, ...fields }: {
  checked: boolean; onCheckedChange: (checked: boolean) => void;
} & Parameters<typeof DeliveryPaymentTermsFields>[0]) {
  return <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3">
    <label className="flex min-w-0 items-center justify-between gap-3">
      <span className="break-words text-sm font-semibold text-foreground">Pagamento na entrega</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className="h-6 w-11 shrink-0 data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted-foreground/30" />
    </label>
    {checked && <DeliveryPaymentTermsFields {...fields} disabled={disabled} />}
  </section>;
}

/** Indicador compacto usado nos dois cabeçalhos de logística. */
export function DeliveryPaymentBadge({ job }: { job: LogisticsJob }) {
  if (!job.collect_payment || job.kind !== "delivery") return null;
  return <span className="inline-flex shrink-0 items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold whitespace-nowrap text-emerald-700 dark:text-emerald-300">Pagamento na entrega</span>;
}

export function canEditDeliveryPayment(job: LogisticsJob) {
  return job.kind === "delivery" && job.collect_payment && Boolean(job.order_id) &&
    !job.payment_received && ["requested","assigned","loaded","arrived"].includes(job.status) &&
    (job.payment_amount != null || job.status !== "requested");
}
export const deliveryPaymentActionLabel = (job: LogisticsJob) =>
  job.payment_amount == null || job.payment_cash_amount == null ? "Informar valores" : "Alterar valores";

/** Resumo somente leitura, sem aviso laranja nem botões soltos. */
export function DeliveryPaymentStatus({ job }: { job: LogisticsJob }) {
  const received = job.payment_received;
  return <div className="min-w-0 space-y-2 text-xs">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {[["Valor do pagamento", job.payment_amount], ["Valor à vista", job.payment_cash_amount]].map(([label,value]) =>
        <div key={String(label)}><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p><p className="text-sm font-medium text-foreground">{value == null ? "Não informado" : money(Number(value))}</p></div>)}
      <div><p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Máximo de parcelas</p><p className="text-sm font-medium">{job.payment_max_installments ?? 1}x</p></div>
    </div>
    {received && <p className="break-words text-foreground">{received.confirmation_pending?"Pendente de confirmação na assistência:":"Recebido pelo motorista:"} <strong>{money(Number(received.amount))}</strong> · {received.method_name} · {received.installments}x · {received.condition === "cash" ? "valor à vista" : "valor normal"}</p>}
    {received?.conflict && !received.confirmation_pending && <p role="alert" className="font-semibold text-destructive">{received.late ? "Informado depois do encerramento da entrega." : "Não confere com as condições atuais."} Confira na conclusão da OS.</p>}
  </div>;
}

/** Edição em uma tela do mesmo modal; mantém o histórico e as permissões do servidor. */
export function DeliveryPaymentEditor({ org, job, onBack, onBusyChange }: { org: string; job: LogisticsJob; onBack: () => void; onBusyChange: (busy: boolean) => void }) {
  const [form, setForm] = useState<DeliveryTermsForm>(() => {
    const amount = job.payment_amount != null ? Number(job.payment_amount).toFixed(2) : null;
    const cash = job.payment_cash_amount != null ? Number(job.payment_cash_amount).toFixed(2) : "";
    return { amount, cash: cash || amount || "", max: String(job.payment_max_installments ?? 1), ...(amount ? { saved: { amount, cash } } : {}) };
  });
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const options = useDeliveryPaymentOptions(org, job.order_id ?? "", Boolean(job.order_id));
  const qc = useQueryClient();
  useEffect(() => { onBusyChange(busy); return () => onBusyChange(false); }, [busy, onBusyChange]);
  const save = async () => {
    if (busy || !canEditDeliveryPayment(job) || deliveryTermsFormError(form, options.data)) return;
    setBusy(true); setError("");
    try {
      await setDeliveryPaymentTerms(org, job.id, deliveryTermsPayload(form));
      await Promise.all(["logistics-jobs","logistics-route-jobs","logistics-my-jobs"].map(key=>qc.invalidateQueries({queryKey:[key,org]})));
      onBack();
    } catch (e) { setError(systemErrorMessage(e)); } finally { setBusy(false); }
  };
  return <div className="space-y-3">
    <DeliveryPaymentTermsFields form={form} onChange={setForm} options={options.data} loadError={options.error} disabled={busy} />
    {error && <p role="alert" className="text-xs font-semibold text-destructive">{error}</p>}
    <div className="flex justify-end gap-2 border-t border-border pt-3">
      <AdminButton type="button" variant="secondary" disabled={busy} onClick={onBack}>Voltar</AdminButton>
      <AdminButton type="button" loading={busy} disabled={busy || !canEditDeliveryPayment(job) || Boolean(deliveryTermsFormError(form, options.data))} onClick={() => void save()}>Salvar valores</AdminButton>
    </div>
  </div>;
}
