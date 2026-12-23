import { supabase } from "@/lib/supabase";
import type { NfeDocument } from "../../../../supabase/functions/_shared/nfe-xml.mjs";

export type InvoiceSource = "typed" | "pasted" | "usb_scanner" | "camera" | "phone" | "xml_upload";

export type InvoiceLookupResult = {
  status: "ok";
  importId: string;
  cached: boolean;
  document: NfeDocument & { buyer: NfeDocument["buyer"] & { document_masked?: boolean } };
  files: { pdfUrl: string; xmlUrl: string };
  /** Disponibilidade dos arquivos no servidor; `hidden` quando o usuário não pode ver os dados do comprador no navegador. */
  filesAvailable: { pdf: boolean; xml: boolean; hidden: boolean };
  fiscal: { retrieved: boolean; authorizedInDocument: boolean; cancellationEventInFile: boolean; currentSituationVerified: boolean };
  warranty: { months: number; source: "stated" | "default"; purchaseDate: string; endsOn: string };
  previousUsages: Array<{ orderId: string; osNumber: string; usedAt: string; cancelled: boolean }>;
  canOverride: boolean;
  customerMatches: Array<{ id: string; name: string; documentMasked: string }>;
};
export type InvoiceLookupPending = { status: "pending" };

export class InvoiceLookupError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.name = "InvoiceLookupError"; this.code = code; }
}

async function invoke(body: Record<string, unknown>): Promise<Record<string, any>> {
  const { data, error } = await supabase.functions.invoke("order-invoice-lookup", { body });
  if (error) {
    // Falhas HTTP trazem o corpo JSON com { code, error }.
    let payload: any = null;
    try { payload = await (error as any).context?.json?.(); } catch { /* corpo ausente */ }
    throw new InvoiceLookupError(String(payload?.code || "network"), String(payload?.error || "Não foi possível consultar a nota fiscal agora."));
  }
  if (!data?.success) throw new InvoiceLookupError(String(data?.code || "unknown"), String(data?.error || "Não foi possível consultar a nota fiscal."));
  return data;
}

function mapResult(data: Record<string, any>): InvoiceLookupResult {
  return {
    status: "ok",
    importId: String(data.import_id),
    cached: data.cached === true,
    document: data.document,
    files: { pdfUrl: String(data.files?.pdf_url || ""), xmlUrl: String(data.files?.xml_url || "") },
    filesAvailable: { pdf: data.files_available?.pdf === true, xml: data.files_available?.xml === true, hidden: data.files_available?.hidden === true },
    fiscal: {
      retrieved: data.fiscal?.retrieved === true,
      authorizedInDocument: data.fiscal?.authorized_in_document === true,
      cancellationEventInFile: data.fiscal?.cancellation_event_in_file === true,
      currentSituationVerified: data.fiscal?.current_situation_verified === true,
    },
    warranty: {
      months: Number(data.warranty?.months) || 0,
      source: data.warranty?.source === "stated" ? "stated" : "default",
      purchaseDate: String(data.warranty?.purchase_date || ""),
      endsOn: String(data.warranty?.ends_on || ""),
    },
    previousUsages: (data.previous_usages || []).map((row: any) => ({
      orderId: String(row.order_id), osNumber: String(row.os_number || ""), usedAt: String(row.used_at || ""), cancelled: row.cancelled === true,
    })),
    canOverride: data.can_override === true,
    customerMatches: (data.customer_matches || []).map((row: any) => ({ id: String(row.id), name: String(row.name || ""), documentMasked: String(row.document_masked || "") })),
  };
}

export async function lookupOrderInvoice(organizationId: string, accessKey: string, source: InvoiceSource): Promise<InvoiceLookupResult | InvoiceLookupPending> {
  const data = await invoke({ action: "lookup", organization_id: organizationId, access_key: accessKey, source });
  if (data.status === "pending") return { status: "pending" };
  return mapResult(data);
}

export async function parseOrderInvoiceXml(organizationId: string, xml: string): Promise<InvoiceLookupResult> {
  return mapResult(await invoke({ action: "parse_xml", organization_id: organizationId, xml, source: "xml_upload" }));
}

/** Informa se a credencial do provedor existe no servidor (sem valor e sem consulta paga). */
export async function getInvoiceIntegrationStatus(organizationId: string): Promise<{ configured: boolean }> {
  const data = await invoke({ action: "status", organization_id: organizationId });
  return { configured: data.configured === true };
}

export async function refreshOrderInvoiceLinks(organizationId: string, importId: string) {
  const data = await invoke({ action: "links", organization_id: organizationId, import_id: importId });
  return { pdfUrl: String(data.files?.pdf_url || ""), xmlUrl: String(data.files?.xml_url || "") };
}

export async function ensureInvoiceAttachmentType(organizationId: string): Promise<string> {
  const { data, error } = await (supabase as any).rpc("ensure_order_invoice_attachment_type_v1", { p_organization_id: organizationId });
  if (error) throw error;
  return String(data);
}

export type InvoiceUsagePayload = {
  organizationId: string; importId: string; orderId: string; productIndex: number | null;
  productSnapshot: Record<string, unknown>; purchaseDate: string; warrantyEndsOn: string; source: string; exceptionReason: string;
};

export async function registerOrderInvoiceUsage(payload: InvoiceUsagePayload): Promise<{ usageId: string; alreadyRegistered: boolean }> {
  const { data, error } = await (supabase as any).rpc("register_order_invoice_usage_v1", {
    p_organization_id: payload.organizationId,
    p_import_id: payload.importId,
    p_order_id: payload.orderId,
    p_product_index: payload.productIndex,
    p_product_snapshot: payload.productSnapshot,
    p_purchase_date: payload.purchaseDate || null,
    p_warranty_ends_on: payload.warrantyEndsOn || null,
    p_source: payload.source,
    p_exception_reason: payload.exceptionReason || null,
  });
  if (error) throw error;
  return { usageId: String(data?.usage_id), alreadyRegistered: data?.already_registered === true };
}

export async function confirmOrderInvoiceDocuments(organizationId: string, usageId: string) {
  const { error } = await (supabase as any).rpc("confirm_order_invoice_documents_v1", { p_organization_id: organizationId, p_usage_id: usageId });
  if (error) throw error;
}

export type OrderInvoiceUsageRow = {
  usage_id: string; access_key: string; model: string; invoice_number: string | null; emitter_name: string | null;
  issue_date: string | null; total_value: number | null; used_at: string; used_by_name: string | null; source: string | null;
  purchase_date: string | null; warranty_ends_on: string | null; product: Record<string, any>; exception_reason: string | null;
  documents_attached_at: string | null;
};

export async function loadOrderInvoiceUsage(organizationId: string, orderId: string): Promise<OrderInvoiceUsageRow[]> {
  const { data, error } = await (supabase as any).rpc("load_order_invoice_usage_v1", { p_organization_id: organizationId, p_order_id: orderId });
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}
