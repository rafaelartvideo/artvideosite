import { useQuery } from "@tanstack/react-query";
import { FCurrencyInput, FSelect } from "@/shared/ui/admin/AdminFormControls";
import { formatCurrency } from "@/shared/domain/formatters";
import { confirmationReasons, driverInstallmentLimit } from "@/features/orders/domain/delivery-payment.mjs";
import { listDriverPaymentMethods, type DriverPaymentMethod } from "../infrastructure/driver-portal.repository";
import type { LogisticsJob } from "../infrastructure/logistics-jobs.repository";

export type DriverPaymentForm = { method: DriverPaymentMethod | null; amount: string; condition: "normal" | "cash"; installments: number; requestConfirmation?:boolean; confirmationReason?:string; confirmationDetail?:string };

export function emptyDriverPayment(job: LogisticsJob | null): DriverPaymentForm {
  return { method: null, amount: job?.payment_amount != null ? Number(job.payment_amount).toFixed(2) : "", condition: "normal", installments: 1 };
}

/** Os valores autorizados são só leitura; o motorista informa o que recebeu. */
export function DriverPaymentFields({ org, job, form, onChange, disabled }: {
  org: string; job: LogisticsJob; form: DriverPaymentForm; onChange: (form: DriverPaymentForm) => void; disabled?: boolean;
}) {
  const methods = useQuery({ queryKey: ["driver-payment-methods", org], queryFn: () => listDriverPaymentMethods(org), staleTime: 60000 });
  const cash = job.payment_cash_amount;
  const limit = driverInstallmentLimit(job, form.method, form.condition);
  return <div className="space-y-2 rounded-lg border border-amber-500/40 p-3">
    <p className="text-sm font-semibold">Pagamento na entrega</p>
    <p className="text-xs text-muted-foreground">Valor normal: <strong className="text-foreground">{formatCurrency(job.payment_amount)}</strong>
      {cash != null && <> · À vista: <strong className="text-foreground">{formatCurrency(cash)}</strong></>}
      {(job.payment_max_installments ?? 1) > 1 && <> · Até {job.payment_max_installments}x no crédito</>}</p>
    {methods.isError && <p role="alert" className="text-xs text-destructive">Não foi possível consultar as formas de pagamento.</p>}
    {cash != null && <FSelect label="Condição" value={form.condition} disabled={disabled}
      onChange={(event: { target: { value: string } }) => {
        const condition = event.target.value === "cash" ? "cash" : "normal";
        onChange({ ...form, condition, installments: 1, amount: Number(condition === "cash" ? cash : job.payment_amount).toFixed(2) });
      }}
      options={[{ value: "normal", label: "Valor normal" }, { value: "cash", label: "À vista" }]} />}
    <FSelect label="Forma de pagamento" required value={form.method?.id ?? ""} disabled={disabled} loading={methods.isPending}
      onChange={(event: { target: { value: string } }) => onChange({ ...form, method: methods.data?.find((m) => m.id === event.target.value) ?? null, installments: 1 })}
      options={[{ value: "", label: "Selecione" }, ...(methods.data ?? []).map((m) => ({ value: m.id, label: m.name }))]} />
    {limit > 1 && <FSelect label="Parcelas" value={String(form.installments)} disabled={disabled}
      onChange={(event: { target: { value: string } }) => onChange({ ...form, installments: Number(event.target.value) })}
      options={Array.from({ length: limit }, (_, i) => ({ value: String(i + 1), label: i + 1 + "x" }))} />}
    <FCurrencyInput label={form.requestConfirmation?"Valor informado":"Valor recebido"} required value={form.amount} disabled={disabled || (!form.requestConfirmation && form.condition === "cash")}
      onChange={(event) => onChange({ ...form, amount: event.target.value })} />
    <FSelect label="Confirmação do pagamento" value={form.requestConfirmation?"office":"proof"} disabled={disabled} onChange={event=>onChange({...form,requestConfirmation:event.target.value==="office"})} options={[{value:"proof",label:"Registrar recebimento"},{value:"office",label:"Solicitar confirmação da assistência"}]}/>
    {form.requestConfirmation&&<><FSelect label="Justificativa" required value={form.confirmationReason||""} disabled={disabled} onChange={event=>onChange({...form,confirmationReason:event.target.value})} options={[{value:"",label:"Selecione"},...Object.entries(confirmationReasons).map(([value,label])=>({value,label}))]}/>
    {form.confirmationReason==="other"&&<label className="block text-xs font-semibold">Descreva o motivo *<textarea className="block w-full rounded border border-border bg-background p-2" maxLength={500} required disabled={disabled} value={form.confirmationDetail||""} onChange={event=>onChange({...form,confirmationDetail:event.target.value})}/></label>}
    <p className="text-xs text-muted-foreground">Pendente de confirmação financeira pela assistência.</p></>}

  </div>;
}
