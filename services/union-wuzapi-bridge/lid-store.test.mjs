import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseLidMap, createLidResolver, validLidRequest } from "./lid-store.mjs";
import { verifiedStorePairs, pendingLidPage } from "../../supabase/functions/_shared/whatsapp-lid-store.mjs";
const lid="123456789012345@lid", other="223456789012345@lid", pn="551198765432@s.whatsapp.net";
const rows=[{lid:lid.split("@")[0],pn:pn.split("@")[0]},{lid:other.split("@")[0],pn:"5511991234567"}];
test("only exact requested LIDs; preserves provider's 12-digit number",async()=>{
  assert.equal(parseLidMap(rows).get(lid),pn);
  const resolve=createLidResolver("private",{now:()=>10000,statFile:async()=>({isFile:()=>true,size:100,mtimeMs:9999,ino:1}),read:async()=>JSON.stringify(rows)});
  assert.deepEqual(await resolve([lid]),[{lid_jid:lid,phone_jid:pn}]);
  assert.deepEqual(await resolve(["99999@lid"]),[]);
});
test("no duplicates, malformed input, or unrequested results",()=>{
  assert.equal(validLidRequest("55119999999",[lid]),true);
  assert.equal(validLidRequest("55119999999",[lid,lid]),false);
  assert.equal(validLidRequest("55119999999",["12345@s.whatsapp.net"]),false);
  assert.equal(validLidRequest("55119999999",Array.from({length:51},(_,i)=>String(10000+i)+"@lid")),false);
  assert.throws(()=>parseLidMap([...rows,rows[0]]));
  assert.throws(()=>parseLidMap([...rows,{lid:"99999",pn:rows[0].pn}]));
  assert.throws(()=>verifiedStorePairs([{lid_jid:other,phone_jid:pn}],[lid]));
  assert.throws(()=>verifiedStorePairs([{lid_jid:lid,phone_jid:pn},{lid_jid:other,phone_jid:pn}],[lid,other]));
  assert.throws(()=>verifiedStorePairs([{lid_jid:lid,phone_jid:other}],[lid]));
});
test("cache is refreshed atomically and fails closed when stale",async()=>{
  let time=10000,mtime=9999,ino=1,calls=0;
  const resolve=createLidResolver("private",{now:()=>time,statFile:async()=>({isFile:()=>true,size:100,mtimeMs:mtime,ino}),read:async()=>{calls++;return JSON.stringify(rows);}});
  await resolve([lid]);await resolve([other]);assert.equal(calls,1);
  ino++;mtime=time;await resolve([lid]);assert.equal(calls,2);
  time+=360001;await assert.rejects(()=>resolve([lid]),/lid_snapshot_unavailable/);
});
test("pending pages deduplicate two tables and advance cursor",()=>{
  const list=Array.from({length:51},(_,i)=>({chat_jid:String(10000+i)+"@lid"}));
  const page=pendingLidPage(list,list,50);
  assert.equal(page.lids.length,50);assert.equal(page.next_cursor,"10049@lid");
  assert.deepEqual(pendingLidPage(list.slice(50),[]),{lids:["10050@lid"],next_cursor:""});
});
test("scope and failure guards stay in the actual bridge and webhook",()=>{
  const bridge=readFileSync(new URL("./server.mjs",import.meta.url),"utf8");
  const webhook=readFileSync(new URL("../../supabase/functions/union-whatsapp-webhook/index.ts",import.meta.url),"utf8");
  assert.ok(bridge.indexOf("const session = await readSession(id, org);")<bridge.indexOf('if (action === "lid_resolve")'));
  assert.match(bridge,/if\(actual!==accountPhone\)throw Error\("session_mismatch"\)/);
  assert.match(bridge,/setInterval\(\(\)=>void reconcileLidSessions\(\),300000\)/);
  assert.match(webhook,/ignoreDuplicates:true/);
  assert.match(webhook,/payload\.organization_id!==channel\.organization_id/);
  assert.match(webhook,/\.eq\("channel_id",channelId\)\.eq\("account_phone",accountPhone\)\.is\("contact_phone",null\)/);
  assert.match(webhook,/catch\{ console\.warn\("union-whatsapp-webhook: lid_lookup_deferred"\); \}/);
});
