import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Copy, FileText } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, Section } from "@/shared/ui/admin/AdminLayout";
import { PdfPreviewDialog } from "@/shared/ui/admin/PdfPreviewDialog";
import { CrmHelp } from "@/features/customers/presentation/CrmUi";
import { FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatCurrency, formatDateOnly } from "@/shared/domain/formatters";
import { formatAccessKey } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";
import type { InvoiceLookupResult } from "../infrastructure/order-invoice.gateway";
import { evaluateInvoiceWarranty } from "../domain/invoice-warranty-period.mjs";
import { planEquipmentApplication } from "../domain/invoice-draft";
import {
  preselectProductIndex, repairRelevanceScore, suggestEquipmentFromProduct,
  type CatalogBrand, type CatalogModel, type CatalogTechnicalField, type CatalogType,
} from "../domain/invoice-equipment-match";

export type InvoiceCatalog = { types: CatalogType[]; brands: CatalogBrand[]; models: CatalogModel[] };
export type InvoiceSelection = {
  productIndex: number | null;
  replace: boolean;
  customerId: string;
  exceptionReason: string;
};

const digits = (value: string) => String(value || "").replace(/\D/g, "");
function formatDocument(value: string, masked?: boolean) {
  const clean = digits(value);
  if (masked || (clean.length !== 11 && clean.length !== 14)) return value || "—";
  return clean.length === 11
    ? clean.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")
    : clean.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
}

function Info2({ label, children, wide = false }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <div className={wide ? "sm:col-span-2" : ""}>
    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
    <p className="mt-0.5 min-w-0 break-words text-sm font-semibold text-foreground">{children || "—"}</p>
  </div>;
}

