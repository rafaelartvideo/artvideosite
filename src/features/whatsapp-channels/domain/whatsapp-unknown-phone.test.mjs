import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source=readFileSync(new URL("../presentation/WhatsAppInboxVisuals.tsx",import.meta.url),"utf8");
test("missing phone and opaque LID are explicitly unidentified",()=>{
  assert.match(source,/if \(!raw \|\| \/@lid\$\/i\.test\(raw\)\) return "Número não identificado"/);
});
