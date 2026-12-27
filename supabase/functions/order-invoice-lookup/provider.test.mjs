import assert from "node:assert/strict";
import test from "node:test";
import { MIN_POLL_INTERVAL_MS, ProviderError, pdfBytesFromBase64, retrieveInvoice } from "./provider.mjs";

const KEY = "35261211222333000181550010000012341123456785";
const API_KEY = "chave-de-teste-nao-real";

function reply(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
function mockFetch(handlers) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body });
    const handler = handlers.shift();
    if (!handler) throw new Error("chamada inesperada " + url);
    return typeof handler === "function" ? handler(url, init) : handler;
  };
  fn.calls = calls;
  return fn;
}
const noSleep = async () => {};

test("fluxo feliz: adiciona, busca XML e DANFE com o header Api-Key", async () => {
  const fetchImpl = mockFetch([
    reply({ value: KEY, type: "NFE", status: "OK", statusMessage: "Ok" }),
    reply({ format: "XML", data: "<nfeProc/>" }),
    reply({ format: "BASE64", data: "JVBERi0xLjQK" }),
  ]);
  const result = await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl, sleep: noSleep });
  assert.equal(result.status, "OK");
  assert.equal(result.xml, "<nfeProc/>");
  assert.equal(result.pdfBase64, "JVBERi0xLjQK");
  assert.deepEqual(fetchImpl.calls.map(call => `${call.method} ${call.url.replace("https://api.meudanfe.com.br/v2", "")}`), [
    `PUT /fd/add/${KEY}`, `GET /fd/get/xml/${KEY}`, `GET /fd/get/da/${KEY}`,
  ]);
  for (const call of fetchImpl.calls) assert.equal(call.headers["Api-Key"], API_KEY);
});

test("aguarda WAITING/SEARCHING com intervalo mínimo de 1,5 s entre consultas da mesma chave", async () => {
  const sleeps = [];
  const fetchImpl = mockFetch([
    reply({ status: "WAITING" }), reply({ status: "SEARCHING" }), reply({ status: "OK" }),
    reply({ data: "<x/>" }), reply({ data: "JVBERi0=" }),
  ]);
  const result = await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl, sleep: async ms => { sleeps.push(ms); }, intervalMs: 10 });
  assert.equal(result.status, "OK");
  assert.deepEqual(sleeps, [MIN_POLL_INTERVAL_MS, MIN_POLL_INTERVAL_MS]);
});

test("não ficou pronta no limite de tentativas: PENDING sem baixar nada", async () => {
  const fetchImpl = mockFetch(Array.from({ length: 3 }, () => reply({ status: "SEARCHING" })));
  const result = await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl, sleep: noSleep, maxAttempts: 3 });
  assert.equal(result.status, "PENDING");
  assert.equal(fetchImpl.calls.length, 3);
});

test("NOT_FOUND e ERROR interrompem sem baixar arquivos", async () => {
  assert.equal((await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl: mockFetch([reply({ status: "NOT_FOUND" })]), sleep: noSleep })).status, "NOT_FOUND");
  assert.equal((await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl: mockFetch([reply({ status: "ERROR" })]), sleep: noSleep })).status, "ERROR");
});

test("DANFE direto falha: converte o XML em PDF (gratuito) como alternativa", async () => {
  const fetchImpl = mockFetch([
    reply({ status: "OK" }), reply({ data: "<nfeProc/>" }), reply({}, 500), reply({ format: "BASE64", data: "JVBERi0=" }),
  ]);
  const result = await retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl, sleep: noSleep });
  assert.equal(result.pdfBase64, "JVBERi0=");
  const last = fetchImpl.calls.at(-1);
  assert.equal(last.method, "POST");
  assert.ok(last.url.endsWith("/fd/convert/xml-to-da"));
  assert.equal(last.body, "<nfeProc/>");
});

test("credencial recusada gera erro sem expor a chave", async () => {
  await assert.rejects(
    retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl: mockFetch([reply({}, 401)]), sleep: noSleep }),
    error => error instanceof ProviderError && error.code === "provider_auth" && !error.message.includes(API_KEY),
  );
  await assert.rejects(
    retrieveInvoice({ apiKey: "", key: KEY, fetchImpl: mockFetch([]), sleep: noSleep }),
    error => error.code === "provider_not_configured",
  );
});

test("falha de rede vira provider_unreachable", async () => {
  const fetchImpl = async () => { throw new TypeError("network"); };
  await assert.rejects(retrieveInvoice({ apiKey: API_KEY, key: KEY, fetchImpl, sleep: noSleep }), error => error.code === "provider_unreachable");
});

test("pdfBytesFromBase64 só aceita conteúdo com assinatura %PDF", () => {
  assert.equal(pdfBytesFromBase64("JVBERi0xLjQK")?.length, 9);
  assert.equal(pdfBytesFromBase64("data:application/pdf;base64,JVBERi0xLjQK")?.length, 9);
  assert.equal(pdfBytesFromBase64(btoa("<html>")), null);
  assert.equal(pdfBytesFromBase64(""), null);
});
