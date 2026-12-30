import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Settings } from "lucide-react";
import { AdminButton, AdminCard, AdminCardHeader, AdminDialog, AdminIconButton, AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { AdminSearchPanel, AdminSearchClearButton } from "@/shared/ui/admin/AdminSearchPanel";
import { useFiscalClientSearch } from "../FiscalClientSearch";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import { useAuth } from "@/lib/auth";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { fiscalWorkspaceCall } from "../../infrastructure/fiscal-workspace.repository";
import { FiscalPreparationForm, type PreparationForm } from "../FiscalPreparationForm";
import { FiscalNfceWizard } from "./FiscalNfceWizard";
import { FiscalCteWizard } from "./FiscalCteWizard";
import { FiscalDirectDocumentDialog } from "./FiscalDirectDocumentDialog";
import { brl, directState, modelName, type DirectDocument, type DirectModel, type DirectReadiness } from "./direct-types";

function CscDialog({ organizationId, environment, onClose }: { organizationId: string; environment: 1 | 2; onClose: () => void }) {
  const [cscId, setCscId] = useState("");
  const [csc, setCsc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    setBusy(true); setError("");
    try {
      await fiscalWorkspaceCall("nfce_csc_save", organizationId, { model: "65", environment, cscId, csc: csc.trim(), confirm: true });
      notifyAdmin("CSC enviado. Salve o perfil da NFC-e para o provedor conferir o código.");
      setCsc(""); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : "CSC não confirmado."); }
    finally { setBusy(false); }
  }
  return <AdminDialog open title="CSC da NFC-e" description={environment === 1 ? "Produção" : "Homologação"} onClose={() => { if (!busy) onClose(); }} closable={!busy} minimizable={false} className="max-w-md"
    footer={<div className="flex w-full justify-end gap-2"><AdminButton variant="secondary" disabled={busy} onClick={onClose}>Cancelar</AdminButton><AdminButton loading={busy} disabled={busy || !/^\d{1,6}$/.test(cscId) || csc.trim().length < 8} onClick={() => save()}>Salvar CSC</AdminButton></div>}>
    <div className="space-y-3">
      <FInput label="Identificador do CSC" required inputMode="numeric" maxLength={6} autoComplete="off" disabled={busy} value={cscId} onChange={(e: { target: { value: string } }) => setCscId(e.target.value.replace(/\D/g, ""))} />
      <FInput label="CSC fornecido pela SEFAZ" required type="password" maxLength={64} autoComplete="new-password" disabled={busy} value={csc} onChange={(e: { target: { value: string } }) => setCsc(e.target.value)} />
      <p className="text-xs text-muted-foreground">O código vai direto ao provedor e não fica guardado no CRM.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  </AdminDialog>;
}

// Rótulos dos campos mais comuns; o provedor não documenta o formato da resposta.
const STATUS_LABELS: Record<string, string> = { authorizer: "Autorizador", online: "Disponível", available: "Disponível", ready: "Disponível", status: "Situação", status_code: "Código", status_message: "Situação", code: "Código", message: "Situação", uf: "UF", environment: "Ambiente" };
const statusLabel = (key: string) => STATUS_LABELS[key.split(".").pop() ?? key] ?? key.replace(/[._]/g, " ");
const statusValue = (value: string) => value === "true" ? "Sim" : value === "false" ? "Não" : value;

function SefazStatusDialog({ organizationId, environment, onClose }: { organizationId: string; environment: 1 | 2; onClose: () => void }) {
  const status = useQuery({
    queryKey: ["fiscal-workspace", organizationId, "cte-service-status", environment], retry: false, staleTime: 60000,
    queryFn: () => fiscalWorkspaceCall<{ fields: { key: string; value: string }[] }>("direct_service_status", organizationId, { model: "57", environment }),
  });
  return <AdminDialog open title="Situação da SEFAZ para o CT-e" description={environment === 1 ? "Produção" : "Homologação"} onClose={onClose} minimizable={false} className="max-w-md"
    footer={<div className="flex w-full justify-end"><AdminButton variant="secondary" onClick={onClose}>Fechar</AdminButton></div>}>
    {status.isPending ? <p role="status" className="py-6 text-center text-sm text-muted-foreground">Consultando…</p>
      : status.isError ? <p role="alert" className="text-sm text-destructive">{status.error.message}</p>
      : !status.data.fields.length ? <p className="text-sm text-muted-foreground">O provedor não informou a situação do serviço.</p>
      : <dl className="divide-y divide-border">{status.data.fields.map(field => <div key={field.key} className="flex items-start justify-between gap-3 py-2 text-sm"><dt className="text-muted-foreground">{statusLabel(field.key)}</dt><dd className="min-w-0 break-words text-right text-foreground">{statusValue(field.value)}</dd></div>)}</dl>}
  </AdminDialog>;
}

