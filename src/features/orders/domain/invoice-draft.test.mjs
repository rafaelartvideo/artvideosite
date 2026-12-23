import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transformWithEsbuild } from "vite";

const compiled = await transformWithEsbuild(
  readFileSync("src/features/orders/domain/invoice-draft.ts", "utf8").replace(/^import type .*$/gm, ""),
  "invoice-draft.ts", { loader: "ts", format: "esm" },
);
const { planEquipmentApplication, shouldOfferInvoiceField, invoiceRequirementError, isWarrantyServiceType } = await import(`data:text/javascript;base64,${Buffer.from(compiled.code).toString("base64")}`);

const catalog = {
  types: [{ id: "t-tv", name: "Smart TV" }, { id: "t-cel", name: "Celular" }],
  brands: [{ id: "b-sam", name: "Samsung", equipment_type_id: "t-tv" }, { id: "b-moto", name: "Motorola", equipment_type_id: "t-cel" }],
  models: [{ id: "m-1", name: "UN55AU7700", equipment_brand_id: "b-sam" }],
};
const emptyForm = { equipment_type_id: "", equipment_brand_id: "", equipment_model_id: "", serial_number: "", technicalValues: {} };
const full = {
  type: { id: "t-tv", name: "Smart TV", confidence: "exact" },
  brand: { id: "b-sam", name: "Samsung", confidence: "exact" },
  model: { id: "m-1", name: "UN55AU7700", confidence: "exact" },
  productCode: "A100", ean: "", serial: null, technicalValues: { "f-cod": "A100" }, relevant: true,
};

test("formulário vazio + correspondência completa: seleciona equipamento, marca, modelo e campos extras", () => {
  const plan = planEquipmentApplication(emptyForm, full, catalog, { replace: false });
  assert.equal(plan.patch.equipment_type_id, "t-tv");
  assert.equal(plan.patch.equipment_brand_id, "b-sam");
  assert.equal(plan.patch.equipment_model_id, "m-1");
  assert.deepEqual(plan.technicalValues, { "f-cod": "A100" });
  assert.deepEqual(plan.divergences, []);
  assert.deepEqual(plan.pending, []);
});

test("sem correspondência: o texto vai para o campo de busca e fica pendente de confirmação", () => {
  const suggestion = { ...full, type: { id: "t-tv", name: "Smart TV", confidence: "exact" }, brand: { id: null, name: "Acer", confidence: "likely" }, model: { id: null, name: "A515-57", confidence: "likely" }, technicalValues: {} };
  const plan = planEquipmentApplication(emptyForm, suggestion, catalog, { replace: false });
  assert.equal(plan.patch.equipment_type_id, "t-tv");
  assert.equal(plan.patch.equipment_brand_id, "");
  assert.equal(plan.patch.equipment_brand_search, "Acer");
  assert.ok(plan.pending.some(item => item.startsWith("Marca: Acer")));
  assert.ok(plan.pending.some(item => item.startsWith("Modelo: A515-57")));
  assert.equal(plan.patch.equipment_model_search, "A515-57", "o modelo sugerido aguarda no campo, sem criar registro");
  assert.equal(plan.patch.equipment_model_id, "");
});

test("tipo inexistente no cadastro vira texto de busca no campo Equipamento", () => {
  const suggestion = { ...full, type: { id: null, name: "Notebook", confidence: "likely" }, brand: { id: null, name: "Acer", confidence: "likely" }, model: null, technicalValues: {} };
  const plan = planEquipmentApplication(emptyForm, suggestion, catalog, { replace: false });
  assert.equal(plan.patch.equipment_type_id, "");
  assert.equal(plan.patch.equipment_type_search, "Notebook");
  assert.deepEqual(plan.technicalValues, {});
});

test("campo já preenchido pelo funcionário não é sobrescrito sem confirmação; divergência é apresentada", () => {
  const filled = { ...emptyForm, equipment_type_id: "t-cel", equipment_brand_id: "b-moto" };
  const plan = planEquipmentApplication(filled, full, catalog, { replace: false });
  assert.equal(plan.patch.equipment_type_id, undefined);
  assert.equal(plan.patch.equipment_brand_id, undefined);
  assert.equal(plan.patch.equipment_model_id, undefined);
  assert.deepEqual(plan.technicalValues, {});
  assert.equal(plan.divergences[0].field, "type");
  assert.equal(plan.divergences[0].current, "Celular");
  assert.equal(plan.divergences[0].suggested, "Smart TV");
});

