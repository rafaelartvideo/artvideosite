import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
const repo=readFileSync(new URL("../infrastructure/logistics.repository.ts",import.meta.url),"utf8");
const history=readFileSync(new URL("../presentation/ClosedJourneyHistory.tsx",import.meta.url),"utf8");
test("journey review has labeled details without mandatory departure checklist",async()=>{
 assert.ok(fleet.includes("<dl className="));
 assert.ok(fleet.includes('["Motorista",driverName(driver)]'));
 assert.ok(!fleet.includes("Checklist de saída"));
 assert.ok(!fleet.includes("Object.values(departure)"));
 assert.ok(!fleet.includes("checklist:departure"));
 assert.ok(repo.includes("p_checklist:input.checklist??{}"));
 assert.ok(history.includes("Object.keys(d.shift.departure_checklist??{}).length>0"));
 for(const [source,name,loader] of [[fleet,"FleetWorkspace.tsx","tsx"],[repo,"logistics.repository.ts","ts"],[history,"ClosedJourneyHistory.tsx","tsx"]]) assert.ok((await transformWithEsbuild(source,name,{loader})).code);
});
