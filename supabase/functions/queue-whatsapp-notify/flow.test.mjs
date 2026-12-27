// Executa o index.ts REAL da função com banco em memória e ponte WuzAPI simulada (sem rede, sem mensagem real).
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { signEnvelope } from "../_shared/queue-whatsapp-notify.mjs";

const SECRET = "k".repeat(48);
const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER_ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const TOKEN = "33333333-3333-4333-8333-333333333333";
const ACCOUNT = "5511999990000";

// ---------- banco em memória com a parte do cliente Supabase que a função usa ----------
const state = { tables: {}, touched: new Set(), log: [] };
const reset = () => {
  state.touched = new Set(); state.log = [];
  state.tables = {
    queue_integration_settings: [{ organization_id: ORG, enabled: true }],
    whatsapp_channel_connections: [{ id: CHANNEL, organization_id: ORG, provider: "wuzapi", purpose: "service", state: "connected", webhook_ready: true, phone: ACCOUNT, last_connected_at: "2026-12-02T00:00:00Z" }],
    union_whatsapp_contacts: [],
    union_whatsapp_system_notifications: [],
  };
};
function query(table) {
  state.touched.add(table);
  const filters = []; let mode = "select"; let payload; let opts = {}; let limit = Infinity;
  const rows = () => (state.tables[table] ??= []);
  const run = () => {
    const match = rows().filter((row) => filters.every((f) => row[f.column] === f.value));
    if (mode === "select") return match.slice(0, limit);
    if (mode === "upsert") {
      const key = opts.onConflict.split(",");
      const duplicate = rows().find((row) => key.every((k) => row[k] === payload[k]));
      if (duplicate) return [];
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...payload }; rows().push(row); return [row];
    }
    for (const row of match) Object.assign(row, payload);
    return match;
  };
  const builder = {
    select() { return builder; },
    eq(column, value) { filters.push({ column, value }); return builder; },
    order() { return builder; },
    limit(n) { limit = n; return builder; },
    upsert(row, options) { mode = "upsert"; payload = row; opts = options; return builder; },
    update(row) { mode = "update"; payload = row; return builder; },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve) => resolve({ data: run(), error: null }),
  };
  return builder;
}

// ---------- ponte simulada ----------
const bridge = { calls: [], numberCheck: null, sendText: null };
const okNumber = (body) => ({ ok: true, requested: body.body_text, status: "verified", distinct_identities: false,
  matches: [{ query: body.body_text, phone: body.body_text, jid: body.body_text + "@s.whatsapp.net" }] });
const fetchStub = async (url, init) => {
  assert.equal(String(url), "https://bridge.example/union");
  const body = JSON.parse(init.body);
  // Mesmo envelope assinado da ponte real.
  assert.equal(init.headers["X-Union-Signature"], await signEnvelope("b".repeat(40), init.headers["X-Union-Timestamp"], init.headers["X-Union-Nonce"], init.body));
  bridge.calls.push({ ...body, rowAtCall: structuredClone(state.tables.union_whatsapp_system_notifications) });
  const reply = body.action === "number_check" ? await (bridge.numberCheck ?? okNumber)(body) : await (bridge.sendText ?? ((b) => ({ ok: true, provider_message_id: b.client_message_id.replaceAll("-", "").toUpperCase() })))(body);
  if (reply instanceof Error) throw reply;
  return { ok: reply.ok !== false, status: reply.status ?? 200, json: async () => reply };
};

// ---------- carrega o index.ts real ----------
let handler;
async function load() {
  const dir = mkdtempSync(join(tmpdir(), "notify-flow-"));
  const fake = join(dir, "fake-supabase.mjs");
  writeFileSync(fake, "export const createClient = () => globalThis.__fakeClient;");
  const out = join(dir, "function.mjs");
  await build({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
    alias: { "npm:@supabase/supabase-js@2.112.3": fake },
  });
  const env = { SUPABASE_URL: "https://project.example", SUPABASE_SERVICE_ROLE_KEY: "service", QUEUE_NOTIFY_SHARED_SECRET: SECRET,
    UNION_WUZAPI_BRIDGE_URL: "https://bridge.example/union", UNION_WUZAPI_BRIDGE_SECRET: "b".repeat(40) };
  globalThis.Deno = { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn; } };
  globalThis.__fakeClient = { from: query };
  await import(pathToFileURL(out).href);
  return env;
}
const env = await load();
globalThis.fetch = fetchStub;

