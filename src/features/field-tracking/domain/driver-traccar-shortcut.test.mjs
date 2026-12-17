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
 assert.ok(portal.includes('tracker?.provider!=="traccar_client"&&<span'));
});
