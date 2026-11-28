import test from "node:test";
import assert from "node:assert/strict";
import {googleNavigationUrl,wazeNavigationUrl,googleRouteLinks} from "./navigation-links.mjs";
import {readFileSync} from "node:fs";
test("links use official hosts and encode addresses",()=>{
  const address="Rua São José, 12, Aracaju - SE";
  const google=new URL(googleNavigationUrl(address)),waze=new URL(wazeNavigationUrl(address));
  assert.equal(google.hostname,"www.google.com");assert.equal(google.searchParams.get("api"),"1");assert.equal(google.searchParams.get("destination"),address);assert.equal(google.searchParams.get("dir_action"),"navigate");
  assert.equal(waze.hostname,"www.waze.com");assert.equal(waze.searchParams.get("q"),address);
  assert.equal(waze.searchParams.get("navigate"),"yes");
  assert.equal(new URL(wazeNavigationUrl({latitude:-10.9,longitude:-37.1})).searchParams.get("ll"),"-10.9,-37.1");
  assert.throws(()=>googleNavigationUrl({latitude:91,longitude:0}));
});
test("multi-stop mobile links preserve sequence, continuity and return",()=>{
  const stops=Array.from({length:10},(_,i)=>"Parada "+i);
  const links=googleRouteLinks("Empresa",stops,true).map(s=>new URL(s));
  assert.equal(links.length,3);
  const recovered=[];let from="Empresa";
  for(const link of links){
    assert.equal(link.searchParams.get("origin"),from);
    const waypoints=link.searchParams.get("waypoints")?.split("|")??[];
    assert.ok(waypoints.length<=3);
    from=link.searchParams.get("destination");
    recovered.push(...waypoints,from);
  }
  assert.deepEqual(recovered,[...stops,"Empresa"]);
});
test("server keeps API key private and reserves quota after caller RLS checks",()=>{
  const code=readFileSync(new URL("../../../../supabase/functions/logistics-google-routes/index.ts",import.meta.url),"utf8");
  const sql=readFileSync(new URL("../../../../docs/logistics/google-routes-schema-staging.sql",import.meta.url),"utf8");
  assert.match(code,/Deno.env.get\("GOOGLE_ROUTES_API_KEY"\)/);
  assert.match(code,/user.from\("logistics_route_plans"\)/);
  assert.ok(code.indexOf('user.from("logistics_jobs")')<code.indexOf('admin.rpc("reserve_logistics_google_request"'));
  assert.match(code,/Cache-Control":"no-store"/);
  assert.match(sql,/where u.requests<20/);
  assert.match(sql,/grant execute on function public.reserve_logistics_google_request\(uuid\) to service_role/);
});
