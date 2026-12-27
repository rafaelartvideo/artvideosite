// Envio de notificações automáticas do sistema pelo WhatsApp do módulo Atendimentos.
// Usado pela fila (senha do Union Senhas) e pela validação do WhatsApp do cliente.
//
// REGRA DE OURO: nada aqui lê nem grava conversa, mensagem, protocolo, repasse ou fila. O envio fica
// somente em union_whatsapp_system_notifications, que o webhook consulta para ignorar o eco (fromMe).
import { providerIdFromClientId } from "./queue-whatsapp-notify.mjs";
import { bridgeSendText } from "./union-wuzapi-bridge.ts";

export const SYSTEM_NOTIFICATIONS_TABLE = "union_whatsapp_system_notifications";

export type ServiceChannel = { id: string; organization_id: string; phone: string };
export type DeliveryOutcome = "sent" | "pending_confirmation" | "bridge_unavailable";

export const safeDeliveryCode = (reason: unknown) => {
  const text = String(reason instanceof Error ? reason.message : reason ?? "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 80);
  return /^[a-z0-9_]{3,80}$/.test(text) ? text : "delivery_failed";
};

/** Somente o WhatsApp do módulo Atendimentos DESTA empresa, conectado e com recebimento ativo. */
// deno-lint-ignore no-explicit-any
export async function findServiceChannel(admin: any, organizationId: string): Promise<ServiceChannel | null> {
  const { data: channels, error } = await admin.from("whatsapp_channel_connections")
    .select("id,organization_id,phone")
    .eq("organization_id", organizationId).eq("provider", "wuzapi").eq("purpose", "service")
    .eq("state", "connected").eq("webhook_ready", true)
    .order("last_connected_at", { ascending: false, nullsFirst: false }).limit(1);
  if (error) throw error;
  const channel = channels?.[0];
  return channel && /^[0-9]{10,15}$/.test(String(channel.phone || "")) ? channel : null;
}

/**
 * Reserva o Id da mensagem e só então envia pela ponte existente. `bodySha256` é informado por quem chama:
 * textos com segredo (código) precisam do resumo calculado sem o segredo.
 */
export async function deliverSystemNotification(
  // deno-lint-ignore no-explicit-any
  admin: any,
  channel: ServiceChannel,
  input: {
    organizationId: string;
    source: string;
    idempotencyKey: string;
    recipientPhone: string;
    recipientJid: string;
    text: string;
    bodySha256: string;
    /** Linha de uma tentativa que falhou antes de chegar ao provedor. */
    previousId?: string | null;
  },
): Promise<DeliveryOutcome> {
  // O eco do WuzAPI chega ao webhook em milissegundos: a linha precisa existir antes do envio.
  const clientMessageId = crypto.randomUUID();
  const providerMessageId = providerIdFromClientId(clientMessageId);
  const row = {
    organization_id: input.organizationId,
    channel_id: channel.id,
    account_phone: channel.phone,
    source: input.source,
    idempotency_key: input.idempotencyKey,
    client_message_id: clientMessageId,
    provider_message_id: providerMessageId,
    recipient_phone: input.recipientPhone,
    recipient_jid: input.recipientJid,
    body_sha256: input.bodySha256,
    status: "sending",
    error_code: null,
    updated_at: new Date().toISOString(),
  };
  let claimedId: string | null = null;
  if (input.previousId) {
    const { data: reclaimed, error } = await admin.from(SYSTEM_NOTIFICATIONS_TABLE).update(row)
      .eq("id", input.previousId).eq("organization_id", input.organizationId).eq("status", "failed")
      .select("id").maybeSingle();
    if (error) throw error;
    claimedId = reclaimed?.id ?? null;
  } else {
    const { data: inserted, error } = await admin.from(SYSTEM_NOTIFICATIONS_TABLE)
      .upsert(row, { onConflict: "organization_id,source,idempotency_key", ignoreDuplicates: true })
      .select("id").maybeSingle();
    if (error) throw error;
    claimedId = inserted?.id ?? null;
  }
  if (!claimedId) return "pending_confirmation";

  const finish = async (patch: Record<string, unknown>) => {
    const { error } = await admin.from(SYSTEM_NOTIFICATIONS_TABLE).update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", claimedId).eq("organization_id", input.organizationId);
    if (error) console.error(input.source, "record_update_failed");
  };
  try {
    const confirmedId = await bridgeSendText(channel, input.recipientJid, input.text, clientMessageId);
    await finish({
      status: "sent",
      sent_at: new Date().toISOString(),
      error_code: null,
      confirmed_provider_message_id: confirmedId !== providerMessageId && /^[A-Za-z0-9_-]{4,180}$/.test(confirmedId) ? confirmedId : null,
    });
    return "sent";
  } catch (reason) {
    const code = safeDeliveryCode(reason);
    console.error(input.source, "send", code);
    // Só "ponte não configurada" prova que nada saiu; qualquer outra falha pode ter chegado ao WhatsApp.
    const nothingSent = code === "bridge_not_configured";
    await finish({ status: nothingSent ? "failed" : "unknown", error_code: code });
    return nothingSent ? "bridge_unavailable" : "pending_confirmation";
  }
}
