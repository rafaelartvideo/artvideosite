import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PUBLIC_INTAKE_HONEYPOT, buildIntakeGuard } from "./public-intake-guard.mjs";
import {
  HONEYPOT_FIELD, MIN_FILL_MS, checkHumanSignals, contactDigits, guardMessage,
  sanitizeRepairParams, sanitizeServicePayload, clientAddress, submissionFingerprintSource,
} from "../../../../supabase/functions/public-quote-intake/intake.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("o campo-isca do site e o da Edge Function têm o mesmo nome", () => {
  assert.equal(PUBLIC_INTAKE_HONEYPOT, HONEYPOT_FIELD);
  assert.deepEqual(buildIntakeGuard(1000, undefined), { started_at: 1000, artvideo_contact_url: "" });
});

test("cliente que preencheu com calma passa; robô rápido ou que preenche o campo oculto é recusado", () => {
  const now = 1_000_000;
  assert.deepEqual(checkHumanSignals(buildIntakeGuard(now - MIN_FILL_MS, ""), now), { ok: true });
  assert.equal(checkHumanSignals(buildIntakeGuard(now - 500, ""), now).reason, "too_fast");
  assert.equal(checkHumanSignals(buildIntakeGuard(now - 60_000, "http://spam"), now).reason, "honeypot");
  assert.equal(checkHumanSignals({}, now).reason, "stale");
  assert.equal(checkHumanSignals(buildIntakeGuard(now - 2 * 24 * 3600_000, ""), now).reason, "stale");
});

test("contato normalizado aceita WhatsApp ou telefone com 10 a 13 dígitos", () => {
  assert.equal(contactDigits("(11) 98888-7777", ""), "11988887777");
  assert.equal(contactDigits("", "+55 11 3333-4444"), "551133334444");
  assert.equal(contactDigits("123", ""), "");
});

test("parâmetros do reparo aceitam só chaves conhecidas, textos curtos e protocolo válido", () => {
  const base = { p_full_name: "Cliente", p_whatsapp: "11988887777", p_protocol: "ORC-42", p_customer_message: "TV sem imagem" };
  assert.deepEqual(sanitizeRepairParams(base), base);
  assert.equal(sanitizeRepairParams({ ...base, p_organization_id: "x" }), null);
  assert.equal(sanitizeRepairParams({ ...base, p_protocol: "ORC-0" }), null);
  assert.equal(sanitizeRepairParams({ ...base, p_full_name: "x".repeat(301) }), null);
  assert.equal(sanitizeRepairParams({ ...base, p_customer_message: { $: 1 } }), null);
});

test("envio de serviço exige objetos JSON e protocolo válido, com tamanho limitado", () => {
  const ok = { p_form: { nome: "Cliente" }, p_address: {}, p_selection: { variant_id: "v" }, p_protocol: "ORC-7" };
  assert.deepEqual(sanitizeServicePayload(ok), ok);
  assert.equal(sanitizeServicePayload({ ...ok, p_form: [] }), null);
  assert.equal(sanitizeServicePayload({ ...ok, p_protocol: "7" }), null);
  assert.equal(sanitizeServicePayload({ ...ok, p_form: { notes: "x".repeat(17_000) } }), null);
});

test("mensagens de bloqueio orientam o cliente sem expor a regra", () => {
  for (const reason of ["too_fast", "rate_contact", "rate_ip", "honeypot", "stale"]) {
    assert.ok(guardMessage(reason).length > 20);
  }
  assert.doesNotMatch(guardMessage("honeypot"), /isca|honeypot|robô/i);
});

test("o site não chama mais as RPCs públicas de orçamento diretamente", () => {
  const files = [
    "../infrastructure/public-quotes.repository.ts",
    "../infrastructure/quote-protocol.repository.ts",
    "../../public-services/infrastructure/service-booking.repository.ts",
  ];
  for (const file of files) {
    const source = read(file);
    assert.ok(source.includes("invokePublicQuoteIntake"), file);
    for (const rpc of ["submit_public_quote_request", "artvideo_next_quote_protocol_v1", "submit_public_service_quote_v1"]) {
      assert.ok(!source.includes(rpc), `${file} ainda chama ${rpc}`);
    }
  }
});

