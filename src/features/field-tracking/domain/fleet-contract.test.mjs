import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const schema = readFileSync(new URL("../../../../docs/logistics/fleet-schema-staging.sql", import.meta.url), "utf8");
const repository = readFileSync(new URL("../infrastructure/logistics.repository.ts", import.meta.url), "utf8");
const map = readFileSync(new URL("../presentation/TabFieldTracking.tsx", import.meta.url), "utf8");

test("fleet schema contains organization-scoped foreign keys and exclusive open shifts", () => {
  for (const key of ["driver_id","vehicle_id","tracker_id"]) {
    assert.match(schema,new RegExp("foreign key\\(organization_id,"+key+"\\)"));
  }
  for (const key of ["driver","vehicle","tracker"]) {
    assert.match(schema,new RegExp("create unique index logistics_active_"+key+".*where ended_at is null"));
  }
});

test("each logistics table enables RLS and restricts access to existing map managers", () => {
  for(const name of ["drivers","vehicles","shifts"]) {
    assert.match(schema,new RegExp("alter table public.logistics_"+name+" enable row level security"));
  }
  assert.match(schema,/private\.can_access_field_tracking\(organization_id,''field_tracking\.view''\)/);
  assert.match(schema,/private\.can_access_field_tracking\(organization_id,''field_tracking\.manage''\)/);
  assert.match(schema,/revoke all on public\.%I from public, anon, authenticated/);
  assert.doesNotMatch(schema,/grant delete/i);
});

test("shift closing is scoped and recorded once",()=>{
  assert.match(repository,/\.eq\("organization_id",org\)\.eq\("id",id\)\.is\("ended_at",null\)/);
  assert.match(schema,/old\.ended_at is not null/);
  assert.match(schema,/new\.ended_by := auth\.uid\(\)/);
  assert.match(schema,/new\.final_odometer_km < old\.initial_odometer_km/);
});
test("fleet is lazy-mounted and scoped to organization",()=>{
  assert.match(map,/workspace==="fleet" && canView && canManage && activeOrganizationId/);
  assert.match(map,/<FleetWorkspace key=\{activeOrganizationId\}/);
});

test("frota usa tabelas progressivas e miniaturas privadas das placas",async()=>{
 const {transform}=await import("esbuild");
 const files=[["VehicleWorkspace.tsx","Veículos"],["FleetWorkspace.tsx","Motoristas"],["JourneyLocations.tsx","Locais"]];
 for(const [file,label] of files){
  const ui=readFileSync(new URL("../presentation/"+file,import.meta.url),"utf8");
  assert.ok(ui.includes('<Table aria-label="'+label+'"'),file);
  assert.match(ui,/<AdminProgressiveTable square fadeBottom/);
  assert.ok((await transform(ui,{loader:"tsx"})).code,file);
 }
 const vehicle=readFileSync(new URL("../presentation/VehicleWorkspace.tsx",import.meta.url),"utf8");
 assert.match(repository,/baseline_odometer_km,registration_photos/);
 assert.match(vehicle,/p\.startsWith\(org\+"\/"\+v\.id\+"\/"\)/);
 assert.match(vehicle,/startsWith\("plate-"\)/);
 assert.match(vehicle,/vehicleFileUrls\(paths\)/);
 assert.match(vehicle,/rotations\.degrees\[path\]/);
 assert.match(vehicle,/Visualizar foto da placa/);
 assert.match(vehicle,/<VehiclePhotoViewer image=\{platePreview\}/);
});

test("Mapa de Campo ocupa a área disponível, mantém scroll na lista e redimensiona Leaflet",async()=>{
 const {transform}=await import("esbuild");
 const app=readFileSync(new URL("../../../app/Admin.tsx",import.meta.url),"utf8");
 assert.match(app,/viewportWorkspace = activeTab === "fieldTracking"/);
 assert.match(app,/viewportWorkspace \? "flex flex-col overflow-hidden"/);
 assert.match(map,/ariaLabel="Voltar" onClick=\{onBack\}/);
 assert.match(map,/flex min-h-0 flex-1 flex-col overflow-hidden p-0/);
 assert.match(map,/field-tracking-map relative z-0 h-full/);
 assert.match(map,/<JourneyMapResize\/>/);
 assert.match(map,/min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-card/);
 assert.doesNotMatch(map,/clamp\(360px,62vh,720px\)/);
 assert.ok((await transform(map,{loader:"tsx"})).code);
 assert.ok((await transform(app,{loader:"tsx"})).code);
});

test("limpeza de rastreadores conserva histórico, jornada aberta e vínculos ativos por empresa",()=>{
 const sql=readFileSync(new URL("../../../../supabase/migrations/20261222133702_retire_inactive_employee_trackers.sql",import.meta.url),"utf8");
 assert.match(sql,/set is_active = false, is_sharing = false/);
 assert.match(sql,/employee\.organization_id = unit\.organization_id[\s\S]*employee\.profile_id = unit\.linked_user_id/);
 assert.match(sql,/not exists \([\s\S]*employee\.is_active = true/);
 assert.match(sql,/shift\.organization_id = unit\.organization_id[\s\S]*shift\.tracker_id = unit\.id[\s\S]*shift\.ended_at is null/);
 assert.match(sql,/private\.can_access_field_tracking\(p_organization_id, 'field_tracking.view'\)/);
 assert.doesNotMatch(sql,/delete from/i);
});

test("driver location remains journey-scoped; deletion is permission checked and preserves history",()=>{
 const app=readFileSync(new URL("../../../app/App.tsx",import.meta.url),"utf8");
 const portal=readFileSync(new URL("../presentation/DriverPortal.tsx",import.meta.url),"utf8");
 const reporter=readFileSync(new URL("../presentation/FieldTrackingReporter.tsx",import.meta.url),"utf8");
 const dir=new URL("../../../../supabase/migrations/",import.meta.url);
 const sql=readFileSync(new URL("20261222134500_driver_journey_scope.sql",dir),"utf8");
 assert.doesNotMatch(app,/DriverLocationGate/);
 assert.match(portal,/q.data&&!q.data.shift.start_pending&&q.data.tracker\?\.phone_tracking&&<DriverGpsStatus/);
 assert.match(portal,/qc.setQueryData\(\["driver-portal",org,user\?\.id\],null\)/);
 assert.match(reporter,/generalTrackingAllowed = driver.data === false && !driver.isError/);
 assert.match(map,/ariaLabel="Excluir rastreador"/);
 assert.match(sql,/archive_field_tracking_unit_v1[\s\S]*field_tracking.manage[\s\S]*ended_at is null[\s\S]*is_active=false,is_sharing=false/);
 assert.match(sql,/not v_driver or v_live/);
 assert.match(sql,/after update on public.logistics_shifts/);
 assert.doesNotMatch(sql,/delete from public.field_tracking_points/i);
});
