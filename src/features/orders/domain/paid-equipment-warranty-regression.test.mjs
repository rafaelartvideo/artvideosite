import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
import {calculateWarrantyPrice,isPaidWarranty,percentageAmount} from "./paid-warranty-pricing.mjs";
import {assessOrderFiscalOperation,planOrderDocuments} from "../../../../supabase/functions/_shared/fiscal/source-fiscal-plan.mjs";
const read=p=>readFileSync(p,"utf8");

test("garantia adicional exige valor e autorização, e não modifica a garantia padrão",async()=>{
 const sql=read("supabase/migrations-archive/20261214205000_paid_equipment_warranty_completion.sql");
 const ui=read("src/features/equipment/presentation/EquipmentAdminPanel.tsx");
 const hook=read("src/features/orders/application/useOrderCompletion.ts");
 const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
 assert.match(ui,/<FToggle label="Cobrar garantia" checked=\{option\.price != null \|\| option\.percentage != null\}/);
 assert.doesNotMatch(ui,/<AdminActiveStateButton active=\{option\.price == null\}/);
 assert.match(ui,/price:checked\?"":null,percentage:null/);
 assert.match(ui,/disabled=\{saving \|\| option\.is_default \|\| \(Number\(option\.warranty_days\) <= 90 && option\.price == null && option\.percentage == null\)\}/);
 assert.match(ui,/option\.percentage != null\) && <>/);
 assert.match(ui,/is_default: !\(type\.warrantyOptions\?\.length\), price: null/);
 assert.match(sql,/price>0 and warranty_days>90 and not is_default/);
 assert.match(sql,/v_warranty_requested<>v_warranty\.price and not private\.has_effective_organization_permission/);
 assert.match(sql,/v_warranty\.equipment_type_id|w\.equipment_type_id=v_order\.equipment_type_id/);
 assert.match(hook,/paidWarrantyAllowed = generatesWarranty && financeEnabled && !coverageFree && !noCustomerCharge/);
 assert.match(hook,/warrantyAmount = selectedPaidWarranty/);
 assert.match(modal,/disabled=\{saving \|\| !completion\.canEditWarrantyPrice\}/);
 for(const [name,source] of [["equipment",ui],["hook",hook],["modal",modal]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});

test("valor da garantia entra somente uma vez na conclusão e certificado, separado do desconto",async()=>{
 const sql=read("supabase/migrations-archive/20261214205000_paid_equipment_warranty_completion.sql");
 assert.equal((sql.match(/CREATE OR REPLACE FUNCTION public\.complete_service_order_v2\(/g)||[]).length,1);
 assert.equal((sql.match(/v_subtotal:=round\(v_subtotal\+v_warranty_amount,2\)/g)||[]).length,1);
 assert.ok(sql.indexOf("v_subtotal:=round(v_subtotal+v_warranty_amount,2)")<sql.indexOf("v_final_total:=greatest"));
 assert.match(sql,/warranty_amount=v_warranty_amount/);
 assert.match(sql,/perform public\.issue_service_order_warranty_v1\(v_order\.organization_id,v_order\.id,v_warranty\.id\)/);
 assert.match(sql,/guard_order_paid_warranty_amount/);
 assert.match(sql,/'warranty_amount',v_warranty_amount/);
 const {code}=await transformWithEsbuild(read("src/features/orders/domain/warranty-financial.ts"),"warranty-financial.ts",{loader:"ts",format:"esm"});
 const {warrantyFinancialRows,warrantyMoney}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 const rows=warrantyFinancialRows({service_price:350,parts_total:150,warranty_amount:49.90,subtotal:549.90,discount_amount:20,final_total:529.90});
 assert.equal(rows.find(row=>row.label==="Garantia adicional").value,warrantyMoney(49.90));
 assert.equal(rows.at(-1).value,warrantyMoney(529.90));
 assert.equal(rows.filter(row=>row.label==="Garantia adicional").length,1);
});

test("garantia paga não recebe classificação tributária automática",()=>{
 const order={completed_at:"2026-12-14T15:00:00Z",service_type:{charge_customer:true},service_price:350,parts_total:150,warranty_amount:49.90,subtotal:549.90,discount_amount:0,final_total:549.90};
 assert.deepEqual(assessOrderFiscalOperation(order),{code:"paid_warranty_review",eligible:false,requiresReview:true});
 assert.throws(()=>planOrderDocuments(order));
});



test("preço percentual é recalculado sobre o total líquido, sem incluir a própria garantia",()=>{
 const free={price:null,percentage:null}, fixed={price:49.90}, percent={percentage:10};
 assert.equal(isPaidWarranty(free),false);
 assert.equal(isPaidWarranty(percent),true);
 assert.equal(isPaidWarranty(fixed),true);
 assert.equal(isPaidWarranty(undefined),false);
 assert.equal(calculateWarrantyPrice(free,1000,200),0);
 assert.equal(calculateWarrantyPrice(fixed,1000,200),49.90);
 assert.equal(calculateWarrantyPrice(percent,1000,200),80);
 assert.equal(calculateWarrantyPrice(percent,1000,300),70);
 assert.equal(calculateWarrantyPrice(percent,1000,1000),0);
 assert.equal(calculateWarrantyPrice(percent,0.15,0),0.02);
 assert.equal(calculateWarrantyPrice({percentage:12.35},100.01,0.01),12.35);
 assert.equal(calculateWarrantyPrice({percentage:100},999999999999.99,0),999999999999.99);
 assert.equal(percentageAmount(1005,10),1.01);
});

test("servidor valida modalidade percentual e compara o valor líquido antes de somar a garantia",()=>{
 const sql=read("supabase/migrations/20261228215842_equipment_warranty_percentage_pricing.sql");
 assert.match(sql,/percentage is null or \(price is null and percentage>0 and percentage<=100 and warranty_days>90 and not is_default\)/);
 const actual=sql.slice(sql.lastIndexOf("  -- Calcular depois do desconto"));
 assert.match(actual,/round\(greatest\(v_subtotal-v_discount_amount,0\)\*v_warranty\.percentage\/100,2\)/);
 assert.match(actual,/v_warranty_requested<>v_warranty_expected and not private\.has_effective_organization_permission\(v_order\.organization_id,'orders\.warranty\.price\.edit'\)/);
 assert.ok(actual.indexOf("v_warranty_expected :=")<actual.indexOf("v_subtotal:=round(v_subtotal+v_warranty_amount,2)"));
 assert.match(sql,/\(v_option.price is not null or v_option.percentage is not null\)/);
});
