import test from "node:test";
import assert from "node:assert/strict";
import {classifyTomTom,tomtomVariants,tomtomGeocode,tomtomRoute,normalizeTomTomRoute} from "../../../supabase/functions/logistics-heigit/tomtom-provider.mjs";
const address="Rodovia Alfa, 87, Bairro Exemplo, Cidade Exemplo, SE, 49142-230";
const row={type:"Point Address",position:{lat:-10.9,lon:-37.05},address:{countryCode:"BR",municipality:"Cidade Exemplo",countrySubdivision:"SE",streetName:"Rod. Alfa",streetNumber:"87",postalCode:"49142-230"}};
const x={latitude:-10.9,longitude:-37.05},y={latitude:-10.91,longitude:-37.04};
const leg=points=>({points,summary:{lengthInMeters:100,travelTimeInSeconds:15}});
const response={routes:[{legs:[leg([x,y]),leg([y,x])]}]};
test("validates point address and rejects wrong municipality or unconfirmed street",()=>{
 assert.equal(classifyTomTom(address,row).exact,true);
 assert.equal(classifyTomTom(address,{...row,address:{...row.address,postalCode:"49140-000"}}).exact,false);
 assert.equal(classifyTomTom(address,{...row,address:{...row.address,municipality:"Outra"}}),null);
 assert.equal(classifyTomTom(address,{...row,type:"Street"}).exact,false);
 assert.equal(tomtomVariants(address).length,2);
});
test("route preserves stop order and separates the return by leg boundary",()=>{
 const route=normalizeTomTomRoute(response,3);
 assert.deepEqual(route.way_points,[0,1,2]);
 assert.equal(route.distance_m,200);assert.equal(route.duration_s,30);
 assert.throws(()=>normalizeTomTomRoute(response,4),/invalid_route/);
});
test("requests stop on exact result and enforce quotas",async()=>{
 let calls=0;
 const candidates=await tomtomGeocode(address,{key:"mock",reserve:async()=>true,fetcher:async()=>{calls++;return {ok:true,json:async()=>({results:[row]})}}});
 assert.equal(calls,1);assert.equal(candidates[0].exact,true);
 await assert.rejects(tomtomGeocode(address,{key:"mock",reserve:async()=>false,fetcher:async()=>{throw Error("must not fetch")}}),/quota_reached/);
 await tomtomRoute([[-37.05,-10.9],[-37.04,-10.91],[-37.05,-10.9]],{key:"mock",reserve:async()=>true,fetcher:async(url)=>{assert.match(url,/computeBestOrder=false/);return {ok:true,json:async()=>response}}});
});

test("structured geocoding supplies the number independently and prefers a matching house over street",async()=>{
 const urls=[];
 const rows=await tomtomGeocode(address,{key:"mock",reserve:async()=>true,fetcher:async(url)=>{
  urls.push(url);
  return {ok:true,json:async()=>({results:urls.length===1?[{...row,type:"Street",address:{...row.address,streetNumber:undefined}}]:[row]})};
 }});
 assert.match(urls[0],/structuredGeocode\.json/);
 assert.equal(new URL(urls[0]).searchParams.get("streetNumber"),"87");
 assert.equal(new URL(urls[0]).searchParams.get("streetName"),"Rodovia Alfa");
 assert.equal(rows[0].exact,true);
 assert.equal(urls.length,2);
});