test("os dois assistentes enviam o campo oculto e o horário de abertura", () => {
  for (const file of ["../presentation/RepairQuoteWizard.tsx", "../../public-services/presentation/ServiceQuoteWizard.tsx"]) {
    const source = read(file);
    assert.ok(source.includes("<IntakeHoneypot"), file);
    assert.ok(source.includes("buildIntakeGuard(intakeStartedAt.current"), file);
  }
  const honeypot = read("../presentation/IntakeHoneypot.tsx");
  assert.ok(honeypot.includes('aria-hidden="true"'));
  assert.ok(honeypot.includes("tabIndex={-1}"));
  assert.ok(honeypot.includes('autoComplete="off"'));
});

test("limite por origem usa o IP da plataforma e ignora x-forwarded-for forjado", () => {
  const h = (entries) => new Headers(entries);
  assert.equal(clientAddress(h({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.1.1.1" })), "203.0.113.7");
  assert.equal(clientAddress(h({ "x-real-ip": "198.51.100.2" })), "198.51.100.2");
  assert.equal(clientAddress(h({ "x-forwarded-for": "9.9.9.9" })), "unknown");
});

test("reenvio idêntico é reconhecido; pedido diferente do mesmo cliente não", () => {
  const repair = { p_service_id: "s1", p_brand_id: "b1", p_customer_message: "TV  sem imagem" };
  const base = submissionFingerprintSource("submit_repair", "11988887777", repair, null);
  assert.equal(submissionFingerprintSource("submit_repair", "11988887777", { ...repair, p_customer_message: " tv sem imagem " }, null), base);
  assert.notEqual(submissionFingerprintSource("submit_repair", "11988887777", { ...repair, p_brand_id: "b2" }, null), base);
  assert.notEqual(submissionFingerprintSource("submit_repair", "11988887777", { ...repair, p_customer_message: "Som falhando" }, null), base);

  const selection = { variant_id: "v1", quantity: 1, date: "2026-12-20", slot: "manha", attendance_mode: "onsite", brand_name: "X" };
  const service = (sel, descricao = "") => submissionFingerprintSource("submit_service", "11988887777", null, { p_selection: sel, p_form: { descricao } });
  assert.equal(service({ ...selection, media_token_hash: "a".repeat(64) }), service({ ...selection, media_token_hash: "b".repeat(64) }));
  assert.equal(service({ slot: "manha", ...selection }), service(selection));
  assert.notEqual(service({ ...selection, date: "2026-12-21" }), service(selection));
  assert.notEqual(service(selection, "outro local"), service(selection));
});

test("envio simultâneo recebe aviso de aguardar; falha libera a reserva", () => {
  assert.match(guardMessage("in_progress"), /Aguarde alguns segundos/);
  const fn = read("../../../../supabase/functions/public-quote-intake/index.ts");
  assert.ok(fn.includes("clientAddress(req.headers)"));
  assert.ok(!fn.includes("x-forwarded-for"));
  assert.ok(fn.includes("p_fingerprint: fingerprint, p_protocol: protocol"));
  assert.ok(fn.includes('if (guard?.reason === "in_progress") return reply({ success: false, error: guardMessage("in_progress") }, 409);'));
  assert.equal(fn.split("await release();").length - 1, 3, "release no erro da RPC, na recusa e na exceção");
  const sql = read("../../../../supabase/migrations/20261218192000_public_quote_intake_rate_limits.sql");
  assert.ok(sql.includes("on conflict (bucket) do update"));
  assert.ok(sql.includes("returning true into v_claimed;"));
  assert.ok(sql.includes("create or replace function public.public_quote_intake_release_v1(p_fingerprint text, p_contact_key text)"));
});
