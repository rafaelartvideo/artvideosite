// Cliente da API Meu DANFE v2 (https://api.meudanfe.com.br/v2), autenticada pelo header Api-Key.
// A chave NUNCA é registrada em log nem devolvida: este módulo só a usa no header da requisição.
//
//   PUT /fd/add/{chave}      busca e adiciona a NF-e à conta (R$ 0,03 só se ainda não estiver em "Minhas NFs")
//   GET /fd/get/xml/{chave}  XML (JSON: { name, type, format:"XML", data }) — gratuito
//   GET /fd/get/da/{chave}   DANFE PDF (JSON: { name, type, format:"BASE64", data }) — gratuito
//   POST /fd/convert/xml-to-da  converte XML em PDF (gratuito), usado se o DANFE direto falhar
//
// Aviso do provedor: repetir a mesma chave em menos de 1 s bloqueia a conta. Por isso o intervalo mínimo entre
// consultas de status é de 1,5 s e o número de tentativas é limitado.

export const MEUDANFE_BASE_URL = "https://api.meudanfe.com.br/v2";
export const MIN_POLL_INTERVAL_MS = 1500;

export class ProviderError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = status ?? 0;
  }
}

function headers(apiKey, extra = {}) {
  return { "Api-Key": apiKey, Accept: "application/json", ...extra };
}

async function call(fetchImpl, apiKey, method, path, { body, contentType, timeoutMs = 20000 } = {}) {
  let response;
  try {
    response = await fetchImpl(`${MEUDANFE_BASE_URL}${path}`, {
      method,
      headers: headers(apiKey, contentType ? { "Content-Type": contentType } : {}),
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ProviderError("provider_unreachable", "Não foi possível falar com o provedor de notas fiscais.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError("provider_auth", "A credencial do provedor de notas fiscais foi recusada. Avise o administrador.", response.status);
  }
  if (response.status === 400) throw new ProviderError("invalid_key", "Chave de acesso recusada pelo provedor.", 400);
  if (response.status === 404) throw new ProviderError("not_in_account", "Nota fiscal não encontrada na conta do provedor.", 404);
  if (response.status === 429) throw new ProviderError("provider_rate_limited", "O provedor limitou as consultas. Tente novamente em instantes.", 429);
  if (!response.ok) throw new ProviderError("provider_error", `O provedor respondeu com erro ${response.status}.`, response.status);
  try {
    return await response.json();
  } catch {
    throw new ProviderError("provider_error", "Resposta inesperada do provedor de notas fiscais.", response.status);
  }
}

/**
 * Consulta a nota pela chave e devolve { status, xml, pdfBase64 }.
 * status: "OK" | "NOT_FOUND" | "PENDING" (não ficou pronta no tempo limite) | "ERROR".
 * `charged` é verdadeiro quando houve consulta paga (a nota ainda não estava na conta).
 */
export async function retrieveInvoice({
  apiKey,
  key,
  fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxAttempts = 8,
  intervalMs = MIN_POLL_INTERVAL_MS,
}) {
  if (!apiKey) throw new ProviderError("provider_not_configured", "A integração com o provedor de notas fiscais não está configurada.");
  let status = "WAITING";
  let first = true;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (!first) await sleep(Math.max(intervalMs, MIN_POLL_INTERVAL_MS));
    first = false;
    const added = await call(fetchImpl, apiKey, "PUT", `/fd/add/${encodeURIComponent(key)}`);
    status = String(added?.status || "ERROR").toUpperCase();
    if (status === "OK" || status === "NOT_FOUND" || status === "ERROR") break;
  }
  if (status === "NOT_FOUND") return { status: "NOT_FOUND" };
  if (status === "ERROR") return { status: "ERROR" };
  if (status !== "OK") return { status: "PENDING" };

  const xmlResponse = await call(fetchImpl, apiKey, "GET", `/fd/get/xml/${encodeURIComponent(key)}`);
  const xml = typeof xmlResponse?.data === "string" ? xmlResponse.data : "";
  if (!xml) return { status: "ERROR" };

  let pdfBase64 = "";
  try {
    const pdfResponse = await call(fetchImpl, apiKey, "GET", `/fd/get/da/${encodeURIComponent(key)}`);
    pdfBase64 = typeof pdfResponse?.data === "string" ? pdfResponse.data : "";
  } catch (error) {
    if (!(error instanceof ProviderError) || error.code === "provider_auth") throw error;
  }
  if (!pdfBase64) {
    try {
      const converted = await call(fetchImpl, apiKey, "POST", "/fd/convert/xml-to-da", { body: xml, contentType: "text/plain" });
      pdfBase64 = typeof converted?.data === "string" ? converted.data : "";
    } catch (error) {
      if (error instanceof ProviderError && error.code === "provider_auth") throw error;
    }
  }
  return { status: "OK", xml, pdfBase64 };
}

/** Converte base64 (com ou sem prefixo data:) em bytes e confere a assinatura %PDF. */
export function pdfBytesFromBase64(value) {
  const clean = String(value || "").replace(/^data:application\/pdf;base64,/i, "").replace(/\s+/g, "");
  if (!clean) return null;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const isPdf = bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  return isPdf ? bytes : null;
}
