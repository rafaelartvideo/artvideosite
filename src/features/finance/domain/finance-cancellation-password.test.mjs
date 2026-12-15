import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../../../../"+p,import.meta.url),"utf8");
test("cancellation password is validated server-side and history is read from original reversed settlements",()=>{
 const sql=read("supabase/migrations/20261215120000_finance_cancellation_password.sql");
 assert.match(sql,/revoke all on function public\.reverse_financial_settlement\(uuid,uuid,text\) from public,anon,authenticated/);
 assert.match(sql,/extensions\.crypt\(p_password,v_hash\)/);
 assert.match(sql,/v_attempt\.failures>=5/);
 assert.match(sql,/v_result:=public\.reverse_financial_settlement/);
 assert.match(sql,/private\.can_view_financial_entry/);
 const ui=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 assert.ok(ui.includes('.eq("settlement_status","reversed")'));
 assert.ok(ui.includes('.eq("organization_id",organizationId)'));
 assert.ok(ui.includes("Senha de cancelamento"));
 const panel=read("src/features/finance/presentation/FinanceSettlementPanel.tsx");
 assert.ok(panel.includes("await onReverse(reverseId, reason, password)"));
});
