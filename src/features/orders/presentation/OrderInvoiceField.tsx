import { useCallback, useEffect, useRef, useState } from "react";
import { FileCheck2, Loader2, Camera, Search, X, Eye } from "lucide-react";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { PdfPreviewDialog } from "@/shared/ui/admin/PdfPreviewDialog";
import pdfWorkerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import { FInput } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { formatDateOnly } from "@/shared/domain/formatters";
import { FiscalCodeScanner } from "@/features/device-capture/presentation/FiscalCodeScanner";
import { fiscalScanErrorMessage, parseFiscalScan } from "../../../../supabase/functions/_shared/nfe-access-key.mjs";
import {
  InvoiceLookupError, lookupOrderInvoice, parseOrderInvoiceXml,
  type InvoiceLookupResult, type InvoiceSource,
} from "../infrastructure/order-invoice.gateway";
import { evaluateInvoiceWarranty } from "../domain/invoice-warranty-period.mjs";
import { planEquipmentApplication, type InvoiceDraft } from "../domain/invoice-draft";
import { suggestEquipmentFromProduct, type CatalogTechnicalField } from "../domain/invoice-equipment-match";
import { DeviceCaptureBridge } from "./DeviceCaptureBridge";
import { OrderInvoiceFoundDialog, type InvoiceCatalog, type InvoiceSelection } from "./OrderInvoiceFoundDialog";
import { OrderNfceDialog, type NfceScan } from "./OrderNfceDialog";

function InvoicePdfThumbnail({ source }: { source: string | File }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let loadingTask: any;
    let renderTask: any;
    setReady(false);
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const input = typeof source === "string" ? { url: source } : { data: new Uint8Array(await source.arrayBuffer()) };
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
        loadingTask = pdfjs.getDocument({ ...input, isEvalSupported: false, useSystemFonts: true });
        const doc = await loadingTask.promise;
        const page = await doc.getPage(1);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 96 / base.height });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const canvasContext = canvas.getContext("2d", { alpha: false });
        if (!canvasContext) return;
        renderTask = page.render({ canvas, canvasContext, viewport });
        await renderTask.promise;
        if (!cancelled) setReady(true);
      } catch { if (!cancelled) setReady(false); }
    })();
    return () => {
      cancelled = true;
      try { renderTask?.cancel(); } catch {}
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [source]);
  return <><canvas ref={canvasRef} className={ready ? "h-full w-full object-contain bg-white" : "hidden"} aria-hidden="true" />{!ready && <FileCheck2 size={18} aria-hidden="true" />}</>;
}

const PENDING_ATTEMPTS = 5;
const PENDING_DELAY_MS = 2500;
const FAST_TYPING_MS = 1500;
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

/**
 * Campo "Chave de acesso" da abertura da OS em garantia: digitação, colagem, leitor USB, celular (QR + código de barras)
 * e, quando a OS é aberta no próprio celular, só o botão "Escanear". NF-e consulta o Meu DANFE pelo backend;
 * NFC-e abre o portal oficial da UF. Nenhuma chave de API passa por aqui.
 */
