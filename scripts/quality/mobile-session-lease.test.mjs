import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {nextMobileExpiry,renewOwnedMobileLease} from "../../supabase/functions/_shared/mobile-session-lease.mjs";

const minute=60000;
const t=Date.parse("2026-12-16T16:20:00Z");
const iso=ms=>new Date(ms).toISOString();
const active={id:"session",created_by:"owner",status:"active",created_at:iso(t-19*minute),connected_at:iso(t-18*minute),last_seen_at:iso(t-1000),expires_at:iso(t+minute)};

test("a connected active mobile session renews near expiry only",()=>{
  assert.equal(nextMobileExpiry(active,t),iso(t+20*minute-1000));
  assert.equal(nextMobileExpiry({...active,expires_at:iso(t+6*minute)},t),null);
});
test("unpaired, idle, closed or expired sessions cannot be extended",()=>{
  for(const patch of [{connected_at:null},{last_seen_at:null},{last_seen_at:iso(t-21*minute)},{status:"closed"},{status:"expired"},{expires_at:iso(t)},{created_at:"invalid"}]){
    assert.equal(nextMobileExpiry({...active,...patch},t),null,JSON.stringify(patch));
  }
});
test("renewal has a hard two-hour limit",()=>{
  const old={...active,created_at:iso(t-119*minute),expires_at:iso(t+30000)};
  assert.equal(nextMobileExpiry(old,t),iso(t+minute));
  assert.equal(nextMobileExpiry({...old,expires_at:iso(t+minute)},t),null);
});
test("renewal compares old lease and owner and never reopens a concurrent close",async()=>{
  const calls=[];
  const chain={
    update(value){calls.push(["update",value]);return this;},
    eq(...args){calls.push(["eq",...args]);return this;},
    gt(...args){calls.push(["gt",...args]);return this;},
    select(...args){calls.push(["select",...args]);return this;},
    async maybeSingle(){return {data:null,error:null};},
  };
  const admin={from(table){assert.equal(table,"device_capture_sessions");return chain;}};
  const session={...active};
  await renewOwnedMobileLease(admin,session,t);
  assert.equal(session.expires_at,active.expires_at);
  assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="status"&&c[2]==="active"));
  assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="created_by"&&c[2]==="owner"));
  assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="expires_at"&&c[2]===active.expires_at));
  chain.maybeSingle=async()=>({data:{expires_at:iso(t+20*minute-1000)},error:null});
  await renewOwnedMobileLease(admin,session,t);
  assert.equal(session.expires_at,iso(t+20*minute-1000));
});
test("capture lifetime belongs to the order draft and mobile photo retry retains a stable key",()=>{
  const read=p=>readFileSync(p,"utf8");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  const bridge=read("src/features/orders/presentation/DeviceCaptureBridge.tsx");
  const mobile=read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
  const edge=read("supabase/functions/device-capture/index.ts");
  assert.match(editor,/formState\.formOpen, formState\.editingOS\?\.id, inlineReceipt/);
  assert.match(editor,/captureOwner=\{captureOwner\}/);
  assert.match(bridge,/if \(captureOwner\) return;/);
  assert.match(bridge,/Checklist temporarily unavailable/);
  assert.match(bridge,/window\.setInterval\(refreshWhenVisible, 5000\)/);
  assert.match(mobile,/uploadPhoto\(pendingPhoto\.kind, file, pendingPhoto\.uploadId\)/);
  assert.match(mobile,/storeCapturePairing\(pairing\)/);
  assert.match(mobile,/Salvar foto no celular/);
  assert.match(edge,/\.eq\("storage_path",path\)\.maybeSingle\(\)/);
  assert.match(edge,/await renewOwnedMobileLease\(admin, session\)/);
});
