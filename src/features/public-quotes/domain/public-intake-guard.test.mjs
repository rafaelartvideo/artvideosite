import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PUBLIC_INTAKE_HONEYPOT, buildIntakeGuard } from "./public-intake-guard.mjs";
import {
  HONEYPOT_FIELD, MIN_FILL_MS, checkHumanSignals, contactDigits, guardMessage,
  sanitizeRepairParams, sanitizeServicePayload,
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
