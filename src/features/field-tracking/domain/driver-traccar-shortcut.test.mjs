import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const status=readFileSync(new URL("../presentation/DriverTraccarSetup.tsx",import.meta.url),"utf8");
const portal=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
test("Traccar shortcut uses a user gesture, a fixed package and a store fallback without configuration",()=>{
 assert.ok(status.includes('scheme=org.traccar.client;package=org.traccar.client;S.browser_fallback_url='));
 assert.ok(status.includes('!live&&android&&<AdminButton'));
 assert.ok(status.includes('onClick={()=>window.location.assign(TRACCAR_OPEN_INTENT)}'));
 assert.ok(status.includes('https://play.google.com/store/apps/details?id=org.traccar.client'));
 assert.ok(!status.includes('intent://config'));
});
test("driver GPS state expires and returning to the panel refreshes real server data",()=>{
 assert.ok(status.includes('tracker.is_active&&fresh(tracker.last_seen_at)&&(pending||(tracker.is_sharing&&fresh(tracker.last_recorded_at)))'));
 assert.ok(status.includes('lag>=-30000&&lag<=120000'));
 assert.ok(status.includes('document.addEventListener("visibilitychange",tick)'));
 assert.ok(portal.includes('refetchOnWindowFocus:"always"'));
 assert.ok(portal.includes('<DriverStartGps tracker={q.data.tracker}'));
 assert.ok(portal.includes('!gpsReady||jobs.isPending'));
 assert.ok(portal.includes('if(busy||!canStartGps(context.tracker))return;'));
});

const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261217204500_driver_gps_and_operation_evidence.sql",import.meta.url),"utf8");
test("driver confirmation requires an uploaded operation photo, and GPS is enforced regardless of origin",()=>{
 assert.match(portal,/requiresProof=status==="collected"\|\|status==="delivered"/);
 assert.match(portal,/await uploadEvidence\(org,job.id,"photo"/);
 assert.match(portal,/capture="environment"/);
 assert.doesNotMatch(portal,/wa\.me|tel:\+/);
 assert.match(sql,/if not s.start_pending then return s.started_at;end if;[\s\S]*GPS sem sinal recente[\s\S]*if p.origin_mode='gps'/);
 assert.match(sql,/old.status='arrived' and new.status in \('collected','delivered'\)/);
 assert.match(sql,/x.created_at>=coalesce\(old.arrived_at,old.created_at\)/);
 assert.match(sql,/private.owns_logistics_shift\(j.organization_id,j.shift_id\)/);
});

test("driver uses two visible actions without an intermediate arrival transition",()=>{
 const migration=readFileSync(new URL("../../../../supabase/migrations-archive/20261217210000_driver_two_step_operation.sql",import.meta.url),"utf8");
 assert.doesNotMatch(portal,/Confirmar chegada|Já estou no cliente|Iniciar entrega/);
 assert.doesNotMatch(portal,/Iniciar deslocamento/);
 assert.ok(portal.includes("onClick={depart}"),"abrir a rota registra a saída sem etapa própria");
 assert.ok(portal.includes('await uploadEvidence(org,job.id,"payment"'));
 assert.doesNotMatch(portal,/await advanceJob\(org,job,"arrived"/);
 assert.match(portal,/await uploadEvidence\(org,job.id,"photo",prepared\)/);
 assert.match(portal,/await advanceJob\(org,job,status,/);
 assert.match(migration,/j.kind='delivery' and j.status in \('assigned','loaded'\)/);
 assert.match(migration,/set status='loaded',recipient=/);
 assert.match(migration,/private.owns_logistics_shift/);
});
