// Notificações automáticas de senha (Union Senhas) enviadas pelo WhatsApp do módulo Atendimentos.
// Regras puras e testáveis: assinatura do envelope entre sistemas, telefone, link e texto.
// Nada aqui toca em conversa, protocolo, fila ou atendimento.
import { parseBrazilianPhone } from "./br-phone.mjs";

export const NOTIFY_SOURCE = "union-senhas";
export const NOTIFY_ACTION = "ticket_issued";
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_BODY_BYTES = 8 * 1024;
export const DEFAULT_ALLOWED_HOSTS = ["fila.unionworld.com.br", "senhas.unionworld.com.br"];

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (value) => UUID.test(String(value ?? ""));

const toHex = (buffer) => Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join("");

/** HMAC-SHA256 do envelope `timestamp.nonce.corpo`, o mesmo formato da ponte WuzAPI. */
export async function signEnvelope(secret, timestamp, nonce, body) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${nonce}.${body}`)));
}

export function constantTimeEqual(left, right) {
  const a = encoder.encode(String(left));
  const b = encoder.encode(String(right));
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * Valida o envelope assinado. Devolve { ok: true } ou { ok: false, reason }.
 * O segredo precisa ter ao menos 32 caracteres; o relógio é conferido nos dois sentidos.
 */
export async function verifyEnvelope({ secret, timestamp, nonce, signature, body, now = Date.now() }) {
  if (String(secret ?? "").length < 32) return { ok: false, reason: "not_configured" };
  if (!/^\d{10,16}$/.test(String(timestamp ?? ""))) return { ok: false, reason: "bad_timestamp" };
  if (!isUuid(nonce)) return { ok: false, reason: "bad_nonce" };
  if (!/^[a-f0-9]{64}$/i.test(String(signature ?? ""))) return { ok: false, reason: "bad_signature" };
  if (Math.abs(now - Number(timestamp)) > MAX_CLOCK_SKEW_MS) return { ok: false, reason: "expired" };
  const expected = await signEnvelope(secret, timestamp, nonce, body);
  return constantTimeEqual(expected, String(signature).toLowerCase()) ? { ok: true } : { ok: false, reason: "bad_signature" };
}

/**
 * Telefone brasileiro de celular, com ou sem o nono dígito e com ou sem o 55.
 * `requested` é sempre a forma canônica 55 + DDD + 9 dígitos, que a consulta do WhatsApp resolve
 * para a variante realmente cadastrada. Telefone fixo e número estrangeiro não recebem notificação.
 */
export function normalizeNotificationPhone(value) {
  const parsed = parseBrazilianPhone(value);
  if (parsed.kind !== "mobile") return { ok: false, reason: "invalid_phone" };
  return { ok: true, requested: parsed.canonical, withoutNinth: parsed.withoutNinth ?? null };
}

/** Chaves equivalentes (com e sem nono dígito) para casar o mesmo contato sem duplicá-lo. */
export function phoneKeys(value) {
  const parsed = parseBrazilianPhone(value);
  if (parsed.kind !== "mobile") return [];
  return parsed.withoutNinth ? [parsed.canonical, parsed.withoutNinth] : [parsed.canonical];
}

const JID_PATTERN = /^(?:[0-9]{5,20}@lid|55[1-9][0-9][0-9]{8,9}@s\.whatsapp\.net)$/;

/**
 * Escolhe a identidade WhatsApp confirmada pela ponte (`number_check`), com a mesma regra
 * da abertura manual de conversa: a variante digitada tem prioridade e, havendo identidades
 * distintas para as duas variantes, nunca se escolhe uma silenciosamente.
 */
export function pickVerifiedJid(reply, requested) {
  if (!reply || typeof reply !== "object") return { ok: false, reason: "verification_unavailable" };
  if (reply.status === "not_registered") return { ok: false, reason: "not_registered" };
  const matches = (Array.isArray(reply.matches) ? reply.matches : []).filter(
    (item) => item && /^55[1-9][0-9][0-9]{8,9}$/.test(String(item.phone ?? "")) && JID_PATTERN.test(String(item.jid ?? "")),
  );
  if (reply.status !== "verified" || matches.length === 0) return { ok: false, reason: "verification_unavailable" };
  const distinct = reply.distinct_identities === true;
  const matched = distinct ? matches.find((item) => item.query === requested) : matches.find((item) => item.query === requested) ?? matches[0];
  if (!matched) return { ok: false, reason: "ambiguous_identity" };
  return { ok: true, jid: String(matched.jid), phone: String(matched.phone) };
}

/** O WuzAPI recebe o UUID sem hífens e em maiúsculas; o webhook devolve exatamente esse Id. */
export const providerIdFromClientId = (clientMessageId) => String(clientMessageId).replaceAll("-", "").toUpperCase();

/**
 * Valida o link individual da senha. Só aceita HTTPS, um host de produção da lista e o caminho
 * exato /acompanhar/<token>; nada de credencial, porta, consulta ou fragmento no endereço.
 */
export function validateTrackingUrl(value, allowedHosts = DEFAULT_ALLOWED_HOSTS) {
  let url;
  try { url = new URL(String(value ?? "")); } catch { return { ok: false, reason: "invalid_tracking_url" }; }
  const match = /^\/acompanhar\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(url.pathname);
  const hosts = allowedHosts.map((host) => String(host).trim().toLowerCase()).filter(Boolean);
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash
    || !hosts.includes(url.hostname.toLowerCase()) || !match) return { ok: false, reason: "invalid_tracking_url" };
  return { ok: true, url: `https://${url.hostname.toLowerCase()}/acompanhar/${match[1].toLowerCase()}` };
}

