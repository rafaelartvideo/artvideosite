import {Polyline,Pane} from "react-leaflet";
import {splitJourneyRoad} from "../domain/journey-road.mjs";
import type {HeiGITRoute} from "./useHeiGITRouting";
import {useMemo} from "react";
import {simplifyPath} from "../domain/simplify-path.mjs";
type Pos=[number,number];
export function JourneyRouteLines({road,hasReturn,trace}:{road?:HeiGITRoute;hasReturn:boolean;trace:Pos[][]}){
 const {outbound,returnPath}=splitJourneyRoad(road,hasReturn);
 // Trajetos longos são desenhados simplificados; os pontos gravados não mudam.
 const drawn=useMemo(()=>trace.map(segment=>simplifyPath(segment) as Pos[]),[trace]);
 return <>
  <Pane name="journey-outbound" style={{zIndex:410}}>{outbound.length>1&&<Polyline positions={outbound as Pos[]} interactive={false} pathOptions={{color:"#2563eb",weight:6,opacity:.9,lineCap:"round",lineJoin:"round"}}/>}</Pane>
  <Pane name="journey-return" style={{zIndex:420}}>{returnPath.length>1&&<Polyline positions={returnPath as Pos[]} interactive={false} pathOptions={{color:"#9333ea",weight:3,opacity:.95,lineCap:"round",lineJoin:"round"}}/>}</Pane>
  <Pane name="journey-gps" style={{zIndex:430}}>{drawn.map((segment,i)=>segment.length>1?<Polyline key={i} positions={segment} interactive={false} pathOptions={{color:"#059669",weight:4,opacity:1,dashArray:"8 10",lineCap:"round",lineJoin:"round"}}/>:null)}</Pane>
 </>;
}
export function JourneyRouteLegend({road,hasReturn,trace}:{road?:HeiGITRoute;hasReturn:boolean;trace:Pos[][]}){
 const {outbound,returnPath,unsplit}=splitJourneyRoad(road,hasReturn);
 return <>{outbound.length>1&&<span className="inline-flex items-center gap-1.5"><span className="w-6 border-t-[3px] border-blue-600"/>Rota planejada</span>}{returnPath.length>1&&<span className="inline-flex items-center gap-1.5"><span className="w-6 border-t-[3px] border-purple-600"/>Retorno</span>}{trace.some(s=>s.length>1)&&<span className="inline-flex items-center gap-1.5"><span className="w-6 border-t-[3px] border-dashed border-emerald-600"/>Percurso GPS</span>}{unsplit&&<span className="text-amber-600">Trechos de ida e retorno indisponíveis. Atualize o cálculo.</span>}</>;
}
