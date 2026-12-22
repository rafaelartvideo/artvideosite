import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTicketNotificationText,
  firstNameOf,
  normalizeNotificationPhone,
  parseNotificationRequest,
  phoneKeys,
  pickVerifiedJid,
  providerIdFromClientId,
  signEnvelope,
  validateTrackingUrl,
  verifyEnvelope,
} from "./queue-whatsapp-notify.mjs";

const SECRET = "s".repeat(40);
const ORG = "11111111-1111-4111-8111-111111111111";
const TOKEN = "22222222-2222-4222-8222-222222222222";
const NONCE = "33333333-3333-4333-8333-333333333333";
const validBody = {
  action: "ticket_issued",
  organization_id: ORG,
  idempotency_key: "ticket:abc12345:issued",
  phone: "(11) 91234-5678",
  ticket_number: "A001",
  tracking_url: `https://fila.unionworld.com.br/acompanhar/${TOKEN}`,
};

test("envelope assinado: aceita o válido e recusa adulteração, relógio e segredo curto", async () => {
  const body = JSON.stringify(validBody);
  const timestamp = String(Date.now());
  const signature = await signEnvelope(SECRET, timestamp, NONCE, body);
  assert.deepEqual(await verifyEnvelope({ secret: SECRET, timestamp, nonce: NONCE, signature, body }), { ok: true });
  assert.equal((await verifyEnvelope({ secret: SECRET, timestamp, nonce: NONCE, signature, body: body + " " })).ok, false);
  assert.equal((await verifyEnvelope({ secret: "x".repeat(40), timestamp, nonce: NONCE, signature, body })).ok, false);
  assert.equal((await verifyEnvelope({ secret: "curto", timestamp, nonce: NONCE, signature, body })).reason, "not_configured");
  assert.equal((await verifyEnvelope({ secret: SECRET, timestamp, nonce: NONCE, signature, body, now: Date.now() + 6 * 60_000 })).reason, "expired");
  assert.equal((await verifyEnvelope({ secret: SECRET, timestamp, nonce: "nao-uuid", signature, body })).reason, "bad_nonce");
  assert.equal((await verifyEnvelope({ secret: SECRET, timestamp, nonce: NONCE, signature: "abc", body })).reason, "bad_signature");
});

test("telefone: com e sem nono dígito, com e sem 55, e recusa fixo e estrangeiro", () => {
  assert.equal(normalizeNotificationPhone("(11) 91234-5678").requested, "5511912345678");
  assert.equal(normalizeNotificationPhone("+55 11 91234-5678").requested, "5511912345678");
  // Cadastro antigo, sem o nono dígito: a forma canônica sempre leva o 9.
  const legacy = normalizeNotificationPhone("11 8123-4567");
  assert.equal(legacy.requested, "5511981234567");
  assert.equal(legacy.withoutNinth, "551181234567");
  assert.deepEqual(phoneKeys("11981234567"), ["5511981234567", "551181234567"]);
  assert.deepEqual(phoneKeys("1138123456"), []);
  assert.equal(normalizeNotificationPhone("(11) 3812-3456").ok, false);
  assert.equal(normalizeNotificationPhone("+1 415 555 2671").ok, false);
  assert.equal(normalizeNotificationPhone("").ok, false);
});

test("identidade do WhatsApp: variante digitada tem prioridade e identidades distintas nunca são escolhidas sozinhas", () => {
  const requested = "5511912345678";
  const one = { status: "verified", distinct_identities: false, matches: [{ query: "551112345678", phone: "551112345678", jid: "551112345678@s.whatsapp.net" }] };
  assert.deepEqual(pickVerifiedJid(one, requested), { ok: true, jid: "551112345678@s.whatsapp.net", phone: "551112345678" });
  const both = { status: "verified", distinct_identities: true, matches: [
    { query: "551112345678", phone: "551112345678", jid: "551112345678@s.whatsapp.net" },
    { query: requested, phone: requested, jid: "5511912345678@s.whatsapp.net" },
  ] };
  assert.equal(pickVerifiedJid(both, requested).jid, "5511912345678@s.whatsapp.net");
  const onlyOther = { ...both, matches: [both.matches[0]] };
  assert.equal(pickVerifiedJid(onlyOther, requested).reason, "ambiguous_identity");
  assert.equal(pickVerifiedJid({ status: "not_registered", matches: [] }, requested).reason, "not_registered");
  assert.equal(pickVerifiedJid({ status: "verified", matches: [{ query: requested, phone: requested, jid: "../etc@evil" }] }, requested).reason, "verification_unavailable");
  assert.equal(pickVerifiedJid(null, requested).reason, "verification_unavailable");
});

