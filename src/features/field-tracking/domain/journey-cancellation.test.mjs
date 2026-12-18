import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
test("cancellation is restricted to pending journeys and returns assigned jobs without cancelling the OS",async()=>{
 const sql=readFileSync("supabase/migrations-archive/20261217200848_cancel_pending_logistics_journey.sql","utf8");
 assert.match(sql,/not s.start_pending/);
 assert.match(sql,/set status='requested',shift_id=null,assigned_at=null/);
 assert.match(sql,/'action','journey_cancelled'/);
 assert.match(sql,/field_tracking.manage/);
 const fleet=readFileSync("src/features/field-tracking/presentation/FleetWorkspace.tsx","utf8");
 assert.ok(fleet.includes('s.start_pending&&<AdminButton variant="quaternary"'));
 assert.ok(fleet.includes("Cancelar jornada"));
 assert.ok(fleet.includes("cancelPendingJourney(organizationId,cancelling.id,cancelReason.trim())"));
 for(const path of ["src/features/field-tracking/presentation/FleetWorkspace.tsx","src/features/field-tracking/infrastructure/logistics.repository.ts","src/features/field-tracking/presentation/ClosedJourneyHistory.tsx"])assert.ok((await transformWithEsbuild(readFileSync(path,"utf8"),path,{loader:path.endsWith(".tsx")?"tsx":"ts"})).code);
});
