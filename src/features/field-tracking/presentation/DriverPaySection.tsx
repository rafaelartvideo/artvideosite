import { Pencil } from "lucide-react";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { pickPayRule } from "../domain/cost-formulas.mjs";
import { listPayRules, savePayRule, type PayRule, type PayRuleInput } from "../infrastructure/logistics-costs.repository";
import { dateTime, money, optionalNumber } from "./cost-ui";

const AMOUNTS = [
  ["pickup_amount", "Por coleta concluída (R$)", "0.01"],
  ["delivery_amount", "Por entrega concluída (R$)", "0.01"],
  ["service_amount", "Por outro serviço concluído (R$)", "0.01"],
  ["journey_amount", "Fixo por jornada (R$)", "0.01"],
  ["km_amount", "Por quilômetro (R$)", "0.0001"],
  ["hour_amount", "Por hora trabalhada (R$)", "0.01"],
] as const;
const ROUNDING = [
  { value: "minute", label: "Proporcional ao minuto" }, { value: "quarter", label: "A cada 15 minutos iniciados" },
  { value: "half", label: "A cada 30 minutos iniciados" }, { value: "hour", label: "A cada hora iniciada" },
];

export type PayDraft = { active: boolean; values: Record<string, string>; rounding: PayRuleInput["hour_rounding"]; maxHours: string; validFrom: string; notes: string };
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const emptyPayDraft = (): PayDraft => ({ active: true, values: {}, rounding: "minute", maxHours: "", validFrom: today(), notes: "" });
const draftFrom = (rule: PayRule | null): PayDraft => rule ? {
  active: rule.is_active,
  values: Object.fromEntries(AMOUNTS.map(([key]) => [key, rule[key] == null ? "" : String(rule[key])])),
  rounding: rule.hour_rounding, maxHours: rule.hour_max_minutes == null ? "" : String(rule.hour_max_minutes / 60),
  validFrom: today(), notes: "",
} : emptyPayDraft();

export function payRuleFromDraft(draft: PayDraft): PayRuleInput {
  const values = Object.fromEntries(AMOUNTS.map(([key]) => [key, optionalNumber(draft.values[key])])) as Pick<PayRuleInput, (typeof AMOUNTS)[number][0]>;
  const hours = optionalNumber(draft.maxHours);
  // Hoje vale a partir de agora; outra data, a partir da meia-noite local.
  const validFrom = draft.validFrom === today() ? new Date() : new Date(draft.validFrom + "T00:00:00");
  return { ...values, is_active: draft.active, hour_rounding: draft.rounding, hour_max_minutes: hours ? Math.round(hours * 60) : null, valid_from: validFrom.toISOString(), notes: draft.notes.trim() || null };
}
export const hasPayValues = (draft: PayDraft) => AMOUNTS.some(([key]) => optionalNumber(draft.values[key]) !== null);

/** Campos de remuneração usados no cadastro e na edição do motorista. */
export function PayRuleFields({ draft, onChange, disabled = false }: { draft: PayDraft; onChange: (next: PayDraft) => void; disabled?: boolean }) {
  const set = (patch: Partial<PayDraft>) => onChange({ ...draft, ...patch });
  return <div className="space-y-3">
    <FToggle label="Remuneração ativa" checked={draft.active} disabled={disabled} onChange={active => set({ active })} />
    {draft.active && <>
      <div className="grid gap-3 sm:grid-cols-2">
        {AMOUNTS.map(([key, label, step]) => <FInput key={key} type="number" min="0" step={step} label={label} disabled={disabled} placeholder="Não paga" value={draft.values[key] ?? ""} onChange={(e: any) => set({ values: { ...draft.values, [key]: e.target.value } })} />)}
      </div>
      {optionalNumber(draft.values.hour_amount) !== null && <div className="grid gap-3 sm:grid-cols-2">
        <FSelect label="Contagem das horas" disabled={disabled} value={draft.rounding} options={ROUNDING} onChange={(e: any) => set({ rounding: e.target.value })} />
        <FInput type="number" min="0" max="48" step="0.5" label="Máximo de horas por jornada" disabled={disabled} placeholder="Sem limite" value={draft.maxHours} onChange={(e: any) => set({ maxHours: e.target.value })} />
      </div>}
    </>}
    <FInput type="date" label="Vigência a partir de" required disabled={disabled} value={draft.validFrom} onChange={(e: any) => set({ validFrom: e.target.value })} />
    <FTextarea label="Observação da alteração" maxLength={500} disabled={disabled} value={draft.notes} onChange={(e: any) => set({ notes: e.target.value })} />
    <p className="text-xs text-muted-foreground">Vale para jornadas iniciadas a partir da vigência e ainda não encerradas. Jornadas encerradas e valores apurados não mudam.</p>
  </div>;
}

