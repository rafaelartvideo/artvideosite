import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261214193000_logistics_role_permissions.sql",import.meta.url),"utf8");
test("OS dialog separates request kinds and hides management actions",()=>{
 assert.match(source,/if\(!hasPermission\("orders.view"\)\|\|!hasPermission\("field_tracking.jobs.view"\)\)return \[\]/);
 assert.match(source,/\["pickup","field_tracking.jobs.request_pickup"\]/);
 assert.match(source,/\["delivery","field_tracking.jobs.request_delivery"\]/);
 assert.match(source,/allowedKinds\.includes\(kind\)/);
 assert.match(source,/options=\{allowedKinds\.map/);
 assert.match(source,/const nextStatus=active&&manager\?next\(active\):null/);
 assert.match(source,/active&&!delivered&&manager&&<div/);
 assert.match(source,/if\(!manager\|\|!active\|\|!nextStatus/);
});
test("office requests require an accessible OS and cannot mutate custody records",()=>{
 assert.match(sql,/create policy logistics_jobs_order_read[\s\S]*?for select to authenticated/);
 assert.match(sql,/create policy logistics_jobs_order_request[\s\S]*?for insert to authenticated/);
 assert.match(sql,/order_id is not null and status='requested' and shift_id is null/);
 assert.match(sql,/kind='pickup' and private\.can_access_field_tracking\(organization_id,'field_tracking.jobs.request_pickup'\)/);
 assert.match(sql,/kind='delivery' and private\.can_access_field_tracking\(organization_id,'field_tracking.jobs.request_delivery'\)/);
 assert.match(sql,/o.organization_id=logistics_jobs.organization_id and o.id=logistics_jobs.order_id and o.cancelled_at is null/);
 assert.doesNotMatch(sql,/create policy[^\n]*for update on public\.logistics_jobs/i);
 assert.match(sql,/alter policy logistics_incident_insert[\s\S]*?private\.owns_logistics_shift/);
 assert.match(sql,/create or replace function private\.logistics_evidence_access[\s\S]*?private\.owns_logistics_shift/);
});