export function OrderInvoiceField({
  organizationId, requirement, warrantyMaxAgeDays, draft, onDraftChange, form, catalog, technicalFieldsForType,
  onApplyEquipment, selectedCustomer, onUseCustomer, disabled = false,
}: {
  organizationId: string;
  requirement: "optional" | "required";
  warrantyMaxAgeDays: number;
  draft: InvoiceDraft | null;
  onDraftChange: (draft: InvoiceDraft | null) => void;
  form: any;
  catalog: InvoiceCatalog;
  technicalFieldsForType: (typeId: string | null) => CatalogTechnicalField[];
  onApplyEquipment: (patch: Record<string, unknown>, technicalValues: Record<string, string>) => void;
  selectedCustomer: any | null;
  onUseCustomer: (customerId: string) => void | Promise<void>;
  disabled?: boolean;
}) {
  const [pdfOpen, setPdfOpen] = useState(false);
  const pdfSource = draft?.files.pdfUrl || draft?.localFiles?.find(file => file.type === "application/pdf" || /\.pdf$/i.test(file.name)) || null;
  useEffect(() => { setPdfOpen(false); }, [pdfSource]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [found, setFound] = useState<{ result: InvoiceLookupResult; source: InvoiceSource } | null>(null);
  const [nfce, setNfce] = useState<{ scan: NfceScan; source: InvoiceSource } | null>(null);
  const [nfceFiles, setNfceFiles] = useState<File[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const inFlightRef = useRef("");
  const cacheRef = useRef(new Map<string, InvoiceLookupResult>());
  const firstInputAtRef = useRef(0);
  const pastedRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);

  const openResult = useCallback((result: InvoiceLookupResult, source: InvoiceSource) => {
    cacheRef.current.set(result.document.key, result);
    setFound({ result, source });
  }, []);

  const submit = useCallback(async (raw: string, source: InvoiceSource): Promise<{ ok: boolean; message?: string }> => {
    const scan = parseFiscalScan(raw);
    if (!scan.ok) {
      const message = fiscalScanErrorMessage(scan.reason);
      setError(message);
      return { ok: false, message };
    }
    setError("");
    if (inFlightRef.current === scan.key) return { ok: true };
    const effectiveSource: InvoiceSource = source === "pasted" && scan.source === "url" ? "camera" : source;
    if (scan.model === "65") {
      setNfce({ scan, source: effectiveSource });
      setValue(scan.key);
      return { ok: true };
    }
    const cached = cacheRef.current.get(scan.key);
    if (cached) { openResult(cached, effectiveSource); setValue(scan.key); return { ok: true }; }
    inFlightRef.current = scan.key;
    setValue(scan.key);
    setBusy(true);
    try {
      for (let attempt = 0; attempt < PENDING_ATTEMPTS; attempt += 1) {
        const outcome = await lookupOrderInvoice(organizationId, scan.key, effectiveSource);
        if (!mountedRef.current) return { ok: true };
        if (outcome.status === "ok") { openResult(outcome, effectiveSource); return { ok: true }; }
        await wait(PENDING_DELAY_MS);
      }
      const message = "A nota ainda está sendo localizada. Tente novamente em instantes.";
      setError(message);
      return { ok: true, message };
    } catch (failure) {
      const message = failure instanceof InvoiceLookupError ? failure.message : "Não foi possível consultar a nota fiscal agora.";
      if (mountedRef.current) setError(message);
      return { ok: true, message };
    } finally {
      inFlightRef.current = "";
      if (mountedRef.current) setBusy(false);
    }
  }, [organizationId, openResult]);

  const sourceForTyped = (): InvoiceSource => {
    if (pastedRef.current) return "pasted";
    const elapsed = firstInputAtRef.current ? Date.now() - firstInputAtRef.current : Infinity;
    return elapsed < FAST_TYPING_MS ? "usb_scanner" : "typed";
  };

  const onInputChange = (next: string) => {
    if (!value && next) firstInputAtRef.current = Date.now();
    if (!next) { firstInputAtRef.current = 0; pastedRef.current = false; setError(""); }
    setValue(next);
    const scan = parseFiscalScan(next);
    if (scan.ok) { void submit(next, sourceForTyped()); return; }
    // Mostra o motivo só quando já há uma chave completa que não confere (evita erro enquanto digita).
    const compactLength = next.replace(/[^0-9A-Za-z]/g, "").length;
    if (compactLength >= 44 && scan.reason !== "empty") setError(fiscalScanErrorMessage(scan.reason));
    else setError("");
  };

  const buildDraft = (result: InvoiceLookupResult, source: InvoiceSource, selection: InvoiceSelection, extraFiles: File[]): InvoiceDraft => {
    const product = selection.productIndex !== null ? result.document.products[selection.productIndex] : null;
    return {
      importId: result.importId,
      accessKey: result.document.key,
      model: result.document.model === "65" ? "65" : "55",
      source,
      invoiceNumber: result.document.number,
      emitterName: result.document.emitter.name,
      issueDate: result.document.issueDate,
      totalValue: result.document.totalValue,
      productIndex: selection.productIndex,
      productSnapshot: product ? { ...product } : {},
      purchaseDate: result.warranty.purchaseDate,
      exceptionReason: selection.exceptionReason,
      buyerDocumentMasked: result.customerMatches[0]?.documentMasked || "",
      files: result.files,
      localFiles: extraFiles.length ? extraFiles : undefined,
    };
  };

  const confirmFound = async (selection: InvoiceSelection) => {
    if (!found) return;
    const { result, source } = found;
    const product = selection.productIndex !== null ? result.document.products[selection.productIndex] : null;
    if (product) {
      const first = suggestEquipmentFromProduct(product, catalog, []);
      const suggestion = first.type?.id ? suggestEquipmentFromProduct(product, catalog, technicalFieldsForType(first.type.id)) : first;
      const plan = planEquipmentApplication(form, suggestion, catalog, { replace: selection.replace });
      if (Object.keys(plan.patch).length || Object.keys(plan.technicalValues).length) onApplyEquipment(plan.patch, plan.technicalValues);
    }
    if (selection.customerId && !selectedCustomer) await onUseCustomer(selection.customerId);
    onDraftChange(buildDraft(result, source, selection, nfceFiles));
    setFound(null);
    setNfce(null);
    setNfceFiles([]);
    notifyAdmin("Nota fiscal vinculada. Os documentos serão anexados à OS ao salvar.", "success");
  };

  const continueNfceWithKey = () => {
    if (!nfce) return;
    const { scan, source } = nfce;
    onDraftChange({
      importId: "", accessKey: scan.key, model: "65", source, invoiceNumber: scan.number, emitterName: "",
      issueDate: "", totalValue: 0, productIndex: null, productSnapshot: {}, purchaseDate: "",
      exceptionReason: "", buyerDocumentMasked: "", files: { pdfUrl: "", xmlUrl: "" },
      localFiles: nfceFiles.length ? nfceFiles : undefined,
    });
    setNfce(null);
    setNfceFiles([]);
    notifyAdmin("NFC-e vinculada pela chave de acesso. Confira a nota na SEFAZ.", "success");
  };

  const handleXml = async (xml: string) => {
    try {
      const result = await parseOrderInvoiceXml(organizationId, xml);
      setNfce(null);
      openResult(result, "xml_upload");
    } catch (failure) {
      notifyAdmin(failure instanceof InvoiceLookupError ? failure.message : "Não foi possível ler o XML da nota.", "error");
    }
  };

  const clear = () => {
    onDraftChange(null);
    setValue("");
    setError("");
    firstInputAtRef.current = 0;
    pastedRef.current = false;
  };

  const required = requirement === "required";
  const label = "Chave de acesso";

  if (draft) {
    const warranty = evaluateInvoiceWarranty(draft.issueDate, warrantyMaxAgeDays);
    return (
      <div className="min-w-0" data-invoice-field="linked">
        <p className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
        <div className={`flex h-10 min-w-0 items-center gap-2 rounded-lg border px-3 ${warranty.status === "expired" ? "border-destructive/40 bg-destructive/5" : warranty.status === "within" ? "border-emerald-500/40 bg-emerald-500/10" : "border-border bg-muted/30"}`}>
          {pdfSource ? <button type="button" title="Visualizar DANFE" aria-label="Visualizar DANFE" onClick={() => setPdfOpen(true)} className="flex h-8 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-card text-emerald-600 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary"><InvoicePdfThumbnail source={pdfSource} /></button> : <FileCheck2 size={18} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />}
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate text-xs font-semibold leading-4" title={[draft.model === "65" ? "NFC-e" : "NF-e", draft.invoiceNumber, draft.emitterName].filter(Boolean).join(" ")}>
              {draft.model === "65" ? "NFC-e" : "NF-e"}{draft.invoiceNumber ? ` ${draft.invoiceNumber}` : ""}{draft.emitterName ? ` · ${draft.emitterName}` : ""}
            </p>
            <p data-invoice-warranty-status={warranty.status} title={`${warranty.detail} ${draft.model === "65" ? "Situação fiscal da NFC-e a confirmar na SEFAZ. " : ""}${draft.importId || draft.localFiles?.length ? "Os documentos disponíveis serão anexados ao salvar." : "Chave registrada no histórico da OS."}`} className={`truncate text-[11px] font-semibold leading-3 ${warranty.status === "expired" ? "text-destructive" : warranty.status === "within" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}>
              {warranty.label}
            </p>
          </div>
          {pdfSource && <AdminButton variant="secondary" size="sm" className="!h-8 shrink-0 !px-2" title="Visualizar DANFE" aria-label="Visualizar DANFE" onClick={() => setPdfOpen(true)}><Eye size={14} /><span className="hidden xl:inline">Visualizar</span></AdminButton>}
          <AdminButton variant="secondary" size="sm" className="!h-8 shrink-0" disabled={disabled} onClick={clear}><X size={14} /> Trocar nota</AdminButton>
        </div>
        {pdfSource && <PdfPreviewDialog organizationId={organizationId} open={pdfOpen} source={pdfSource} title="DANFE da nota fiscal" fileName={`danfe-${draft.invoiceNumber || draft.accessKey}.pdf`} onClose={() => setPdfOpen(false)} />}
      </div>
    );
  }

  return (
    <div className="min-w-0" data-invoice-field="input">
      <div className="flex min-w-0 flex-wrap items-end gap-2">
        <div className="flex min-w-[14rem] flex-1 items-end">
          <div className="min-w-0 flex-1">
          <FInput
            label={label}
            required={required}
            value={value}
            disabled={disabled}
            autoComplete="off"
            inputMode="text"
            spellCheck={false}
            placeholder="Digite, cole ou leia a chave de 44 dígitos"
            id="order-invoice-key"
            className="rounded-r-none border-r-0"
            aria-describedby="order-invoice-help"
            aria-invalid={Boolean(error) || undefined}
            onChange={(event: any) => onInputChange(String(event.target.value))}
            onPaste={() => { pastedRef.current = true; window.setTimeout(() => { pastedRef.current = false; }, 400); }}
            onKeyDown={(event: any) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              void submit(value, sourceForTyped());
            }}
          />
          </div>
          <button
            type="button"
            aria-label="Consultar nota fiscal"
            title="Consultar nota fiscal"
            disabled={disabled || busy || !value.trim()}
            onClick={() => void submit(value, sourceForTyped())}
            className="flex h-10 w-11 shrink-0 items-center justify-center rounded-r-lg border border-primary bg-primary text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          </button>
        </div>
        {/* Celular (OS aberta no próprio aparelho): só "Escanear". Desktop: "Usar celular" (o botão compartilhado já some no celular). */}
        <AdminButton variant="secondary" disabled={disabled || busy} onClick={() => setScannerOpen(true)} className="h-10 shrink-0 md:hidden"><Camera size={16} /> Tirar foto</AdminButton>
        <DeviceCaptureBridge
          context="invoice"
          disabled={disabled || busy}
          onSerial={scanned => { void submit(scanned, "phone"); }}
          onPhoto={() => { throw new Error("Esta conexão serve apenas para ler a nota fiscal."); }}
        />
      </div>
      {error && <p role="alert" className="mt-1 break-words text-[10px] font-semibold leading-relaxed text-red-600 dark:text-red-400">{error}</p>}
      {busy && <p role="status" className="mt-2 flex items-center gap-2 text-xs font-semibold text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Consultando a nota fiscal e validando o prazo de garantia...</p>}
      {!busy && !error && <p id="order-invoice-help" className="mt-1 text-[11px] text-muted-foreground">{required ? "Obrigatória neste atendimento. " : "Opcional. "}Aceita chave de 44 dígitos, QR Code da NFC-e e leitor de código de barras.</p>}

      <AdminDialog open={scannerOpen} onClose={() => setScannerOpen(false)} title="Ler nota fiscal" description="Tire uma foto do QR Code, do código de barras ou da chave de acesso da nota." className="max-w-md">
        {scannerOpen && <FiscalCodeScanner
          onClose={() => setScannerOpen(false)}
          onRead={async text => {
            const scan = parseFiscalScan(text);
            if (!scan.ok) return { accepted: false, message: fiscalScanErrorMessage(scan.reason) };
            setScannerOpen(false);
            void submit(text, "camera");
            return { accepted: true };
          }}
        />}
      </AdminDialog>

      <OrderNfceDialog
        open={Boolean(nfce) && !found}
        scan={nfce?.scan ?? null}
        files={nfceFiles}
        onClose={() => { setNfce(null); setNfceFiles([]); }}
        onXmlText={handleXml}
        onAddFiles={files => setNfceFiles(current => {
          const next = [...current, ...files];
          if (next.length > 5) notifyAdmin("Máximo de 5 anexos. Os demais foram ignorados.", "error");
          return next.slice(0, 5);
        })}
        onRemoveFile={index => setNfceFiles(current => current.filter((_, position) => position !== index))}
        onContinue={continueNfceWithKey}
      />

      <OrderInvoiceFoundDialog
        organizationId={organizationId}
        open={Boolean(found)}
        result={found?.result ?? null}
        warrantyMaxAgeDays={warrantyMaxAgeDays}
        catalog={catalog}
        technicalFieldsForType={technicalFieldsForType}
        form={form}
        selectedCustomer={selectedCustomer}
        onCancel={() => setFound(null)}
        onConfirm={confirmFound}
      />
    </div>
  );
}
