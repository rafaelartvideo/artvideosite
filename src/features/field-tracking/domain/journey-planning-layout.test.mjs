import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const fleet=readFileSync(new URL("../presentation/FleetWorkspace.tsx",import.meta.url),"utf8");
const fields=readFileSync(new URL("../presentation/JourneyOriginFields.tsx",import.meta.url),"utf8");
test("new journey keeps one stable size in every step and puts the map beside the fields on desktop",()=>{
 assert.ok(fleet.includes('title="Nova jornada" className="max-w-4xl h-[min(740px,calc(100dvh-2rem))]"'));
 assert.ok(fleet.includes('grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]'));
 assert.ok(fleet.includes('heightClassName="h-[280px] lg:h-[400px]"'));
 assert.ok(fields.includes('new ResizeObserver(()=>map.invalidateSize({pan:false}))'));
});
test("point lookup has an accessible icon next to the input and keeps explicit confirmation",async()=>{
 assert.ok(fields.includes('ariaLabel="Localizar ponto" title="Localizar ponto"'));
 assert.ok(fields.includes('onClick={()=>void locate()}><Search size={18}/></AdminIconButton>'));
 assert.ok(fields.includes('>Usar ponto</AdminButton>'));
 const lookupRow=fields.split("\n").find(line=>line.includes('label="Link do Google Maps ou coordenadas"'));
 assert.ok(lookupRow?.includes("grid-cols-[minmax(0,1fr)_auto_auto]"));
 assert.ok(lookupRow.indexOf("<FInput")<lookupRow.indexOf(">Usar ponto</AdminButton>"));
 assert.ok(lookupRow.indexOf(">Usar ponto</AdminButton>")<lookupRow.indexOf('ariaLabel="Localizar ponto"'));
 assert.ok(lookupRow.includes("disabled={!candidate||busy}"));
 assert.ok(fields.includes('<AdminFieldLabel label="Coordenadas" htmlFor={coordinatesId}/><output id={coordinatesId}'));
 assert.ok(!fields.includes('>Localizar ponto</AdminButton>'));
 for(const [source,name] of [[fleet,"FleetWorkspace.tsx"],[fields,"JourneyOriginFields.tsx"]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});
