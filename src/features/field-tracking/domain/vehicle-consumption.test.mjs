import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {fuelSummary} from "./vehicle-consumption.mjs";
const row=(id,day,km,liters,amount,full_tank)=>({id,kind:"fuel",occurred_at:"2026-11-"+String(day).padStart(2,"0")+"T12:00:00Z",odometer_km:km,liters,amount,full_tank});
test("consumption uses full-to-full intervals, including partial refills, excluding first and unfinished refill",()=>{
 const r=fuelSummary([row("a",1,100,40,240,true),row("b",2,250,10,60,false),row("c",3,500,30,180,true),row("d",4,600,10,60,false)].reverse());
 assert.equal(r.cycles,1);assert.equal(r.kml,10);assert.equal(r.fuelCostPerKm,.6);
});
test("does not estimate consumption without completed full-tank cycle or across odometer reset",()=>{
 assert.equal(fuelSummary([row("a",1,100,10,60,true)]).kml,null);
 assert.equal(fuelSummary([row("a",1,1000,40,240,true),row("b",2,20,20,120,true)]).kml,null);
});
const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261130015304_fleet_vehicle_profile_records_files.sql",import.meta.url),"utf8");
test("vehicle records and images are isolated and unavailable vehicles cannot start a shift",()=>{
 assert.match(sql,/alter table public.logistics_vehicle_records enable row level security/);
 assert.match(sql,/foreign key\(organization_id,vehicle_id\)/);
 assert.match(sql,/v.availability<>'available'/);
 assert.match(sql,/fleet_files_no_anon/);assert.match(sql,/fleet_files_no_update/);
 assert.match(sql,/false,5242880/);
});
