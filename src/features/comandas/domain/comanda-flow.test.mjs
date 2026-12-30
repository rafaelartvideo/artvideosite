import test from "node:test";
import assert from "node:assert/strict";
import {
  LATE_AFTER_MS, QUEUE_EXPIRES_MS, centsToInput, findCard, isNetworkError, needsReview, nextToSend, parseCardCode,
  parseMoneyToCents, parseQueue, pixTxid, parseQuantity, stockState, openFirst, plateOf, queueAdd, queueBind, queueMark, queueRemove, tabTotals, tableState,
} from "./comanda-flow.mjs";

const TOKEN = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

test("dinheiro digitado vira centavos sem erro de arredondamento", () => {
  assert.equal(parseMoneyToCents("59,90"), 5990);
  assert.equal(parseMoneyToCents("R$ 1.234,5"), 123450);
  assert.equal(parseMoneyToCents("7"), 700);
  for (const bad of ["", "abc", "1,234", "-2", "1.5"]) assert.equal(parseMoneyToCents(bad), null, bad);
  assert.equal(centsToInput(5990), "59,90");
});

test("cartão pelo número, pelo endereço do QR ou pelo token", () => {
  assert.deepEqual(parseCardCode(" 012 "), { number: 12 });
  assert.deepEqual(parseCardCode("https://unionworld.com.br/comanda/" + TOKEN.toUpperCase()), { token: TOKEN });
  assert.deepEqual(parseCardCode(TOKEN), { token: TOKEN });
  for (const bad of ["0", "12345", "https://outro/site", ""]) assert.equal(parseCardCode(bad), null, bad);
  const cards = [{ number: 12, token: TOKEN }];
  assert.equal(findCard(cards, "12"), cards[0]);
  assert.equal(findCard(cards, "/comanda/" + TOKEN), cards[0]);
  assert.equal(findCard(cards, "13"), null);
});

const tab = (items, extra = {}) => ({ items, paid_cents: 0, opened_at: "2026-12-29T12:00:00Z", bill_requested_at: null, ...extra });
const plate = (total_cents, extra = {}) => ({ kind: "plate_weight", total_cents, cancelled: false, ...extra });

test("total da comanda ignora cancelados e separa o que falta", () => {
  assert.deepEqual(tabTotals(tab([plate(3000), plate(500, { cancelled: true }), { kind: "product", total_cents: 700 }], { paid_cents: 1000 })),
    { totalCents: 3700, paidCents: 1000, dueCents: 2700, hasPlate: true, hasFixed: false });
  assert.equal(tabTotals(null).totalCents, 0);
});

test("situação da mesa: livre, ocupada, conta, paga e demorada", () => {
  const opened = new Date("2026-12-29T12:00:00Z").getTime();
  const card = (value) => ({ tab: value });
  assert.equal(tableState([], opened).state, "free");
  assert.equal(tableState([card(tab([plate(100)]))], opened).state, "busy");
  assert.equal(tableState([card(tab([plate(100)]))], opened + LATE_AFTER_MS + 1).state, "late");
  assert.equal(tableState([card(tab([plate(100)], { bill_requested_at: "x" }))], opened).state, "bill");
  assert.equal(tableState([card(tab([plate(100)], { paid_cents: 100 }))], opened + LATE_AFTER_MS + 1).state, "paid");
  assert.equal(tableState([card(tab([plate(100)])), card(tab([plate(200)]))], opened).people, 2);
});

test("só falha de rede é reenviada; recusa do servidor não", () => {
  assert.equal(isNetworkError({ message: "TypeError: Failed to fetch", code: "" }), true);
  assert.equal(isNetworkError({ message: "<html>502 Bad Gateway</html>" }), true);
  assert.equal(isNetworkError({ message: "Estoque insuficiente", code: "22023" }), false);
  assert.equal(isNetworkError(null), false);
});

test("fila: sem duplicar, em ordem, sem reenviar sozinho o que falhou ou envelheceu", () => {
  const entry = (requestId, extra) => ({ requestId, organizationId: "a", queuedAt: 1000, ...extra });
  let queue = queueAdd([], entry("1"));
  queue = queueAdd(queue, entry("1"));
  queue = queueAdd(queue, entry("2"));
  assert.equal(queue.length, 2);
  assert.equal(nextToSend(queue, "a", 2000).requestId, "1");
  assert.equal(nextToSend(queue, "b", 2000), null);
  assert.equal(nextToSend(queueMark(queue, "1", "recusado"), "a", 2000).requestId, "2");
  assert.equal(nextToSend(queue, "a", 1000 + QUEUE_EXPIRES_MS), null);
  assert.equal(needsReview(queue[0], 1000 + QUEUE_EXPIRES_MS), true);
  assert.deepEqual(queueRemove(queue, "1").map((item) => item.requestId), ["2"]);
  assert.deepEqual(parseQueue("lixo"), []);
  assert.equal(parseQueue(JSON.stringify(queue)).length, 2);
});

test("fila: os próximos itens seguem o atendimento que o primeiro abriu, sem trocar o de quem já tinha um", () => {
  const entry = (requestId, cardNumber, expectedTabId) => ({ requestId, cardNumber, expectedTabId, organizationId: "a" });
  const queue = [entry("2", 5, null), entry("3", 5, "antigo"), entry("4", 6, null)];
  assert.deepEqual(queueBind(queue, entry("1", 5, null), "novo").map((item) => item.expectedTabId), ["novo", "antigo", null]);
});

test("identificador do Pix cabe no limite do BR Code", () => {
  assert.equal(pixTxid([12]), "COMANDA12");
  assert.equal(pixTxid([1001, 1002, 1003, 1004, 1005, 1006]).length, 25);
});

test("estoque: quantidade inteira e aviso de esgotado ou acabando", () => {
  assert.equal(parseQuantity("12"), 12);
  assert.equal(parseQuantity("0"), 0);
  assert.equal(parseQuantity(""), null);
  assert.equal(parseQuantity("1,5"), null);
  assert.equal(parseQuantity("100001"), null);
  assert.equal(stockState({ quantity: 0, min_quantity: 0 }), "out");
  assert.equal(stockState({ quantity: 3, min_quantity: 3 }), "low");
  assert.equal(stockState({ quantity: 4, min_quantity: 3 }), "ok");
  assert.equal(stockState({ quantity: 1, min_quantity: 0 }), "ok");
});

test("comandas abertas vêm primeiro, da mais antiga para a mais nova, sem as bloqueadas", () => {
  const card = (number, opened, blocked = false) => ({ number, blocked, tab: opened ? { opened_at: opened } : null });
  const cards = [card(1), card(2, "2026-12-29T13:00:00Z"), card(3, null, true), card(4, "2026-12-29T12:00:00Z"), card(5)];
  assert.deepEqual(openFirst(cards).map((item) => item.number), [4, 2, 1, 5]);
});

test("prato já registrado: pesado, buffet ou nenhum", () => {
  const item = (kind, total_cents, cancelled = false) => ({ kind, total_cents, cancelled });
  assert.equal(plateOf(null), null);
  assert.equal(plateOf({ items: [item("product", 700), item("plate_buffet", 5990, true)] }), null);
  assert.deepEqual(plateOf({ items: [item("plate_weight", 3146), item("plate_weight", 1000)] }), { label: "Pesado", totalCents: 4146 });
  assert.deepEqual(plateOf({ items: [item("plate_child", 2990)] }), { label: "Infantil", totalCents: 2990 });
});

