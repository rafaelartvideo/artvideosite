import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { AdminButton, AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminFieldLabel, AdminSelect, FCurrencyInput, FDecimalInput, FInput, FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { fiscalWorkspaceCall } from "../../infrastructure/fiscal-workspace.repository";
import { DirectPlaceFields } from "./DirectAddressFields";
import { DirectPartyFields, emptyParty, type DirectParty } from "./DirectPartyFields";
import { DirectWizardDialog } from "./DirectWizardDialog";
import { brl, emptyAddress, toCents, type DirectDocument, type DirectReadiness } from "./direct-types";

type Role = "sender" | "recipient" | "shipper" | "receiver" | "taker";
type Place = { uf: string; city: string; municipality: string };
const ROLE_LABELS: Record<Role, string> = { sender: "Remetente", recipient: "Destinatário", shipper: "Expedidor", receiver: "Recebedor", taker: "Tomador" };
const TAKER_ROLES: Record<string, Role> = { "0": "sender", "1": "shipper", "2": "receiver", "3": "recipient", "4": "taker" };
const TYPES = [{ value: "0", label: "Normal" }, { value: "1", label: "Complemento de valores" }, { value: "3", label: "Substituição" }];
const SERVICES = [{ value: "0", label: "Normal" }, { value: "1", label: "Subcontratação" }, { value: "2", label: "Redespacho" }, { value: "3", label: "Redespacho intermediário" }, { value: "4", label: "Vinculado a multimodal" }];
const MODALS = [{ value: "01", label: "Rodoviário" }, { value: "02", label: "Aéreo" }, { value: "03", label: "Aquaviário" }, { value: "04", label: "Ferroviário" }, { value: "05", label: "Dutoviário" }, { value: "06", label: "Multimodal" }];
const UNITS = [{ value: "00", label: "m³" }, { value: "01", label: "kg" }, { value: "02", label: "Tonelada" }, { value: "03", label: "Unidade" }, { value: "04", label: "Litros" }, { value: "05", label: "MMBTU" }];
const DOCUMENT_KINDS = [{ value: "nfe", label: "NF-e" }, { value: "dce", label: "DC-e" }, { value: "other", label: "Outros documentos" }];
const OTHER_TYPES = [{ value: "00", label: "Declaração" }, { value: "10", label: "Dutoviário" }, { value: "59", label: "CF-e SAT" }, { value: "65", label: "NFC-e" }, { value: "99", label: "Outros" }];
const label = (list: { value: string; label: string }[], value: string) => list.find(o => o.value === value)?.label ?? value;
const lines = (value: string) => value.split(/[\s,;]+/).map(v => v.trim()).filter(Boolean);
const place = (value?: Partial<Place>): Place => ({ uf: value?.uf ?? "", city: value?.city ?? "", municipality: value?.municipality ?? "" });

function toParty(saved: any): DirectParty {
  return { ...emptyParty(), ...saved, ie: saved?.ie ?? "", tax_id: saved?.tax_id ?? "", address: { ...emptyAddress(), ...saved?.address } };
}
const partyReady = (p: DirectParty | undefined) => !!p && !!p.name.trim() && (p.address.foreign || !!p.tax_id.trim()) && !!p.address.street.trim() && !!p.address.number.trim() && !!p.address.district.trim()
  && (p.ie_indicator !== "1" || !!p.ie.trim()) && (p.address.foreign ? !!p.address.country?.trim() && !!p.address.country_code?.trim() : !!p.address.municipality && !!p.address.postal_code.trim());

export function FiscalCteWizard({ organizationId, environment, readiness, initial, onClose }: {
  organizationId: string; environment: 1 | 2; readiness: DirectReadiness; initial?: DirectDocument; onClose: (changed: boolean) => void;
}) {
  const saved = initial?.commercial;
  const draftId = useRef(crypto.randomUUID());
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [operation, setOperation] = useState({ type: saved?.type ?? "0", service: saved?.service ?? "0", modal: saved?.modal ?? "01" });
  const [origin, setOrigin] = useState<Place>(() => place(saved?.origin));
  const [destination, setDestination] = useState<Place>(() => place(saved?.destination));
  const [reference, setReference] = useState({ complement: saved?.complement_keys?.[0] ?? "", substitute: saved?.substitute?.key ?? "", changeTaker: saved?.substitute?.change_taker === true, previousName: saved?.previous?.name ?? "", previousTaxId: saved?.previous?.tax_id ?? "", previousKeys: (saved?.previous?.keys ?? []).join("\n"), multimodal: (saved?.multimodal_keys ?? []).join("\n") });
  const [modalData, setModalData] = useState<{ name: string; value: string }[]>(() => Object.entries(saved?.modal_data ?? {}).map(([name, value]) => ({ name, value: String(value) })));
  const [takerRole, setTakerRole] = useState<string>(saved?.taker_role ?? "0");
  const [role, setRole] = useState<Role>("sender");
  const [parties, setParties] = useState<Partial<Record<Role, DirectParty>>>(() => saved
    ? Object.fromEntries(Object.entries(saved.parties).map(([key, value]) => [key, toParty(value)]))
    : { sender: emptyParty(), recipient: emptyParty() });
  const [cargo, setCargo] = useState<{ value: string; product: string }>({ value: saved?.cargo?.value ?? "", product: saved?.cargo?.product ?? "" });
  const [measures, setMeasures] = useState<{ unit: string; kind: string; quantity: string }[]>(saved?.cargo?.measures ?? [{ unit: "01", kind: "PESO BRUTO", quantity: "" }]);
  const [documentKind, setDocumentKind] = useState<string>(saved?.documents?.kind ?? "nfe");
  const [keys, setKeys] = useState<string>(saved && saved.documents.kind !== "other" ? saved.documents.items.map((i: any) => i.key).join("\n") : "");
  const [others, setOthers] = useState<{ type: string; number: string }[]>(saved?.documents?.kind === "other" ? saved.documents.items : [{ type: "99", number: "" }]);
  const [components, setComponents] = useState<{ name: string; value: string }[]>(saved?.amount?.components ?? [{ name: "Frete peso", value: "" }]);
  const [receive, setReceive] = useState<string>(saved?.amount?.receive ?? "");
  const [treatment, setTreatment] = useState<string>(saved?.treatment ?? "");
  const [authorized, setAuthorized] = useState<string>((saved?.authorized_ids ?? []).join("\n"));
  const [notes, setNotes] = useState<string>(saved?.notes ?? "");

  const touch = () => { setDirty(true); setError(""); setFingerprint(""); };
  const takerKey = TAKER_ROLES[takerRole];
  const roles = (Object.keys(ROLE_LABELS) as Role[]).filter(r => r === "taker" ? takerRole === "4" : true);
  const required = (r: Role) => r === "sender" || r === "recipient" || r === takerKey;
  const total = components.reduce((sum, c) => sum + toCents(c.value), 0);
  const received = receive === "" ? total : toCents(receive);
  const interstate = !!origin.uf && !!destination.uf && origin.uf !== destination.uf;
  const treatments = readiness.treatments.filter(t => t.appliesTo === "any" || t.appliesTo === (interstate ? "interstate" : "internal"));
  const profile = readiness.profiles[0];

  const commercial = () => ({
    ...operation, taker_role: takerRole, origin, destination,
    parties: Object.fromEntries(Object.entries(parties).filter(([key, value]) => value && (key !== "taker" || takerRole === "4"))),
    amount: { total: (total / 100).toFixed(2), receive: (received / 100).toFixed(2), components },
    treatment, cargo: { ...cargo, measures },
    documents: { kind: documentKind, items: documentKind === "other" ? others : lines(keys).map(key => ({ key })) },
    ...(operation.type === "1" ? { complement_keys: [reference.complement] } : {}),
    ...(operation.type === "3" ? { substitute: { key: reference.substitute, change_taker: reference.changeTaker } } : {}),
    ...(["1", "2", "3"].includes(operation.service) ? { previous: { tax_id: reference.previousTaxId, name: reference.previousName, keys: lines(reference.previousKeys) } } : {}),
    ...(operation.service === "4" ? { multimodal_keys: lines(reference.multimodal) } : {}),
    ...(operation.modal !== "01" && modalData.length ? { modal_data: Object.fromEntries(modalData.filter(f => f.name.trim()).map(f => [f.name.trim(), f.value])) } : {}),
    ...(lines(authorized).length ? { authorized_ids: lines(authorized) } : {}),
    ...(notes.trim() ? { notes } : {}),
  });
  const selection = () => ({ model: "57", environment, profileId: profile?.id, profileVersion: profile?.version, commercial: commercial() });

  const placeReady = (p: Place) => !!p.uf && !!p.city.trim() && !!p.municipality;
  const ready = [
    placeReady(origin) && placeReady(destination) && (operation.type !== "1" || !!reference.complement.trim()) && (operation.type !== "3" || !!reference.substitute.trim())
      && (!["1", "2", "3"].includes(operation.service) || !!reference.previousName.trim() && !!reference.previousTaxId.trim() && !!lines(reference.previousKeys).length)
      && (operation.service !== "4" || !!lines(reference.multimodal).length),
    roles.every(r => required(r) ? partyReady(parties[r]) : !parties[r] || partyReady(parties[r])),
    !!cargo.product.trim() && toCents(cargo.value) > 0 && measures.every(m => !!m.kind.trim() && Number(m.quantity) > 0) && (documentKind === "other" ? others.every(o => !!o.number.trim()) : lines(keys).length > 0),
    total > 0 && components.every(c => !!c.name.trim() && toCents(c.value) > 0) && received <= total && treatments.some(t => t.id === treatment),
    !!fingerprint,
  ][step];

  async function next() {
    if (step < 3) { setStep(step + 1); setError(""); return; }
    setBusy(true); setError("");
    try {
      const preview = await fiscalWorkspaceCall<{ fingerprint: string }>("direct_preview", organizationId, { ...selection(), draftId: draftId.current });
      setFingerprint(preview.fingerprint); setStep(4);
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível conferir o CT-e."); }
    finally { setBusy(false); }
  }
  async function finish() {
    setBusy(true); setError("");
    try {
      if (initial) await fiscalWorkspaceCall("direct_save", organizationId, { ...selection(), documentId: initial.id, expectedUpdatedAt: initial.updatedAt, confirm: true });
      else await fiscalWorkspaceCall("direct_create", organizationId, { ...selection(), draftId: draftId.current, requestKey: fingerprint, confirm: true });
      onClose(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Gravação não confirmada. Consulte a lista antes de repetir."); }
    finally { setBusy(false); }
  }
  const select = (title: string, value: string, options: { value: string; label: string }[], change: (v: string) => void) => <div className="min-w-0">
    <AdminFieldLabel label={title} required /><AdminSelect ariaLabel={title} disabled={busy} value={value} options={options} onValueChange={v => { change(v); touch(); }} /></div>;
  const input = (title: string, value: string, change: (v: string) => void, max: number, required = true) =>
    <FInput label={title} required={required} maxLength={max} disabled={busy} value={value} onChange={(e: { target: { value: string } }) => { change(e.target.value); touch(); }} />;
  const area = (title: string, value: string, change: (v: string) => void, max: number, rows = 3) =>
    <FTextarea label={title} rows={rows} maxLength={max} disabled={busy} value={value} onChange={(e: { target: { value: string } }) => { change(e.target.value); touch(); }} />;
  const remove = (title: string, onClick: () => void) => <AdminIconButton variant="quaternary" ariaLabel={title} title={title} onClick={() => { onClick(); touch(); }}><Trash2 size={16} /></AdminIconButton>;
  const add = (title: string, onClick: () => void, disabled = false) => <AdminButton size="sm" variant="secondary" disabled={busy || disabled} onClick={() => { onClick(); touch(); }}><Plus size={14} /> {title}</AdminButton>;
  const party = parties[role];

  return <DirectWizardDialog title={initial ? "Editar CT-e" : "Novo CT-e"} description={environment === 1 ? "Produção: documento com validade fiscal." : "Homologação: documento de teste."}
    steps={["Operação", "Participantes", "Carga", "Frete", "Conferência"]} step={step} onStep={s => { setStep(s); setError(""); }} busy={busy} dirty={dirty} ready={ready} error={error}
    finalLabel={initial ? "Salvar rascunho" : "Criar rascunho"} onContinue={next} onFinish={finish} onClose={() => onClose(false)}>
    {step === 0 && <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {select("Tipo de CT-e", operation.type, TYPES, type => setOperation(o => ({ ...o, type })))}
        {select("Tipo de serviço", operation.service, SERVICES, service => setOperation(o => ({ ...o, service })))}
        {select("Modal", operation.modal, MODALS, modal => setOperation(o => ({ ...o, modal })))}
      </div>
      <Section title="Início da prestação"><DirectPlaceFields value={origin} disabled={busy} onChange={patch => { setOrigin(p => ({ ...p, ...patch })); touch(); }} /></Section>
      <Section title="Fim da prestação"><DirectPlaceFields value={destination} disabled={busy} onChange={patch => { setDestination(p => ({ ...p, ...patch })); touch(); }} /></Section>
      {operation.type === "1" && input("Chave do CT-e complementado", reference.complement, complement => setReference(r => ({ ...r, complement })), 44)}
      {operation.type === "3" && <div className="space-y-3">{input("Chave do CT-e substituído", reference.substitute, substitute => setReference(r => ({ ...r, substitute })), 44)}
        <FToggle label="A substituição troca o tomador" checked={reference.changeTaker} disabled={busy} onChange={changeTaker => { setReference(r => ({ ...r, changeTaker })); touch(); }} /></div>}
      {["1", "2", "3"].includes(operation.service) && <Section title="Transporte anterior" contentClassName="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">{input("Emitente anterior", reference.previousName, previousName => setReference(r => ({ ...r, previousName })), 60)}{input("CPF ou CNPJ", reference.previousTaxId, previousTaxId => setReference(r => ({ ...r, previousTaxId })), 18)}</div>
        {area("Chaves dos CT-e anteriores (uma por linha)", reference.previousKeys, previousKeys => setReference(r => ({ ...r, previousKeys })), 2400)}
      </Section>}
      {operation.service === "4" && area("Chaves dos CT-e multimodais (uma por linha)", reference.multimodal, multimodal => setReference(r => ({ ...r, multimodal })), 2400)}
      {operation.modal !== "01" && <Section title="Dados do modal" contentClassName="space-y-3">
        {modalData.map((field, index) => <div key={index} className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">{input("Campo do leiaute", field.name, name => setModalData(list => list.map((f, i) => i === index ? { ...f, name } : f)), 30)}{input("Valor", field.value, value => setModalData(list => list.map((f, i) => i === index ? { ...f, value } : f)), 60)}</div>
          {remove("Remover campo", () => setModalData(list => list.filter((_, i) => i !== index)))}
        </div>)}
        {add("Adicionar campo", () => setModalData(list => [...list, { name: "", value: "" }]), modalData.length >= 30)}
      </Section>}
    </div>}
    {step === 1 && <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {select("Quem paga o frete (tomador)", takerRole, Object.entries(TAKER_ROLES).map(([value, key]) => ({ value, label: key === "taker" ? "Outro" : ROLE_LABELS[key] })), value => {
          setTakerRole(value);
          const key = TAKER_ROLES[value];
          setParties(current => current[key] ? current : { ...current, [key]: emptyParty() });
          setRole(key);
        })}
        {select("Participante em edição", role, roles.map(r => ({ value: r, label: ROLE_LABELS[r] + (partyReady(parties[r]) ? " · preenchido" : required(r) ? " · obrigatório" : "") })), v => setRole(v as Role))}
      </div>
      {!party && <div className="space-y-2 rounded-lg border border-border p-3 text-sm"><p className="text-muted-foreground">{ROLE_LABELS[role]} é opcional.</p>{add("Informar " + ROLE_LABELS[role].toLowerCase(), () => setParties(current => ({ ...current, [role]: emptyParty() })))}</div>}
      {party && <>
        {!required(role) && <div className="flex justify-end">{remove("Remover participante", () => setParties(current => { const { [role]: _removed, ...rest } = current; return rest; }))}</div>}
        <DirectPartyFields key={role} organizationId={organizationId} fiscalFields value={party} disabled={busy} onChange={value => { setParties(current => ({ ...current, [role]: value })); touch(); }} />
      </>}
    </div>}
    {step === 2 && <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {input("Produto predominante", cargo.product, product => setCargo(c => ({ ...c, product })), 60)}
        <FCurrencyInput label="Valor da carga" required disabled={busy} value={cargo.value} onChange={e => { setCargo(c => ({ ...c, value: e.target.value })); touch(); }} />
      </div>
      <Section title="Medidas da carga" contentClassName="space-y-3">
        {measures.map((m, index) => <div key={index} className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-3">
            {select("Unidade", m.unit, UNITS, unit => setMeasures(list => list.map((x, i) => i === index ? { ...x, unit } : x)))}
            {input("Tipo de medida", m.kind, kind => setMeasures(list => list.map((x, i) => i === index ? { ...x, kind } : x)), 20)}
            <FDecimalInput label="Quantidade" required decimalPlaces={4} disabled={busy} value={m.quantity} onChange={e => { setMeasures(list => list.map((x, i) => i === index ? { ...x, quantity: e.target.value } : x)); touch(); }} />
          </div>
          {measures.length > 1 && remove("Remover medida", () => setMeasures(list => list.filter((_, i) => i !== index)))}
        </div>)}
        {add("Adicionar medida", () => setMeasures(list => [...list, { unit: "03", kind: "", quantity: "" }]), measures.length >= 10)}
      </Section>
      <Section title="Documentos transportados" contentClassName="space-y-3">
        {select("Tipo de documento", documentKind, DOCUMENT_KINDS, setDocumentKind)}
        {documentKind !== "other" ? area("Chaves de acesso (uma por linha)", keys, setKeys, 2400, 4) : <>
          {others.map((o, index) => <div key={index} className="flex items-end gap-2">
            <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">{select("Documento", o.type, OTHER_TYPES, type => setOthers(list => list.map((x, i) => i === index ? { ...x, type } : x)))}{input("Número", o.number, number => setOthers(list => list.map((x, i) => i === index ? { ...x, number } : x)), 20)}</div>
            {others.length > 1 && remove("Remover documento", () => setOthers(list => list.filter((_, i) => i !== index)))}
          </div>)}
          {add("Adicionar documento", () => setOthers(list => [...list, { type: "99", number: "" }]), others.length >= 50)}
        </>}
      </Section>
    </div>}
    {step === 3 && <div className="space-y-4">
      <Section title="Componentes do frete" contentClassName="space-y-3">
        {components.map((c, index) => <div key={index} className="flex items-end gap-2">
          <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
            {input("Componente", c.name, name => setComponents(list => list.map((x, i) => i === index ? { ...x, name } : x)), 15)}
            <FCurrencyInput label="Valor" required disabled={busy} value={c.value} onChange={e => { setComponents(list => list.map((x, i) => i === index ? { ...x, value: e.target.value } : x)); touch(); }} />
          </div>
          {components.length > 1 && remove("Remover componente", () => setComponents(list => list.filter((_, i) => i !== index)))}
        </div>)}
        <div className="flex flex-wrap items-center justify-between gap-2">{add("Adicionar componente", () => setComponents(list => [...list, { name: "", value: "" }]), components.length >= 20)}<p className="text-sm font-semibold tabular-nums">Total {brl(total)}</p></div>
      </Section>
      <div className="grid gap-3 sm:grid-cols-2">
        <FCurrencyInput label="Valor a receber" disabled={busy} value={receive === "" ? (total / 100).toFixed(2) : receive} error={received > total ? "Não pode ser maior que o total." : undefined} onChange={e => { setReceive(e.target.value); touch(); }} />
        {select("Tributação do ICMS", treatment, [{ value: "", label: treatments.length ? "Selecione" : "Nenhuma tributação para este trajeto" }, ...treatments.map(t => ({ value: t.id, label: t.label }))], setTreatment)}
      </div>
      {area("CPF ou CNPJ autorizados a baixar o XML (opcional)", authorized, setAuthorized, 200, 2)}
      {area("Observações (opcional)", notes, setNotes, 2000)}
    </div>}
    {step === 4 && <div className="space-y-3 text-sm">
      <Section title="Operação" contentClassName="space-y-1">
        <p>{label(TYPES, operation.type)} · {label(SERVICES, operation.service)} · {label(MODALS, operation.modal)}</p>
        <p className="text-muted-foreground">{origin.city}/{origin.uf} → {destination.city}/{destination.uf}</p>
      </Section>
      <Section title="Participantes" contentClassName="space-y-1">{roles.filter(r => parties[r]).map(r => <div key={r}><span className="text-muted-foreground">{ROLE_LABELS[r]}{r === takerKey ? " (tomador)" : ""}: </span><span className="font-semibold">{parties[r]!.name}</span>{(parties[r]!.email || parties[r]!.phone) && <span className="block break-words text-xs text-muted-foreground">{[parties[r]!.email, parties[r]!.phone].filter(Boolean).join(" · ")}</span>}</div>)}</Section>
      <Section title="Carga" contentClassName="space-y-1"><p>{cargo.product} · {brl(toCents(cargo.value))}</p><p className="text-muted-foreground">{documentKind === "other" ? others.length + " documento(s)" : lines(keys).length + " chave(s) de " + label(DOCUMENT_KINDS, documentKind)}</p></Section>
      <Section title="Frete" contentClassName="space-y-1">{components.map((c, i) => <div key={i} className="flex justify-between gap-3"><span>{c.name}</span><span className="tabular-nums">{brl(toCents(c.value))}</span></div>)}<div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Total · a receber {brl(received)}</span><span className="tabular-nums">{brl(total)}</span></div><p className="text-muted-foreground">{treatments.find(t => t.id === treatment)?.label}</p></Section>
      {notes.trim() && <Section title="Observações"><p className="whitespace-pre-wrap break-words">{notes.trim()}</p></Section>}
      <p className="text-xs text-muted-foreground">O rascunho não é transmitido. A emissão pede uma nova confirmação.</p>
    </div>}
  </DirectWizardDialog>;
}
