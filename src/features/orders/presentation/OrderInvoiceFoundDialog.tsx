import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, FileText, Info } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, AdminSegmentedControl } from "@/shared/ui/admin/AdminLayout";
import { PdfInlineViewer } from "@/shared/ui/admin/PdfInlineViewer";
import { FTextarea, FToggle } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatCurrency, formatDateOnly } from "@/shared/domain/formatters";
import { formatAccessKey } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";
import type { InvoiceLookupResult } from "../infrastructure/order-invoice.gateway";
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
  open, result, catalog, technicalFieldsForType, form,   selectedCustomer, onCancel, onConfirm,
}: {
  open: boolean;
  result: InvoiceLookupResult | null;
  catalog: InvoiceCatalog;
  technicalFieldsForType: (typeId: string | null) => CatalogTechnicalField[];
  form: any;
  selectedCustomer: any | null;
  onCancel: () => void;
  onConfirm: (selection: InvoiceSelection) => void | Promise<void>;
}) {
  const doc = result?.document ?? null;
  const [tab, setTab] = useState<"data" | "pdf">("data");
  const [productIndex, setProductIndex] = useState<number | null>(null);
  const [replace, setReplace] = useState(false);
  const [useMatchedCustomer, setUseMatchedCustomer] = useState(true);
  const [exceptionReason, setExceptionReason] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !doc) return;
    setTab("data");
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
  const activeUsages = result.previousUsages.filter(usage => !usage.cancelled);
  const reused = activeUsages.length > 0;
  const needsException = reused;
  const exceptionOk = !needsException || (result.canOverride && exceptionReason.trim().length >= 5);
  const matches = result.customerMatches;
  const buyerDigits = digits(doc.buyer.document);
  const selectedCustomerDigits = digits(String(selectedCustomer?.document || selectedCustomer?.cnpj || ""));
  const buyerDiffersFromCustomer = Boolean(selectedCustomer && !doc.buyer.document_masked && buyerDigits && selectedCustomerDigits && buyerDigits !== selectedCustomerDigits);
  const today = new Date().toISOString().slice(0, 10);
  const warrantyActive = Boolean(result.warranty.endsOn && result.warranty.endsOn >= today);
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

  return (
    <AdminDialog
      open={open}
      onClose={() => { if (!busy) onCancel(); }}
      title="Nota fiscal localizada"
      description={`${doc.model === "65" ? "NFC-e" : "NF-e"} ${doc.number || ""}${doc.series ? ` · série ${doc.series}` : ""} · ${doc.emitter.name || "emitente não informado"}`}
      className="max-w-3xl"
      bodyClassName="!min-h-0 !overflow-y-auto"
      footer={<div className="flex flex-wrap items-center justify-end gap-2">
        <AdminButton variant="secondary" onClick={onCancel} disabled={busy}>Cancelar</AdminButton>
        <AdminButton onClick={() => void confirm()} disabled={!canConfirm} loading={busy}>Utilizar nota fiscal</AdminButton>
      </div>}
    >
      <div className="space-y-4" data-invoice-found>
        <AdminSegmentedControl value={tab} onChange={setTab} options={[{ value: "data", label: "Dados da nota" }, { value: "pdf", label: "DANFE (PDF)" }]} className="w-fit grid-cols-2" />

        {tab === "pdf" ? (
          <div className="space-y-2">
            {result.filesAvailable.hidden && <p role="status" className="text-sm text-muted-foreground">Seu acesso não inclui os dados do comprador, então o DANFE não é exibido aqui. Ele será anexado à OS ao salvar.</p>}
            {!result.filesAvailable.hidden && !result.files.pdfUrl && <p role="alert" className="text-sm text-amber-700 dark:text-amber-400">O PDF desta nota não foi recuperado. O XML continua disponível e será anexado à OS.</p>}
            {result.files.pdfUrl && <>
              <PdfInlineViewer source={result.files.pdfUrl} title="DANFE da nota fiscal" className="h-[60vh] w-full" />
              <a href={result.files.pdfUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-primary"><ExternalLink size={13} /> Abrir em nova aba</a>
            </>}
          </div>
        ) : <>
          <section className="grid min-w-0 gap-3 rounded-xl border border-border bg-muted/20 p-3 sm:grid-cols-2">
            <Info2 label="Número da nota">{doc.number ? `${doc.number}${doc.series ? ` / série ${doc.series}` : ""}` : ""}</Info2>
            <Info2 label="Valor total">{formatCurrency(doc.totalValue)}</Info2>
            <Info2 label="Chave de acesso" wide>
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{formatAccessKey(doc.key)}</span>
                <AdminIconButton ariaLabel="Copiar chave de acesso" title="Copiar chave de acesso"
                  onClick={() => { void navigator.clipboard?.writeText(doc.key).then(() => notifyAdmin("Chave de acesso copiada.", "success")).catch(() => undefined); }}><Copy size={12} /></AdminIconButton>
              </span>
            </Info2>
            <Info2 label="Data de emissão">{formatDateOnly(doc.issueDate)}</Info2>
            <Info2 label="Data da compra">{result.warranty.purchaseDate ? `${formatDateOnly(result.warranty.purchaseDate)} (data de emissão da nota)` : ""}</Info2>
            <Info2 label="Emitente">{doc.emitter.name}</Info2>
            <Info2 label="CNPJ do emitente">{formatDocument(doc.emitter.document)}</Info2>
            <Info2 label="Município / UF do emitente">{[doc.emitter.city, doc.emitter.uf].filter(Boolean).join(" / ")}</Info2>
            <Info2 label="Comprador">{doc.buyer.name}</Info2>
            <Info2 label={doc.buyer.documentKind === "cnpj" ? "CNPJ do comprador" : "CPF do comprador"}>{formatDocument(doc.buyer.document, doc.buyer.document_masked)}</Info2>
            <Info2 label="Município / UF do comprador">{[doc.buyer.city, doc.buyer.uf].filter(Boolean).join(" / ")}</Info2>
          </section>

          <section className="flex flex-wrap items-center gap-2 text-xs font-semibold">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 ${result.filesAvailable.pdf ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}><FileText size={13} /> PDF {result.filesAvailable.pdf ? "recuperado" : "indisponível"}</span>
            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 ${result.filesAvailable.xml ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}><FileText size={13} /> XML {result.filesAvailable.xml ? "recuperado" : "indisponível"}</span>
            <span className="text-muted-foreground">Serão anexados automaticamente à OS ao salvar.</span>
          </section>

          <section className="space-y-2 rounded-xl border border-border p-3 text-xs" aria-label="Situação do documento e da garantia">
            <p className="flex items-start gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-600" /><span><strong>Documento recuperado:</strong> {result.fiscal.authorizedInDocument ? "autorizado na emissão" : "sem protocolo de autorização no arquivo"} ({doc.protocol.reason || "protocolo não informado"}).</span></p>
            {result.fiscal.cancellationEventInFile
              ? <p className="flex items-start gap-2 text-destructive"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span><strong>Atenção:</strong> o arquivo traz evento de cancelamento desta nota. Confira antes de aceitar a garantia.</span></p>
              : <p className="flex items-start gap-2 text-muted-foreground"><Info size={15} className="mt-0.5 shrink-0" /><span><strong>Situação fiscal atual:</strong> não verificada. O documento recuperado não comprova a ausência de cancelamento posterior à emissão.</span></p>}
            <p className="flex items-start gap-2"><Info size={15} className="mt-0.5 shrink-0 text-primary" /><span><strong>Garantia:</strong> {result.warranty.months} {result.warranty.months === 1 ? "mês" : "meses"} ({result.warranty.source === "stated" ? "informado na própria nota" : "prazo padrão da empresa"}) · termina em <strong>{formatDateOnly(result.warranty.endsOn)}</strong> — {warrantyActive ? "dentro do prazo" : "prazo encerrado"}. A elegibilidade é decisão do atendimento.</span></p>
          </section>

          {reused && <section role="alert" className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
            <p className="flex items-start gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span><strong>Esta nota já foi utilizada</strong> na OS {activeUsages.map(usage => `#${usage.osNumber}`).join(", ")}.</span></p>
            {result.canOverride
              ? <FTextarea label="Justificativa da exceção (obrigatória)" value={exceptionReason} onChange={(event: any) => setExceptionReason(event.target.value)} rows={2} />
              : <p>Somente quem tem a permissão de autorizar nota já utilizada pode seguir com esta nota.</p>}
          </section>}

          <section aria-label="Produtos da nota" className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Produtos da nota{doc.products.length > 1 ? " — selecione o equipamento desta OS" : ""}</p>
            <div className="space-y-1.5">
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
            {productIndex === null && <p className="text-xs text-muted-foreground">Escolha o produto que corresponde ao equipamento da OS.</p>}
          </section>

          {plan && suggestion && (plan.pending.length > 0 || Object.keys(plan.patch).length > 0 || plan.divergences.length > 0) && <section className="space-y-2 rounded-xl border border-border p-3 text-xs" aria-label="Preenchimento do equipamento">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Preenchimento do equipamento</p>
            <ul className="space-y-1">
              {suggestion.type && <li>Equipamento: <strong>{suggestion.type.name}</strong> {suggestion.type.id ? "(cadastrado)" : "(não cadastrado — confirme no campo)"}</li>}
              {suggestion.brand && <li>Marca: <strong>{suggestion.brand.name}</strong> {suggestion.brand.id ? "(cadastrada)" : "(não cadastrada — confirme no campo)"}</li>}
              {suggestion.model && <li>Modelo: <strong>{suggestion.model.name}</strong> {suggestion.model.id ? "(cadastrado)" : "(não cadastrado — confirme no campo)"}</li>}
              {suggestion.serial?.confident && <li>Número de série: <strong>{suggestion.serial.value}</strong> (informado na nota)</li>}
              {!suggestion.type && !suggestion.brand && !suggestion.model && <li className="text-muted-foreground">Não identifiquei equipamento, marca ou modelo com segurança. Preencha manualmente; a nota continuará vinculada.</li>}
            </ul>
            {plan.divergences.length > 0 && <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
              <p className="font-semibold">Divergências com o que já foi preenchido:</p>
              <ul className="space-y-0.5">{plan.divergences.map(item => <li key={item.field}>{item.label}: na OS <strong>{item.current}</strong> · na nota <strong>{item.suggested}</strong></li>)}</ul>
              <FToggle label="Substituir pelos dados da nota" checked={replace} onChange={setReplace} />
            </div>}
          </section>}

          <section className="space-y-2 rounded-xl border border-border p-3 text-xs" aria-label="Cliente">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Cliente</p>
            {selectedCustomer
              ? buyerDiffersFromCustomer
                ? <p className="flex items-start gap-2 text-amber-800 dark:text-amber-300"><AlertTriangle size={15} className="mt-0.5 shrink-0" /><span>O comprador da nota (<strong>{doc.buyer.name || "—"}</strong>) é diferente do cliente da OS (<strong>{selectedCustomer.full_name || selectedCustomer.trade_name}</strong>). Isso não bloqueia o atendimento; o cliente da OS foi mantido.</span></p>
                : <p className="text-muted-foreground">Cliente da OS mantido: <strong>{selectedCustomer.full_name || selectedCustomer.trade_name}</strong>.</p>
              : matches.length > 0
                ? <FToggle label={`Selecionar cliente encontrado: ${matches[0].name} (${matches[0].documentMasked})`} checked={useMatchedCustomer} onChange={setUseMatchedCustomer} />
                : <p className="text-muted-foreground">{doc.buyer.document_masked ? "Sem permissão para consultar clientes pelo documento da nota." : "O comprador da nota não está nos cadastros. Use Cadastrar cliente na seção Cliente, se desejar."}</p>}
          </section>
        </>}
      </div>
    </AdminDialog>
  );
}
