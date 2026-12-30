import { useRef, useState } from "react";
import { CodeXml, FileText, Plus, Trash2 } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { AdminFieldLabel, AdminSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { ConfirmDialog } from "@/shared/ui/admin/AdminFeedback";
import { useAuth } from "@/lib/auth";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { fiscalWorkspaceCall } from "../../infrastructure/fiscal-workspace.repository";
import { draftErrorLabel } from "../../domain/fiscal-labels.mjs";
import { brl, directState, modelName, DISCARDABLE_STATES, EDITABLE_STATES, type DirectDocument, type DirectReadiness } from "./direct-types";

type Confirm = { title: string; message: string; label: string; action: string; extra?: Record<string, unknown>; tone?: "danger" | "primary" };
const fieldName = (f: any) => String(typeof f === "string" ? f : f?.field ?? f?.name ?? "");
const fieldLabel = (f: any) => String(typeof f === "string" ? f : f?.label ?? f?.field ?? f?.name ?? "");

export function FiscalDirectDocumentDialog({ organizationId, document: initial, readiness, onEdit, onClose }: {
  organizationId: string; document: DirectDocument; readiness?: DirectReadiness; onEdit: (doc: DirectDocument) => void; onClose: () => void;
}) {
  const { hasPermission } = useAuth();
  const [doc, setDoc] = useState(initial);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [eventKind, setEventKind] = useState<"cancel" | "correct" | null>(null);
  const [eventText, setEventText] = useState("");
  const [corrections, setCorrections] = useState([{ field: "", value: "" }]);
  const [attest, setAttest] = useState(false);
  const lock = useRef(false);
  const [label, tone] = directState(doc.state, doc.model);

  const manage = hasPermission("fiscal.drafts.manage");
  const canIssue = manage && hasPermission("fiscal.homologation.issue") && hasPermission(doc.model === "65" ? "fiscal.issue.product" : "fiscal.issue.service");
  const canEvent = (kind: "cancel" | "correct") => manage && hasPermission("fiscal.homologation.events") && hasPermission("fiscal.events." + kind);
  const canDownload = hasPermission("fiscal.documents.download");
  const where = doc.environment === 1 ? "PRODUÇÃO, com validade fiscal" : "homologação";
  const open = !["authorized", "cancelled", "discarded", "rejected"].includes(doc.state);
  const pendingEvent = doc.event && ["sending", "queued", "uncertain"].includes(doc.event.state) ? doc.event : null;
  const productionOff = doc.environment === 1 && readiness?.productionIssueEnabled === false;
  const resendEvent = () => {
    if (!pendingEvent) return;
    const what = pendingEvent.kind === "cancel" ? "cancelamento" : "carta de correção";
    setConfirm({ title: "Reenviar " + what, message: "O mesmo pedido é reenviado com a mesma chave" + (pendingEvent.text ? ": " + pendingEvent.text : "."), label: "Reenviar", action: "direct_event_send", extra: { kind: pendingEvent.kind, attest: true }, tone: "primary" });
  };

  async function run(action: string, extra: Record<string, unknown> = {}) {
    if (lock.current) return false;
    lock.current = true; setBusy(action); setError("");
    try {
      setDoc(await fiscalWorkspaceCall<DirectDocument>(action, organizationId, { documentId: doc.id, ...extra }));
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : "Resultado não confirmado. Consulte antes de repetir."); return false; }
    finally { lock.current = false; setBusy(""); }
  }
  async function download(kind: "authorized" | "pdf" | "event") {
    if (lock.current) return;
    lock.current = true; setBusy("download-" + kind); setError("");
    try {
      const file = await fiscalWorkspaceCall<{ contentBase64: string; mime: string; filename: string }>("direct_download", organizationId, { documentId: doc.id, kind });
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.contentBase64), c => c.charCodeAt(0))], { type: file.mime }));
      const link = window.document.createElement("a");
      link.href = url; link.download = file.filename; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setError(e instanceof Error ? e.message : "Arquivo indisponível."); }
    finally { lock.current = false; setBusy(""); }
  }
  async function sendEvent() {
    const sent = await run("direct_event_send", { kind: eventKind, confirm: true, attest, ...(eventKind === "cancel" ? { eventText } : { corrections }) });
    if (sent) { setEventKind(null); setAttest(false); }
  }

  const commercial = doc.commercial;
  const button = (title: string, action: string, onClick: () => void, variant: "primary" | "secondary" | "danger" = "secondary") =>
    <AdminButton variant={variant} loading={busy === action} disabled={!!busy} onClick={onClick}>{title}</AdminButton>;

  return <AdminDialog open title={modelName(doc.model) + (doc.number ? " nº " + doc.number : "")} description={(doc.environment === 1 ? "Produção" : "Homologação") + " · Série " + doc.series}
    onClose={() => { if (!busy) onClose(); }} closable={!busy} minimizable={false} nestedScrollAssist className="max-w-2xl h-[min(700px,calc(100dvh-1.5rem))]"
    footer={<div className="flex w-full flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2">
        {DISCARDABLE_STATES.includes(doc.state) && hasPermission("fiscal.drafts.discard") && button("Descartar", "direct_discard", () => setConfirm({ title: "Descartar rascunho", message: "O rascunho sai da lista. Nada foi transmitido.", label: "Descartar", action: "direct_discard" }), "danger")}
        {doc.state === "authorized" && !pendingEvent && canEvent("cancel") && button("Cancelar " + modelName(doc.model), "cancel-event", () => { setEventKind("cancel"); setAttest(false); setError(""); }, "danger")}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        {EDITABLE_STATES.includes(doc.state) && hasPermission("fiscal.drafts.edit") && button("Editar", "edit", () => onEdit(doc))}
        {(pendingEvent || open && !["draft", "create_rejected", "validation_rejected"].includes(doc.state)) && manage && button("Consultar situação", "direct_check", () => void run("direct_check"))}
        {["draft", "validation_rejected", "validation_unknown"].includes(doc.state) && manage && button("Validar", "direct_validate", () => void run("direct_validate"), "primary")}
        {["validated", "issue_uncertain"].includes(doc.state) && canIssue && !productionOff && button(doc.state === "validated" ? "Transmitir" : "Reenviar com a mesma chave", "direct_issue",
          () => setConfirm({ title: "Transmitir " + modelName(doc.model), message: "Transmitir em " + where + " no valor de " + brl(doc.totalCents) + "?", label: "Transmitir", action: "direct_issue", extra: { expectedUpdatedAt: doc.updatedAt }, tone: "primary" }), "primary")}
        {doc.model === "57" && doc.state === "issue_uncertain" && canIssue && hasPermission("fiscal.recovery.manage") && button("Reconciliar", "direct_reconcile", () => void run("direct_reconcile", { confirm: true }))}
        {["queued", "processing", "issue_uncertain"].includes(doc.state) && canIssue && button("Processar envio", "direct_process", () => void run("direct_process", { confirm: true }), "primary")}
        {pendingEvent?.state === "uncertain" && canEvent(pendingEvent.kind) && button("Reenviar com a mesma chave", "direct_event_send", resendEvent)}
        {pendingEvent && pendingEvent.state !== "sending" && canEvent(pendingEvent.kind) && button("Processar " + (pendingEvent.kind === "cancel" ? "cancelamento" : "correção"), "direct_event_process", () => void run("direct_event_process", { confirm: true }), "primary")}
        {doc.state === "authorized" && !pendingEvent && doc.model === "57" && canEvent("correct") && button("Carta de correção", "correct-event", () => { setEventKind("correct"); setAttest(false); setError(""); })}
      </div>
    </div>}>
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${STATUS_TONE_CLASSES[tone].badge}`}>{label}</span>
        {["authorized", "cancelled"].includes(doc.state) && canDownload && <div className="flex gap-1">
          <AdminIconButton ariaLabel="Baixar PDF" title={doc.model === "65" ? "DANFE NFC-e (PDF)" : "DACTE (PDF)"} disabled={!!busy} onClick={() => void download("pdf")}><FileText size={16} /></AdminIconButton>
          <AdminIconButton ariaLabel="Baixar XML" title="XML autorizado" disabled={!!busy} onClick={() => void download("authorized")}><CodeXml size={16} /></AdminIconButton>
          {doc.event?.state === "authorized" && <AdminButton size="sm" variant="secondary" disabled={!!busy} onClick={() => void download("event")}>XML do evento</AdminButton>}
        </div>}
      </div>
      {doc.message && <p role="alert" className="break-words text-destructive">{doc.message}</p>}
      {!doc.message && doc.errorCode && <p role="alert" className="text-destructive">{draftErrorLabel(doc.errorCode)}</p>}
      {["issue_uncertain", "create_uncertain", "edit_uncertain"].includes(doc.state) && <p className="text-muted-foreground">O provedor não confirmou o resultado. Consulte a situação antes de repetir e não crie outro documento para a mesma operação.</p>}
      {productionOff && ["validated", "issue_uncertain"].includes(doc.state) && <p role="status" className="text-muted-foreground">A transmissão em produção está desligada até as pendências fiscais da empresa serem resolvidas.</p>}
      {pendingEvent && <p role="status" className="text-muted-foreground">{pendingEvent.kind === "cancel" ? "Cancelamento" : "Carta de correção"} aguardando confirmação oficial. O documento continua válido até lá.</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}

      {eventKind && <Section title={eventKind === "cancel" ? "Cancelamento" : "Carta de correção"} contentClassName="space-y-3">
        {eventKind === "cancel"
          ? <FTextarea label="Justificativa (15 a 255 caracteres)" rows={3} maxLength={255} disabled={!!busy} value={eventText} onChange={(e: { target: { value: string } }) => setEventText(e.target.value)} />
          : <>
            <p className="text-xs text-muted-foreground">Cada carta substitui a anterior: informe todas as correções que devem valer.</p>
            {corrections.map((c, index) => <div key={index} className="flex items-end gap-2">
              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0"><AdminFieldLabel label="Campo" required /><AdminSelect ariaLabel="Campo a corrigir" disabled={!!busy} value={c.field} onValueChange={field => setCorrections(list => list.map((x, i) => i === index ? { ...x, field } : x))}
                  options={[{ value: "", label: "Selecione" }, ...(readiness?.correctionFields ?? []).map(f => ({ value: fieldName(f), label: fieldLabel(f) }))]} /></div>
                <FTextarea label="Novo conteúdo" rows={1} maxLength={500} disabled={!!busy} value={c.value} onChange={(e: { target: { value: string } }) => setCorrections(list => list.map((x, i) => i === index ? { ...x, value: e.target.value } : x))} />
              </div>
              {corrections.length > 1 && <AdminIconButton variant="quaternary" ariaLabel="Remover correção" title="Remover correção" onClick={() => setCorrections(list => list.filter((_, i) => i !== index))}><Trash2 size={16} /></AdminIconButton>}
            </div>)}
            <AdminButton size="sm" variant="secondary" disabled={!!busy || corrections.length >= 20} onClick={() => setCorrections(list => [...list, { field: "", value: "" }])}><Plus size={14} /> Adicionar correção</AdminButton>
          </>}
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={attest} disabled={!!busy} onChange={e => setAttest(e.target.checked)} />
          <span>{eventKind === "cancel" ? (doc.model === "65" ? "Confirmo que a venda não foi concluída e a mercadoria não saiu." : "Confirmo que o transporte não foi iniciado.") : "Revisei a correção com o responsável fiscal."}</span></label>
        <div className="flex justify-end gap-2">
          <AdminButton variant="secondary" disabled={!!busy} onClick={() => setEventKind(null)}>Voltar</AdminButton>
          <AdminButton variant={eventKind === "cancel" ? "danger" : "primary"} loading={busy === "direct_event_send"}
            disabled={!!busy || !attest || (eventKind === "cancel" ? eventText.trim().length < 15 : corrections.some(c => !c.field || !c.value.trim()))} onClick={() => void sendEvent()}>Enviar pedido</AdminButton>
        </div>
      </Section>}

      <Section title={doc.model === "65" ? "Destinatário" : "Tomador"} contentClassName="space-y-1"><p className="font-semibold">{commercial.customer?.name}</p><p className="text-muted-foreground">{commercial.customer?.tax_id}</p></Section>
      {doc.model === "65"
        ? <Section title="Produtos" contentClassName="space-y-1">{commercial.items?.map((i: any, index: number) => <div key={index} className="flex justify-between gap-3"><span className="min-w-0 break-words">{i.quantity} × {i.description}</span><span className="shrink-0 tabular-nums">{brl(Math.round(Number(i.unit_price) * 100) * Number(i.quantity) - Math.round(Number(i.discount) * 100))}</span></div>)}</Section>
        : <Section title="Transporte" contentClassName="space-y-1"><p>{commercial.origin?.city}/{commercial.origin?.uf} → {commercial.destination?.city}/{commercial.destination?.uf}</p><p className="text-muted-foreground">{commercial.cargo?.product} · carga {brl(Math.round(Number(commercial.cargo?.value ?? 0) * 100))}</p></Section>}
      {(commercial.additional_information || commercial.notes) && <Section title="Informações complementares"><p className="whitespace-pre-wrap break-words">{commercial.additional_information || commercial.notes}</p></Section>}
      <div className="flex justify-between border-t border-border pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{brl(doc.totalCents)}</span></div>
      {doc.accessKey && <p className="break-all text-xs text-muted-foreground">Chave {doc.accessKey} · Protocolo {doc.protocol}</p>}
    </div>
    {confirm && <ConfirmDialog title={confirm.title} message={confirm.message} confirmLabel={confirm.label} busyLabel="Enviando..." tone={confirm.tone ?? "danger"} onCancel={() => setConfirm(null)}
      onConfirm={async () => { const current = confirm; const done = await run(current.action, { confirm: true, ...current.extra }); setConfirm(null); if (done && current.action === "direct_discard") onClose(); }} />}
  </AdminDialog>;
}
