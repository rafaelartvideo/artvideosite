import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261130005930_logistics_preorder_finance.sql",import.meta.url),"utf8");
const metrics=readFileSync(new URL("../../../../supabase/migrations-archive/20261130010123_logistics_individual_performance.sql",import.meta.url),"utf8");
test("pre-OS pickup can link only after receipt, keeps original reference and audit",()=>{
 assert.match(sql,/alter column order_id drop not null/);
 assert.match(sql,/kind='pickup' and pickup_contact is not null/);
 assert.match(sql,/old.order_id is not null or new.order_id is null or old.kind<>'pickup' or old.status<>'received'/);
 assert.match(sql,/'action','order_linked'/);
});
test("finance export uses existing financial entry flow and serializes repeated requests",()=>{
 assert.match(sql,/finance.payables.create/);
 assert.match(sql,/where organization_id=p_org and id=p_expense for update/);
 assert.match(sql,/if e.financial_entry_id is not null then return e.financial_entry_id/);
 assert.match(sql,/public.save_financial_entry/);
 assert.doesNotMatch(sql,/insert into public.financial_settlements/);
});
test("performance aggregates matching closed shifts and expenses, without duplicate joins",()=>{
 assert.match(metrics,/s.ended_at>=p_from and s.ended_at<p_to/);
 assert.match(metrics,/group by e.shift_id/);
 assert.match(metrics,/group by j.shift_id/);
 assert.match(metrics,/security invoker/);
 assert.match(metrics,/final_odometer_km-s.initial_odometer_km/);
});
