import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(path,"utf8");
test("statement CPF and OS search is server-side, scoped and paginated",()=>{
 const ui=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const hook=read("src/features/finance/application/useFinanceMovements.ts");
 const repo=read("src/features/finance/infrastructure/finance-movements.repository.ts");
 const sql=read("supabase/migrations-archive/20261205134500_finance_movement_document_os_search.sql");
 for(const value of ['label:"CPF / CNPJ"','label:"OS"','fieldColumns={5}','movementDocument: debouncedFilters.document','movementOs: debouncedFilters.os'])assert.ok(ui.includes(value),value);
 for(const value of ['document: movementDocument','os: movementOs'])assert.ok(hook.includes(value),value);
 for(const value of ['search_financial_movement_page_ids_v3','p_document: document','p_os: os'])assert.ok(repo.includes(value),value);
 for(const value of ['access.can_view','movement.organization_id = p_organization_id','settlement.organization_id=movement.organization_id','entry.organization_id=movement.organization_id','os.organization_id=movement.organization_id','customer.organization_id=movement.organization_id','counterpart_document_snapshot','source_details->>\'os_number\'','count(*) over ()'])assert.ok(sql.includes(value),value);
});
