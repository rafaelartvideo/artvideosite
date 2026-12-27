// Executa o index.ts REAL com banco em memória e ponte WuzAPI simulada (sem rede, sem mensagem real).
// Limites, expiração, concorrência e uso único são testados no Postgres
// (scripts/customers/test_whatsapp_validation_pg.sh); aqui valem as regras da função.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { validationCodeHmac } from "../_shared/customer-whatsapp-validation.mjs";

const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER_ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const USER = "44444444-4444-4444-8444-444444444444";
const CONTEXT = "55555555-5555-4555-8555-555555555555";
const CUSTOMER = "66666666-6666-4666-8666-666666666666";
const PHONE = "5511912345678";
const SERVICE_KEY = "service-role-key-for-tests";

// ---------- banco em memória ----------
const state = {};
const reset = () => Object.assign(state, {
  touched: new Set(), rpcs: [], logs: [], startStatus: "ok", permissions: ["customers.edit"], challenge: null,
  tables: {
    organization_company_settings: [{ organization_id: ORG, customer_whatsapp_validation_enabled: true, name: "Assistência *Alfa*" }],
    organization_modules: [{ organization_id: ORG, module_key: "whatsapp", is_enabled: true }],
    whatsapp_channel_connections: [{ id: CHANNEL, organization_id: ORG, provider: "wuzapi", purpose: "service", state: "connected", webhook_ready: true, phone: "5511999990000" }],
    organizations: [{ id: ORG, name: "Alfa" }],
    union_whatsapp_system_notifications: [],
  },
});

