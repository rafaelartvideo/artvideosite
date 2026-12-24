import test from "node:test";
import assert from "node:assert/strict";
import {
  PROOF_TTL_MS, createPendingProofStore, endsChallenge, knownUnregisteredWhatsApp, onlyCodeDigits,
  orderCreationPrompt, rememberUnregisteredWhatsApp, validationErrorMessage,
} from "./whatsapp-validation.mjs";

const connected = { enabled: true, integration_configured: true, connected: true, validated: false };
const ask = (override = {}) => orderCreationPrompt({
  editingOrder: false, status: connected, phone: "(79) 9 9999-8888", hasPendingProof: false, isUnregistered: false, ...override,
});

test("confirmação na abertura da OS só quando há número não validado", () => {
  assert.equal(ask(), "validate");
  assert.equal(ask({ status: { ...connected, enabled: false } }), "none", "configuração desativada");
  assert.equal(ask({ status: { ...connected, integration_configured: false } }), "none", "empresa sem integração");
  assert.equal(ask({ status: { ...connected, validated: true } }), "none", "número atual já validado");
  assert.equal(ask({ hasPendingProof: true }), "none", "validado antes de salvar o cadastro");
  assert.equal(ask({ phone: "" }), "none", "sem número");
  assert.equal(ask({ isUnregistered: true }), "none", "número sem WhatsApp");
  assert.equal(ask({ editingOrder: true }), "none", "edição de OS não é abertura");
  assert.equal(ask({ status: null }), "none", "falha na consulta não bloqueia a OS");
});

test("WhatsApp desconectado explica a indisponibilidade em vez de oferecer a validação", () => {
  assert.equal(ask({ status: { ...connected, connected: false } }), "unavailable");
});

test("campo de código aceita 4 dígitos, mantém zero à esquerda e limpa a colagem", () => {
  assert.equal(onlyCodeDigits("0042"), "0042");
  assert.equal(onlyCodeDigits(" 0 0-4 2 99"), "0042");
  assert.equal(onlyCodeDigits("abc"), "");
});

test("cada falha tem mensagem própria e só as definitivas encerram o código", () => {
  assert.match(validationErrorMessage("invalid_code", { attemptsLeft: 4 }), /Restam 4 tentativas/);
  assert.match(validationErrorMessage("invalid_code", { attemptsLeft: 1 }), /Resta 1 tentativa/);
  assert.match(validationErrorMessage("expired"), /expirado/);
  assert.match(validationErrorMessage("locked"), /Limite de tentativas/);
  assert.match(validationErrorMessage("send_failed"), /enviar o código/);
  assert.match(validationErrorMessage("channel_unavailable"), /desconectado/);
  assert.match(validationErrorMessage("phone_changed"), /número foi alterado/);
  assert.match(validationErrorMessage("network"), /servidor/);
  assert.equal(endsChallenge("invalid_code"), false);
  assert.equal(endsChallenge("network"), false);
  for (const error of ["expired", "locked", "superseded", "phone_changed", "not_found"]) assert.equal(endsChallenge(error), true);
});

test("comprovação temporária vale por empresa e número, com máscara diferente, e expira", () => {
  let now = 1_000;
  const scheduled = [];
  const store = createPendingProofStore({ now: () => now, schedule: (fn) => { scheduled.push(fn); return fn; }, cancel: (fn) => scheduled.splice(scheduled.indexOf(fn), 1) });
  store.put("org-a", "(79) 9 9999-8888", "proof");
  assert.equal(store.get("org-a", "5579999998888"), "proof");
  assert.equal(store.get("org-b", "5579999998888"), null, "outra empresa não herda");
  assert.equal(store.get("org-a", "5579999997777"), null, "outro número não herda");

  store.discardSoon("org-a", "5579999998888");
  store.keep("org-a", "5579999998888");
  assert.equal(scheduled.length, 0, "o campo reaberto mantém a comprovação");
  store.discardSoon("org-a", "5579999998888");
  scheduled[0]();
  assert.equal(store.get("org-a", "5579999998888"), null, "formulário fechado sem salvar descarta");

  store.put("org-a", "5579999998888", "proof");
  now += PROOF_TTL_MS + 1;
  assert.equal(store.get("org-a", "5579999998888"), null);
});

test("número sem WhatsApp é lembrado por empresa por tempo curto", () => {
  rememberUnregisteredWhatsApp("org-a", "79999998888", true, 0);
  assert.equal(knownUnregisteredWhatsApp("org-a", "5579999998888", 1), true);
  assert.equal(knownUnregisteredWhatsApp("org-b", "5579999998888", 1), false);
  assert.equal(knownUnregisteredWhatsApp("org-a", "5579999998888", 6 * 60_000), false);
});
