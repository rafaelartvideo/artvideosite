import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const src=readFileSync("src/features/customers/domain/crm-tones.ts","utf8").replace(/import type[^\n]*\n/,"");
const {code}=await transformWithEsbuild(src,"crm-tones.ts",{loader:"ts"});
const m=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
test("meta: atingida, não atingida, atrasada e em andamento",()=>{
 assert.equal(m.goalState(100,"2026-12","2026-12-05"),"achieved");
 assert.equal(m.goalState(99,"2026-11","2026-12-05"),"missed");
 assert.equal(m.goalState(10,"2027-01","2026-12-05"),"in_progress");
 assert.equal(m.goalState(5,"2026-12","2026-12-20"),"late");
 assert.equal(m.goalState(60,"2026-12","2026-12-20"),"in_progress");
});
test("orçamento e ROAS",()=>{
 assert.equal(m.budgetTone(0,0),"neutral");assert.equal(m.budgetTone(50,100),"progress");
 assert.equal(m.budgetTone(80,100),"warning");assert.equal(m.budgetTone(101,100),"danger");
 assert.equal(m.roasTone(1.2),"success");assert.equal(m.roasTone(0.5),"warning");assert.equal(m.roasTone(null),"neutral");
});
test("situações da campanha e perfis do cliente têm cor semântica",()=>{
 assert.equal(m.campaignStatusTone("active"),"success");assert.equal(m.campaignStatusTone("paused"),"warning");
 assert.equal(m.lifecycleTone("at_risk"),"warning");assert.equal(m.loyaltyTone("vip"),"review");assert.equal(m.lifecycleTone("x"),"neutral");
});