function query(table) {
  state.touched.add(table);
  const filters = []; let mode = "select"; let payload; let opts = {}; let limit = Infinity;
  const rows = () => (state.tables[table] ??= []);
  const run = () => {
    const match = rows().filter((row) => filters.every((f) => row[f.column] === f.value));
    if (mode === "select") return match.slice(0, limit);
    if (mode === "upsert") {
      const key = opts.onConflict.split(",");
      if (rows().some((row) => key.every((k) => row[k] === payload[k]))) return [];
      const row = { id: crypto.randomUUID(), ...payload }; rows().push(row); return [row];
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
    then: (resolve) => resolve({ data: run(), error: null }),
  };
  return builder;
}

const rpc = async (name, args) => {
  state.rpcs.push({ name, args: structuredClone(args) });
  if (name === "employee_crm_access_guard_v1") return { data: { allowed: true }, error: null };
  if (name === "wa_validation_start_v1") {
    if (state.startStatus !== "ok") return { data: { status: state.startStatus, retry_after: 42 }, error: null };
    state.challenge = { id: args.p_challenge_id, hmac: args.p_code_hmac, phone: args.p_phone, status: "sending" };
    return { data: { status: "ok" }, error: null };
  }
  if (name === "wa_validation_mark_send_v1") {
    state.challenge.status = args.p_result === "failed" ? "failed" : "active";
    return { data: true, error: null };
  }
  if (name === "wa_validation_verify_v1") {
    if (args.p_code_hmac !== state.challenge?.hmac) return { data: { status: "invalid_code", attempts_left: 4 }, error: null };
    state.challenge.proofHash = args.p_proof_hash;
    return { data: { status: "verified", applied: false, validated_at: "2026-12-23T12:00:00Z" }, error: null };
  }
  return { data: true, error: null };
};

// ---------- ponte simulada ----------
const bridge = { calls: [], numberCheck: null, sendText: null };
const okNumber = (body) => ({ ok: true, status: "verified", distinct_identities: false,
  matches: [{ query: body.body_text, phone: body.body_text, jid: body.body_text + "@s.whatsapp.net" }] });
const fetchStub = async (_url, init) => {
  const body = JSON.parse(init.body);
  bridge.calls.push({ ...body, notificationsAtCall: structuredClone(state.tables.union_whatsapp_system_notifications) });
  const reply = body.action === "number_check" ? await (bridge.numberCheck ?? okNumber)(body)
    : await (bridge.sendText ?? ((b) => ({ ok: true, provider_message_id: b.client_message_id.replaceAll("-", "").toUpperCase() })))(body);
  if (reply instanceof Error) throw reply;
  return { ok: true, status: 200, json: async () => reply };
};

let handler;
const env = {
  SUPABASE_URL: "https://project.example", SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, SUPABASE_ANON_KEY: "public",
  UNION_WUZAPI_BRIDGE_URL: "https://bridge.example/union", UNION_WUZAPI_BRIDGE_SECRET: "b".repeat(40),
};
{
  const dir = mkdtempSync(join(tmpdir(), "wa-validation-flow-"));
  const fake = join(dir, "fake-supabase.mjs");
  writeFileSync(fake, "export const createClient = (url, key, options) => globalThis.__fakeClient(key, options);");
  const out = join(dir, "function.mjs");
  await build({
    entryPoints: [fileURLToPath(new URL("./index.ts", import.meta.url))],
    outfile: out, bundle: true, format: "esm", platform: "node", logLevel: "silent",
    alias: { "npm:@supabase/supabase-js@2.112.3": fake },
  });
  globalThis.Deno = { env: { get: (name) => env[name] }, serve: (fn) => { handler = fn; } };
  globalThis.__fakeClient = (key, options) => ({
    from: query,
    rpc: key === SERVICE_KEY ? rpc : async (_name, args) => ({
      data: args.p_organization_id === ORG ? state.permissions.map((permission_key) => ({ permission_key })) : [], error: null,
    }),
    auth: { getUser: async () => options?.global?.headers?.Authorization === "Bearer good"
      ? { data: { user: { id: USER } }, error: null }
      : { data: { user: null }, error: new Error("invalid") } },
  });
  await import(pathToFileURL(out).href);
}
globalThis.fetch = fetchStub;
const originalError = console.error;
console.error = (...args) => { state.logs.push(args.join(" ")); };
test.after(() => { console.error = originalError; });

async function call(body, { token = "good" } = {}) {
  const response = await handler(new Request("https://project.example/functions/v1/customer-whatsapp-validation", {
    method: "POST", body: JSON.stringify(body), headers: { Authorization: "Bearer " + token },
  }));
  return { status: response.status, body: await response.json() };
}
const sendBody = (over = {}) => ({ action: "send", organization_id: ORG, context_id: CONTEXT, phone: "(11) 91234-5678", customer_ref: CUSTOMER, ...over });
const resetAll = () => { reset(); bridge.calls = []; bridge.numberCheck = null; bridge.sendText = null; };
const sentText = () => bridge.calls.find((item) => item.action === "send_text").body_text;
const sentCode = () => /\*([0-9]{4})\*/.exec(sentText())[1];

test("envio: texto fixo com o nome da empresa, Id reservado antes e código fora da resposta, do banco e do log", async () => {
  resetAll();
  const result = await call(sendBody());
  assert.equal(result.body.ok, true);
  assert.equal(result.body.expires_in, 300);
  assert.equal(result.body.resend_in, 60);
  const code = sentCode();
  assert.equal(sentText(), `Olá! Estamos confirmando seu número de WhatsApp para o cadastro na *Assistência Alfa*.\n\nSeu código de verificação é: *${code}*\n\nInforme este código ao atendente responsável pelo seu cadastro.\n\nO código é válido por 5 minutos.`);
  assert.equal(/https?:/.test(sentText()), false);
  assert.equal(bridge.calls[1].notificationsAtCall.length, 1);
  assert.equal(bridge.calls[1].notificationsAtCall[0].status, "sending");
  const [row] = state.tables.union_whatsapp_system_notifications;
  assert.equal(row.source, "union-customer-validation");
  assert.equal(row.status, "sent");
  assert.equal(state.challenge.status, "active");
  const stored = JSON.stringify([result.body, state.tables, state.rpcs, state.logs]);
  assert.equal(new RegExp(`"${code}"|\\*${code}\\*`).test(stored), false, "o código não é devolvido nem gravado");
  // Nem o resumo gravado permite descobrir os 4 dígitos.
  const { createHash } = await import("node:crypto");
  assert.notEqual(row.body_sha256, createHash("sha256").update(sentText()).digest("hex"));
  assert.equal(row.body_sha256, createHash("sha256").update(sentText().replace(code, "****")).digest("hex"));
});

test("envio nunca toca em conversa, mensagem, protocolo, atendimento ou fila", async () => {
  resetAll();
  await call(sendBody());
  assert.deepEqual([...state.touched].sort(), ["organization_company_settings", "organization_modules",
    "union_whatsapp_system_notifications", "whatsapp_channel_connections"]);
  assert.deepEqual(bridge.calls.map((item) => item.action), ["number_check", "send_text"]);
});

test("configuração desativada, módulo desligado, sem canal ou desconectado: nada é criado nem enviado", async () => {
  const cases = [
    ["disabled", () => { state.tables.organization_company_settings[0].customer_whatsapp_validation_enabled = false; }],
    ["integration_unavailable", () => { state.tables.organization_modules[0].is_enabled = false; }],
    ["channel_unavailable", () => { state.tables.whatsapp_channel_connections[0].state = "disconnected"; }],
    ["channel_unavailable", () => { state.tables.whatsapp_channel_connections = []; }],
    ["channel_unavailable", () => { state.tables.whatsapp_channel_connections[0].organization_id = OTHER_ORG; }],
  ];
  for (const [error, arrange] of cases) {
    resetAll(); arrange();
    assert.deepEqual((await call(sendBody())).body, { ok: false, error });
    assert.equal(bridge.calls.length, 0);
    assert.equal(state.rpcs.some((item) => item.name === "wa_validation_start_v1"), false);
  }
});

test("autenticação, permissão e empresa informada pelo navegador", async () => {
  resetAll();
  assert.equal((await call(sendBody(), { token: "forjado" })).status, 401);
  assert.equal((await call(sendBody({ organization_id: OTHER_ORG }))).status, 403);
  state.permissions = ["orders.view"];
  assert.equal((await call(sendBody())).status, 403);
  assert.equal(bridge.calls.length, 0);
});

test("número fora do WhatsApp ou consulta inconclusiva: desafio marcado como falho e nada enviado", async () => {
  for (const [numberCheck, error] of [
    [() => ({ ok: true, status: "not_registered", matches: [] }), "not_registered"],
    [() => new Error("rede"), "verification_unavailable"],
  ]) {
    resetAll(); bridge.numberCheck = numberCheck;
    assert.equal((await call(sendBody())).body.error, error);
    assert.equal(state.challenge.status, "failed");
    assert.equal(bridge.calls.some((item) => item.action === "send_text"), false);
  }
});

test("falha de envio: sem ponte é falha; resultado duvidoso mantém o código e avisa", async () => {
  resetAll();
  bridge.sendText = () => new Error("timeout");
  const doubtful = await call(sendBody());
  assert.equal(doubtful.body.ok, true);
  assert.equal(doubtful.body.unconfirmed, true);
  assert.equal(state.challenge.status, "active");
  assert.equal(state.tables.union_whatsapp_system_notifications[0].status, "unknown");

  resetAll();
  bridge.numberCheck = (body) => { env.UNION_WUZAPI_BRIDGE_URL = ""; return okNumber(body); };
  const failed = await call(sendBody());
  env.UNION_WUZAPI_BRIDGE_URL = "https://bridge.example/union";
  assert.deepEqual(failed.body, { ok: false, error: "send_failed" });
  assert.equal(state.challenge.status, "failed");
});

test("intervalo de reenvio e limites vêm do banco e nada é enviado", async () => {
  for (const status of ["cooldown", "rate_limited", "attempts_limited"]) {
    resetAll(); state.startStatus = status;
    const result = await call(sendBody());
    assert.deepEqual(result.body, { ok: false, error: status, retry_after: 42 });
    assert.equal(bridge.calls.length, 0);
  }
});

test("validação: código certo devolve comprovação (banco só guarda o hash); errado informa tentativas", async () => {
  resetAll();
  const sent = await call(sendBody({ customer_ref: null }));
  const code = sentCode();
  const verify = (value) => call({ action: "verify", organization_id: ORG, context_id: CONTEXT, challenge_id: sent.body.challenge_id, phone: "11 91234-5678", code: value });
  const wrong = String((Number(code) + 1) % 10000).padStart(4, "0");
  assert.deepEqual((await verify(wrong)).body, { ok: false, error: "invalid_code", attempts_left: 4 });
  const right = await verify(code);
  assert.equal(right.body.ok, true);
  assert.match(right.body.proof, /^[a-f0-9]{64}$/);
  assert.notEqual(state.challenge.proofHash, right.body.proof);
});

test("código iniciado em zero é aceito como texto; formatos inválidos são recusados antes do banco", async () => {
  resetAll();
  const challengeId = crypto.randomUUID();
  state.challenge = { id: challengeId, status: "active",
    hmac: await validationCodeHmac(SERVICE_KEY, { challengeId, organizationId: ORG, phone: PHONE, code: "0042" }) };
  const base = { action: "verify", organization_id: ORG, context_id: CONTEXT, challenge_id: challengeId, phone: PHONE };
  assert.equal((await call({ ...base, code: "0042" })).body.ok, true);
  for (const code of ["42", "004a", "00420", ""]) {
    assert.equal((await call({ ...base, code })).status, 400);
  }
});

test("o navegador não consegue declarar um número como validado", async () => {
  resetAll();
  for (const action of ["mark_validated", "validate", "apply"]) {
    assert.equal((await call({ ...sendBody(), action, validated: true })).status, 400);
  }
  const verify = await call({ action: "verify", organization_id: ORG, context_id: CONTEXT, challenge_id: crypto.randomUUID(), phone: PHONE, code: "1234", validated: true });
  assert.equal(verify.body.ok, false);
});