export function OrderInvoiceFoundDialog({
  organizationId, open, result, warrantyMaxAgeDays, catalog, technicalFieldsForType, form, selectedCustomer, onCancel, onConfirm,
}: {
  organizationId: string;
  open: boolean;
  result: InvoiceLookupResult | null;
  warrantyMaxAgeDays: number;
  catalog: InvoiceCatalog;
  technicalFieldsForType: (typeId: string | null) => CatalogTechnicalField[];
  form: any;
  selectedCustomer: any | null;
  onCancel: () => void;
  onConfirm: (selection: InvoiceSelection) => void | Promise<void>;
}) {
  const doc = result?.document ?? null;
  const [pdfOpen, setPdfOpen] = useState(false);
  const [productIndex, setProductIndex] = useState<number | null>(null);
  const [replace, setReplace] = useState(false);
  const [useMatchedCustomer, setUseMatchedCustomer] = useState(true);
  const [exceptionReason, setExceptionReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !doc) return;
    setPdfOpen(false);
    setReplace(false);
    setUseMatchedCustomer(true);
    setExceptionReason("");
    setBusy(false);
    setProductIndex(preselectProductIndex(doc.products, catalog));
  }, [open, result?.importId]); // eslint-disable-line react-hooks/exhaustive-deps

  const ranked = useMemo(() => {
    if (!doc) return [];
    return doc.products
      .map(product => ({ product, score: repairRelevanceScore({ ...product }, catalog) }))
      .sort((a, b) => b.score - a.score || a.product.index - b.product.index);
  }, [doc, catalog]);

  const selectedProduct = doc && productIndex !== null ? doc.products[productIndex] : null;
  const suggestion = useMemo(() => {
    if (!selectedProduct) return null;
    const first = suggestEquipmentFromProduct(selectedProduct, catalog, []);
    return first.type?.id ? suggestEquipmentFromProduct(selectedProduct, catalog, technicalFieldsForType(first.type.id)) : first;
  }, [selectedProduct, catalog, technicalFieldsForType]);
  const plan = useMemo(() => suggestion ? planEquipmentApplication(form, suggestion, catalog, { replace }) : null, [suggestion, form, catalog, replace]);

  if (!result || !doc) return null;
  const warranty = evaluateInvoiceWarranty(doc.issueDate, warrantyMaxAgeDays);
  const activeUsages = result.previousUsages.filter(usage => !usage.cancelled);
  const reused = activeUsages.length > 0;
  const needsException = reused;
  const exceptionOk = !needsException || (result.canOverride && exceptionReason.trim().length >= 5);
  const matches = result.customerMatches;
  const buyerDigits = digits(doc.buyer.document);
  const selectedCustomerDigits = digits(String(selectedCustomer?.document || selectedCustomer?.cnpj || ""));
  const buyerDiffersFromCustomer = Boolean(selectedCustomer && !doc.buyer.document_masked && buyerDigits && selectedCustomerDigits && buyerDigits !== selectedCustomerDigits);
  const canConfirm = productIndex !== null && exceptionOk && !busy;

  const confirm = async () => {
    if (!canConfirm) return;
    setBusy(true);
    try {
      await onConfirm({
        productIndex,
        replace,
        customerId: !selectedCustomer && matches.length && useMatchedCustomer ? matches[0].id : "",
        exceptionReason: needsException ? exceptionReason.trim() : "",
      });
    } catch (failure) {
      notifyAdmin(failure instanceof Error ? failure.message : "Não foi possível utilizar a nota fiscal agora.", "error");
    } finally {
      setBusy(false);
    }
  };

  const pdfUrl = !result.filesAvailable.hidden ? result.files.pdfUrl : "";
  const documentTag = (retrieved: boolean, label: string) => retrieved
    ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"><FileText size={11} aria-hidden="true" /> {label} recuperado</span>
    : null;
  const retrievedDocuments = result.filesAvailable.pdf || result.filesAvailable.xml;

  return (
    <>
    <AdminDialog
      open={open}
      onClose={() => { if (!busy) onCancel(); }}
      title="Nota fiscal localizada"
      description={<span className="block min-w-0">
        <span className="block break-words">{`${doc.model === "65" ? "NFC-e" : "NF-e"} ${doc.number || ""}${doc.series ? ` · série ${doc.series}` : ""} · ${doc.emitter.name || "emitente não informado"}`}</span>
        {retrievedDocuments && <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {documentTag(result.filesAvailable.pdf, "PDF")}
          {documentTag(result.filesAvailable.xml, "XML")}
          <CrmHelp label="Documentos recuperados">Os documentos recuperados serão anexados automaticamente à OS ao salvar.</CrmHelp>
        </span>}
      </span>}
      headerActions={pdfUrl ? <AdminButton variant="secondary" size="sm" onClick={() => setPdfOpen(true)}><FileText size={15} aria-hidden="true" /> Visualizar DANFE</AdminButton> : undefined}
      minimizable={false}
      className="max-w-3xl"
      bodyClassName="!min-h-0 !overflow-y-auto"
      footer={<div className="flex flex-wrap items-center justify-end gap-2">
        <AdminButton variant="secondary" onClick={onCancel} disabled={busy}>Cancelar</AdminButton>
        <AdminButton onClick={() => void confirm()} disabled={!canConfirm} loading={busy}>Utilizar nota fiscal</AdminButton>
      </div>}
    >
      <div className="space-y-4" data-invoice-found>
        <div role={warranty.status === "expired" ? "alert" : "status"} data-invoice-warranty-status={warranty.status} className={`rounded-lg border px-3 py-2 text-sm ${warranty.status === "expired" ? "border-destructive/40 bg-destructive/5 text-destructive" : warranty.status === "within" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-border bg-muted/40 text-muted-foreground"}`}>
          <p className="font-semibold">{warranty.label}</p>
          <p className="mt-0.5 text-xs">{warranty.detail}</p>
        </div>
        <Section title="Dados da nota fiscal">
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <Info2 label="Número da nota">{doc.number ? `${doc.number}${doc.series ? ` / série ${doc.series}` : ""}` : ""}</Info2>
            <Info2 label="Valor total">{formatCurrency(doc.totalValue)}</Info2>
            <Info2 label="Chave de acesso" wide>
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{formatAccessKey(doc.key)}</span>
                <AdminIconButton ariaLabel="Copiar chave de acesso" title="Copiar chave de acesso"
                  onClick={() => { void navigator.clipboard?.writeText(doc.key).then(() => notifyAdmin("Chave de acesso copiada.", "success")).catch(() => undefined); }}><Copy size={12} /></AdminIconButton>
              </span>
            </Info2>
            <Info2 label="Data da compra (emissão da nota)">{formatDateOnly(result.warranty.purchaseDate || doc.issueDate)}</Info2>
            <Info2 label="Emitente">{doc.emitter.name}</Info2>
            <Info2 label="CNPJ do emitente">{formatDocument(doc.emitter.document)}</Info2>
            <Info2 label="Município / UF do emitente">{[doc.emitter.city, doc.emitter.uf].filter(Boolean).join(" / ")}</Info2>
            <Info2 label="Comprador">{doc.buyer.name}</Info2>
            <Info2 label={doc.buyer.documentKind === "cnpj" ? "CNPJ do comprador" : "CPF do comprador"}>{formatDocument(doc.buyer.document, doc.buyer.document_masked)}</Info2>
            <Info2 label="Município / UF do comprador">{[doc.buyer.city, doc.buyer.uf].filter(Boolean).join(" / ")}</Info2>
          </div>
          {result.filesAvailable.hidden && <p role="status" className="mt-3 text-xs text-muted-foreground">Seu acesso não inclui os dados do comprador, então o DANFE não é exibido aqui. Ele será anexado à OS ao salvar.</p>}
        </Section>

        {result.fiscal.cancellationEventInFile && <p role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span><strong>Atenção:</strong> o arquivo traz evento de cancelamento desta nota. Confira antes de utilizá-la.</span></p>}

        {reused && <section role="alert" className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          <p className="flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span><strong>Esta nota já foi utilizada</strong> na OS {activeUsages.map(usage => `#${usage.osNumber}`).join(", ")}.</span></p>
          {result.canOverride
            ? <FTextarea label="Justificativa da exceção (obrigatória)" value={exceptionReason} onChange={(event: any) => setExceptionReason(event.target.value)} rows={2} />
            : <p>Somente quem tem a permissão de autorizar nota já utilizada pode seguir com esta nota.</p>}
        </section>}

        <Section title={`Produtos da nota${doc.products.length > 1 ? " — selecione o equipamento desta OS" : ""}`}>
          <div className="space-y-1.5" role="radiogroup" aria-label="Produtos da nota">
            {ranked.map(({ product, score }) => {
              const checked = productIndex === product.index;
              return <label key={product.index} className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-sm transition-colors ${checked ? "border-primary bg-primary-soft" : "border-border hover:bg-muted/40"}`}>
                <input type="radio" name="invoice-product" className="mt-1" checked={checked} onChange={() => setProductIndex(product.index)} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{product.description}</span>
                  <span className="block text-xs text-muted-foreground">Cód. {product.code || "—"} · {product.quantity} {product.unit} · {formatCurrency(product.unitValue)}{product.ean ? ` · EAN ${product.ean}` : ""}</span>
                </span>
                {score >= 100 && <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">Provável equipamento</span>}
              </label>;
            })}
          </div>
          {productIndex === null && <p className="mt-2 text-xs text-muted-foreground">Escolha o produto que corresponde ao equipamento da OS.</p>}
        </Section>

        {plan && suggestion && (plan.pending.length > 0 || Object.keys(plan.patch).length > 0 || plan.divergences.length > 0) && <Section title="Preenchimento do equipamento">
          <ul className="space-y-1 text-xs">
            {suggestion.type && <li>Equipamento: <strong>{suggestion.type.name}</strong> {suggestion.type.id ? "(cadastrado)" : "(não cadastrado — confirme no campo)"}</li>}
            {suggestion.brand && <li>Marca: <strong>{suggestion.brand.name}</strong> {suggestion.brand.id ? "(cadastrada)" : "(não cadastrada — confirme no campo)"}</li>}
            {suggestion.model && <li>Modelo: <strong>{suggestion.model.name}</strong> {suggestion.model.id ? "(cadastrado)" : "(não cadastrado — confirme no campo)"}</li>}
            {suggestion.serial?.confident && <li>Número de série: <strong>{suggestion.serial.value}</strong> (informado na nota)</li>}
            {!suggestion.type && !suggestion.brand && !suggestion.model && <li className="text-muted-foreground">Não identifiquei equipamento, marca ou modelo com segurança. Preencha manualmente; a nota continuará vinculada.</li>}
          </ul>
          {plan.divergences.length > 0 && <div className="mt-3 space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">
            <p className="font-semibold">Divergências com o que já foi preenchido:</p>
            <ul className="space-y-0.5">{plan.divergences.map(item => <li key={item.field}>{item.label}: na OS <strong>{item.current}</strong> · na nota <strong>{item.suggested}</strong></li>)}</ul>
            <FToggle label="Substituir pelos dados da nota" checked={replace} onChange={setReplace} />
          </div>}
        </Section>}

        <Section title="Cliente">
          <div className="text-xs">
            {selectedCustomer
              ? buyerDiffersFromCustomer
                ? <p className="flex items-start gap-2 text-amber-800 dark:text-amber-300"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span>O comprador da nota (<strong>{doc.buyer.name || "—"}</strong>) é diferente do cliente da OS (<strong>{selectedCustomer.full_name || selectedCustomer.trade_name}</strong>). Isso não bloqueia o atendimento; o cliente da OS foi mantido.</span></p>
                : <p className="text-muted-foreground">Cliente da OS mantido: <strong>{selectedCustomer.full_name || selectedCustomer.trade_name}</strong>.</p>
              : matches.length > 0
                ? <FToggle label={`Selecionar cliente encontrado: ${matches[0].name} (${matches[0].documentMasked})`} checked={useMatchedCustomer} onChange={setUseMatchedCustomer} />
                : <p className="text-muted-foreground">{doc.buyer.document_masked ? "Sem permissão para consultar clientes pelo documento da nota." : "O comprador da nota não está nos cadastros. Use Cadastrar cliente na seção Cliente, se desejar."}</p>}
          </div>
        </Section>
      </div>
    </AdminDialog>
    <PdfPreviewDialog organizationId={organizationId} open={pdfOpen && Boolean(pdfUrl)} source={pdfUrl || null} title="DANFE da nota fiscal" fileName={`danfe-${doc.number || doc.key}.pdf`} onClose={() => setPdfOpen(false)} />
    </>
  );
}
