import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8");
test("return family number search retains exact R suffix and existing filters",()=>{
 const sql=read("supabase/migrations-archive/20261214204500_order_return_family_search_and_warranty_lookup.sql");
 assert.equal((sql.match(/service_order\.return_root_id is not null and search\.os_needle ~ '\^\[0-9\]\+\$'/g)||[]).length,2);
 assert.equal((sql.match(/'r\[0-9\]\+\$'/g)||[]).length,2);
 assert.match(sql,/security invoker set search_path/);
 assert.match(sql,/o\.organization_id=p_organization_id and o\.customer_id=p_customer_id/);
 assert.match(sql,/c\.starts_at<=v_today and c\.expires_at>=v_today/);
 assert.match(sql,/e\.id=o\.customer_equipment_id/);
 assert.match(sql,/check_service_order_return_eligibility_v1\(v_candidate.id\)/);
});
test("new OS reuses the existing return dialog and verifies before persistence",async()=>{
 const notice=read("src/features/orders/presentation/OrderActiveWarrantyNotice.tsx");
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 const workflow=read("src/features/orders/application/useOrderEditorWorkflow.ts");
 const details=read("src/features/orders/application/useOrderDetails.ts");
 assert.match(notice,/<OrderReturnStartDialog order=\{match\}/);
 assert.match(editor,/<OrderActiveWarrantyNotice/);
 assert.ok(workflow.indexOf("const warranty=await findActiveEquipmentWarranty")<workflow.indexOf("await persistServiceOrder"));
 assert.ok(details.indexOf("selectionRef.current.orderId === order.id")<details.indexOf("setHydratedOrderId(null)",details.indexOf("const openDetail =")));
 for(const [name,s] of [["notice",notice],["editor",editor],["workflow",workflow],["details",details]])assert.ok((await transformWithEsbuild(s,name+".tsx",{loader:"tsx"})).code);
});

test("aviso de equipamento não consulta a própria OS durante criação e transição",async()=>{
 const tab=read('src/features/orders/presentation/TabOrders.tsx');
 const editor=read('src/features/orders/presentation/OrderEditorPage.tsx');
 const workflow=read('src/features/orders/application/useOrderEditorWorkflow.ts');
 const save=tab.slice(tab.indexOf('const saveRoutedOrder = async'),tab.indexOf('const setViewMode'));
 assert.ok(save.indexOf('setCreationNoticeSuppressed(true)')>=0);
 assert.ok(save.indexOf('setCreationNoticeSuppressed(true)')<save.indexOf('await saveOS()'));
 assert.match(save,/creationConfirmed = wasCreating;/);
 assert.match(save,/if \(wasCreating && !creationConfirmed\) setCreationNoticeSuppressed\(false\)/);
 assert.match(tab,/const openNew = [\s\S]*?setCreationNoticeSuppressed\(false\);\s*const intake/);
 assert.match(tab,/suppressEquipmentNotice=\{creationNoticeSuppressed\}/);
 assert.match(editor,/!editingOS&&!isDisposal&&!saving&&!suppressEquipmentNotice&&!formState.pendingCreatedOrderId&&hasPermission\("orders.create"\)&&<OrderActiveWarrantyNotice/);
 assert.match(workflow,/await findActiveEquipmentOrder/);
 assert.match(workflow,/await findConfiguredEquipmentMatches/);
 assert.ok((await transformWithEsbuild(tab,"TabOrders.tsx",{loader:"tsx"})).code);
});