const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f*_~`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Primeiro nome com a inicial maiúscula, ou vazio quando não for um nome de pessoa. O nome vem de cadastro ou
 * de digitação livre e entra num texto enviado ao cliente: só letras (com acentos), apóstrofo e hífen passam,
 * o que impede endereço, e-mail, número ou "link" disfarçado de nome na mensagem.
 */
export function firstNameOf(value) {
  const first = clean(value, 120).split(" ")[0] ?? "";
  if (!/^\p{L}[\p{L}\p{M}'’-]{0,39}$/u.test(first) || first === "Contato") return "";
  return first.charAt(0).toLocaleUpperCase("pt-BR") + first.slice(1).toLocaleLowerCase("pt-BR");
}

/** Número da senha exibido ao cliente: letras, números e hífen, como em "C-008". */
export const validTicketNumber = (value) => /^[A-Za-z0-9-]{1,20}$/.test(String(value ?? ""));

/** Texto padrão da notificação de senha. O link individual é o mesmo do QR Code do comprovante. */
export function buildTicketNotificationText({ name, ticketNumber, trackingUrl }) {
  const greeting = firstNameOf(name) ? `Olá, ${firstNameOf(name)}!` : "Olá!";
  return [
    `${greeting} Sua senha é *${validTicketNumber(ticketNumber) ? ticketNumber : ""}*.`,
    "",
    "Acompanhe sua posição na fila e aguarde sua chamada pelo link abaixo:",
    "",
    trackingUrl,
  ].join("\n");
}

/** Validação estrutural do corpo recebido do Union Senhas (já autenticado). */
export function parseNotificationRequest(raw, allowedHosts = DEFAULT_ALLOWED_HOSTS) {
  let input;
  try { input = JSON.parse(raw); } catch { return { ok: false, reason: "invalid_json" }; }
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, reason: "invalid_json" };
  if (input.action !== NOTIFY_ACTION) return { ok: false, reason: "invalid_action" };
  if (!isUuid(input.organization_id)) return { ok: false, reason: "invalid_organization" };
  const key = String(input.idempotency_key ?? "");
  if (!/^[A-Za-z0-9:_-]{8,120}$/.test(key)) return { ok: false, reason: "invalid_idempotency_key" };
  const phone = normalizeNotificationPhone(input.phone);
  if (!phone.ok) return phone;
  const ticketNumber = String(input.ticket_number ?? "").trim();
  if (!validTicketNumber(ticketNumber)) return { ok: false, reason: "invalid_ticket" };
  const tracking = validateTrackingUrl(input.tracking_url, allowedHosts);
  if (!tracking.ok) return tracking;
  return {
    ok: true,
    value: {
      organizationId: String(input.organization_id).toLowerCase(),
      idempotencyKey: key,
      requestedPhone: phone.requested,
      ticketNumber,
      trackingUrl: tracking.url,
      customerName: clean(input.customer_name, 120),
    },
  };
}
