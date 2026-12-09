import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read=p=>readFileSync("src/features/orders/"+p,"utf8");
const source=read("domain/order-provisional-equipment.ts");
const compiled=await transformWithEsbuild(source,"order-provisional-equipment.ts",{loader:"ts"});
const {hasPendingEquipment}=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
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
