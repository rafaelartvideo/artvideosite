import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const migration=readFileSync(new URL("../../../../supabase/migrations/20261130004232_logistics_reschedule_incidents.sql",import.meta.url),"utf8");
const repo=readFileSync(new URL("../infrastructure/logistics-jobs.repository.ts",import.meta.url),"utf8");
test("rescheduling keeps custody and records previous and new windows",()=>{
 assert.match(migration,/new.status is distinct from old.status or new.shift_id is distinct from old.shift_id/);
 assert.match(migration,/Somente a gestão pode reagendar/);
 assert.match(migration,/'action','rescheduled'/);
 assert.match(migration,/'previous_start',old.window_start,'previous_end',old.window_end/);
 assert.match(repo,/\.eq\("window_start",job.window_start\)\.eq\("window_end",job.window_end\)/);
});
test("incidents respect job access and cannot be resolved twice",()=>{
 assert.match(migration,/alter table public.logistics_incidents enable row level security/);
 assert.match(migration,/foreign key\(organization_id,job_id\)/);
 assert.match(migration,/old.resolved_at is not null/);
 assert.match(migration,/new.resolved_by:=auth.uid\(\)/);
 assert.doesNotMatch(migration,/grant delete/i);
});
