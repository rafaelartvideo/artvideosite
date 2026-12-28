import { attachOrderSituationDocument } from "../infrastructure/order-documents.repository";
import {
  confirmOrderInvoiceDocuments, ensureInvoiceAttachmentType, loadOrderInvoiceUsage, refreshOrderInvoiceLinks,
  registerOrderInvoiceUsage,
} from "../infrastructure/order-invoice.gateway";
import type { InvoiceDraft } from "../domain/invoice-draft";

async function downloadAsFile(url: string, name: string, type: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download ${response.status}`);
  return new File([await response.blob()], name, { type, lastModified: Date.now() });
}

/**
 * Depois que a OS foi criada: registra o uso da nota, anexa DANFE (PDF) e XML sem ação manual.
 * Nunca desfaz a OS: falhas viram avisos para o funcionário (a rotina é segura para repetir).
 */
export async function finalizeOrderInvoice(args: {
  organizationId: string; orderId: string; userId?: string; draft: InvoiceDraft;
}): Promise<{ warnings: string[] }> {
  const { organizationId, orderId, draft } = args;
  const warnings: string[] = [];
  const label = draft.model === "65" ? "NFC-e" : "NF-e";
  let typeId = "";
  const attachmentType = async () => (typeId ||= await ensureInvoiceAttachmentType(organizationId));

  if (draft.importId) {
    try {
      const usage = await registerOrderInvoiceUsage({
        organizationId, importId: draft.importId, orderId, productIndex: draft.productIndex, productSnapshot: draft.productSnapshot,
        purchaseDate: draft.purchaseDate, source: draft.source, exceptionReason: draft.exceptionReason,
      });
      let alreadyAttached = false;
      if (usage.alreadyRegistered) {
        const rows = await loadOrderInvoiceUsage(organizationId, orderId).catch(() => []);
        alreadyAttached = rows.some(row => row.usage_id === usage.usageId && Boolean(row.documents_attached_at));
      }
      if (!alreadyAttached) {
        const links = await refreshOrderInvoiceLinks(organizationId, draft.importId);
        const type = await attachmentType();
        const base = `${label} ${draft.invoiceNumber || draft.accessKey.slice(25, 34)}`;
        let attached = 0;
        let expected = 0;
        for (const item of [
          { url: links.pdfUrl, name: `DANFE ${base}.pdf`, mime: "application/pdf", kind: "PDF" },
          { url: links.xmlUrl, name: `${base}.xml`, mime: "application/xml", kind: "XML" },
        ]) {
          if (!item.url) continue;
          expected += 1;
          try {
            const file = await downloadAsFile(item.url, item.name, item.mime);
            await attachOrderSituationDocument({ organizationId, serviceOrderId: orderId, attachmentTypeId: type, file });
            attached += 1;
          } catch (error) {
            console.warn(`[ORDERS] invoice ${item.kind} attach failed:`, error);
            warnings.push(`não foi possível anexar o ${item.kind} da nota`);
          }
        }
        if (expected > 0 && attached === expected) await confirmOrderInvoiceDocuments(organizationId, usage.usageId);
      }
    } catch (error) {
      console.warn("[ORDERS] invoice usage failed:", error);
      warnings.push("não foi possível registrar o uso da nota");
    }
  }

  const localFiles = draft.localFiles ?? [];
  if (localFiles.length) {
    try {
      const type = await attachmentType();
      for (const file of localFiles) {
        try { await attachOrderSituationDocument({ organizationId, serviceOrderId: orderId, attachmentTypeId: type, file }); }
        catch (error) { console.warn("[ORDERS] invoice local file attach failed:", error); warnings.push(`não foi possível anexar ${file.name}`); }
      }
    } catch (error) {
      console.warn("[ORDERS] invoice attachment type failed:", error);
      warnings.push("não foi possível anexar os arquivos da NFC-e");
    }
  }

  return { warnings };
}
