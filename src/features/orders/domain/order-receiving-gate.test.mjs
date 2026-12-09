import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read=p=>readFileSync("src/features/orders/"+p,"utf8");
const source=read("domain/order-provisional-equipment.ts");
const compiled=await transformWithEsbuild(source,"order-provisional-equipment.ts",{loader:"ts"});
const {hasPendingEquipment,collectProvisionalFields}=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
test("somente OS sem recebimento confirmado entra na etapa provisória",()=>{
 assert.equal(hasPendingEquipment({equipment_provisional_fields:["receipt","photo_label"]}),true);
 assert.equal(hasPendingEquipment({equipment_provisional_fields:["receipt"],equipment_received_at:"2026-12-09T12:00:00Z"}),false);
 assert.equal(hasPendingEquipment({}),false);
});
test("seções comerciais não montam enquanto o equipamento está pendente",()=>{
 const page=read("presentation/OrderDetailsPage.tsx");
 for (const section of ["OrderDetailSectionTabs","OrderFinancialSummary","OrderSolutionSummary"]) {
   assert.ok(page.split("\n").some(line=>line.includes("!pendingEquipment")&&line.includes("<"+section)),section);
 }
 assert.match(page,/!pendingEquipment && detailSection === "products-services"/);
 assert.match(page,/const canOpenFiscal = Boolean\(!pendingEquipment/);
 assert.match(page,/const canShowPartRequests = !pendingEquipment/);
 const actions=read("presentation/OrderDetailsActions.tsx");
 for(const name of ["canResolve","canRequestParts","canComplete","canTerminalExit"]) assert.ok(actions.split("\n").some(line=>line.includes("const "+name+" =")&&line.includes("!pendingEquipment")),name);
});
test("recebimento reutiliza editor na própria OS e volta aos dados atualizados",()=>{
 const tab=read("presentation/TabOrders.tsx");
 const page=read("presentation/OrderEditorPage.tsx");
 assert.match(tab,/equipmentEditor=\{receivingOrderId===detail\?\.id/);
 assert.match(tab,/if\(receivingOrderId===savedOrderId\)\{[\s\S]*?syncConfirmedOrderPatch\(savedOrderId,updatedOrder\)/);
 assert.match(page,/if \(inlineReceipt\) return/);
 assert.match(page,/Confirmar recebimento/);
});

test("ação única exige o tipo, preserva dados reais e marca todas as pendências",()=>{
 const rules={fields:{},photos:{}};
 assert.deepEqual(collectProvisionalFields({},rules,[],[],true),[]);
 const fields=collectProvisionalFields({equipment_type_id:"tv",equipment_brand_id:"lg"},rules,[{kind:"label"}],[],true);
 assert.deepEqual(fields,["receipt","equipment_model_id","accessories","serial_number","photo_equipment"]);
 const equipment=read("presentation/OrderEquipmentSection.tsx");
 const information=read("presentation/OrderInformationSection.tsx");
 assert.match(equipment,/provisionalAllowed && form.equipment_type_id && <AdminButton variant="tertiary" onClick=\{markAll\}/);
 assert.doesNotMatch(equipment,/ProvisionalFieldButton|fieldButton\(/);
 assert.doesNotMatch(information,/ProvisionalFieldButton/);
});

test("modo sem aparelho atualiza campos apagados e mantém miniaturas no visualizador padrão",()=>{
 const rules={fields:{},photos:{}};
 const form={equipment_type_id:"tv",equipment_brand_id:"lg",equipment_model_id:"model"};
 assert.ok(!collectProvisionalFields(form,rules,[],[],false).includes("equipment_brand_id"));
 const cleared=collectProvisionalFields({...form,equipment_brand_id:"",equipment_model_id:""},rules,[],[],false);
 assert.ok(cleared.includes("equipment_brand_id")&&cleared.includes("equipment_model_id"));
 const equipment=read("presentation/OrderEquipmentSection.tsx");
 assert.match(equipment,/pending.includes\("receipt"\) \? \[\] : collectProvisionalFields/);
 assert.match(equipment,/provisionalActive \? "Desativar" : "Ativar"/);
 assert.equal(equipment.match(/clearSelectionOnEmpty/g)?.length,2);
 assert.doesNotMatch(equipment,/Os dados existentes foram preservados/);
 assert.match(equipment,/\(!provisionalActive \|\| !isPending\("photo_label"\)/);
 assert.match(equipment,/\(!provisionalActive \|\| !isPending\("photo_equipment"\)/);
 const provisional=read("presentation/OrderProvisionalEquipment.tsx");
 assert.match(provisional,/<OrderImageThumb image=\{image\} onView=/);
 assert.match(provisional,/const image: OrderImage = \{ key: "provisional-" \+ kind, kind, name:/);
 assert.match(read("presentation/OrderDetailsContent.tsx"),/<ProvisionalEquipmentPhoto kind="label" onView=\{onViewImage\}/);
 const combo=readFileSync("src/shared/ui/admin/CatalogCombobox.tsx","utf8");
 assert.match(combo,/clearSelectionOnEmpty && allowClear && selectedId && !nextValue.trim\(\)/);
 assert.match(read("application/useOrderEditorWorkflow.ts"),/collectProvisionalFields\(formState.form,effectiveRules/);
});

test("OS sem equipamento só imprime etiqueta e não abre checklist ou modelos de documentos",()=>{
 const page=read("presentation/OrderDetailsPage.tsx");
 assert.match(page,/pendingEquipment && canPrintDocuments && <div[^>]*><button[^>]*onClick=\{printLabel\}/);
 assert.match(page,/!pendingEquipment && \(canPrintDocuments\|\|canPrintFiscalFiles\)/);
 assert.match(page,/const checklistsPageOpen = [^\n]*&& !pendingEquipment/);
 assert.match(page,/!pendingEquipment && !isDisposal && hasPermission\("orders.section.checklists"\)/);
 assert.match(page,/template.is_active !== false && !pendingEquipment/);
 const documents=read("presentation/OrderDocumentsPage.tsx");
 assert.match(documents,/!pendingEquipment && <button type="button" onClick=\{\(\) => setActiveTab\("checklist"\)\}/);
 assert.match(documents,/const canViewSignatures = [^\n]*&& !pendingEquipment/);
 assert.match(documents,/onClick=\{\(\) => setActiveTab\("attachments"\)\}/);
});