test("Id do provedor reservado é o UUID sem hífens e em maiúsculas (o mesmo que o webhook recebe)", () => {
  assert.equal(providerIdFromClientId("abcdef12-3456-4789-8abc-def012345678"), "ABCDEF1234564789" + "8ABCDEF012345678");
});

test("link de acompanhamento: só HTTPS, host de produção e /acompanhar/<token> exato", () => {
  assert.equal(validateTrackingUrl(`https://fila.unionworld.com.br/acompanhar/${TOKEN}`).ok, true);
  assert.equal(validateTrackingUrl(`https://FILA.unionworld.com.br/acompanhar/${TOKEN.toUpperCase()}`).url, `https://fila.unionworld.com.br/acompanhar/${TOKEN}`);
  for (const bad of [
    `http://fila.unionworld.com.br/acompanhar/${TOKEN}`,
    `https://evil.example/acompanhar/${TOKEN}`,
    `https://fila.unionworld.com.br.evil.example/acompanhar/${TOKEN}`,
    `https://user:pw@fila.unionworld.com.br/acompanhar/${TOKEN}`,
    `https://fila.unionworld.com.br:8443/acompanhar/${TOKEN}`,
    `https://fila.unionworld.com.br/acompanhar/${TOKEN}?x=1`,
    `https://fila.unionworld.com.br/acompanhar/${TOKEN}#a`,
    "https://fila.unionworld.com.br/acompanhar/nao-e-token",
    "https://fila.unionworld.com.br/painel",
    "javascript:alert(1)",
    "",
  ]) assert.equal(validateTrackingUrl(bad).ok, false, bad);
  assert.equal(validateTrackingUrl(`https://outra.empresa.com/acompanhar/${TOKEN}`, ["outra.empresa.com"]).ok, true);
});

test("texto: saudação com primeiro nome, senha em destaque e o link individual", () => {
  const url = `https://fila.unionworld.com.br/acompanhar/${TOKEN}`;
  assert.equal(
    buildTicketNotificationText({ name: "rafael lima", ticketNumber: "A001", trackingUrl: url }),
    `Olá, Rafael! Sua senha é *A001*.\n\nAcompanhe sua posição na fila e aguarde sua chamada pelo link abaixo:\n\n${url}`,
  );
  assert.ok(buildTicketNotificationText({ name: "", ticketNumber: "A001", trackingUrl: url }).startsWith("Olá! Sua senha é *A001*."));
  assert.equal(firstNameOf("Contato WhatsApp"), "");
  assert.equal(firstNameOf("+55 11 91234-5678"), "");
  assert.equal(firstNameOf("josé maria"), "José");
  assert.equal(firstNameOf("d'Ávila Souza"), "D'ávila");
  // Nome de cadastro não pode carregar endereço, e-mail ou "link" para dentro da mensagem.
  for (const hostile of ["site.com/promo", "https://evil.example", "bit.ly/x", "a@b.com", "www.evil.com", "promo123", "ana.silva", "R$100"]) {
    assert.equal(firstNameOf(hostile), "", hostile);
  }
  assert.equal(buildTicketNotificationText({ name: "evil.example/x Silva", ticketNumber: "A-001", trackingUrl: "https://fila.unionworld.com.br/acompanhar/" + TOKEN }).startsWith("Olá! Sua senha"), true);
});

test("requisição: valida ação, empresa, chave de idempotência, telefone, senha e link", () => {
  const ok = parseNotificationRequest(JSON.stringify(validBody));
  assert.equal(ok.ok, true);
  assert.equal(ok.value.requestedPhone, "5511912345678");
  assert.equal(ok.value.organizationId, ORG);
  assert.equal(parseNotificationRequest("{").reason, "invalid_json");
  assert.equal(parseNotificationRequest("[]").reason, "invalid_json");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, action: "start" })).reason, "invalid_action");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, organization_id: "x" })).reason, "invalid_organization");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, idempotency_key: "a b" })).reason, "invalid_idempotency_key");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, phone: "123" })).reason, "invalid_phone");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, ticket_number: " " })).reason, "invalid_ticket");
  for (const hostile of ["A001 http://evil.example", "A/001", "*A001*", "A".repeat(21), "A001\nGanhe prêmio"]) {
    assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, ticket_number: hostile })).reason, "invalid_ticket", hostile);
  }
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, ticket_number: "C-008" })).value.ticketNumber, "C-008");
  assert.equal(parseNotificationRequest(JSON.stringify({ ...validBody, tracking_url: "https://evil.example/x" })).reason, "invalid_tracking_url");
});
