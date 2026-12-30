import test from "node:test";
import assert from "node:assert/strict";
import {evaluateInvoiceWarranty, validInvoiceWarrantyDays} from "./invoice-warranty-period.mjs";

test("prazo em dias corridos inclui o último dia e não depende de meses",()=>{
 assert.equal(evaluateInvoiceWarranty("2026-01-01",90,"2026-04-01").status,"within");
 assert.equal(evaluateInvoiceWarranty("2026-01-01",90,"2026-04-02").status,"expired");
 assert.equal(evaluateInvoiceWarranty("2026-01-01",180,"2026-04-02").status,"within");
 assert.equal(evaluateInvoiceWarranty("2024-02-29",1,"2024-03-01").ageDays,1);
 assert.equal(evaluateInvoiceWarranty("2026-12-28",365,"2026-12-28").ageDays,0);
});
test("data desconhecida, inválida ou futura nunca é apresentada como dentro da garantia",()=>{
 for(const issue of ["","2026-02-30","2026-13-02",null]) assert.equal(evaluateInvoiceWarranty(issue,365,"2026-12-28").status,"unknown");
 assert.equal(evaluateInvoiceWarranty("2026-12-29",365,"2026-12-28").status,"future");
});
test("configuração aceita somente dias inteiros positivos e faixa suportada",()=>{
 for(const value of [0,-1,1.5,3651,"365",NaN]) assert.equal(validInvoiceWarrantyDays(value),false);
 assert.equal(validInvoiceWarrantyDays(1),true);
 assert.equal(validInvoiceWarrantyDays(3650),true);
 assert.equal(evaluateInvoiceWarranty("2025-12-28",undefined,"2026-12-28").limitDays,365);
});
