import { buildOrderPrintDocumentHtml, getOrderPrintFooterMetadata, orderPrintSafeMargins, type PrintOrderContext } from "./order-print-document";
import { generatedFileName } from "@/shared/domain/generated-file-name";
import {
  copyComputedStyle,
  freezeContainedPrintImages,
  freezeRasterOptions,
  html2pdfMarginOrder,
  signatureSlotFromGeometry,
} from "./order-print-freeze-style.mjs";
import type { PrintTemplateEditorValue } from "./print-template";

export type FrozenSignatureSlot = {
  signer_type: "external" | "employee";
  page_index: number;
  x_mm: number;
  y_mm: number;
  width_mm: number;
  height_mm: number;
};

export type FrozenOrderPrintPdf = {
  blob: Blob;
  page_count: number;
  signature_slots: FrozenSignatureSlot[];
};

const A4 = { portrait: [210, 297] as const, landscape: [297, 210] as const };

function waitForFrameLoad(frame: HTMLIFrameElement) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("Tempo excedido ao preparar o documento para assinatura.")), 15000);
    frame.addEventListener("load", () => {
      window.clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

async function waitForAssets(doc: Document) {
  try { await doc.fonts?.ready; } catch { /* browser may not expose FontFaceSet */ }
  const images = Array.from(doc.images);
  await Promise.all(images.map(async image => {
    if (image.complete) {
      try { await image.decode?.(); } catch { /* keep browser-rendered fallback */ }
      return;
    }
    await new Promise<void>(resolve => {
      const done = () => resolve();
      image.addEventListener("load", done, { once: true });
      image.addEventListener("error", done, { once: true });
      window.setTimeout(done, 8000);
    });
  }));
}

function inlineComputedStyles(doc: Document, root: HTMLElement) {
  const view = doc.defaultView;
  if (!view) throw new Error("Não foi possível ler os estilos do documento de impressão.");
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const element of elements) {
    copyComputedStyle(view.getComputedStyle(element), element.style);
  }
}

function unlockCaptureRoot(root: HTMLElement) {
  // Computed styles include the body's current pixel height. Keeping that value
  // fixed makes html2pdf clip content after its page-break plugin adjusts layout.
  root.style.height = "auto";
  root.style.minHeight = "0";
  root.style.maxHeight = "none";
  root.style.overflow = "visible";
  root.style.overflowX = "visible";
  root.style.overflowY = "visible";
}

function signatureKinds(template: PrintTemplateEditorValue) {
  const result: Array<"external" | "employee"> = [];
  if (template.selectedFields.has("signatures.customer")) result.push("external");
  if (template.selectedFields.has("signatures.employee") || template.selectedFields.has("signatures.technician")) result.push("employee");
  return result;
}

function collectSignatureSlots(
  captureRoot: HTMLElement,
  template: PrintTemplateEditorValue,
  pageWidthMm: number,
  pageHeightMm: number,
): FrozenSignatureSlot[] {
  const rootRect = captureRoot.getBoundingClientRect();
  // Reserva a mesma área de rodapé no PDF e na geometria das assinaturas.
  const margins = [...orderPrintSafeMargins(template)];
  const [marginTop, marginRight, marginBottom, marginLeft] = margins;
  const innerWidthMm = Math.max(1, pageWidthMm - marginLeft - marginRight);
  const innerHeightMm = Math.max(1, pageHeightMm - marginTop - marginBottom);
  const pxPerMm = rootRect.width > 0 ? rootRect.width / innerWidthMm : 96 / 25.4;
  const pageHeightPx = innerHeightMm * pxPerMm;
  const kinds = signatureKinds(template);
  const lines = Array.from(captureRoot.querySelectorAll<HTMLElement>(".signature-line"));

  return lines.slice(0, kinds.length).map((line, index) => {
    const lineRect = line.getBoundingClientRect();
    const signature = line.closest<HTMLElement>(".signature");
    const signatureRect = signature?.getBoundingClientRect() || lineRect;
    const geometry = signatureSlotFromGeometry({
      lineLeftPx: lineRect.left - rootRect.left,
      lineTopPx: lineRect.top - rootRect.top,
      lineWidthPx: lineRect.width,
      signatureTopPx: signatureRect.top - rootRect.top,
      pxPerMm,
      pageHeightPx,
      marginLeftMm: marginLeft,
      marginTopMm: marginTop,
    });
    return {
      signer_type: kinds[index],
      ...geometry,
    };
  });
}

export async function freezeOrderPrintPdf(
  template: PrintTemplateEditorValue,
  context: PrintOrderContext,
): Promise<FrozenOrderPrintPdf> {
  const orientation = template.orientation === "landscape" ? "landscape" : "portrait";
  const [pageWidthMm, pageHeightMm] = A4[orientation];
  // Reserva a mesma área de rodapé no PDF e na geometria das assinaturas.
  const margins = [...orderPrintSafeMargins(template)];
  const [marginTop, marginRight, marginBottom, marginLeft] = margins;
  const innerWidthMm = Math.max(1, pageWidthMm - marginLeft - marginRight);
  const raster = freezeRasterOptions();

  // The renderer is large and touches browser globals. Load it only when an
  // export actually starts, rather than whenever the OS/Documents module opens.
  const { default: html2pdf } = await import("html2pdf.js");
  let worker: any;

  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.position = "fixed";
  frame.style.left = "-100000px";
  frame.style.top = "0";
  frame.style.width = `${innerWidthMm}mm`;
  frame.style.height = "1px";
  frame.style.border = "0";
  frame.style.opacity = "0";
  frame.style.pointerEvents = "none";
  document.body.appendChild(frame);

  try {
    const loaded = waitForFrameLoad(frame);
    const doc = frame.contentDocument;
    if (!doc) throw new Error("Não foi possível preparar o documento para assinatura.");
    doc.open();
    doc.write(buildOrderPrintDocumentHtml(template, context, false));
    doc.close();
    await loaded;
    await waitForAssets(doc);

    // Reproduce only the geometry that the existing renderer applies under @media print.
    // The renderer itself remains untouched and is still the single source of HTML/CSS.
    doc.documentElement.style.background = "#fff";
    doc.documentElement.style.height = "auto";
    doc.documentElement.style.overflow = "visible";
    doc.body.style.width = `${innerWidthMm}mm`;
    doc.body.style.maxWidth = "none";
    doc.body.style.margin = "0";
    // A rasterização pode recortar os descendentes da última linha do documento.
    // Preserve uma pequena área de segurança no fim da captura, sem alterar
    // as margens físicas da folha nem a posição dos campos de assinatura.
    doc.body.style.padding = "0 0 4px";
    for (const label of doc.body.querySelectorAll<HTMLElement>(".signature-document")) {
      label.style.lineHeight = "1.5";
      label.style.paddingBottom = "4px";
    }
    doc.body.style.background = "#fff";
    doc.body.style.setProperty("-webkit-print-color-adjust", "exact");
    doc.body.style.setProperty("print-color-adjust", "exact");
    void doc.body.offsetHeight;

    // html2pdf clones only the supplied node into the main document. Persist every
    // computed rule inline first so grid, logo sizing, typography and break rules
    // survive that clone exactly as rendered in the print iframe.
    inlineComputedStyles(doc, doc.body);
    freezeContainedPrintImages(doc);
    unlockCaptureRoot(doc.body);
    void doc.body.offsetHeight;

    worker = (html2pdf as any)()
      .set({
        margin: html2pdfMarginOrder(margins),
        filename: generatedFileName(template.name || "Documento"),
        image: { type: raster.imageType, quality: raster.imageQuality },
        html2canvas: {
          scale: raster.scale,
          useCORS: true,
          allowTaint: false,
          backgroundColor: "#ffffff",
          logging: false,
          windowWidth: Math.ceil(doc.body.scrollWidth),
          windowHeight: Math.ceil(doc.body.scrollHeight + 64),
          scrollX: 0,
          scrollY: 0,
          onclone: (clonedDocument: Document) => {
            // A captura já recebeu os estilos calculados do documento de
            // impressão inline. Remover as folhas do CRM evita que Tailwind/
            // shadcn reintroduza OKLCH no documento clonado do html2canvas.
            clonedDocument.querySelectorAll("style,link[rel='stylesheet']").forEach(node => node.remove());
            clonedDocument.documentElement.style.setProperty("color", "#172536", "important");
            clonedDocument.documentElement.style.setProperty("background", "#ffffff", "important");
            clonedDocument.body.style.setProperty("color", "#172536", "important");
            clonedDocument.body.style.setProperty("background", "#ffffff", "important");
          },
        },
        jsPDF: { unit: "mm", format: "a4", orientation, compress: true },
        pagebreak: { mode: ["css", "legacy"] },
      })
      .from(doc.body)
      .toContainer();

    // Wait for html2pdf's clone and page-break plugin. Signature coordinates must be
    // measured from this exact paginated container, not from the pre-pagination iframe.
    const container = await worker.get("container");
    if (!(container instanceof HTMLElement)) throw new Error("Não foi possível paginar o documento para assinatura.");
    unlockCaptureRoot(container);
    // O html2pdf injeta o clone no documento principal da aplicação. Como o
    // tema do CRM usa OKLCH, o wrapper podia herdar essa cor e travar o
    // html2canvas. Fixamos uma base neutra antes da captura.
    container.style.setProperty("color", "#172536", "important");
    container.style.setProperty("background-color", "#ffffff", "important");
    container.style.setProperty("border-color", "transparent", "important");
    container.style.setProperty("outline-color", "transparent", "important");
    void container.offsetHeight;
    const signatureSlots = collectSignatureSlots(container, template, pageWidthMm, pageHeightMm);

    await worker.toCanvas().toPdf();
    const pdf: any = await worker.get("pdf");
    const pageCount = Number(pdf?.internal?.getNumberOfPages?.() || 0);
    if (!Number.isInteger(pageCount) || pageCount < 1) throw new Error("Não foi possível congelar o PDF de impressão.");

    // html2pdf não rasteriza os rodapés @page do navegador. Repetir os
    // metadados em cada página física, fora da área destinada às tabelas.
    const footer = getOrderPrintFooterMetadata(template, context);
    const footerY = pageHeightMm - Math.max(5, Math.min(8, marginBottom * 0.5));
    const sideMaxWidthMm = Math.max(20, (pageWidthMm - marginLeft - marginRight - 45) / 2);
    const fit = (value: string, maxWidth: number) => {
      if (pdf.getTextWidth(value) <= maxWidth) return value;
      let result = value;
      while (result.length > 1 && pdf.getTextWidth(result + "...") > maxWidth) {
        result = result.slice(0, -1);
      }
      return result.trimEnd() + "...";
    };
    for (let page = 1; page <= pageCount; page += 1) {
      pdf.setPage(page);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(7.5);
      pdf.setTextColor(82, 97, 116);
      if (footer.printedAt) {
        pdf.text(fit(footer.printedAt, sideMaxWidthMm), marginLeft, footerY);
      }
      if (footer.pageNumber) {
        pdf.setFontSize(8);
        pdf.text(`Página ${page} de ${pageCount}`, pageWidthMm / 2, footerY, { align: "center" });
      }
      if (footer.printedBy) {
        pdf.setFontSize(7.5);
        pdf.text(fit(footer.printedBy, sideMaxWidthMm), pageWidthMm - marginRight, footerY, { align: "right" });
      }
    }

    const blob = await worker.outputPdf("blob");
    if (!(blob instanceof Blob) || blob.size < 5) throw new Error("Não foi possível congelar o PDF de impressão.");
    return { blob, page_count: pageCount, signature_slots: signatureSlots };
  } finally {
    frame.remove();
    // html2pdf normalmente remove o overlay ao concluir. Se html2canvas lançar
    // exceção (como no erro de OKLCH), versões da biblioteca podem deixar o
    // overlay invisível cobrindo a aplicação e bloqueando todos os cliques.
    // Use the worker's own nodes: a simultaneous export may have created its
    // overlay after this one started and must not be removed by this cleanup.
    worker?.prop?.overlay?.remove();
    worker?.prop?.container?.remove();
  }
}
