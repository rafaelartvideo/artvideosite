import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import {
  buildTicketNotificationText,
  DEFAULT_ALLOWED_HOSTS,
  MAX_BODY_BYTES,
  NOTIFY_SOURCE,
  parseNotificationRequest,
  pickVerifiedJid,
  verifyEnvelope,
} from "../_shared/queue-whatsapp-notify.mjs";
import { bridgeNumberCheck } from "../_shared/union-wuzapi-bridge.ts";
import { deliverSystemNotification, findServiceChannel, safeDeliveryCode } from "../_shared/system-notification.ts";

// Notificação automática de senha (Union Senhas -> WhatsApp do módulo Atendimentos).
//
// Autenticação: envelope HMAC-SHA256 (timestamp.nonce.corpo) com QUEUE_NOTIFY_SHARED_SECRET, o mesmo
// formato da ponte WuzAPI. Não há JWT, token nem credencial no navegador de nenhum dos sistemas.
//
// REGRA DE OURO: esta função NUNCA lê nem grava union_whatsapp_conversations, union_whatsapp_messages,
// union_whatsapp_protocols, union_whatsapp_handoffs nem filas. O envio é só uma notificação: não gera
// protocolo, não inicia nem reabre atendimento e não altera situação ou responsável. O registro fica
// em union_whatsapp_system_notifications, que o webhook consulta para ignorar o eco da mensagem.
const TABLE = "union_whatsapp_system_notifications";

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const envKey = (legacy: string, modern: string) => {
  const key = Deno.env.get(legacy);
  if (key) return key;
  try {
    const keys = JSON.parse(Deno.env.get(modern) || "{}");
    return String(keys.default || Object.values(keys)[0] || "");
  } catch { return ""; }
};

const sha256Hex = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))))
    .map((byte) => byte.toString(16).padStart(2, "0")).join("");

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = envKey("SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS");
  const secret = Deno.env.get("QUEUE_NOTIFY_SHARED_SECRET")?.trim() || "";
  if (!url || !serviceKey || secret.length < 32) return json({ ok: false, error: "not_configured" }, 503);

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json({ ok: false, error: "too_large" }, 413);

  const auth = await verifyEnvelope({
    secret,
    timestamp: request.headers.get("x-union-timestamp"),
    nonce: request.headers.get("x-union-nonce"),
    signature: request.headers.get("x-union-signature"),
    body: raw,
  });
  if (!auth.ok) return json({ ok: false, error: "unauthorized" }, 401);

  const allowedHosts = (Deno.env.get("QUEUE_NOTIFY_ALLOWED_HOSTS") || "").split(",").map((host) => host.trim()).filter(Boolean);
  const parsed = parseNotificationRequest(raw, allowedHosts.length ? allowedHosts : DEFAULT_ALLOWED_HOSTS);
  if (!parsed.ok) return json({ ok: false, error: parsed.reason }, 400);
  const input = parsed.value;

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    // 1) Isolamento multiempresa: só empresas com a integração da fila ativa.
    const { data: settings, error: settingsError } = await admin.from("queue_integration_settings")
      .select("enabled").eq("organization_id", input.organizationId).maybeSingle();
    if (settingsError) throw settingsError;
    if (!settings?.enabled) return json({ ok: true, delivered: false, reason: "integration_disabled" });

    // 2) Somente o WhatsApp do módulo Atendimentos DESTA empresa, conectado e com recebimento ativo.
    const channel = await findServiceChannel(admin, input.organizationId);
    if (!channel) return json({ ok: true, delivered: false, reason: "channel_unavailable" });

    // 3) Duplicidade: a mesma notificação nunca é enviada duas vezes.
    const { data: previous, error: previousError } = await admin.from(TABLE)
      .select("id,status,error_code")
      .eq("organization_id", input.organizationId).eq("source", NOTIFY_SOURCE).eq("idempotency_key", input.idempotencyKey)
      .maybeSingle();
    if (previousError) throw previousError;
    if (previous?.status === "sent") return json({ ok: true, delivered: true, duplicate: true });
    if (previous && previous.status !== "failed") {
      return json({ ok: true, delivered: false, reason: "pending_confirmation" });
    }

    // 4) Identidade confirmada pelo próprio WhatsApp (com e sem nono dígito). Nunca cria contato.
    let verified: ReturnType<typeof pickVerifiedJid>;
    try {
      verified = pickVerifiedJid(await bridgeNumberCheck(channel, input.requestedPhone), input.requestedPhone);
    } catch (reason) {
      console.error("queue-whatsapp-notify", "number_check", safeDeliveryCode(reason));
      return json({ ok: true, delivered: false, reason: "verification_unavailable" });
    }
    if (!verified.ok) return json({ ok: true, delivered: false, reason: verified.reason });

    // 5) Nome para a saudação: só nomes já cadastrados pela empresa no WhatsApp; senão, o enviado pelo Senhas.
    const { data: saved, error: savedError } = await admin.from("union_whatsapp_contacts")
      .select("display_name,device_name")
      .eq("organization_id", input.organizationId).eq("channel_id", channel.id)
      .eq("account_phone", channel.phone).eq("chat_jid", verified.jid).maybeSingle();
    if (savedError) throw savedError;
    const text = buildTicketNotificationText({
      name: saved?.display_name || saved?.device_name || input.customerName,
      ticketNumber: input.ticketNumber,
      trackingUrl: input.trackingUrl,
    });

    // 6) Envio pelo mecanismo compartilhado de notificações: o Id é reservado antes de falar com a ponte.
    const outcome = await deliverSystemNotification(admin, channel, {
      organizationId: input.organizationId,
      source: NOTIFY_SOURCE,
      idempotencyKey: input.idempotencyKey,
      recipientPhone: input.requestedPhone,
      recipientJid: verified.jid,
      text,
      bodySha256: await sha256Hex(text),
      previousId: previous?.id ?? null,
    });
    if (outcome === "sent") return json({ ok: true, delivered: true });
    return json({ ok: true, delivered: false, reason: outcome });
  } catch (error) {
    console.error("queue-whatsapp-notify", error instanceof Error ? error.name : "unknown");
    return json({ ok: false, error: "processing_failed" }, 500);
  }
});