async function send(overrides = {}, { secret = SECRET } = {}) {
  const body = JSON.stringify({ action: "ticket_issued", organization_id: ORG, idempotency_key: "ticket:" + crypto.randomUUID() + ":issued",
    phone: "(11) 91234-5678", ticket_number: "C-008", tracking_url: `https://fila.unionworld.com.br/acompanhar/${TOKEN}`, ...overrides });
  const ts = String(Date.now()); const nonce = crypto.randomUUID();
  const response = await handler(new Request("https://project.example/functions/v1/queue-whatsapp-notify", { method: "POST", body, headers: {
    "x-union-timestamp": ts, "x-union-nonce": nonce, "x-union-signature": await signEnvelope(secret, ts, nonce, body) } }));
  return { status: response.status, body: await response.json(), raw: JSON.parse(body) };
}
const rowsOf = () => state.tables.union_whatsapp_system_notifications;
const resetAll = () => { reset(); bridge.calls = []; bridge.numberCheck = null; bridge.sendText = null; };

test("envio completo: Id reservado antes de falar com a ponte, texto com link individual e registro final", async () => {
  resetAll();
  const result = await send();
  assert.deepEqual([result.status, result.body], [200, { ok: true, delivered: true }]);
  assert.deepEqual(bridge.calls.map((call) => call.action), ["number_check", "send_text"]);
  const [check, sendCall] = bridge.calls;
  assert.equal(check.body_text, "5511912345678");
  assert.equal(sendCall.chat_jid, "5511912345678@s.whatsapp.net");
  assert.equal(sendCall.organization_id, ORG);
  assert.equal(sendCall.connection_id, CHANNEL);
  // O eco do WuzAPI é reconhecido porque a linha já existia (status sending) quando a mensagem saiu.
  assert.equal(sendCall.rowAtCall.length, 1);
  assert.equal(sendCall.rowAtCall[0].status, "sending");
  assert.equal(sendCall.rowAtCall[0].provider_message_id, sendCall.client_message_id.replaceAll("-", "").toUpperCase());
  assert.equal(sendCall.body_text, `Olá! Sua senha é *C-008*.\n\nAcompanhe sua posição na fila e aguarde sua chamada pelo link abaixo:\n\nhttps://fila.unionworld.com.br/acompanhar/${TOKEN}`);
  assert.equal(rowsOf()[0].status, "sent");
  assert.ok(rowsOf()[0].sent_at);
  assert.equal(rowsOf()[0].organization_id, ORG);
  assert.equal(rowsOf()[0].channel_id, CHANNEL);
});

test("nunca toca em conversa, mensagem, protocolo ou fila (só 4 tabelas)", async () => {
  resetAll();
  await send();
  assert.deepEqual([...state.touched].sort(), ["queue_integration_settings", "union_whatsapp_contacts", "union_whatsapp_system_notifications", "whatsapp_channel_connections"]);
});

test("a mesma notificação não é enviada duas vezes", async () => {
  resetAll();
  const first = await send();
  const again = await send({ idempotency_key: first.raw.idempotency_key });
  assert.deepEqual(again.body, { ok: true, delivered: true, duplicate: true });
  assert.equal(bridge.calls.filter((call) => call.action === "send_text").length, 1);
  assert.equal(rowsOf().length, 1);
});

test("celular sem nono dígito é consultado na forma canônica e enviado para a identidade confirmada", async () => {
  resetAll();
  bridge.numberCheck = () => ({ ok: true, status: "verified", distinct_identities: false,
    matches: [{ query: "551181234567", phone: "551181234567", jid: "551181234567@s.whatsapp.net" }] });
  const result = await send({ phone: "11 8123-4567" });
  assert.equal(result.body.delivered, true);
  assert.equal(bridge.calls[0].body_text, "5511981234567");
  assert.equal(bridge.calls[1].chat_jid, "551181234567@s.whatsapp.net");
  assert.equal(rowsOf()[0].recipient_phone, "5511981234567");
});

