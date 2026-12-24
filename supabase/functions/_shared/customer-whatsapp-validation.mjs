// Regras puras da validação do WhatsApp do cliente por código de segurança.
// Limites, expiração e uso único são garantidos no banco (migration customer_whatsapp_validation).

export const VALIDATION_SOURCE = "union-customer-validation";
export const CODE_TTL_SECONDS = 300;
export const RESEND_SECONDS = 60;
export const MAX_BODY_BYTES = 4 * 1024;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const encoder = new TextEncoder();
const toHex = (buffer) => Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join("");

/** Mesma regra de public.customer_whatsapp_canonical_v1 e do campo do CRM: 55 + DDD + número. */
export function canonicalWhatsapp(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (/^55[1-9][0-9]{9,10}$/.test(digits)) return digits;
  if (/^[1-9][0-9]{9,10}$/.test(digits)) return "55" + digits;
  return "";
}

/** Quatro dígitos uniformes de fonte criptográfica (rejeita a sobra que favoreceria códigos baixos). */
export function generateValidationCode(fill = (buffer) => crypto.getRandomValues(buffer)) {
  const buffer = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / 10000) * 10000;
  do fill(buffer); while (buffer[0] >= limit);
  return String(buffer[0] % 10000).padStart(4, "0");
}

export async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

export async function hmacHex(secret, text) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}

/** O HMAC amarra o código ao desafio, à empresa e ao número: não serve em nenhum outro contexto. */
export async function validationCodeHmac(rootSecret, { challengeId, organizationId, phone, code }) {
  const key = await hmacHex(rootSecret, "union:customer-whatsapp-validation:v1");
  return hmacHex(key, `${challengeId}.${organizationId}.${phone}.${code}`);
}

/** Comprovação temporária de uso único: 32 bytes aleatórios; o banco guarda só o SHA-256. */
export function generateProof() {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}

export function safeCompanyName(value) {
  const clean = String(value ?? "").replace(/[\u0000-\u001f\u007f*_~`]+/g, " ").replace(/(?:https?:\/\/|www\.)\S*/gi, " ")
    .replace(/\s+/g, " ").trim().slice(0, 80);
  return clean || "nossa empresa";
}

export function buildValidationMessage({ company, code }) {
  return [
    `Olá! Estamos confirmando seu número de WhatsApp para o cadastro na *${safeCompanyName(company)}*.`,
    "",
    `Seu código de verificação é: *${code}*`,
    "",
    "Informe este código ao atendente responsável pelo seu cadastro.",
    "",
    "O código é válido por 5 minutos.",
  ].join("\n");
}

/** Valida o corpo recebido do CRM. A identidade do usuário vem do token, nunca daqui. */
export function parseValidationRequest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, reason: "invalid_request" };
  const action = String(input.action ?? "");
  if (!["send", "verify", "cancel"].includes(action)) return { ok: false, reason: "invalid_request" };
  const organizationId = String(input.organization_id ?? "").toLowerCase();
  if (!UUID.test(organizationId)) return { ok: false, reason: "invalid_request" };
  const challengeId = String(input.challenge_id ?? "").toLowerCase();
  if (action !== "send" && !UUID.test(challengeId)) return { ok: false, reason: "invalid_request" };
  if (action === "cancel") return { ok: true, value: { action, organizationId, challengeId } };
  const contextId = String(input.context_id ?? "").toLowerCase();
  if (!UUID.test(contextId)) return { ok: false, reason: "invalid_request" };
  const phone = canonicalWhatsapp(input.phone);
  if (!phone) return { ok: false, reason: "invalid_phone" };
  if (action === "verify") {
    const code = String(input.code ?? "");
    if (!/^[0-9]{4}$/.test(code)) return { ok: false, reason: "invalid_code_format" };
    return { ok: true, value: { action, organizationId, challengeId, contextId, phone, code } };
  }
  const customerRef = input.customer_ref == null || input.customer_ref === "" ? null : String(input.customer_ref).toLowerCase();
  if (customerRef && !UUID.test(customerRef)) return { ok: false, reason: "invalid_request" };
  return { ok: true, value: { action, organizationId, contextId, phone, customerRef } };
}
