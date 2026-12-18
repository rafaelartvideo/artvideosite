import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {classifyOrderRegion,initialAutomaticSituation} from "./order-automatic-flow.mjs";
const read=path=>readFileSync(path,"utf8");
test("CEP/cidade classifica capital por lista configurável e UF",()=>{
 const cities=["SE|Aracaju","SE|Nossa Senhora do Socorro","SE|São Cristóvão"];
 assert.equal(classifyOrderRegion("Sao Cristovao","se",cities),"capital");
 assert.equal(classifyOrderRegion("Itaporanga D'Ajuda","SE",cities),"interior");
 assert.equal(classifyOrderRegion("Aracaju","BA",cities),"interior");
 assert.equal(classifyOrderRegion("","SE",cities),null);
 assert.equal(classifyOrderRegion("Aracaju","SE",[],"Aracaju","SE"),"capital");
});
test("situação inicial diferencia posse, coleta, visita e recebimento",()=>{
 const config={capital_municipalities:["SE|Aracaju"]};
 assert.equal(initialAutomaticSituation({order_type:"internal"},config).key,"assessment");
 assert.equal(initialAutomaticSituation({order_type:"external",order_intake_mode:"pickup",service_city:"Aracaju",service_state:"SE"},config).key,"pickup_capital");
 assert.equal(initialAutomaticSituation({order_type:"external",order_intake_mode:"pickup",service_city:"Lagarto",service_state:"SE"},config).key,"pickup_interior");
 assert.equal(initialAutomaticSituation({order_type:"external",order_intake_mode:"dropoff"},config).key,"receipt");
 assert.equal(initialAutomaticSituation({order_type:"external",order_intake_mode:"onsite"},config).key,"visit");
});
test("automação opt-in preserva situações históricas e usa eventos reais",()=>{
 const sql=read("supabase/migrations-archive/20261215170000_order_automatic_situations.sql");
 assert.match(sql,/automatic_order_situations boolean not null default false/);
 assert.match(sql,/order_intake_mode is not null/);
 assert.match(sql,/private\.order_flow_from_logistics/);
 assert.match(sql,/new\.status='received'/);
 assert.match(sql,/private\.order_flow_from_quote/);
 assert.match(sql,/p_new\.is_solved is true/);
 assert.match(sql,/pg_trigger_depth\(\)>1/);
 assert.match(sql,/revoke all on function private\.order_flow_normalize/);
 assert.match(sql,/order_flow_system_situation/);
 assert.match(sql,/private\.track_service_order_situation_visit/);
 assert.match(sql,/public\.create_service_order_atomic/);
 assert.doesNotMatch(sql,/disable trigger|truncate table|delete from public\.service_orders/i);
});