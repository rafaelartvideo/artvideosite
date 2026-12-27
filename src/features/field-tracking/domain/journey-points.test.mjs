import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {mergeJourneyPoints,lastPointId,POINTS_PAGE} from "./journey-points.mjs";

const point=(id,second)=>({id,latitude:-10,longitude:-37,recorded_at:new Date(Date.UTC(2026,11,24,12,0,second)).toISOString()});

test("pontos sincronizados depois entram na ordem de coleta, sem duplicar",()=>{
 const merged=mergeJourneyPoints([point(1,0),point(2,30)],[point(2,30),point(3,10)]);
 assert.deepEqual(merged.map(p=>p.id),[1,3,2]);
 assert.equal(lastPointId(merged),3);
});

test("o limite mantém os pontos mais recentes",()=>{
 assert.deepEqual(mergeJourneyPoints([point(1,0),point(2,1)],[point(3,2)],2).map(p=>p.id),[2,3]);
 assert.equal(lastPointId([]),0);
});

test("a consulta do mapa pagina e carrega apenas o que é novo",()=>{
 const source=readFileSync("src/features/field-tracking/presentation/JourneyMapSupport.tsx","utf8");
 assert.ok(source.includes('.gt("id",after)'));
 assert.ok(source.includes(".limit(POINTS_PAGE)"));
 assert.equal(POINTS_PAGE,1000);
});
