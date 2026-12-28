import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog, Section } from "@/shared/ui/admin/AdminLayout";
import { FInput, FSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { getFinancialEntryDetail } from "@/features/finance/infrastructure/finance-entries.repository";
import { registerFinancialSettlement } from "@/features/finance/infrastructure/finance-movements.repository";
import { uploadFinancialAttachment } from "@/features/finance/infrastructure/finance-documents.repository";
import { FinanceSettlementDialog } from "@/features/finance/presentation/FinanceSettlementDialog";
import { useFinanceFoundation } from "@/features/finance/application/useFinanceFoundation";
import type { FinancialSettlementDraft } from "@/features/finance/domain/finance.types";
import { sumMoney } from "../domain/cost-formulas.mjs";
import { summarizePay } from "../domain/cost-report.mjs";
import { logisticsFinanceCategories } from "../infrastructure/logistics-pilot.repository";
import { addPayAdjustment, approvePayItems, cancelPayItem, computePay, createPayPayable, payOverview, type PayEntry, type PayItem } from "../infrastructure/logistics-costs.repository";
import { PAY_STATUS_LABELS } from "./JourneyFinancePanel";
import { dateTime, decimal, money, PERIOD_OPTIONS, periodRange, Stat } from "./cost-ui";

type Ask = { kind: "unapprove"; items: string[] } | { kind: "cancel"; item: PayItem } | { kind: "adjust"; shiftId: string; id: string };

/** Baixa de uma conta a pagar pelo próprio Financeiro (mesmo diálogo e mesma função). */
function SettlementBridge({ org, entryId, onClose, onDone }: { org: string; entryId: string; onClose: () => void; onDone: () => void }) {
  const foundation = useFinanceFoundation();
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const detail = useQuery({ queryKey: ["logistics-pay-entry", org, entryId], queryFn: () => getFinancialEntryDetail(org, entryId), retry: false, gcTime: 0 });
  const ready = detail.data && !foundation.accountsQuery.isPending && !foundation.paymentMethodsQuery.isPending;
  const save = async (draft: FinancialSettlementDraft) => {
    setSaving(true);
    try {
      // Falha: o próprio diálogo de baixa mostra o erro e mantém o que foi preenchido.
      await registerFinancialSettlement(org, draft);
      notifyAdmin("Pagamento registrado.", "success");
      onDone();
      onClose();
    } finally {
      setSaving(false);
    }
  };
  return <AdminDialog open onClose={() => { if (!busy && !saving) onClose(); }} title="Registrar pagamento" className="max-w-3xl"
    footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={saving} onClick={onClose}>Cancelar</AdminButton><AdminButton type="submit" form="finance-settlement-form" loading={saving} disabled={!ready || saving}>Confirmar pagamento</AdminButton></div>}>
    {detail.isError ? <p role="alert" className="text-sm">Não foi possível abrir a conta a pagar.</p>
      : !ready ? <LoadingState text="Abrindo a conta a pagar..." delayMs={300} />
      : <FinanceSettlementDialog open detail={detail.data!} accounts={foundation.accountsQuery.data ?? []} paymentMethods={foundation.paymentMethodsQuery.data ?? []} saving={saving} onBusyChange={setBusy} onSave={save} />}
  </AdminDialog>;
}

