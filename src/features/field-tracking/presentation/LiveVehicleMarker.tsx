import {useEffect,useMemo,useRef,type ReactNode} from "react";
import {Marker} from "react-leaflet";
import {divIcon,type Marker as LeafletMarker,type LeafletEventHandlerFnMap} from "leaflet";

type Position=[number,number];
const radians=(n:number)=>n*Math.PI/180;
const degrees=(n:number)=>n*180/Math.PI;
function distanceMeters(a:Position,b:Position){
 const dLat=radians(b[0]-a[0]),dLon=radians(b[1]-a[1]);
 const h=Math.sin(dLat/2)**2+Math.cos(radians(a[0]))*Math.cos(radians(b[0]))*Math.sin(dLon/2)**2;
 return 6371008.8*2*Math.asin(Math.min(1,Math.sqrt(Math.max(0,h))));
}
function bearing(a:Position,b:Position){
 const lat1=radians(a[0]),lat2=radians(b[0]),dl=radians(b[1]-a[1]);
 return (degrees(Math.atan2(Math.sin(dl)*Math.cos(lat2),Math.cos(lat1)*Math.sin(lat2)-Math.sin(lat1)*Math.cos(lat2)*Math.cos(dl)))+360)%360;
}
export function LiveVehicleMarker({position,heading,recordedAt,live,moving,color,children,eventHandlers}:{position:Position;heading?:number|null;recordedAt?:string|null;live:boolean;moving?:boolean;color?:string|null;children?:ReactNode;eventHandlers?:LeafletEventHandlerFnMap}){
 const ref=useRef<LeafletMarker|null>(null);
 // Keep the React-Leaflet position prop stable; only the animation writes the marker.
 const initial=useRef<Position>([position[0],position[1]]);
 const previous=useRef<{point:Position;at:number;angle:number;live:boolean}>({point:initial.current,at:0,angle:0,live:false});
 const lat=position[0],lon=position[1];
 const bodyColor=typeof color==="string"&&/^#[0-9a-f]{6}$/i.test(color)?color:"#2563eb";
 const icon=useMemo(()=>divIcon({className:"!bg-transparent !border-0",iconSize:[34,42],iconAnchor:[17,21],popupAnchor:[0,-22],tooltipAnchor:[0,-22],html:'<div style="position:relative;width:34px;height:42px;opacity:'+(live?'1':'.66')+'"><div data-vehicle-direction style="width:34px;height:42px;transform-origin:center;transition:transform 600ms ease-out;filter:drop-shadow(0 2px 3px #0005)"><svg viewBox="0 0 34 42" width="34" height="42" aria-hidden="true"><rect x="4" y="8" width="5" height="9" rx="2" fill="#1e293b"/><rect x="25" y="8" width="5" height="9" rx="2" fill="#1e293b"/><rect x="4" y="26" width="5" height="9" rx="2" fill="#1e293b"/><rect x="25" y="26" width="5" height="9" rx="2" fill="#1e293b"/><rect x="7" y="2" width="20" height="38" rx="8" fill="'+bodyColor+'" stroke="#fff" stroke-width="1.8"/><path d="M11 10 Q17 7 23 10 L22 16 H12 Z" fill="#dbeafe" stroke="#334155" stroke-width=".8"/><rect x="11" y="18" width="12" height="10" rx="2" fill="#fff" opacity=".45"/><path d="M12 30 H22 L23 34 Q17 36 11 34Z" fill="#cbd5e1"/><path d="M10 5H14 M20 5H24" stroke="#fff" stroke-width="2" stroke-linecap="round"/><path d="M10 37H13 M21 37H24" stroke="#ef4444" stroke-width="2" stroke-linecap="round"/></svg></div><span style="position:absolute;right:0;bottom:1px;width:10px;height:10px;border-radius:50%;border:2px solid white;background:'+(live?(moving?'#16a34a':'#0ea5e9'):'#64748b')+'"></span></div>'}),[bodyColor,live,moving]);
 useEffect(()=>{
  const marker=ref.current;if(!marker)return;
  const target:Position=[lat,lon];const old=previous.current;const now=Date.parse(recordedAt??"");
  const meters=distanceMeters(old.point,target);
  let angle=old.angle;
  if(live&&typeof heading==="number"&&Number.isFinite(heading)&&heading>=0&&heading<=360)angle=heading%360;
  else if(live&&meters>=8)angle=bearing(old.point,target);
  const shortest=((angle-old.angle+540)%360)-180;angle=old.angle+shortest;
  const inner=marker.getElement()?.querySelector<HTMLElement>("[data-vehicle-direction]");
  if(inner)inner.style.transform="rotate("+angle+"deg)";
  // Animate only between real consecutive GPS observations. Never extrapolate.
  const validSequence=live&&old.live&&Number.isFinite(now)&&now>old.at&&now-old.at<=120000&&meters>1&&meters<3000&&meters/((now-old.at)/1000)<45;
  previous.current={point:target,at:Number.isFinite(now)?now:0,angle,live};
  if(!validSequence||window.matchMedia("(prefers-reduced-motion: reduce)").matches||document.hidden){marker.setLatLng(target);return;}
  const startPoint=marker.getLatLng(),start=performance.now(),duration=850;
  let frame=0;const animate=(time:number)=>{const t=Math.min(1,(time-start)/duration),ease=t*(2-t);marker.setLatLng([startPoint.lat+(lat-startPoint.lat)*ease,startPoint.lng+(lon-startPoint.lng)*ease]);if(t<1)frame=requestAnimationFrame(animate);};
  frame=requestAnimationFrame(animate);return()=>cancelAnimationFrame(frame);
 },[lat,lon,heading,recordedAt,live,icon]);
 return <Marker ref={ref} position={initial.current} icon={icon} eventHandlers={eventHandlers}>{children}</Marker>;
}
