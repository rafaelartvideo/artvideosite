import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { AdminButton, AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminFieldLabel, AdminSelect, FCurrencyInput, FInput, FIntegerInput } from "@/shared/ui/admin/AdminFormControls";
import { useAuth } from "@/lib/auth";
import { fiscalWorkspaceCall } from "../../infrastructure/fiscal-workspace.repository";
import { FiscalAdditionalInformation } from "../FiscalAdditionalInformation";
import { DirectPartyFields, emptyParty, type DirectParty } from "./DirectPartyFields";
import { DirectWizardDialog } from "./DirectWizardDialog";
import { brl, emptyAddress, toCents, type DirectDocument, type DirectReadiness } from "./direct-types";

type Item = { key: number; profileKey: string; description: string; quantity: string; unit_price: string; discount: string };
type Payment = { type: string; amount: string };
type Source = { kind: "pdv" | "sale"; id: string };
const PAYMENT_TYPES = [{ value: "", label: "Selecione" }, { value: "01", label: "Dinheiro" }, { value: "17", label: "PIX" }, { value: "03", label: "Cartão de crédito" }, { value: "04", label: "Cartão de débito" }, { value: "15", label: "Boleto" }];
const profileKey = (p: { id: string | number; catalogCode: string | null }) => JSON.stringify([p.id, p.catalogCode]);
const lineCents = (item: Item) => toCents(item.unit_price) * Number(item.quantity || 0) - toCents(item.discount);

