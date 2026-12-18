// Regras puras da entrada pública de orçamentos (sem rede), compartilhadas com os testes.
export const MIN_FILL_MS = 4000;
export const MAX_FORM_AGE_MS = 24 * 60 * 60 * 1000;
export const HONEYPOT_FIELD = "artvideo_contact_url";

const REPAIR_KEYS = new Set([
  "p_customer_type", "p_full_name", "p_whatsapp", "p_phone", "p_birth_date", "p_email", "p_document",
  "p_trade_name", "p_legal_name", "p_cnpj", "p_state_registration", "p_foundation_date", "p_service_id",
  "p_brand_id", "p_customer_message", "p_protocol", "p_zip_code", "p_street", "p_number", "p_complement",
  "p_neighborhood", "p_city", "p_state",
]);

/** Sinais de preenchimento humano: campo oculto vazio e tempo mínimo de preenchimento. */
export function checkHumanSignals(guard, now = Date.now()) {
  const startedAt = Number(guard?.started_at);
  if (String(guard?.[HONEYPOT_FIELD] ?? "").trim()) return { ok: false, reason: "honeypot" };
  if (!Number.isFinite(startedAt) || startedAt > now + 60_000 || now - startedAt > MAX_FORM_AGE_MS) {
    return { ok: false, reason: "stale" };
  }
  if (now - startedAt < MIN_FILL_MS) return { ok: false, reason: "too_fast" };
  return { ok: true };
}

const digits = (value) => String(value ?? "").replace(/\D/g, "");

/** Contato usado no limite por pessoa: WhatsApp ou, na falta, telefone (só dígitos, 10 a 13). */
export function contactDigits(whatsapp, phone) {
  const value = digits(whatsapp) || digits(phone);
  return value.length >= 10 && value.length <= 13 ? value : "";
}

/** Mantém só os parâmetros conhecidos da RPC de reparo, com limites de tamanho. */
export function sanitizeRepairParams(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    if (!REPAIR_KEYS.has(key)) return null;
    if (value !== null && typeof value !== "string") return null;
    const max = key === "p_customer_message" ? 4000 : 300;
    if (typeof value === "string" && value.length > max) return null;
    out[key] = value;
  }
  if (!/^ORC-[1-9][0-9]*$/.test(String(out.p_protocol ?? ""))) return null;
  return out;
}

/** Valida a forma do envio de serviço (objetos JSON pequenos) e o protocolo. */
export function sanitizeServicePayload(body) {
  const { p_form, p_address, p_selection, p_protocol } = body ?? {};
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!isObject(p_form) || !isObject(p_address) || !isObject(p_selection)) return null;
  if (!/^ORC-[1-9][0-9]*$/.test(String(p_protocol ?? ""))) return null;
  if (JSON.stringify({ p_form, p_address, p_selection }).length > 16_000) return null;
  return { p_form, p_address, p_selection, p_protocol };
}

/** Endereço da origem para os limites. cf-connecting-ip é definido pela plataforma do Supabase em
 * toda requisição; x-forwarded-for não é usado porque o primeiro item vem do cliente e pode ser
 * trocado a cada envio para fugir do limite. */
export function clientAddress(headers) {
  const read = (name) => String(headers?.get?.(name) ?? "").trim();
  return read("cf-connecting-ip") || read("x-real-ip") || "unknown";
}

const normalizeText = (value) => String(value ?? "").normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
const stableJson = (value) => Array.isArray(value) ? "[" + value.map(stableJson).join(",") + "]"
  : value && typeof value === "object"
    ? "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + stableJson(value[key])).join(",") + "}"
    : JSON.stringify(value ?? null);

/** Conteúdo que identifica um envio repetido (duplo clique, rede lenta). Inclui marca, mensagem
 * e seleção para que dois pedidos diferentes do mesmo cliente não sejam tratados como repetidos. */
export function submissionFingerprintSource(action, contact, repair, service) {
  if (repair) {
    return [action, contact, repair.p_service_id ?? "", repair.p_brand_id ?? "", normalizeText(repair.p_customer_message)].join("|");
  }
  // media_token_hash fica de fora: é o segredo das fotos, não o conteúdo do pedido.
  const { media_token_hash: _media, ...selection } = service?.p_selection ?? {};
  return [action, contact, stableJson(selection), normalizeText(service?.p_form?.descricao)].join("|");
}

/** Mensagens ao cliente: nunca revelam qual regra bloqueou além do necessário. */
export function guardMessage(reason) {
  switch (reason) {
    case "too_fast": return "Confira os dados e envie novamente em alguns segundos.";
    case "rate_contact": return "Já recebemos solicitações recentes deste contato. Aguarde nosso retorno pelo WhatsApp ou tente mais tarde.";
    case "in_progress": return "Estamos registrando a sua solicitação. Aguarde alguns segundos antes de enviar de novo.";
    case "rate_ip": return "Muitas solicitações em pouco tempo. Tente novamente mais tarde ou fale conosco pelo WhatsApp.";
    default: return "Não foi possível enviar a solicitação. Atualize a página e tente novamente.";
  }
}
