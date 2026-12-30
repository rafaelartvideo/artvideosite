// Regras puras das telas de comanda (sem React nem rede). O servidor continua sendo a autoridade dos valores.

export const LATE_AFTER_MS = 45 * 60 * 1000;
/** Lançamento parado na fila por mais que isso só é reenviado a pedido: o cliente pode já ter ido embora. */
export const QUEUE_EXPIRES_MS = 10 * 60 * 1000;

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatCents = (cents) => money.format((Number(cents) || 0) / 100);

/** "12,50", "R$ 1.234,5" -> centavos; vazio ou inválido -> null. */
export function parseMoneyToCents(value) {
  const text = String(value ?? "").replace(/r\$|\s/gi, "");
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(text)) return null;
  return Math.round(Number(text.replace(/\./g, "").replace(",", ".")) * 100);
}

export const centsToInput = (cents) => ((Number(cents) || 0) / 100).toFixed(2).replace(".", ",");

/** Unidades inteiras, até 100 mil; texto vazio ou inválido vira `null`. */
export function parseQuantity(value) {
  const text = String(value ?? "").trim();
  return /^\d{1,6}$/.test(text) && Number(text) <= 100000 ? Number(text) : null;
}

export function stockState({ quantity, min_quantity: minimum }) {
  if (quantity < 1) return "out";
  return minimum > 0 && quantity <= minimum ? "low" : "ok";
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Aceita o número digitado (ou vindo de leitor USB), o endereço do QR ou o token solto. */
export function parseCardCode(value) {
  const text = String(value ?? "").trim();
  if (/^\d{1,4}$/.test(text)) return Number(text) > 0 ? { number: Number(text) } : null;
  const url = text.match(new RegExp("/comanda/(" + UUID.source + ")/?(?:[?#].*)?$", "i"));
  if (url) return { token: url[1].toLowerCase() };
  return new RegExp("^" + UUID.source + "$", "i").test(text) ? { token: text.toLowerCase() } : null;
}

export function findCard(cards, value) {
  const code = parseCardCode(value);
  if (!code) return null;
  return (cards || []).find((card) => (code.number ? card.number === code.number : card.token === code.token)) || null;
}

export function tabTotals(tab) {
  const items = (tab?.items || []).filter((item) => !item.cancelled);
  const totalCents = items.reduce((sum, item) => sum + item.total_cents, 0);
  const paidCents = tab?.paid_cents || 0;
  return {
    totalCents,
    paidCents,
    dueCents: Math.max(0, totalCents - paidCents),
    hasPlate: items.some((item) => item.kind !== "product"),
    hasFixed: items.some((item) => item.kind === "plate_buffet" || item.kind === "plate_child"),
  };
}

export function elapsedLabel(since, now) {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
  return minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2, "0");
}

/** Situação de uma mesa a partir das comandas abertas nela. */
export function tableState(cards, now) {
  const tabs = cards.map((card) => card.tab).filter(Boolean);
  if (!tabs.length) return { state: "free", people: 0, totalCents: 0, dueCents: 0, since: null };
  const totals = tabs.map(tabTotals);
  const totalCents = totals.reduce((sum, item) => sum + item.totalCents, 0);
  const dueCents = totals.reduce((sum, item) => sum + item.dueCents, 0);
  const since = tabs.map((tab) => tab.opened_at).sort()[0];
  let state = "busy";
  if (totalCents > 0 && dueCents === 0) state = "paid";
  else if (tabs.some((tab) => tab.bill_requested_at)) state = "bill";
  else if (now - new Date(since).getTime() > LATE_AFTER_MS) state = "late";
  return { state, people: tabs.length, totalCents, dueCents, since };
}

/** Comandas em uso primeiro (a que está há mais tempo na frente), depois as livres. Bloqueadas ficam de fora. */
export function openFirst(cards) {
  const usable = cards.filter((card) => !card.blocked);
  return [
    ...usable.filter((card) => card.tab).sort((a, b) => a.tab.opened_at.localeCompare(b.tab.opened_at)),
    ...usable.filter((card) => !card.tab).sort((a, b) => a.number - b.number),
  ];
}

const PLATES = { plate_weight: "Pesado", plate_buffet: "Buffet livre", plate_child: "Infantil" };

/** O prato já registrado na comanda, para o garçom não lançar de novo. `null` = sem prato. */
export function plateOf(tab) {
  const plates = (tab?.items || []).filter((item) => !item.cancelled && item.kind !== "product");
  if (!plates.length) return null;
  const fixed = plates.find((item) => item.kind !== "plate_weight");
  return { label: PLATES[fixed ? fixed.kind : "plate_weight"], totalCents: plates.reduce((sum, item) => sum + item.total_cents, 0) };
}

export const pixTxid = (cardNumbers) => ("COMANDA" + cardNumbers.join("X")).slice(0, 25);

/**
 * Sem código não houve resposta do banco (rede caída, 502 do caminho): o lançamento pode ou não ter sido gravado,
 * então é reenviado com o mesmo identificador. Recusa do banco tem código e não deve ser repetida sozinha.
 */
export const isNetworkError = (error) => Boolean(error) && !error.code;

export function parseQueue(text) {
  try {
    const list = JSON.parse(text || "[]");
    return Array.isArray(list) ? list.filter((entry) => entry && entry.requestId && entry.organizationId) : [];
  } catch {
    return [];
  }
}

export const queueAdd = (queue, entry) => (queue.some((item) => item.requestId === entry.requestId) ? queue : [...queue, entry]);
export const queueRemove = (queue, requestId) => queue.filter((item) => item.requestId !== requestId);
export const queueMark = (queue, requestId, error) =>
  queue.map((item) => (item.requestId === requestId ? { ...item, error } : item));

/** Depois que o primeiro lançamento abre o atendimento, os próximos da mesma comanda passam a valer para ele. */
export const queueBind = (queue, sent, tabId) => queue.map((item) =>
  item.organizationId === sent.organizationId && item.cardNumber === sent.cardNumber && !item.expectedTabId ? { ...item, expectedTabId: tabId } : item);

/** Próximo lançamento da empresa que pode ser reenviado sozinho (em ordem de registro). */
export function nextToSend(queue, organizationId, now) {
  return queue.find((item) => item.organizationId === organizationId && !item.error && now - item.queuedAt < QUEUE_EXPIRES_MS) || null;
}

export const needsReview = (entry, now) => Boolean(entry.error) || now - entry.queuedAt >= QUEUE_EXPIRES_MS;
