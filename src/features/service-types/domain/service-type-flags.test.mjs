import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flagLocks, persistedFlags, setDisposal, setQuoteWorkflow, setWarrantyService } from "./service-type-flags.mjs";

const base = { is_disposal: false, quote_workflow_enabled: false, generates_warranty: false, is_warranty_service: false, enable_payment_proof_on_completion: true, enable_delivery_evidence_on_completion: false };

test("ativar garantia desliga e bloqueia o fluxo de orçamento", () => {
  const quote = setQuoteWorkflow(base, true);
  assert.equal(quote.quote_workflow_enabled, true);
  const warranty = setWarrantyService({ ...quote, generates_warranty: true }, false);
  const next = setWarrantyService({ ...base, quote_workflow_enabled: false }, true);
  assert.equal(next.is_warranty_service, true);
  assert.equal(next.quote_workflow_enabled, false);
  assert.deepEqual(flagLocks(next), { quoteLocked: true, warrantyLocked: false });
  assert.equal(setQuoteWorkflow(next, true), next, "orçamento não liga enquanto a garantia está ativa");
  assert.equal(warranty.is_warranty_service, false);
});

test("ativar orçamento desliga e bloqueia a garantia; desativar libera a outra", () => {
  const quote = setQuoteWorkflow(base, true);
  assert.deepEqual(flagLocks(quote), { quoteLocked: false, warrantyLocked: true });
  assert.equal(setWarrantyService(quote, true), quote, "garantia não liga enquanto o orçamento está ativo");
  const released = setQuoteWorkflow(quote, false);
  assert.deepEqual(flagLocks(released), { quoteLocked: false, warrantyLocked: false });
  const warranty = setWarrantyService(released, true);
  assert.equal(setWarrantyService(warranty, false).is_warranty_service, false);
  assert.deepEqual(flagLocks(setWarrantyService(warranty, false)), { quoteLocked: false, warrantyLocked: false });
});

test("ambos podem ficar desligados e nunca ficam ligados juntos", () => {
  assert.deepEqual(flagLocks(base), { quoteLocked: false, warrantyLocked: false });
  for (const quote of [false, true]) for (const warranty of [false, true]) {
    const flags = persistedFlags({ ...base, quote_workflow_enabled: quote, is_warranty_service: warranty, generates_warranty: true });
    assert.equal(flags.quote_workflow_enabled && flags.is_warranty_service, false);
  }
});

test("descarte limpa orçamento e garantia; certificado só existe com orçamento", () => {
  const disposal = setDisposal({ ...base, is_warranty_service: true }, true);
  assert.equal(disposal.is_warranty_service, false);
  assert.equal(setWarrantyService(disposal, true), disposal);
  assert.equal(persistedFlags({ ...base, is_warranty_service: true, generates_warranty: true }).generates_warranty, false);
  assert.equal(persistedFlags({ ...base, quote_workflow_enabled: true, generates_warranty: true }).generates_warranty, true);
});

const panel = readFileSync("src/features/service-types/presentation/ServiceTypesAdminPanel.tsx", "utf8");
const migration = readFileSync("supabase/migrations/20261223212640_service_type_warranty_service.sql", "utf8").replace(/\r\n/g, "\n"); // CRLF no checkout do Windows

test("tela: dois toggles, avisos com cadeado e sem modal ou toast", () => {
  assert.ok(panel.includes('label="Atendimento em garantia"'));
  assert.ok(panel.indexOf('label="Habilitar fluxo de orçamento"') < panel.indexOf('label="Atendimento em garantia"'));
  assert.ok(panel.includes("Indisponível para atendimentos em garantia."));
  assert.ok(panel.includes("Indisponível quando o fluxo de orçamento está ativo."));
  assert.ok(panel.includes("<Lock "));
  assert.ok(panel.includes("disabled={saving || flagLocks(form).quoteLocked}"));
  assert.ok(panel.includes("disabled={saving || flagLocks(form).warrantyLocked}"));
  assert.ok(panel.includes("...persistedFlags(form)"));
  assert.ok(!/LockedOptionHint[^\n]*notifyAdmin|ConfirmDialog[^\n]*LockedOptionHint/.test(panel));
});

test("banco: coluna explícita, exclusividade por CHECK e backfill estrutural (nunca pelo nome)", () => {
  assert.ok(migration.includes("add column if not exists is_warranty_service boolean not null default false"));
  assert.ok(migration.includes("service_types_warranty_service_exclusive"));
  assert.ok(migration.includes("not is_warranty_service\n        or (not quote_workflow_enabled and not is_disposal)"));
  assert.ok(migration.includes("and not charge_customer"));
  assert.ok(!/\b(title|ilike|like)\b[^\n]*garantia/i.test(migration.split("-- Exclusividade")[0].replace(/--[^\n]*/g, "")), "backfill não usa o nome");
  assert.ok(migration.includes("load_service_types_configuration_v1") && migration.includes("load_orders_reference_data_v1"));
});
