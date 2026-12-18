import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildServiceTrackingUrl,
  normalizePhoneLast4,
  parseServiceTrackingToken,
} from "./service-tracking-link.mjs";
import { clientAddress, normalizeLegacyLookup } from "../../../../supabase/functions/service-order-tracking/lookup.mjs";

const TOKEN = "3f2b8c1e-9a4d-4b7e-8c21-5d6f7a8b9c0d";

test("extrai o token do link, do hash e do UUID puro", () => {
  assert.equal(parseServiceTrackingToken(TOKEN.toUpperCase()), TOKEN);
  assert.equal(parseServiceTrackingToken("#acompanhar-servico&os=" + TOKEN), TOKEN);
  assert.equal(parseServiceTrackingToken("https://eletronicaartvideo.com.br/#acompanhar-servico&os=" + TOKEN), TOKEN);
});

test("número de OS, PIN e token de pedido da loja não viram token de OS", () => {
  assert.equal(parseServiceTrackingToken("715"), "");
  assert.equal(parseServiceTrackingToken("1234"), "");
  assert.equal(parseServiceTrackingToken("#acompanhar-servico&c=" + "a".repeat(64)), "");
  assert.equal(parseServiceTrackingToken("#acompanhar-servico&os=" + TOKEN + "x"), "");
});

test("monta o link privado só com token válido", () => {
  assert.equal(buildServiceTrackingUrl(TOKEN), "https://eletronicaartvideo.com.br/#acompanhar-servico&os=" + TOKEN);
  assert.equal(buildServiceTrackingUrl(TOKEN, "http://localhost:5173/"), "http://localhost:5173/#acompanhar-servico&os=" + TOKEN);
  assert.equal(buildServiceTrackingUrl("715"), "");
});

test("final do telefone aceita máscara e exige 4 dígitos", () => {
  assert.equal(normalizePhoneLast4(" 12-34 "), "1234");
  assert.equal(normalizePhoneLast4("123"), "");
  assert.equal(normalizePhoneLast4("12345"), "");
});

test("Edge Function normaliza a consulta legada", () => {
  assert.deepEqual(normalizeLegacyLookup({ os_number: " os-715 ", phone_last4: "(12) 34" }),
    { ok: true, osNumber: "715", phoneLast4: "1234" });
  assert.equal(normalizeLegacyLookup({ os_number: "694r1", phone_last4: "1234" }).osNumber, "694R1");
  assert.equal(normalizeLegacyLookup({ os_number: "", phone_last4: "1234" }).ok, false);
  assert.equal(normalizeLegacyLookup({ os_number: "715", phone_last4: "12" }).ok, false);
  assert.equal(normalizeLegacyLookup({ os_number: "715;drop", phone_last4: "1234" }).ok, false);
});

test("o site não consulta mais a OS só pelo número", () => {
  const repo = readFileSync(new URL("../infrastructure/service-tracking.repository.ts", import.meta.url), "utf8");
  assert.ok(!repo.includes("track_service_order\""), "a RPC legada não deve ser chamada pelo site");
  assert.ok(repo.includes("track_service_order_by_token_v1"));
  assert.ok(repo.includes("service-order-tracking"));
  const section = readFileSync(new URL("../presentation/ServiceTrackingSection.tsx", import.meta.url), "utf8");
  assert.ok(section.includes("artvideo-os-phone-last4"), "campo do final do telefone");
  assert.ok(section.includes("parseServiceTrackingToken"), "abre links privados de OS");
});

test("limite de tentativas usa o IP da plataforma e ignora x-forwarded-for forjado", () => {
  const h = (entries) => new Headers(entries);
  assert.equal(clientAddress(h({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" })), "203.0.113.7");
  assert.equal(clientAddress(h({ "x-real-ip": "198.51.100.2", "x-forwarded-for": "1.1.1.1" })), "198.51.100.2");
  assert.equal(clientAddress(h({ "x-forwarded-for": "9.9.9.9, 203.0.113.7" })), "unknown");
  const fn = readFileSync("supabase/functions/service-order-tracking/index.ts", "utf8");
  assert.ok(fn.includes("const remote = clientAddress(req.headers);"));
  assert.ok(!fn.includes("x-forwarded-for"));
});

test("migration não cria índice duplicado para tracking_token", () => {
  const sql = readFileSync("supabase/migrations/20261218191000_secure_public_service_order_tracking.sql", "utf8");
  assert.ok(!sql.includes("create index if not exists service_orders_tracking_token_idx"));
});