function ruleSummary(rule: PayRule) {
  if (!rule.is_active) return "Remuneração desativada";
  const parts = AMOUNTS.filter(([key]) => rule[key] != null && Number(rule[key]) > 0)
    .map(([key, label]) => `${label.replace(" (R$)", "")}: ${money(rule[key])}`);
  return parts.join(" · ") || "Sem valores";
}

export function DriverPaySection({ org, driverId }: { org: string; driverId: string }) {
  const { hasPermission } = useAuth();
  const canView = hasPermission("field_tracking.pay.view"), canEdit = canView && hasPermission("field_tracking.pay.edit");
  const queryClient = useQueryClient();
  const key = ["logistics-pay-rules", org, driverId];
  const query = useQuery({ queryKey: key, queryFn: () => listPayRules(org, driverId), enabled: canView, retry: false, staleTime: 30000 });
  const [draft, setDraft] = useState<PayDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  if (!canView) return null;
  const current = pickPayRule(query.data ?? [], new Date().toISOString()) as PayRule | null;
  const save = async () => {
    if (!draft || busy || !draft.validFrom) return;
    setBusy(true);
    try {
      await savePayRule(org, driverId, payRuleFromDraft(draft));
      await queryClient.invalidateQueries({ queryKey: key });
      setDraft(null);
      notifyAdmin("Remuneração salva.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  return <Section title="Remuneração" actions={canEdit && !draft && !query.isPending && <AdminButton variant="secondary" size="sm" onClick={() => setDraft(draftFrom(current))}><Pencil size={15} aria-hidden="true" />{current ? "Alterar" : "Configurar"}</AdminButton>}>
    {query.isPending ? <LoadingState text="Consultando remuneração..." delayMs={500} />
      : query.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar a remuneração.</p><AdminButton variant="secondary" size="sm" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
      : draft ? <div className="space-y-3">
        <PayRuleFields draft={draft} onChange={setDraft} disabled={busy} />
        <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={() => setDraft(null)}>Cancelar</AdminButton><AdminButton loading={busy} disabled={busy || !draft.validFrom} onClick={() => void save()}>Salvar remuneração</AdminButton></div>
      </div>
      : <div className="space-y-2 text-sm">
        <p>{current ? ruleSummary(current) : "Não configurada."}</p>
        {!!query.data?.length && <AdminButton variant="secondary" size="sm" onClick={() => setHistory(open => !open)}>{history ? "Ocultar histórico" : `Histórico (${query.data.length})`}</AdminButton>}
        {history && <ul className="divide-y divide-border text-xs">{query.data?.map(rule => <li key={rule.id} className="space-y-0.5 py-2">
          <strong className="block">Vigente a partir de {new Date(rule.valid_from).toLocaleDateString("pt-BR")}{rule.id === current?.id ? " · atual" : ""}</strong>
          <span className="block text-muted-foreground">{ruleSummary(rule)}</span>
          {rule.notes && <span className="block text-muted-foreground">{rule.notes}</span>}
          <span className="block text-muted-foreground">Registrada em {dateTime(rule.created_at)}</span>
        </li>)}</ul>}
      </div>}
  </Section>;
}
