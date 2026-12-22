import { createClient } from "npm:@supabase/supabase-js@2.112.3";
import {
  buildTicketNotificationText,
  DEFAULT_ALLOWED_HOSTS,
  MAX_BODY_BYTES,
  NOTIFY_SOURCE,
  parseNotificationRequest,
  pickVerifiedJid,
  providerIdFromClientId,
  verifyEnvelope,
} from "../_shared/queue-whatsapp-notify.mjs";
import { bridgeNumberCheck, bridgeSendText } from "../_shared/union-wuzapi-bridge.ts";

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

const safeCode = (reason: unknown) => {
  const text = String(reason instanceof Error ? reason.message : reason ?? "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 80);
  return /^[a-z0-9_]{3,80}$/.test(text) ? text : "delivery_failed";
};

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
    const { data: channels, error: channelError } = await admin.from("whatsapp_channel_connections")
      .select("id,organization_id,phone")
      .eq("organization_id", input.organizationId).eq("provider", "wuzapi").eq("purpose", "service")
      .eq("state", "connected").eq("webhook_ready", true)
      .order("last_connected_at", { ascending: false, nullsFirst: false }).limit(1);
    if (channelError) throw channelError;
    const channel = channels?.[0];
    if (!channel || !/^[0-9]{10,15}$/.test(String(channel.phone || ""))) {
      return json({ ok: true, delivered: false, reason: "channel_unavailable" });
    }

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
      console.error("queue-whatsapp-notify", "number_check", safeCode(reason));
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

    // 6) Reserva o Id da mensagem ANTES de enviar: o eco do WuzAPI chega ao webhook em milissegundos
    //    e precisa ser reconhecido como notificação, não como mensagem do aparelho.
    const clientMessageId = crypto.randomUUID();
    const providerMessageId = providerIdFromClientId(clientMessageId);
    const row = {
      organization_id: input.organizationId,
      channel_id: channel.id,
      account_phone: channel.phone,
      source: NOTIFY_SOURCE,
      idempotency_key: input.idempotencyKey,
      client_message_id: clientMessageId,
      provider_message_id: providerMessageId,
      recipient_phone: input.requestedPhone,
      recipient_jid: verified.jid,
      body_sha256: await sha256Hex(text),
      status: "sending",
      error_code: null,
      updated_at: new Date().toISOString(),
    };
    let claimedId: string | null = null;
    if (previous) {
      // Tentativa anterior falhou antes de chegar ao provedor: reaproveita a mesma linha.
      const { data: reclaimed, error: reclaimError } = await admin.from(TABLE).update(row)
        .eq("id", previous.id).eq("organization_id", input.organizationId).eq("status", "failed")
        .select("id").maybeSingle();
      if (reclaimError) throw reclaimError;
      claimedId = reclaimed?.id ?? null;
    } else {
      const { data: inserted, error: insertError } = await admin.from(TABLE)
        .upsert(row, { onConflict: "organization_id,source,idempotency_key", ignoreDuplicates: true })
        .select("id").maybeSingle();
      if (insertError) throw insertError;
      claimedId = inserted?.id ?? null;
    }
    if (!claimedId) return json({ ok: true, delivered: false, reason: "pending_confirmation" });

    // 7) Envio pela ponte existente, com o mesmo motor das mensagens dos operadores.
    const finish = async (patch: Record<string, unknown>) => {
      const { error } = await admin.from(TABLE).update({ ...patch, updated_at: new Date().toISOString() })
        .eq("id", claimedId).eq("organization_id", input.organizationId);
      if (error) console.error("queue-whatsapp-notify", "record_update_failed");
    };
    try {
      const confirmedId = await bridgeSendText(channel, verified.jid, text, clientMessageId);
      await finish({
        status: "sent",
        sent_at: new Date().toISOString(),
        error_code: null,
        confirmed_provider_message_id: confirmedId !== providerMessageId && /^[A-Za-z0-9_-]{4,180}$/.test(confirmedId) ? confirmedId : null,
      });
      return json({ ok: true, delivered: true });
    } catch (reason) {
      const code = safeCode(reason);
      console.error("queue-whatsapp-notify", "send", code);
      // Só "ponte não configurada" prova que nada saiu; qualquer outra falha pode ter chegado ao WhatsApp.
      const nothingSent = code === "bridge_not_configured";
      await finish({ status: nothingSent ? "failed" : "unknown", error_code: code });
      return json({ ok: true, delivered: false, reason: nothingSent ? "bridge_unavailable" : "pending_confirmation" });
    }
  } catch (error) {
    console.error("queue-whatsapp-notify", error instanceof Error ? error.name : "unknown");
    return json({ ok: false, error: "processing_failed" }, 500);
  }
});
