// Cliente assinado da ponte WuzAPI da Union (mesmo envelope HMAC usado por union-whatsapp-inbox).
// Reaproveita o motor existente: não fala com o WuzAPI diretamente nem guarda token de sessão.
import { signEnvelope } from "./queue-whatsapp-notify.mjs";

type BridgeChannel = { id: string; organization_id: string };

async function callBridge(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>> {
  const target = Deno.env.get("UNION_WUZAPI_BRIDGE_URL") || "";
  const secret = Deno.env.get("UNION_WUZAPI_BRIDGE_SECRET") || "";
  let url: URL;
  try { url = new URL(target); } catch { throw new Error("bridge_not_configured"); }
  if (url.protocol !== "https:" || url.username || url.password || secret.length < 32) {
    throw new Error("bridge_not_configured");
  }
  const body = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const nonce = crypto.randomUUID();
  const signature = await signEnvelope(secret, timestamp, nonce, body);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Union-Timestamp": timestamp,
        "X-Union-Nonce": nonce,
        "X-Union-Signature": signature,
      },
      body,
      signal: abort.signal,
    });
    const result = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok || result.ok !== true) {
      const code = String(result.code ?? "").slice(0, 60);
      throw new Error("bridge_http_" + response.status + "_" + (/^[a-z_]{3,60}$/.test(code) ? code : "unspecified"));
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/** Consulta o cadastro do número no WhatsApp (variantes com e sem o nono dígito). Nunca cria contato. */
export async function bridgeNumberCheck(channel: BridgeChannel, requestedPhone: string) {
  return await callBridge({
    action: "number_check",
    organization_id: channel.organization_id,
    connection_id: channel.id,
    chat_jid: "",
    body_text: requestedPhone,
    client_message_id: crypto.randomUUID(),
  }, 14000);
}

/** Envia texto simples. `clientMessageId` vira o Id da mensagem no provedor. */
export async function bridgeSendText(channel: BridgeChannel, chatJid: string, text: string, clientMessageId: string) {
  const result = await callBridge({
    action: "send_text",
    organization_id: channel.organization_id,
    connection_id: channel.id,
    chat_jid: chatJid,
    body_text: text,
    client_message_id: clientMessageId,
  }, 14000);
  const providerMessageId = String(result.provider_message_id ?? "").trim();
  if (!providerMessageId || providerMessageId.length > 180) throw new Error("provider_unconfirmed");
  return providerMessageId;
}
