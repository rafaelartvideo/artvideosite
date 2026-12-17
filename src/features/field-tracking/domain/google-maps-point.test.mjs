import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {googleMapsUrl,parseGoogleMapsPoint,resolveGoogleMapsPoint} from "../../../../supabase/functions/_shared/google-maps-point.mjs";

test("links e coordenadas preservam o ponto escolhido, não o centro do mapa",()=>{
 const p={latitude:-10.91,longitude:-37.05,kind:"pin"};
 assert.deepEqual(parseGoogleMapsPoint("https://www.google.com/maps/place/Local/@-10.8,-37.1,17z/data=!3d-10.91!4d-37.05"),p);
 assert.deepEqual(parseGoogleMapsPoint("https://maps.google.com/?q=-10.91,-37.05"),p);
 assert.deepEqual(parseGoogleMapsPoint("https://www.google.com/maps/search/?api=1&query=-10.91%2C-37.05"),p);
 assert.deepEqual(parseGoogleMapsPoint("-10.91, -37.05"),{...p,kind:"coordinates"});
 assert.equal(parseGoogleMapsPoint("https://www.google.com/maps/@-10.91,-37.05,17z"),null);
 assert.deepEqual(parseGoogleMapsPoint("https://www.google.com/maps/@-10.91,-37.05,17z",{allowViewport:true}),{...p,kind:"viewport"});
 assert.equal(parseGoogleMapsPoint("https://www.google.com/maps/dir/A/B/@-10.91,-37.05,17z",{allowViewport:true}),null);
 assert.equal(parseGoogleMapsPoint("91,-37"),null);
});
test("link curto usa somente redirecionamentos permitidos",async()=>{
 const calls=[];
 const point=await resolveGoogleMapsPoint("https://maps.app.goo.gl/AbCd123?g_st=ic",async(url,options)=>{
  calls.push(url);
  assert.equal(options.redirect,"manual");
  assert.equal(options.credentials,"omit");
  return new Response(null,{status:302,headers:{location:"https://www.google.com/maps/place/Local/data=!3d-10.91!4d-37.05"}});
 });
 assert.deepEqual(calls,["https://maps.app.goo.gl/AbCd123"]);
 assert.deepEqual(point,{latitude:-10.91,longitude:-37.05,kind:"pin"});
 await assert.rejects(()=>resolveGoogleMapsPoint("https://maps.app.goo.gl/AbCd123",async()=>new Response(null,{status:302,headers:{location:"http://169.254.169.254/"}})),/invalid_maps_link/);
 assert.equal(googleMapsUrl("https://maps.app.goo.gl.evil.com/AbCd123"),null);
 assert.equal(googleMapsUrl("https://maps.app.goo.gl@evil.com/AbCd123"),null);
 await assert.rejects(()=>resolveGoogleMapsPoint("https://maps.app.goo.gl/AbCd123",async()=>new Response(null,{status:302,headers:{location:"https://maps.app.goo.gl/AbCd123"}})),/maps_link_unavailable/);
});
test("nova jornada mantém modal compacto e ajuste de ponto compartilhado",()=>{
 const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
 const picker=readFileSync(new URL("../presentation/JourneyOriginFields.tsx",import.meta.url),"utf8");
 assert.match(fleet,/title="Nova jornada"[^\n]*className="max-w-2xl"/);
 assert.match(fleet,/\{step===2&&<div className="min-w-0 space-y-4">/);
 assert.match(fleet,/onPreview=\{setManualPreview\}/);
 assert.match(fleet,/focusPoint=\{manualFocus\}/);
 assert.match(picker,/Link do Google Maps ou coordenadas/);
 assert.match(picker,/action:"resolve_maps_link"/);
 assert.match(picker,/Usar ponto/);
});