export function FiscalDirectArea({ organizationId, model }: { organizationId: string; model: DirectModel }) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const [environment, setEnvironment] = useState<1 | 2>(1);
  const [page, setPage] = useState(1);
  const client = useFiscalClientSearch(() => setPage(1));
  const [wizard, setWizard] = useState<{ doc?: DirectDocument } | null>(null);
  const [selected, setSelected] = useState<DirectDocument | null>(null);
  const [preparation, setPreparation] = useState<{ form: PreparationForm; newProfile: boolean } | null>(null);
  const [csc, setCsc] = useState(false);
  const [sefaz, setSefaz] = useState(false);
  const [menu, setMenu] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const name = modelName(model);
  const canSettings = hasPermission("fiscal.settings.manage");
  // Sem permissão de rascunho a lista vem resumida e o documento não abre.
  const canOpen = hasPermission("fiscal.drafts.manage");
  const canCreate = canOpen && hasPermission("fiscal.drafts.create");

  const readiness = useQuery({
    queryKey: ["fiscal-workspace", organizationId, "direct-readiness", model, environment], retry: false, staleTime: 60000,
    queryFn: () => fiscalWorkspaceCall<DirectReadiness>("direct_readiness", organizationId, { model, environment }),
  });
  const list = useQuery({
    queryKey: ["fiscal-workspace", organizationId, "direct-list", model, environment, page, client.term], retry: false, staleTime: 15000,
    queryFn: () => fiscalWorkspaceCall<{ rows: DirectDocument[]; hasMore: boolean }>("direct_list", organizationId, { model, environment, page, ...(client.term ? { client: client.term } : {}) }),
  });
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ["fiscal-workspace", organizationId] }); };

  async function openPreparation(newProfile: boolean) {
    setMenu(false); setOpening(true); setError("");
    try {
      const result = await fiscalWorkspaceCall<{ form: PreparationForm | null }>("direct_preparation", organizationId, { model, environment });
      if (!result.form) setError("O provedor não devolveu o formulário desta preparação. Confira a autorização de gestão fiscal e o credenciamento.");
      else setPreparation({ form: result.form, newProfile });
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível abrir a preparação."); }
    finally { setOpening(false); }
  }
  const menuItem = (title: string, onClick: () => void) => <button type="button" className="block w-full rounded-md px-3 py-2 text-left text-sm hover:bg-muted" onClick={onClick}>{title}</button>;

  const rows = list.data?.rows ?? [];
  const who = (doc: DirectDocument) => doc.commercial.customer?.name || "Não informado";
  const when = (doc: DirectDocument) => new Date(doc.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const badge = (doc: DirectDocument) => { const [label, tone] = directState(doc.state, doc.model); return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${STATUS_TONE_CLASSES[tone].badge}`}>{label}</span>; };
  const open = (doc: DirectDocument) => { if (canOpen) setSelected(doc); };
  const keyOpen = (doc: DirectDocument) => (event: { key: string; preventDefault: () => void }) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(doc); } };

  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="w-64 max-w-full">
        <AdminSegmentedControl ariaLabel="Ambiente fiscal" value={String(environment)} onChange={(v: string) => { setEnvironment(v === "2" ? 2 : 1); setPage(1); setError(""); }} className="grid-cols-2" options={[{ value: "1", label: "Produção" }, { value: "2", label: "Homologação" }]} />
      </div>
      <div className="flex items-center gap-2">
        {canSettings && <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger asChild><AdminIconButton ariaLabel={"Configurações de " + name} title={"Configurações de " + name}><Settings size={16} /></AdminIconButton></PopoverTrigger>
          <PopoverContent align="end" className="w-60 p-1">
            {model === "65" ? <>{menuItem("Perfil fiscal atual", () => void openPreparation(false))}{menuItem("Novo perfil de produto", () => void openPreparation(true))}{menuItem("CSC da NFC-e", () => { setMenu(false); setCsc(true); })}</>
              : <>{menuItem("Preparação fiscal", () => void openPreparation(false))}{canOpen && menuItem("Situação da SEFAZ", () => { setMenu(false); setSefaz(true); })}</>}
          </PopoverContent>
        </Popover>}
        {canCreate && <AdminButton disabled={!readiness.data?.ready} loading={readiness.isFetching} onClick={() => setWizard({})}><Plus size={14} /> {model === "65" ? "Nova NFC-e" : "Novo CT-e"}</AdminButton>}
      </div>
    </div>
    {opening && <p role="status" className="text-sm text-muted-foreground">Carregando a preparação…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {readiness.isError && <p role="alert" className="text-sm text-destructive">{readiness.error.message}</p>}
    {readiness.data && !readiness.data.ready && <div role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
      <p className="font-semibold">{model === "57" ? "O CT-e ainda não está liberado" : "A NFC-e ainda não está liberada"} neste ambiente.</p>
      {readiness.data.issues.length ? <ul className="mt-1 list-disc pl-4">{readiness.data.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
        : <p className="mt-1">{model === "65" ? "Cadastre o CSC, confira o credenciamento na SEFAZ e salve o perfil fiscal." : "Confira o credenciamento na SEFAZ e salve a preparação fiscal do CT-e."}</p>}
    </div>}

    {environment === 1 && readiness.data?.ready && !readiness.data.productionIssueEnabled && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">A transmissão de {name} em produção está desligada até as pendências fiscais da empresa serem resolvidas. Rascunhos e validação continuam disponíveis.</p>}

    <AdminSearchPanel title={"Buscar " + name} fields={[client.field]} headerActions={client.active ? <AdminSearchClearButton onClick={() => { client.clear(); setPage(1); }} /> : undefined} />

    <AdminCard square>
      <AdminCardHeader><h2 className="text-xs font-semibold">{model === "65" ? "Notas de consumidor emitidas pelo CRM" : "CT-e emitidos pelo CRM"}</h2></AdminCardHeader>
      {list.isPending ? <AdminWorkspaceSkeleton searchFields={0} rows={4} columns={5} variant="table" />
        : list.isError ? <p role="alert" className="p-4 text-sm text-destructive">{list.error.message}</p>
        : !rows.length ? <p className="py-8 text-center text-sm text-muted-foreground">{client.term ? "Nenhum documento encontrado." : "Nenhum documento neste ambiente."}</p>
        : <>
          <div className="hidden overflow-x-auto md:block"><table className="w-full text-left">
            <thead><tr>{["Número", "Cliente", "Criado em", "Valor", "Status"].map(h => <th key={h} className={"whitespace-nowrap " + (h === "Valor" ? "text-right" : "")}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">{rows.map(doc => <tr key={doc.id} {...(canOpen ? { role: "button", tabIndex: 0, "aria-label": "Abrir " + name + " de " + who(doc), className: "cursor-pointer hover:bg-muted/45", onClick: () => open(doc), onKeyDown: keyOpen(doc) } : {})}>
              <td className="text-xs font-semibold">{doc.number ?? "—"}</td>
              <td className="min-w-[160px] break-words text-xs font-semibold">{who(doc)}</td>
              <td className="whitespace-nowrap text-xs text-muted-foreground">{when(doc)}</td>
              <td className="whitespace-nowrap text-right text-xs font-semibold tabular-nums">{brl(doc.totalCents)}</td>
              <td>{badge(doc)}</td>
            </tr>)}</tbody>
          </table></div>
          <div className="divide-y divide-border md:hidden">{rows.map(doc => <button key={doc.id} type="button" className="block w-full space-y-1 p-3 text-left" disabled={!canOpen} onClick={() => open(doc)}>
            <span className="flex items-center justify-between gap-2"><span className="text-sm font-bold">{doc.number ? "Nº " + doc.number : "Sem número"}</span>{badge(doc)}</span>
            <span className="block text-xs">{who(doc)}</span>
            <span className="flex justify-between text-xs text-muted-foreground"><span>{when(doc)}</span><span className="tabular-nums">{brl(doc.totalCents)}</span></span>
          </button>)}</div>
        </>}
    </AdminCard>
    {(page > 1 || list.data?.hasMore) && <div className="flex items-center justify-end gap-2">
      <AdminButton size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</AdminButton>
      <span className="text-xs text-muted-foreground">Página {page}</span>
      <AdminButton size="sm" variant="secondary" disabled={!list.data?.hasMore} onClick={() => setPage(page + 1)}>Próxima</AdminButton>
    </div>}

    {wizard && readiness.data && (model === "65"
      ? <FiscalNfceWizard organizationId={organizationId} environment={environment} readiness={readiness.data} initial={wizard.doc} onClose={changed => { setWizard(null); if (changed) refresh(); }} />
      : <FiscalCteWizard organizationId={organizationId} environment={environment} readiness={readiness.data} initial={wizard.doc} onClose={changed => { setWizard(null); if (changed) refresh(); }} />)}
    {selected && <FiscalDirectDocumentDialog key={selected.id} organizationId={organizationId} document={selected} readiness={readiness.data} onEdit={doc => { setSelected(null); setWizard({ doc }); }} onClose={() => { setSelected(null); refresh(); }} />}
    {csc && <CscDialog organizationId={organizationId} environment={environment} onClose={() => { setCsc(false); refresh(); }} />}
    {sefaz && <SefazStatusDialog organizationId={organizationId} environment={environment} onClose={() => setSefaz(false)} />}
    {preparation && <FiscalPreparationForm form={preparation.form} environment={environment} newProfile={preparation.newProfile} onClose={() => setPreparation(null)}
      onSave={async values => {
        await fiscalWorkspaceCall("direct_prepare", organizationId, { model, environment, fields: values, expectedVersion: preparation.form.version, confirm: true });
        notifyAdmin("Configuração fiscal salva."); setPreparation(null); refresh();
      }} />}
  </section>;
}
