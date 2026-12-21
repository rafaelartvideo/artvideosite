import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {aggregatePbxPeriods,formatPbxAverage} from "../../dashboard/domain/pbx-dashboard-stats.mjs";
const days=[
 {day:"2026-12-27",inbound:4,inbound_answered:2,outbound:3,outbound_answered:1,returned:1},
 {day:"2026-12-28",inbound:5,inbound_answered:3,outbound:4,outbound_answered:2,returned:1},
 {day:"2027-01-01",inbound:6,inbound_answered:4,outbound:5,outbound_answered:3,returned:2}
];
test("daily, Monday-based weekly and monthly aggregation preserve counts across month boundaries",()=>{
 assert.equal(aggregatePbxPeriods(days,"day").length,3);
 const weekly=aggregatePbxPeriods(days,"week");
 assert.deepEqual(weekly.map(x=>[x.key,x.inbound_answered,x.outbound,x.returned]),[["2026-12-21",2,3,1],["2026-12-28",7,9,3]]);
 const monthly=aggregatePbxPeriods(days,"month");
 assert.deepEqual(monthly.map(x=>[x.key,x.inbound_answered,x.outbound_answered]),[["2026-12-01",5,3],["2027-01-01",4,3]]);
 assert.equal(formatPbxAverage(null),"—");
 assert.equal(formatPbxAverage(168),"2min 48s");
 assert.equal(formatPbxAverage(0),"0min 00s");
});
test("dashboard uses actual conversation outcomes, distinct callbacks and tenant-scoped attribution",()=>{
 const sql=readFileSync("supabase/migrations/20261221160936_pbx_dashboard_operator_statistics.sql","utf8");
 const ui=readFileSync("src/features/dashboard/presentation/DashboardPbx.tsx","utf8");
 assert.match(sql,/security invoker/);
 assert.match(sql,/public\.pbx_contact_access_v1\(p_org\)/);
 assert.match(sql,/c\.organization_id=p_org/);
 assert.match(sql,/public\.pbx_call_conversations/);
 assert.match(sql,/direction='inbound' then c\.destination_extension_id when c\.direction='outbound' then c\.source_extension_id/);
 assert.match(sql,/c\.call_outcome='answered' and c\.answered_at is not null/);
 assert.match(sql,/avg\(talk\) filter\(where direction='inbound'\)/);
 assert.match(sql,/avg\(talk\) filter\(where direction='outbound'\)/);
 assert.match(sql,/select distinct r\.id from matched/);
 assert.match(sql,/next_return is null/);
 assert.match(sql,/not i\.own_line/);
 assert.match(sql,/group by coalesce\(e\.employee_id,c\.operator_id\)/);
 assert.match(ui,/Desempenho por operadora/);
 assert.match(ui,/aggregatePbxPeriods\(data\?\.daily\?\?\[\],period\)/);
 assert.match(ui,/isAnimationActive=\{false\}/);
 assert.doesNotMatch(ui,/refetchInterval/);
});