test("com confirmação (replace), substitui e limpa o que dependia do tipo anterior", () => {
  const filled = { ...emptyForm, equipment_type_id: "t-cel", equipment_brand_id: "b-moto", technicalValues: { "f-cod": "ANTIGO" } };
  const plan = planEquipmentApplication(filled, full, catalog, { replace: true });
  assert.equal(plan.patch.equipment_type_id, "t-tv");
  assert.equal(plan.patch.equipment_brand_id, "b-sam");
  assert.equal(plan.patch.equipment_model_id, "m-1");
  assert.deepEqual(plan.technicalValues, { "f-cod": "A100" });
});

test("mesmo tipo já escolhido: completa só o que falta, sem divergência", () => {
  const partial = { ...emptyForm, equipment_type_id: "t-tv" };
  const plan = planEquipmentApplication(partial, full, catalog, { replace: false });
  assert.equal(plan.patch.equipment_type_id, undefined);
  assert.equal(plan.patch.equipment_brand_id, "b-sam");
  assert.equal(plan.patch.equipment_model_id, "m-1");
  assert.deepEqual(plan.divergences, []);
});

test("número de série: só confiável e vazio é preenchido; diferente vira divergência", () => {
  const withSerial = { ...full, serial: { value: "ABC123456789", confident: true } };
  assert.equal(planEquipmentApplication(emptyForm, withSerial, catalog, { replace: false }).patch.serial_number, "ABC123456789");
  const other = planEquipmentApplication({ ...emptyForm, serial_number: "ZZZ999999" }, withSerial, catalog, { replace: false });
  assert.equal(other.patch.serial_number, undefined);
  assert.equal(other.divergences.find(item => item.field === "serial").suggested, "ABC123456789");
  const unsure = { ...full, serial: { value: "ABC123456789", confident: false } };
  assert.equal(planEquipmentApplication(emptyForm, unsure, catalog, { replace: false }).patch.serial_number, undefined);
});

test("campo de chave só aparece com a configuração ativa e tipo classificado como garantia (não pelo nome)", () => {
  const types = [{ id: "g", title: "Garantia de fábrica", is_warranty_service: false }, { id: "w", title: "Reparo", is_warranty_service: true }, { id: "d", title: "Descarte", is_warranty_service: true, is_disposal: true }, { id: "q", title: "Orçamento", is_warranty_service: true, quote_workflow_enabled: true }, { id: "c", title: "Certificado", generates_warranty: true, quote_workflow_enabled: true }];
  assert.equal(isWarrantyServiceType(types, "q"), false, "orçamento e garantia são exclusivos");
  assert.equal(isWarrantyServiceType(types, "c"), false, "certificado de garantia não é atendimento em garantia");
  assert.equal(isWarrantyServiceType(types, "g"), false, "o nome 'Garantia' não conta");
  assert.equal(isWarrantyServiceType(types, "w"), true);
  assert.equal(isWarrantyServiceType(types, "d"), false);
  assert.equal(shouldOfferInvoiceField({ settings: { enabled: true }, serviceTypes: types, serviceTypeId: "w", editing: false }), true);
  assert.equal(shouldOfferInvoiceField({ settings: { enabled: false }, serviceTypes: types, serviceTypeId: "w", editing: false }), false);
  assert.equal(shouldOfferInvoiceField({ settings: { enabled: true }, serviceTypes: types, serviceTypeId: "g", editing: false }), false);
  assert.equal(shouldOfferInvoiceField({ settings: { enabled: true }, serviceTypes: types, serviceTypeId: "w", editing: true }), false);
});

test("obrigatoriedade: exige a nota só quando oferecida, obrigatória e ausente", () => {
  assert.match(invoiceRequirementError({ offered: true, requirement: "required", draft: null }), /nota fiscal/);
  assert.equal(invoiceRequirementError({ offered: true, requirement: "required", draft: {} }), "");
  assert.equal(invoiceRequirementError({ offered: true, requirement: "optional", draft: null }), "");
  assert.equal(invoiceRequirementError({ offered: false, requirement: "required", draft: null }), "");
});