export function PayrollWorkspace({ org }: { org: string }) {
  const { hasPermission, hasModule } = useAuth();
  const queryClient = useQueryClient();
  const canApprove = hasPermission("field_tracking.pay.approve");
  const finance = hasModule("finance");
  const canLaunch = canApprove && finance && hasPermission("finance.payables.create");
  const canSettle = finance && hasPermission("finance.settlements.create");
  const canAttach = finance && hasPermission("finance.payables.edit");
  const [days, setDays] = useState("30");
  const [asOf, setAsOf] = useState(() => new Date().toISOString());
  const [driver, setDriver] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState(""), [amount, setAmount] = useState("");
  const [launch, setLaunch] = useState(false);
  const [category, setCategory] = useState("");
  const [due, setDue] = useState(() => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10));
  const [settling, setSettling] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  const fileInput = useRef<HTMLInputElement>(null);
  const attachTo = useRef("");
  const range = periodRange(Number(days), asOf);
  const query = useQuery({ queryKey: ["logistics-pay-overview", org, range.from, range.to, driver], queryFn: () => payOverview(org, range.from, range.to, driver || null), retry: false, staleTime: 30000 });
  const categories = useQuery({ queryKey: ["logistics-finance-categories", org], queryFn: () => logisticsFinanceCategories(org), enabled: canLaunch && launch, retry: false });

  const items = query.data?.items ?? [];
  const entries = query.data?.entries ?? [];
  const summary: any = summarizePay(items, entries);
  const names = new Map((query.data?.drivers ?? []).map(d => [d.id, d.name ?? "Motorista"]));
  const chosen = items.filter(item => selected.includes(item.id));
  const chosenComputed = chosen.filter(item => item.status === "computed");
  const chosenApproved = chosen.filter(item => item.status === "approved" && !item.financial_entry_id);
  const oneDriver = new Set(chosenApproved.map(item => item.driver_id)).size === 1;
  const launchTotal = sumMoney(chosenApproved.map(item => item.amount));
  const journeys = [...items.reduce((map, item) => map.set(item.shift_id, [...(map.get(item.shift_id) ?? []), item]), new Map<string, PayItem[]>()).entries()];

  const refresh = async () => {
    setSelected([]);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["logistics-pay-overview", org] }),
      queryClient.invalidateQueries({ queryKey: ["logistics-cost-report", org] }),
      queryClient.invalidateQueries({ queryKey: ["logistics-journey-finance", org] }),
    ]);
  };
  const run = async (action: () => Promise<unknown>, message: string, done?: () => void) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      done?.();
      notifyAdmin(message, "success");
      await refresh();
    } catch (error) {
      notifyAdmin(systemErrorMessage(error), "error");
    } finally {
      setBusy(false);
    }
  };
  const openAsk = (next: Ask) => { setReason(""); setAmount(""); setAsk(next); };
  const confirmAsk = () => {
    if (!ask || !reason.trim()) return;
    const value = Number(amount.replace(",", "."));
    const action = ask.kind === "unapprove" ? () => approvePayItems(org, ask.items, false, reason)
      : ask.kind === "cancel" ? () => cancelPayItem(org, ask.item.id, reason)
      : () => addPayAdjustment(org, ask.shiftId, value, reason, ask.id);
    if (ask.kind === "adjust" && (!Number.isFinite(value) || value === 0)) return;
    void run(action, ask.kind === "unapprove" ? "Aprovação desfeita." : ask.kind === "cancel" ? "Valor cancelado." : "Ajuste lançado.", () => setAsk(null));
  };
  const attach = (file?: File) => {
    if (!file || !attachTo.current) return;
    void run(() => uploadFinancialAttachment(org, attachTo.current, file, "proof"), "Comprovante anexado.");
  };
  const entryState = (entry: PayEntry) => ["cancelled", "reversed"].includes(entry.status) ? "Cancelada" : entry.settled >= entry.amount ? "Paga" : entry.settled > 0 ? "Paga em parte" : "Em aberto";
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);

  return <div className="space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-wrap gap-3">
        <div className="w-36"><FSelect label="Período" value={days} options={PERIOD_OPTIONS} onChange={(e: any) => { setDays(e.target.value); setAsOf(new Date().toISOString()); setSelected([]); }} /></div>
        <div className="w-56"><FSelect label="Motorista" value={driver} options={[{ value: "", label: "Todos" }, ...(query.data?.drivers ?? []).map(d => ({ value: d.id, label: d.name ?? "Motorista" }))]} onChange={(e: any) => { setDriver(e.target.value); setSelected([]); }} /></div>
      </div>
      {canApprove && <AdminButton variant="secondary" loading={busy} disabled={busy} title="Calcula os valores de jornadas encerradas que ainda não foram apuradas." onClick={() => void run(async () => {
        const count = await computePay(org, range.from, range.to);
        if (!count) throw new Error("Nenhum valor novo para apurar no período.");
      }, "Valores apurados.")}>Apurar jornadas</AdminButton>}
    </div>
    {query.isPending ? <LoadingState text="Consultando remuneração..." delayMs={500} />
      : query.isError ? <div className="space-y-2"><p role="alert" className="text-sm">Não foi possível consultar a remuneração.</p><AdminButton variant="secondary" onClick={() => void query.refetch()}>Tentar novamente</AdminButton></div>
      : <>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          <Stat label="Aguardando aprovação" value={money(summary.awaiting)} tone={summary.awaiting > 0 ? "warning" : undefined} />
          <Stat label="Aprovado sem lançamento" value={money(summary.toLaunch)} />
          <Stat label="A pagar" value={money(summary.toReceive)} />
          <Stat label="Pago" value={money(summary.paid)} tone={summary.paid > 0 ? "positive" : undefined} />
        </div>
        {selected.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
          <span className="mr-auto">{selected.length} valor(es) · {money(sumMoney(chosen.map(item => item.amount)))}</span>
          {canApprove && chosenComputed.length > 0 && <AdminButton size="sm" loading={busy} disabled={busy} onClick={() => void run(() => approvePayItems(org, chosenComputed.map(i => i.id), true), "Valores aprovados.")}>Aprovar {chosenComputed.length}</AdminButton>}
          {canApprove && chosenApproved.length > 0 && <AdminButton size="sm" variant="secondary" disabled={busy} onClick={() => openAsk({ kind: "unapprove", items: chosenApproved.map(i => i.id) })}>Desfazer aprovação</AdminButton>}
          {canLaunch && chosenApproved.length > 0 && <AdminButton size="sm" disabled={busy || !oneDriver || launchTotal <= 0} title={oneDriver ? undefined : "Selecione valores de um motorista por vez."} onClick={() => setLaunch(true)}>Gerar conta a pagar</AdminButton>}
          <AdminButton size="sm" variant="secondary" onClick={() => setSelected([])}>Limpar</AdminButton>
        </div>}
        <Section title={`Jornadas apuradas (${journeys.length})`}>
          {journeys.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum valor apurado no período. Os valores são apurados ao encerrar a jornada de um motorista com remuneração ativa.</p>
            : <ul className="space-y-2">{journeys.slice(0, limit).map(([shiftId, list]) => {
              const selectable = list.filter(item => item.status !== "cancelled" && !item.financial_entry_id);
              const all = selectable.length > 0 && selectable.every(item => selected.includes(item.id));
              return <li key={shiftId} className="rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-w-0 items-center gap-2 text-sm font-semibold">
                    <input type="checkbox" className="size-4 accent-primary" aria-label="Selecionar jornada" disabled={!canApprove || !selectable.length} checked={all} onChange={() => setSelected(current => all ? current.filter(id => !selectable.some(i => i.id === id)) : [...new Set([...current, ...selectable.map(i => i.id)])])} />
                    <span className="truncate">{names.get(list[0].driver_id) ?? "Motorista"} · {dateTime(list[0].earned_at)}</span>
                  </label>
                  <strong className="tabular-nums">{money(sumMoney(list.filter(i => i.status !== "cancelled").map(i => i.amount)))}</strong>
                </div>
                <ul className="mt-2 divide-y divide-border text-sm">{list.map(item => <li key={item.id} className="flex flex-wrap items-center gap-2 py-1.5">
                  <input type="checkbox" className="size-4 accent-primary" aria-label={"Selecionar " + item.description} disabled={!canApprove || item.status === "cancelled" || Boolean(item.financial_entry_id)} checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
                  <span className={"min-w-0 flex-1 " + (item.status === "cancelled" ? "text-muted-foreground line-through" : "")}>{item.description}<span className="block text-[11px] text-muted-foreground">{decimal(item.quantity, 3)} × {money(item.unit_amount)}{item.reason ? " · " + item.reason : ""}</span></span>
                  <span className={"text-xs " + (item.status === "computed" ? "text-amber-700 dark:text-amber-300" : item.status === "approved" ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}>{item.financial_entry_id ? "No Financeiro" : PAY_STATUS_LABELS[item.status]}</span>
                  <span className="w-24 shrink-0 text-right tabular-nums">{money(item.amount)}</span>
                  {canApprove && item.status !== "cancelled" && !item.financial_entry_id && <AdminButton size="sm" variant="secondary" disabled={busy} onClick={() => openAsk({ kind: "cancel", item })}>Cancelar</AdminButton>}
                </li>)}</ul>
                {canApprove && <div className="mt-2 flex justify-end"><AdminButton size="sm" variant="secondary" disabled={busy} onClick={() => openAsk({ kind: "adjust", shiftId, id: crypto.randomUUID() })}>Ajuste manual</AdminButton></div>}
              </li>;
            })}</ul>}
          {journeys.length > limit && <div className="mt-2 flex justify-center"><AdminButton size="sm" variant="secondary" onClick={() => setLimit(n => n + 20)}>Ver mais</AdminButton></div>}
        </Section>
        <Section title={`Pagamentos (${entries.length})`} description="Contas a pagar geradas. Estorno e cancelamento são feitos no Financeiro, com justificativa.">
          {entries.length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma conta a pagar no período.</p>
            : <ul className="divide-y divide-border text-sm">{entries.map(entry => <li key={entry.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">{entry.description}<span className="block text-xs text-muted-foreground">{dateTime(entry.created_at)} · {entryState(entry)} · pago {money(entry.settled)} de {money(entry.amount)}</span></span>
              {canSettle && entry.settled < entry.amount && !["cancelled", "reversed"].includes(entry.status) && <AdminButton size="sm" onClick={() => setSettling(entry.id)}>Registrar pagamento</AdminButton>}
              {canAttach && <AdminButton size="sm" variant="secondary" disabled={busy} onClick={() => { attachTo.current = entry.id; fileInput.current?.click(); }}>Anexar comprovante</AdminButton>}
              {finance && <AdminButton size="sm" variant="secondary" onClick={() => window.location.assign("/admin/finance")}>Abrir Financeiro</AdminButton>}
            </li>)}</ul>}
        </Section>
      </>}
    <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className="hidden" onChange={e => { attach(e.target.files?.[0]); e.target.value = ""; }} />
    {ask && <AdminDialog open onClose={() => { if (!busy) setAsk(null); }} title={ask.kind === "adjust" ? "Ajuste manual" : ask.kind === "cancel" ? "Cancelar valor" : "Desfazer aprovação"} className="max-w-md"
      footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={() => setAsk(null)}>Voltar</AdminButton><AdminButton loading={busy} disabled={busy || !reason.trim() || (ask.kind === "adjust" && !Number(amount.replace(",", ".")))} onClick={confirmAsk}>Confirmar</AdminButton></div>}>
      <div className="space-y-3">
        {ask.kind === "adjust" && <FInput label="Valor do ajuste (R$)" required inputMode="decimal" hint="Use valor negativo para descontar." value={amount} onChange={(e: any) => setAmount(e.target.value)} />}
        <FTextarea label="Motivo" required maxLength={500} value={reason} onChange={(e: any) => setReason(e.target.value)} />
        <p className="text-xs text-muted-foreground">O motivo fica registrado na auditoria.</p>
      </div>
    </AdminDialog>}
    {launch && <AdminDialog open onClose={() => { if (!busy) setLaunch(false); }} title="Gerar conta a pagar" description={(names.get(chosenApproved[0]?.driver_id ?? "") ?? "Motorista") + " · " + money(launchTotal)} className="max-w-md"
      footer={<div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={() => setLaunch(false)}>Cancelar</AdminButton><AdminButton loading={busy} disabled={busy || !category || !due || !chosenApproved.length} onClick={() => void run(() => createPayPayable(org, chosenApproved.map(i => i.id), category, due), "Conta a pagar criada no Financeiro.", () => setLaunch(false))}>Gerar conta</AdminButton></div>}>
      <div className="space-y-3">
        <FSelect label="Categoria da despesa" required loading={categories.isFetching} value={category} options={[{ value: "", label: "Selecione" }, ...(categories.data ?? []).map(c => ({ value: c.id, label: c.name }))]} onChange={(e: any) => setCategory(e.target.value)} />
        <FInput type="date" label="Vencimento" required value={due} onChange={(e: any) => setDue(e.target.value)} />
        <p className="text-xs text-muted-foreground">Nada é pago agora: a baixa é registrada depois, com conta e forma de pagamento.</p>
      </div>
    </AdminDialog>}
    {settling && <SettlementBridge org={org} entryId={settling} onClose={() => setSettling(null)} onDone={() => void refresh()} />}
  </div>;
}
