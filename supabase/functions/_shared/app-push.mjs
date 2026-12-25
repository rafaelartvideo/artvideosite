// Regras puras do envio de notificações pelo Firebase Cloud Messaging (API HTTP v1).
// O Firebase é só o transporte: quem recebe o quê é decidido no banco (app_push_claim_v1).

export const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";

/** Canais de notificação do Android (criados pelo aplicativo com os mesmos identificadores). */
export const PUSH_CHANNELS = {
  assignments: "union_atribuicoes",
  changes: "union_alteracoes",
  cancellations: "union_cancelamentos",
  notices: "union_avisos",
};

/** Conta de serviço (segredo FCM_SERVICE_ACCOUNT_JSON). `null` quando ausente ou incompleta. */
export function parseServiceAccount(raw) {
  try {
    const data = JSON.parse(String(raw || ""));
    if (!data.project_id || !data.client_email || !String(data.private_key || "").includes("PRIVATE KEY")) return null;
    const tokenUri = String(data.token_uri || DEFAULT_TOKEN_URI);
    // A chave só assina para o Google: um endereço estranho no arquivo nunca recebe a asserção.
    if (!/^https:\/\/([a-z0-9-]+\.)*googleapis\.com\//.test(tokenUri)) return null;
    return { projectId: String(data.project_id), clientEmail: String(data.client_email), privateKey: String(data.private_key), tokenUri };
  } catch {
    return null;
  }
}

export function base64Url(bytes) {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const encodeJson = (value) => base64Url(new TextEncoder().encode(JSON.stringify(value)));

/** Cabeçalho e corpo da asserção OAuth (assinados com a chave privada da conta de serviço). */
export function assertionInput(account, nowSeconds) {
  return `${encodeJson({ alg: "RS256", typ: "JWT" })}.${encodeJson({
    iss: account.clientEmail,
    scope: FCM_SCOPE,
    aud: account.tokenUri,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  })}`;
}

export async function signAssertion(account, nowSeconds) {
  const pem = account.privateKey.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (char) => char.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const input = assertionInput(account, nowSeconds);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(input));
  return `${input}.${base64Url(signature)}`;
}

/** Mensagem para um aparelho. Os valores de `data` precisam ser texto. */
export function buildMessage(notification, token) {
  const data = {};
  for (const [key, value] of Object.entries(notification.data || {})) {
    if (value === null || value === undefined || /^(from$|gcm|google)/.test(key)) continue;
    data[key] = String(value);
  }
  data.category = String(notification.category);
  data.notification_id = String(notification.id);
  data.title = String(notification.title);
  data.body = String(notification.body || "");
  // Mesmo assunto da mesma jornada substitui o aviso anterior na bandeja.
  const tag = [data.shift_id || data.notification_id, notification.category, data.job_id || ""].filter(Boolean).join(":");
  return {
    message: {
      token,
      notification: { title: data.title, body: data.body },
      data,
      android: {
        priority: "HIGH",
        ttl: "43200s",
        notification: { channel_id: PUSH_CHANNELS[notification.category] || PUSH_CHANNELS.notices, tag },
      },
    },
  };
}

/** Resultado de um envio: `sent`, `invalid_token` (desativar), `retry` ou `error` (não repetir). */
export function classifyFcmResponse(status, body) {
  if (status >= 200 && status < 300) return { status: "sent", message_id: String(body?.name || "") };
  const error = body?.error || {};
  const code = String(
    (error.details || []).find((detail) => detail?.errorCode)?.errorCode || error.status || `HTTP_${status}`,
  );
  // Token morto ou de outro projeto nunca volta a funcionar.
  if (code === "UNREGISTERED" || code === "SENDER_ID_MISMATCH") return { status: "invalid_token", error_code: code };
  // INVALID_ARGUMENT também significa mensagem mal montada: só desativa quando o problema é o token.
  if (code === "INVALID_ARGUMENT" && /registration token/i.test(String(error.message || ""))) {
    return { status: "invalid_token", error_code: code };
  }
  if (status === 429 || status >= 500 || status === 401 || status === 403) return { status: "retry", error_code: code };
  return { status: "error", error_code: code };
}

/** Envia o lote reservado. `send(body)` devolve `{status, body}` ou falha por rede/tempo. */
export async function deliverBatch(batch, send, concurrency = 10) {
  const results = [];
  for (const notification of batch) {
    const devices = notification.devices || [];
    const rows = [];
    for (let index = 0; index < devices.length; index += concurrency) {
      rows.push(...await Promise.all(devices.slice(index, index + concurrency).map(async (device) => {
        try {
          const response = await send(buildMessage(notification, device.token));
          return { installation_id: device.installation_id, ...classifyFcmResponse(response.status, response.body) };
        } catch {
          return { installation_id: device.installation_id, status: "retry", error_code: "NETWORK" };
        }
      })));
    }
    results.push({ id: notification.id, rows });
  }
  return results;
}
