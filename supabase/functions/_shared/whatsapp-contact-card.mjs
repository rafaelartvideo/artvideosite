// Cartões de contato do WhatsApp (contactMessage e contactsArrayMessage). Sem coluna nova: o corpo da
// mensagem guarda um JSON com prefixo fixo e a tela o desenha como cartão.
import { parseBrazilianPhone } from "./br-phone.mjs";

export const CONTACT_CARD_PREFIX = "UNION_CONTACTS_V1\n";
const MAX_CONTACTS = 20;
const MAX_PHONES = 6;

const pick = (object, ...keys) => { for (const key of keys) if (object && object[key] != null) return object[key]; return undefined; };
const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

function unfold(vcard) {
  return String(vcard ?? "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

/** Lê um vCard 2.1/3.0. `waid` é o identificador exato do WhatsApp e tem prioridade sobre o texto. */
export function parseVCard(vcard) {
  let name = ""; let formatted = "";
  const phones = [];
  for (const line of unfold(vcard)) {
    const [head, ...rest] = line.split(":");
    const value = rest.join(":").trim();
    const key = head.split(";")[0].toUpperCase();
    if (key === "FN") formatted = value;
    else if (key === "N" && !name) name = value.split(";").filter(Boolean).reverse().join(" ");
    else if (key === "TEL" && value) {
      const waid = /(?:^|;)waid=(\d{8,15})/i.exec(head)?.[1] || "";
      const digits = waid || value.replace(/\D/g, "");
      if (digits.length >= 8 && !phones.some((p) => p.digits === digits)) {
        const parsed = parseBrazilianPhone(digits);
        phones.push({ digits, display: clean(value, 40), waid: waid || undefined, kind: parsed.kind, canonical: parsed.canonical });
      }
    }
  }
  return { name: clean(formatted || name, 120), phones: phones.slice(0, MAX_PHONES) };
}

/** Extrai todos os contatos da mensagem do WuzAPI (um ou vários). */
export function contactCardsFromMessage(message) {
  const single = pick(message, "contactMessage", "ContactMessage");
  const array = pick(message, "contactsArrayMessage", "ContactsArrayMessage");
  const entries = [];
  if (single) entries.push(single);
  const list = pick(array, "contacts", "Contacts");
  if (Array.isArray(list)) entries.push(...list);
  return entries.slice(0, MAX_CONTACTS).map((entry) => {
    const card = parseVCard(pick(entry, "vcard", "Vcard", "vCard", "VCard"));
    const displayName = clean(pick(entry, "displayName", "DisplayName"), 120);
    return { name: card.name || displayName, phones: card.phones };
  }).filter((card) => card.name || card.phones.length);
}

export const hasContactMessage = (message) =>
  Boolean(pick(message, "contactMessage", "ContactMessage", "contactsArrayMessage", "ContactsArrayMessage"));

export const encodeContactCards = (cards) => CONTACT_CARD_PREFIX + JSON.stringify({ contacts: cards });

export function decodeContactCards(body) {
  const text = String(body ?? "");
  if (!text.startsWith(CONTACT_CARD_PREFIX)) return null;
  try {
    const data = JSON.parse(text.slice(CONTACT_CARD_PREFIX.length));
    return Array.isArray(data?.contacts) ? data.contacts : null;
  } catch { return null; }
}
