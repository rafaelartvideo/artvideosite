import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const source=readFileSync("src/features/orders/domain/order-provisional-equipment.ts","utf8");
const compiled=await transformWithEsbuild(source,"order-provisional-equipment.ts",{loader:"ts"});
const p=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
const rules={fields:{},photos:{}};
const technicalId="caa63048-885e-4d88-9b0f-e48119c70cce";
test("preenchimento geral preserva dados e fotos reais",()=>{
 const form={equipment_type_id:"tv",equipment_brand_id:"lg",serial_number:"123",technicalValues:{[technicalId]:"55"}};
 const fields=p.collectProvisionalFields(form,rules,[{kind:"label"}],[{technical_field_id:technicalId}],true);
 assert.deepEqual(fields,["receipt","equipment_model_id","accessories","photo_equipment"]);
 assert.equal(form.serial_number,"123");
});
test("não marca regras ocultas e não conta fotos da solução",()=>{
 const fields=p.collectProvisionalFields({equipment_type_id:"tv"}, {fields:{equipment_brand_id:{mode:"hidden"}},photos:{label:{mode:"hidden"}}}, [{kind:"solution"}], [],false);
 assert.ok(!fields.includes("equipment_brand_id"));
 assert.ok(!fields.includes("photo_label"));
 assert.ok(fields.includes("photo_equipment"));
 // Sem o tipo de equipamento (obrigatório) nada é marcado como provisório.
 assert.deepEqual(p.collectProvisionalFields({}, rules, [], [], false), []);
});
test("pendências inválidas não são aceitas e botão individual é reversível",()=>{
 const fields=p.readProvisionalFields(["customer_id","customer_notes","photo_label","photo_label",`technical:${technicalId}`]);
 assert.deepEqual(fields,["photo_label",`technical:${technicalId}`]);
 assert.deepEqual(p.toggleProvisionalField(fields,"photo_label"),[`technical:${technicalId}`]);
});