export function FiscalNfceWizard({ organizationId, environment, readiness, initial, onClose }: {
  organizationId: string; environment: 1 | 2; readiness: DirectReadiness; initial?: DirectDocument; onClose: (changed: boolean) => void;
}) {
  const { hasPermission } = useAuth();
  const draftId = useRef(crypto.randomUUID());
  const nextKey = useRef(0);
  const blankItem = (): Item => ({ key: ++nextKey.current, profileKey: "", description: "", quantity: "1", unit_price: "", discount: "" });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [alerts, setAlerts] = useState<string[]>([]);
  const [fingerprint, setFingerprint] = useState("");
  const [sourceKind, setSourceKind] = useState<"" | "pdv" | "sale">("");
  const [source, setSource] = useState<Source | null>(initial?.sourceType && initial.sourceId ? { kind: initial.sourceType, id: initial.sourceId } : null);
  const [customer, setCustomer] = useState<DirectParty>(() => initial
    ? { ...emptyParty(), name: initial.commercial.customer.name, tax_id: initial.commercial.customer.tax_id, address: { ...emptyAddress(), ...initial.commercial.customer.address } }
    : emptyParty());
  const [items, setItems] = useState<Item[]>(() => initial
    ? initial.commercial.items.map((i: any) => ({ ...blankItem(), profileKey: JSON.stringify([initial.profileId, i.catalog_code]), description: i.description, quantity: i.quantity, unit_price: i.unit_price, discount: Number(i.discount) ? i.discount : "" }))
    : [blankItem()]);
  const [payments, setPayments] = useState<Payment[]>(initial ? initial.commercial.payments : [{ type: "", amount: "" }]);
  const [notes, setNotes] = useState<string>(initial?.commercial.additional_information ?? "");

  const sources = [...(["pdv.view", "customers.view"].every(hasPermission) ? [{ value: "pdv", label: "Venda do PDV" }] : []),
    ...(["sales.view", "customers.view", "customers.addresses.view"].every(hasPermission) ? [{ value: "sale", label: "Pedido de venda" }] : [])];
  const sourceList = useQuery({
    queryKey: ["fiscal-direct-sources", organizationId, sourceKind], enabled: !!sourceKind && !initial, retry: false, staleTime: 15000,
    queryFn: () => fiscalWorkspaceCall<{ rows: { id: string; number: string; totalCents: number; customer: string | null }[] }>("direct_sources", organizationId, { model: "65", environment, sourceKind }),
  });

  const touch = () => { setDirty(true); setError(""); setFingerprint(""); };
  const total = items.reduce((sum, item) => sum + lineCents(item), 0);
  const paid = payments.reduce((sum, p) => sum + toCents(p.amount), 0);
  const profile = readiness.profiles.find(p => profileKey(p) === items[0]?.profileKey);
  // A validação usa um único perfil; os demais itens precisam ser do mesmo.
  const options = (index: number) => readiness.profiles.filter(p => index === 0 || !profile || String(p.id) === String(profile.id));

  async function importSource(id: string) {
    if (!sourceKind || !id) return;
    setBusy(true); setError("");
    try {
      const data = await fiscalWorkspaceCall<{ sourceId: string; customer: DirectParty | null; items: { catalog_code: string; profile_id: string | number | null; description: string; quantity: string; unit_price: string; discount: string }[]; payments: Payment[]; alerts: string[] }>("direct_source", organizationId, { model: "65", environment, sourceKind, sourceId: id });
      setSource({ kind: sourceKind, id: data.sourceId });
      setCustomer(data.customer ? { ...emptyParty(), ...data.customer, address: { ...emptyAddress(), ...data.customer.address } } : emptyParty());
      setItems(data.items.map(i => ({ ...blankItem(), profileKey: i.catalog_code ? JSON.stringify([i.profile_id, i.catalog_code]) : "", description: i.description, quantity: i.quantity, unit_price: i.unit_price, discount: Number(i.discount) ? i.discount : "" })));
      setPayments(data.payments.length ? data.payments : [{ type: "", amount: "" }]);
      setAlerts(data.alerts); touch();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível importar a venda."); }
    finally { setBusy(false); }
  }

  // Trocar a origem descarta o que veio da venda: os dados nunca ficam sem o vínculo.
  function changeSourceKind(kind: "" | "pdv" | "sale") {
    setSourceKind(kind);
    if (!source) return;
    setSource(null); setCustomer(emptyParty()); setItems([blankItem()]); setPayments([{ type: "", amount: "" }]); setAlerts([]); touch();
  }

  const commercial = () => ({
    customer: { name: customer.name, tax_id: customer.tax_id, address: customer.address },
    items: items.map(i => ({ catalog_code: readiness.profiles.find(p => profileKey(p) === i.profileKey)?.catalogCode ?? "", description: i.description, quantity: i.quantity, unit_price: i.unit_price, discount: i.discount || "0" })),
    payments, ...(notes.trim() ? { additional_information: notes } : {}),
  });
  const selection = () => ({ model: "65", environment, profileId: profile?.id, profileVersion: profile?.version, commercial: commercial() });

  const address = customer.address;
  const ready = [
    !!customer.name.trim() && !!customer.tax_id.trim() && !!address.street.trim() && !!address.number.trim() && !!address.district.trim() && !!address.city.trim() && !!address.municipality && !!address.postal_code.trim(),
    !!profile && items.every(i => !!i.profileKey && !!i.description.trim() && Number(i.quantity) > 0 && lineCents(i) > 0),
    total > 0 && paid === total && payments.every(p => !!p.type),
    !!fingerprint,
  ][step];

  async function next() {
    if (step < 2) { setStep(step + 1); setError(""); return; }
    setBusy(true); setError("");
    try {
      const preview = await fiscalWorkspaceCall<{ fingerprint: string }>("direct_preview", organizationId, { ...selection(), draftId: draftId.current, ...(source && !initial ? { sourceKind: source.kind, sourceId: source.id } : {}) });
      setFingerprint(preview.fingerprint); setStep(3);
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível conferir a nota."); }
    finally { setBusy(false); }
  }
  async function finish() {
    setBusy(true); setError("");
    try {
      if (initial) await fiscalWorkspaceCall("direct_save", organizationId, { ...selection(), documentId: initial.id, expectedUpdatedAt: initial.updatedAt, confirm: true });
      else await fiscalWorkspaceCall("direct_create", organizationId, { ...selection(), draftId: draftId.current, requestKey: fingerprint, confirm: true, ...(source ? { sourceKind: source.kind, sourceId: source.id } : {}) });
      onClose(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Gravação não confirmada. Consulte a lista antes de repetir."); }
    finally { setBusy(false); }
  }
  const setItem = (key: number, patch: Partial<Item>) => { setItems(list => list.map(i => i.key === key ? { ...i, ...patch } : i)); touch(); };

  return <DirectWizardDialog title={initial ? "Editar NFC-e" : "Nova NFC-e"} description={environment === 1 ? "Produção: documento com validade fiscal." : "Homologação: documento de teste."}
    steps={["Destinatário", "Produtos", "Pagamento", "Conferência"]} step={step} onStep={s => { setStep(s); setError(""); }} busy={busy} dirty={dirty} ready={ready} error={error}
    finalLabel={initial ? "Salvar rascunho" : "Criar rascunho"} onContinue={next} onFinish={finish} onClose={() => onClose(false)}>
    {step === 0 && <div className="space-y-3">
      {!initial && sources.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0"><AdminFieldLabel label="Importar de uma venda" />
          <AdminSelect ariaLabel="Origem da venda" disabled={busy} value={sourceKind} onValueChange={v => changeSourceKind(v as "" | "pdv" | "sale")} options={[{ value: "", label: "Não importar" }, ...sources]} /></div>
        {sourceKind && <div className="min-w-0"><AdminFieldLabel label="Venda" />
          <AdminSelect ariaLabel="Venda" loading={sourceList.isFetching} disabled={busy} value={source?.id ?? ""} onValueChange={v => void importSource(v)} options={[{ value: "", label: "Selecione" }, ...(sourceList.data?.rows ?? []).map(r => ({ value: r.id, label: "Nº " + r.number + " · " + brl(r.totalCents) + (r.customer ? " · " + r.customer : "") }))]} /></div>}
      </div>}
      {sourceList.isError && <p role="alert" className="text-sm text-destructive">{sourceList.error.message}</p>}
      {alerts.map(a => <p key={a} role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">{a}</p>)}
      <DirectPartyFields organizationId={organizationId} value={customer} disabled={busy} onChange={next => { setCustomer(next); touch(); }} />
    </div>}
    {step === 1 && <div className="space-y-3">
      {items.map((item, index) => <div key={item.key} className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1"><AdminFieldLabel label="Produto (perfil fiscal)" required />
            <AdminSelect ariaLabel="Produto" disabled={busy} value={item.profileKey} onValueChange={v => { const p = readiness.profiles.find(x => profileKey(x) === v); setItem(item.key, { profileKey: v, description: item.description || p?.label || "" }); }} options={[{ value: "", label: "Selecione" }, ...options(index).map(p => ({ value: profileKey(p), label: p.label + " · " + p.catalogCode }))]} /></div>
          {items.length > 1 && <AdminIconButton variant="quaternary" ariaLabel="Remover item" title="Remover item" onClick={() => { setItems(list => list.filter(i => i.key !== item.key)); touch(); }}><Trash2 size={16} /></AdminIconButton>}
        </div>
        <FInput label="Descrição" required maxLength={120} disabled={busy} value={item.description} onChange={(e: { target: { value: string } }) => setItem(item.key, { description: e.target.value })} />
        <div className="grid gap-3 sm:grid-cols-3">
          <FIntegerInput label="Quantidade" required disabled={busy} value={item.quantity} onChange={e => setItem(item.key, { quantity: e.target.value })} />
          <FCurrencyInput label="Valor unitário" required disabled={busy} value={item.unit_price} onChange={e => setItem(item.key, { unit_price: e.target.value })} />
          <FCurrencyInput label="Desconto" disabled={busy} value={item.discount} onChange={e => setItem(item.key, { discount: e.target.value })} />
        </div>
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AdminButton size="sm" variant="secondary" disabled={busy || items.length >= 10} onClick={() => { setItems(list => [...list, blankItem()]); touch(); }}><Plus size={14} /> Adicionar item</AdminButton>
        <p className="text-sm font-semibold tabular-nums">Total {brl(Math.max(0, total))}</p>
      </div>
    </div>}
    {step === 2 && <div className="space-y-3">
      {payments.map((payment, index) => <div key={index} className="flex items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0"><AdminFieldLabel label="Forma de pagamento" required />
            <AdminSelect ariaLabel="Forma de pagamento" disabled={busy} value={payment.type} onValueChange={type => { setPayments(list => list.map((p, i) => i === index ? { type, amount: p.amount || ((total - paid) / 100).toFixed(2) } : p)); touch(); }} options={PAYMENT_TYPES} /></div>
          <FCurrencyInput label="Valor" required disabled={busy} value={payment.amount} onChange={e => { setPayments(list => list.map((p, i) => i === index ? { ...p, amount: e.target.value } : p)); touch(); }} />
        </div>
        {payments.length > 1 && <AdminIconButton variant="quaternary" ariaLabel="Remover pagamento" title="Remover pagamento" onClick={() => { setPayments(list => list.filter((_, i) => i !== index)); touch(); }}><Trash2 size={16} /></AdminIconButton>}
      </div>)}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AdminButton size="sm" variant="secondary" disabled={busy || payments.length >= 10} onClick={() => { setPayments(list => [...list, { type: "", amount: "" }]); touch(); }}><Plus size={14} /> Adicionar pagamento</AdminButton>
        <p className={"text-sm font-semibold tabular-nums " + (paid === total ? "" : "text-destructive")}>Pago {brl(paid)} de {brl(Math.max(0, total))}</p>
      </div>
      <FiscalAdditionalInformation model="65" organizationId={organizationId} environment={environment} profileId={profile?.id} value={notes} disabled={busy} onChange={v => { setNotes(v); touch(); }} />
    </div>}
    {step === 3 && <div className="space-y-3 text-sm">
      <Section title="Destinatário" contentClassName="space-y-1"><p className="font-semibold">{customer.name}</p><p className="text-muted-foreground">{customer.tax_id}</p><p className="text-muted-foreground">{[address.street, address.number, address.district, address.city, address.uf].filter(Boolean).join(", ")}</p></Section>
      <Section title="Produtos" contentClassName="space-y-1">{items.map(i => <div key={i.key} className="flex justify-between gap-3"><span className="min-w-0 break-words">{i.quantity} × {i.description}</span><span className="shrink-0 tabular-nums">{brl(lineCents(i))}</span></div>)}<div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{brl(total)}</span></div></Section>
      <Section title="Pagamento" contentClassName="space-y-1">{payments.map((p, i) => <div key={i} className="flex justify-between gap-3"><span>{PAYMENT_TYPES.find(t => t.value === p.type)?.label}</span><span className="tabular-nums">{brl(toCents(p.amount))}</span></div>)}</Section>
      {notes.trim() && <Section title="Informações complementares"><p className="whitespace-pre-wrap break-words">{notes.trim()}</p></Section>}
      <p className="text-xs text-muted-foreground">O rascunho não é transmitido. A emissão pede uma nova confirmação.</p>
    </div>}
  </DirectWizardDialog>;
}
