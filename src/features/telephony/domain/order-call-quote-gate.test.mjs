import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const read=p=>readFileSync(p,"utf8");
test("OS calls require a fresh quote gate before SIP or tel fallback, including deferred dialing",async()=>{
 const action=read("src/features/orders/presentation/OrderCallAction.tsx");
 const pbx=read("src/features/telephony/presentation/UnionPbxToolPage.tsx");
 const sql=read("supabase/migrations-archive/20261217193021_order_call_quote_gate.sql");
 assert.ok(action.indexOf("await checkOrderCallQuoteGate")<action.indexOf("if(!notifyPhoneCallIntegration"));
 assert.ok(action.includes('if(state!=="allowed"){setBlocked(state);return;}'));
 assert.ok(pbx.includes("checkOrderCallQuoteGate(org,orderId)"));
 assert.ok(pbx.includes("checkOrderCallQuoteGate(activeOrganizationId!,pendingDialRequest.orderId)"));
 assert.ok(sql.includes("orders.quote_contact.override"));
 assert.ok(sql.includes("q.status in ('awaiting_approval','approved','rejected')"));
 for(const p of ["src/features/orders/presentation/OrderCallAction.tsx","src/features/orders/presentation/OrderDetailsContent.tsx","src/features/orders/presentation/OrderDetailsPage.tsx","src/features/telephony/presentation/UnionPbxToolPage.tsx","src/features/orders/presentation/OrderSettingsDialog.tsx","src/features/orders/infrastructure/order-call-quote-gate.repository.ts"])assert.ok((await transformWithEsbuild(read(p),p,{loader:p.endsWith(".tsx")?"tsx":"ts"})).code);
});
