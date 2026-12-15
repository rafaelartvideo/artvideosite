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

test("order logistics uses colored status and single dialog navigation for history actions",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const tools=readFileSync(new URL("../presentation/LogisticsJobTools.tsx",import.meta.url),"utf8");
 const evidence=readFileSync(new URL("../presentation/LogisticsEvidence.tsx",import.meta.url),"utf8");
 assert.match(workspace,/motion-safe:animate-ping/);
 assert.match(workspace,/requested:"pending".*received:"success".*cancelled:"danger"/);
 assert.match(workspace,/embeddedAction=\{step as Exclude/);
 assert.match(workspace,/job=\{actionJob\} embedded onBusyChange/);
 assert.match(workspace,/aria-label="Voltar"[^>]*onClick=\{back\}/);
 assert.match(workspace,/onAction\("cancel"\)/);
 assert.match(workspace,/event\.actor\?names\[event\.actor\]/);
 assert.match(tools,/if\(embeddedAction\)return content/);
 assert.match(evidence,/embedded\?content:<AdminDialog/);
 assert.match(repo,/job\.status==="requested"\|\|job\.status==="assigned"/);
 assert.match(repo,/advanceJob\(org,job,"cancelled",\{notes:reason\.trim\(\)/);
 assert.match(repo,/eq\("organization_id",org\)\.in\("profile_id"/);
 assert.match(repo,/const orderHistoryFields=fields\+"[^"]*events"/);
});


test("operation details use a full modal with inline evidence navigation and footer actions",()=>{
 const workspace=readFileSync(new URL("../presentation/LogisticsJobsWorkspace.tsx",import.meta.url),"utf8");
 const navigation=readFileSync(new URL("../presentation/NavigationLinks.tsx",import.meta.url),"utf8");
 const driver=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 assert.doesNotMatch(workspace,/renderCards\(|border-l-\[3px\]/);
 assert.match(workspace,/headerActions=\{detailView==="details"/);
 assert.match(workspace,/setDetailView\("evidence"\)/);
 assert.match(workspace,/job=\{detail\} embedded onBusyChange/);
 assert.match(workspace,/footer=\{<div[^\n]*Atribuir jornada/);
 assert.doesNotMatch(navigation,/waze/i);
 assert.doesNotMatch(driver,/waze/i);
});
