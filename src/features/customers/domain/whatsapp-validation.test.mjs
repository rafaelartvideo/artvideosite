import test from "node:test";
import assert from "node:assert/strict";
import {
  PROOF_TTL_MS, createPendingProofStore, endsChallenge, knownUnregisteredWhatsApp, onlyCodeDigits,
  createBatchLoader, createCreationDismissal, rememberUnregisteredWhatsApp, unvalidatedNumberPrompt, validationErrorMessage,
} from "./whatsapp-validation.mjs";

const connected = { enabled: true, integration_configured: true, connected: true, validated: false };
const ask = (override = {}) => unvalidatedNumberPrompt({
  status: connected, phone: "(79) 9 9999-8888", hasPendingProof: false, isUnregistered: false, ...override,
});

test("confirmação ao criar cliente ou OS só quando há número não validado", () => {
  assert.equal(ask(), "validate", "cliente novo, cadastro rápido e OS de cliente não validado");
  assert.equal(ask({ status: { ...connected, enabled: false } }), "none", "configuração desativada");
  assert.equal(ask({ status: { ...connected, integration_configured: false } }), "none", "empresa sem integração");
  assert.equal(ask({ status: { ...connected, validated: true } }), "none", "número atual já validado");
  assert.equal(ask({ hasPendingProof: true }), "none", "validado antes de salvar o cadastro");
  assert.equal(ask({ phone: "" }), "none", "sem número");
  assert.equal(ask({ isUnregistered: true }), "none", "número sem WhatsApp");
  assert.equal(ask({ status: null }), "none", "falha na consulta não bloqueia o cadastro nem a OS");
});

test("WhatsApp desconectado explica a indisponibilidade em vez de oferecer a validação", () => {
  assert.equal(ask({ status: { ...connected, connected: false } }), "unavailable");
});

test("a dispensa vale só para o mesmo cliente e número do fluxo atual", () => {
  const dismissal = createCreationDismissal();
  assert.equal(dismissal.matches("cliente-1", "79999998888"), false);
  dismissal.set("cliente-1", "(79) 9 9999-8888");
  assert.equal(dismissal.matches("cliente-1", "5579999998888"), true, "OS logo após o cadastro não pergunta de novo");
  assert.equal(dismissal.matches("cliente-2", "79999998888"), false);
  assert.equal(dismissal.matches("cliente-1", "79999997777"), false);
  assert.equal(createCreationDismissal().matches("cliente-1", "79999998888"), false, "outro formulário não herda: OSs futuras perguntam");
});

test("trocar o cliente ou o número encerra a dispensa, mesmo voltando ao anterior", () => {
  for (const [customerId, phone] of [["cliente-1", "79999997777"], ["cliente-2", "79999998888"]]) {
    const dismissal = createCreationDismissal();
    dismissal.set("cliente-1", "79999998888");
    dismissal.observe(null, "");
    dismissal.observe("cliente-1", "79999998888");
    assert.equal(dismissal.matches("cliente-1", "79999998888"), true);
    dismissal.observe(customerId, phone);
    assert.equal(dismissal.matches("cliente-1", "79999998888"), false);
  }
  const cleared = createCreationDismissal();
  cleared.set("cliente-1", "79999998888");
  cleared.clear();
  assert.equal(cleared.matches("cliente-1", "79999998888"), false);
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

test("uma lista consulta a validação em lote, por empresa e com limite de tamanho", async () => {
  const calls = [];
  let flush = [];
  const load = createBatchLoader(async (organizationId, items) => {
    calls.push([organizationId, items]);
    return items.map((item) => item.toUpperCase());
  }, { size: 2, schedule: (run) => flush.push(run) });
  const asked = [load("a", "x"), load("a", "y"), load("a", "z"), load("b", "w")];
  flush.forEach((run) => run());
  assert.deepEqual(await Promise.all(asked), ["X", "Y", "Z", "W"]);
  assert.deepEqual(calls, [["a", ["x", "y"]], ["a", ["z"]], ["b", ["w"]]]);

  flush = [];
  const failing = createBatchLoader(async () => { throw new Error("sem permissão"); }, { schedule: (run) => flush.push(run) });
  const pending = failing("a", "x");
  flush.forEach((run) => run());
  await assert.rejects(pending, /sem permissão/);
});
