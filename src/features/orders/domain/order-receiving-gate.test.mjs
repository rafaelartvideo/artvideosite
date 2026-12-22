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
 assert.match(page,/pendingEquipment && canPrintDocuments && <div[^>]*><button[^>]*onClick=\{\(\)=>void printLabel\(\)\}/);
 assert.match(page,/!pendingEquipment && \(canPrintDocuments\|\|canPrintFiscalFiles\)/);
 assert.match(page,/const checklistsPageOpen = [^\n]*&& !pendingEquipment/);
 assert.match(page,/!pendingEquipment && !isDisposal && hasPermission\("orders.section.checklists"\)/);
 assert.match(page,/template.is_active !== false && !pendingEquipment/);
 const documents=read("presentation/OrderDocumentsPage.tsx");
 // Abas de Documentos usam o AdminSubnav compartilhado; Checklist só existe sem equipamento pendente.
 assert.match(documents,/\.\.\.\(!pendingEquipment \? \[\{ id: "checklist" as const, label: "Checklist" \}\] : \[\]\)/);
 assert.match(documents,/<AdminSubnav ariaLabel="Seções de documentos" value=\{activeTab\} onSelect=\{setActiveTab\}/);
 assert.match(documents,/const canViewSignatures = [^\n]*&& !pendingEquipment/);
 assert.match(documents,/\{ id: "attachments" as const, label: "Anexos" \}/);
});

test("scanner permite aplicar a série lida quando o campo é editável e não ultrapassa permissões",()=>{
 const equipment=read("presentation/OrderEquipmentSection.tsx");
 assert.match(equipment,/disabled=\{scanBusy \|\| !scanValue.trim\(\) \|\| \(editingOS && !canFillSerial\)\}/);
 assert.match(equipment,/if \(scanBusy \|\| !scanValue.trim\(\) \|\| \(editingOS && !canFillSerial\)\) return;/);
 assert.match(equipment,/upF\("serial_number", scanValue.trim\(\)\)/);
 assert.match(equipment,/const receiving = Boolean\(editingOS && !disposalMode && inlineReceipt/);
});

test("edição geral e recebimento são fluxos distintos e o estado é revalidado ao salvar",()=>{
 const workflow=read("application/useOrderEditorWorkflow.ts");
 assert.match(workflow,/mode:"general"\|"receipt"="general"/);
 assert.doesNotMatch(workflow,/if\(mode==="general"&&pending\)/);
 assert.match(workflow,/pendingGeneral=pending&&!provisionalEdit/);
 assert.match(workflow,/technicalValues:pendingGeneral\?\[\]:technicalValues/);
 assert.match(workflow,/orderImages:isDisposal \|\| pendingGeneral \? \[\] : images.orderImages/);
 assert.match(workflow,/if\(provisionalEdit&&!pending\)/);
 assert.match(workflow,/if\(provisionalEdit&&!formState.form.confirm_equipment_receipt\)/);
 assert.match(read("presentation/TabOrders.tsx"),/openEdit\(order, "receipt"\)/);
 assert.match(read("presentation/TabOrders.tsx"),/if \(receivingOrderId\) \{[\s\S]*?closeOrderForm\(\);[\s\S]*?onOrderRouteChange\?\.\(receivingOrderId,null\)/);
 assert.doesNotMatch(read("presentation/OrderDetailsActions.tsx"),/onClick=\{onEdit\} disabled=\{pendingEquipment\}/);
 assert.doesNotMatch(read("presentation/OrdersTable.tsx"),/disabled=\{pendingEquipment\}\s+onSelect=\{\(\) => onEdit\(order\)\}/);
 assert.match(read("presentation/OrdersKanban.tsx"),/onClick=\{\(\) => onEdit\(order\)\}/);
 assert.match(read("presentation/OrderEditorPage.tsx"),/equipmentLocked \? <Section title="Equipamento"/);
 assert.match(readFileSync("supabase/functions/order-mobile-edit/index.ts","utf8"),/order.equipment_provisional_fields.length > 0 && !order.equipment_received_at/);
});

test("recebimento não altera dados gerais, vínculos, cliente ou situação da OS",async()=>{
 const {build}=await import("esbuild");
 const {outputFiles}=await build({entryPoints:["src/features/orders/application/order-form.ts"],bundle:true,write:false,platform:"node",format:"esm"});
 const {buildEquipmentReceiptPayload,buildPendingGeneralOrderPayload}=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
 const real={equipment_type_id:"tv",equipment_brand_id:"lg",equipment_model_id:"model",serial_number:"123",accessories:"Sem acessórios"};
 assert.deepEqual(buildEquipmentReceiptPayload({...real,customer_id:"other",seller_id:"old",status_id:"closed",situation_id:"old",estimated_price:500,serial_number:"123",scheduled_at:"yesterday",internal_notes:"old"}),real);
 assert.deepEqual(buildPendingGeneralOrderPayload({...real, equipment_received_at:"today", equipment_received_by:"user", equipment_provisional_fields:[], brand_id:"legacy", model:"old", customer_notes:"Novo sintoma", internal_notes:"Nota", priority:"alta", completed_at:"today", status_id:"closed"}),{customer_notes:"Novo sintoma",internal_notes:"Nota",priority:"alta"});
 const submission=read("application/order-submission.ts");
 assert.match(submission,/const techniciansChanged = !receiptOnly/);
 assert.match(submission,/const sellersChanged = !receiptOnly/);
 assert.match(read("application/useOrderEditorWorkflow.ts"),/payload:provisionalEdit\?buildEquipmentReceiptPayload\(payload\):pendingGeneral\?buildPendingGeneralOrderPayload\(payload\):payload/);
});

test("recebimento é confirmado pelo toggle do cabeçalho e aparece no histórico com autor e data",()=>{
 const equipment=read("presentation/OrderEquipmentSection.tsx");
 assert.match(equipment,/title=\{receiving \?[^\n]+<FToggle label="Confirmo o recebimento físico"/);
 assert.doesNotMatch(equipment,/<input type="checkbox" checked=\{Boolean\(form.confirm_equipment_receipt\)\}/);
 const history=read("application/useOrderHistory.ts");
 assert.match(history,/title: "Recebimento físico do equipamento"/);
 assert.match(history,/authorId: equipmentReceivedBy \|\| null/);
 assert.match(history,/createdAt: equipmentReceivedAt/);
 assert.match(read("presentation/TabOrders.tsx"),/equipmentReceivedBy: detail\?\.equipment_received_by/);
 assert.match(read("infrastructure/orders.repository.ts"),/\.is\("equipment_received_at", null\)\.select\("equipment_received_at,equipment_received_by"\)/);
 const sql=readFileSync("supabase/migrations-archive/20261209114912_provisional_service_order_equipment.sql","utf8");
 assert.match(sql,/new.equipment_received_at:=now\(\)/);
 assert.match(sql,/new.equipment_received_by:=\(select auth.uid\(\)\)/);
});
