import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const edge=readFileSync("supabase/functions/union-whatsapp-inbox/index.ts","utf8");
const join=edge.slice(edge.indexOf('if(action==="os_join" || action==="contact_join")'),edge.indexOf('if(action==="start") {'));
const block=join.slice(join.indexOf("let waitingInOwnQueue=false;"),join.indexOf("// Explicit signature sending"));
async function check({status="waiting",assigned_to=null,canManage=false,view=true,visible=true,error=null}={}){
 const constraints=[];let reads=0;
 const query={select(){return this;},eq(key,value){constraints.push([key,value]);return this;},is(key,value){constraints.push([key,value]);return this;},async maybeSingle(){return {data:visible?{id:"thread"}:null,error};}};
 const scoped={from(table){assert.equal(table,"union_whatsapp_conversations");reads++;return query;}};
 const {code}=await transformWithEsbuild("export async function check(thread,canManage,allowed,scoped,org,channel){"+block+"return waitingInOwnQueue;}","queue-access.ts",{loader:"ts",format:"esm"});
 const {check}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 const result=await check({id:"thread",status,assigned_to},canManage,key=>key==="view_queues"&&view,scoped,"org",{id:"channel",phone:"account"});
 return {result,reads,constraints};
}
test("OS and contact shortcuts open only waiting conversations visible in the operator inbox",async()=>{
 const allowed=await check();
 assert.equal(allowed.result,true);
 assert.deepEqual(allowed.constraints,[["organization_id","org"],["channel_id","channel"],["account_phone","account"],["id","thread"],["status","waiting"],["assigned_to",null]]);
 assert.equal((await check({visible:false})).result,false);
 assert.equal((await check({view:false})).reads,0);
 assert.equal((await check({assigned_to:"other"})).result,false);
 assert.equal((await check({status:"in_att"})).result,false);
 assert.equal((await check({status:"finished"})).result,false);
 assert.equal((await check({canManage:true,view:false})).result,true);
 await assert.rejects(check({error:new Error("RLS request failed")}),/RLS request failed/);
 assert.match(join,/else if\(!alreadyOwn && !canManage && !waitingInOwnQueue\)/);
 assert.match(join,/if\(!allowed\("assume"\) \|\| !waitingInOwnQueue\)/);
 assert.doesNotMatch(block,/\.update\(|\.upsert\(|\.insert\(/);
});
