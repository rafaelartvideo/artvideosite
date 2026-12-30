import { supabase } from "@/lib/supabase";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { createBatchLoader, pendingProofs } from "../domain/whatsapp-validation.mjs";

export type WhatsAppValidationStatus = {
  enabled: boolean;
  integration_configured: boolean;
  connected: boolean;
  validated: boolean;
  validated_at: string | null;
};

export type ValidationReply = {
  ok: boolean;
  error?: string;
  challenge_id?: string;
  resend_in?: number;
  retry_after?: number;
  attempts_left?: number;
  unconfirmed?: boolean;
  applied?: boolean;
  proof?: string | null;
};

export const WHATSAPP_VALIDATION_QUERY_KEY = "customer-whatsapp-validation";

export const whatsAppValidationStatusQuery = (organizationId: string, customerRef: string | null, phone: string) => ({
  queryKey: [WHATSAPP_VALIDATION_QUERY_KEY, organizationId, customerRef || "new", phone],
  queryFn: async (): Promise<WhatsAppValidationStatus> => {
    const { data, error } = await (supabase as any).rpc("customer_whatsapp_validation_status_v1", {
      p_organization_id: organizationId,
      p_customer_ref: customerRef,
      p_phone: phone || null,
    });
    if (error) throw error;
    return data as WhatsAppValidationStatus;
  },
  staleTime: 15_000,
  retry: false as const,
});

const loadValidatedNumber = createBatchLoader(async (organizationId, items: { ref: string; phone: string }[]) => {
  const { data, error } = await (supabase as any).rpc("customer_whatsapp_validated_numbers_v1", {
    p_organization_id: organizationId,
    p_customer_refs: items.map((item) => item.ref),
    p_phones: items.map((item) => item.phone),
  });
  if (error) throw error;
  const found = new Map<string, string>((data || []).map((row: { customer_ref: string; phone: string; validated_at: string }) =>
    [row.customer_ref + ":" + row.phone, row.validated_at]));
  return items.map((item) => found.get(item.ref + ":" + item.phone) || null);
});

/** Telas que só exibem o cadastro: data da validação deste cliente e número, ou null. */
export const whatsAppValidatedNumberQuery = (organizationId: string, customerRef: string, phone: string) => ({
  queryKey: [WHATSAPP_VALIDATION_QUERY_KEY, organizationId, "mark", customerRef, phone],
  queryFn: () => loadValidatedNumber(organizationId, { ref: customerRef, phone }),
  staleTime: 30_000,
  retry: false as const,
});

async function invoke(body: Record<string, unknown>): Promise<ValidationReply> {
  const { data, error } = await supabase.functions.invoke("customer-whatsapp-validation", { body });
  if (!error) return data as ValidationReply;
  // Respostas com status de erro (sessão, permissão, expediente) trazem o código no corpo.
  const context = (error as { context?: Response }).context;
  const detail = context?.json ? await context.json().catch(() => null) : null;
  return { ok: false, error: String(detail?.error || detail?.code || "network") };
}

export const sendWhatsAppValidationCode = (input: {
  organizationId: string; contextId: string; phone: string; customerRef: string | null;
}) => invoke({
  action: "send", organization_id: input.organizationId, context_id: input.contextId,
  phone: input.phone, customer_ref: input.customerRef,
});

export const verifyWhatsAppValidationCode = (input: {
  organizationId: string; contextId: string; challengeId: string; phone: string; code: string;
}) => invoke({
  action: "verify", organization_id: input.organizationId, context_id: input.contextId,
  challenge_id: input.challengeId, phone: input.phone, code: input.code,
});

export const cancelWhatsAppValidationCode = (organizationId: string, challengeId: string) =>
  invoke({ action: "cancel", organization_id: organizationId, challenge_id: challengeId }).catch(() => ({ ok: false }));

const changeListeners = new Set<() => void>();
/** Campos abertos consultam de novo a situação depois de um salvamento. */
export function onWhatsAppValidationChanged(listener: () => void) {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}
export const notifyWhatsAppValidationChanged = () => changeListeners.forEach((listener) => listener());

/**
 * Chamada pelos repositórios logo após salvar um cliente: associa a validação feita antes de salvar.
 * Nunca interrompe o salvamento; o backend confere usuário, empresa, número e uso único.
 */
export async function applyPendingWhatsAppValidation(
  organizationId: string,
  customerRef: string | null | undefined,
  whatsapp: unknown,
): Promise<void> {
  const phone = String(whatsapp ?? "");
  const proof = pendingProofs.get(organizationId, phone);
  if (!proof || !customerRef) {
    // O número do cliente pode ter mudado: o gatilho do banco já invalidou o anterior.
    notifyWhatsAppValidationChanged();
    return;
  }
  try {
    const { data, error } = await (supabase as any).rpc("consume_customer_whatsapp_validation_v1", {
      p_organization_id: organizationId, p_customer_ref: customerRef, p_proof: proof,
    });
    if (error) throw error;
    if (data?.applied !== true) throw new Error(String(data?.reason || "not_applied"));
    pendingProofs.remove(organizationId, phone);
  } catch {
    notifyAdmin("Cliente salvo, mas a validação do WhatsApp não foi registrada. Envie um novo código pelo cadastro.", "error");
  }
  notifyWhatsAppValidationChanged();
}


export type WhatsAppJustification = { reason: string; recorded_at: string };
export async function reserveWhatsAppJustification(organizationId: string, customerRef: string | null, phone: string, scope: "customer" | "order", reason: string) {
  const { data, error } = await (supabase as any).rpc("reserve_customer_whatsapp_justification_v1", {
    p_organization_id: organizationId, p_customer_ref: customerRef, p_phone: phone, p_scope: scope, p_reason: reason,
  });
  if (error || !data) throw error || new Error("Justificativa não registrada.");
}
const loadJustification = createBatchLoader(async (organizationId, items: { ref: string; phone: string; orderId: string|null }[]) => {
  const { data, error } = await (supabase as any).rpc("customer_whatsapp_justification_marks_v1", {
    p_organization_id: organizationId, p_customer_refs: items.map(i=>i.ref), p_phones: items.map(i=>i.phone), p_order_ids: items.map(i=>i.orderId),
  });
  if (error) throw error;
  const found = new Map<string, WhatsAppJustification>((data || []).map((r: any)=>[r.customer_ref+":"+r.phone+":"+(r.order_id||""),{reason:r.reason,recorded_at:r.recorded_at}]));
  return items.map(i=>found.get(i.ref+":"+i.phone+":"+(i.orderId||""))||null);
});
export const whatsAppJustificationQuery = (organizationId:string, customerRef:string, phone:string, orderId:string|null = null) => ({
  queryKey:[WHATSAPP_VALIDATION_QUERY_KEY, organizationId, "justification", customerRef, phone, orderId],
  queryFn:()=>loadJustification(organizationId,{ref:customerRef,phone,orderId}), staleTime:30_000, retry:false as const,
});
