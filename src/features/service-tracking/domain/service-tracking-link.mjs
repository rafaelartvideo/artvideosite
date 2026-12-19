// Link privado de acompanhamento de OS: /#acompanhar-servico&os=<tracking_token UUID>.
// O token é o service_orders.tracking_token (aleatório); o número da OS não basta.
export const SERVICE_TRACKING_PUBLIC_ORIGIN = "https://eletronicaartvideo.com.br";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BARE_UUID = new RegExp("^" + UUID + "$", "i");
const LINK_UUID = new RegExp("(?:[?#&]os=)(" + UUID + ")(?=$|[&#])", "i");

/** Extrai o token de um link colado, de um hash (#acompanhar-servico&os=...) ou do UUID puro. */
export function parseServiceTrackingToken(value) {
  const candidate = String(value ?? "").trim();
  if (BARE_UUID.test(candidate)) return candidate.toLowerCase();
  return candidate.match(LINK_UUID)?.[1]?.toLowerCase() || "";
}

/** Monta o link privado que pode ir no comprovante, no WhatsApp ou num QR code. */
export function buildServiceTrackingUrl(token, origin = SERVICE_TRACKING_PUBLIC_ORIGIN) {
  const normalized = parseServiceTrackingToken(token);
  if (!normalized) return "";
  return String(origin).replace(/\/+$/, "") + "/#acompanhar-servico&os=" + normalized;
}

/** Quatro últimos dígitos informados pelo cliente (aceita máscara e espaços). */
export function normalizePhoneLast4(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.length === 4 ? digits : "";
}