test("usa o nome cadastrado da empresa na saudação", async () => {
  resetAll();
  state.tables.union_whatsapp_contacts.push({ organization_id: ORG, channel_id: CHANNEL, account_phone: ACCOUNT, chat_jid: "5511912345678@s.whatsapp.net", display_name: "rafael lima" });
  await send();
  assert.ok(bridge.calls[1].body_text.startsWith("Olá, Rafael! Sua senha é *C-008*."));
});

test("empresa sem integração ativa ou sem canal conectado: nada é enviado e nada é gravado", async () => {
  resetAll();
  assert.deepEqual((await send({ organization_id: OTHER_ORG })).body, { ok: true, delivered: false, reason: "integration_disabled" });
  state.tables.whatsapp_channel_connections[0].state = "disconnected";
  assert.deepEqual((await send()).body, { ok: true, delivered: false, reason: "channel_unavailable" });
  state.tables.whatsapp_channel_connections[0].state = "connected";
  state.tables.whatsapp_channel_connections[0].purpose = "marketing";
  assert.equal((await send()).body.reason, "channel_unavailable");
  assert.equal(bridge.calls.length, 0);
  assert.equal(rowsOf().length, 0);
});

test("canal de outra empresa nunca é usado", async () => {
  resetAll();
  state.tables.whatsapp_channel_connections[0].organization_id = OTHER_ORG;
  assert.equal((await send()).body.reason, "channel_unavailable");
  assert.equal(bridge.calls.length, 0);
});

test("número fora do WhatsApp ou consulta inconclusiva: sem registro e sem envio", async () => {
  resetAll();
  bridge.numberCheck = () => ({ ok: true, status: "not_registered", matches: [] });
  assert.equal((await send()).body.reason, "not_registered");
  bridge.numberCheck = () => new Error("rede");
  assert.equal((await send()).body.reason, "verification_unavailable");
  assert.equal(bridge.calls.some((call) => call.action === "send_text"), false);
  assert.equal(rowsOf().length, 0);
});

test("envio sem confirmação fica pendente e nunca é repetido automaticamente", async () => {
  resetAll();
  bridge.sendText = () => new Error("timeout");
  const first = await send();
  assert.deepEqual(first.body, { ok: true, delivered: false, reason: "pending_confirmation" });
  assert.equal(rowsOf()[0].status, "unknown");
  bridge.sendText = null;
  const retry = await send({ idempotency_key: first.raw.idempotency_key });
  assert.deepEqual(retry.body, { ok: true, delivered: false, reason: "pending_confirmation" });
  assert.equal(bridge.calls.filter((call) => call.action === "send_text").length, 1);
});

test("ponte sem configuração: nada é reservado e uma nova tentativa com a mesma chave funciona", async () => {
  resetAll();
  const key = "ticket:" + crypto.randomUUID() + ":issued";
  env.UNION_WUZAPI_BRIDGE_URL = "";
  const failed = await send({ idempotency_key: key });
  env.UNION_WUZAPI_BRIDGE_URL = "https://bridge.example/union";
  assert.equal(failed.body.delivered, false);
  // Sem ponte, a consulta falha antes de reservar o Id: nenhuma linha fica presa.
  assert.equal(rowsOf().length, 0);
  const retry = await send({ idempotency_key: key });
  assert.equal(retry.body.delivered, true);
  assert.equal(rowsOf().length, 1);
});

test("requisições inválidas não chegam ao banco nem à ponte", async () => {
  resetAll();
  assert.equal((await send({}, { secret: "x".repeat(48) })).status, 401);
  assert.equal((await send({ tracking_url: "https://evil.example/acompanhar/" + TOKEN })).status, 400);
  assert.equal((await send({ phone: "(11) 3812-3456" })).status, 400);
  assert.equal((await send({ ticket_number: "C-008 http://x.co" })).status, 400);
  assert.equal(state.touched.size, 0);
  assert.equal(bridge.calls.length, 0);
});
