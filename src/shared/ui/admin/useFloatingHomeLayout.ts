import {useLayoutEffect,useState,type RefObject} from "react";
import {layoutFloatingHomes,type FloatingHomeId,type FloatingHomePlacement} from "./floating-home-layout";
type Entry={node:HTMLElement;expanded:boolean;clearance:number;publish:(value:FloatingHomePlacement|null)=>void};
const entries=new Map<FloatingHomeId,Entry>();
let frame=0;
function measure(){
 frame=0;
 const panels=[...entries].filter(([,entry])=>entry.node.isConnected).map(([id,entry])=>({
  id,width:Math.ceil(entry.node.getBoundingClientRect().width),height:Math.ceil(entry.node.getBoundingClientRect().height),
  expanded:entry.expanded,clearance:entry.clearance,
 }));
 const result=layoutFloatingHomes(panels,window.innerWidth,window.innerHeight);
 for(const [id,entry] of entries)entry.publish(result[id]??null);
}
function schedule(){if(!frame)frame=requestAnimationFrame(measure);}

/** Both independently mounted widgets use one geometry calculation. No timers,
 * storage or document-wide observer; only the home panels are observed. */
export function useFloatingHomeLayout(id:FloatingHomeId,ref:RefObject<HTMLElement|null>,atHome:boolean,expanded:boolean,clearance:number){
 const [placement,setPlacement]=useState<FloatingHomePlacement|null>(null);
 useLayoutEffect(()=>{
  const node=ref.current;
  if(!atHome||!node){setPlacement(null);return;}
  const entry:Entry={node,expanded,clearance,publish:value=>setPlacement(current=>
   current?.right===value?.right&&current?.bottom===value?.bottom&&current?.maxHeight===value?.maxHeight?current:value)};
  entries.set(id,entry);
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(schedule);
  observer?.observe(node);
  window.addEventListener("resize",schedule);
  window.visualViewport?.addEventListener("resize",schedule);
  measure();
  return()=>{
   if(entries.get(id)===entry)entries.delete(id);
   observer?.disconnect();
   window.removeEventListener("resize",schedule);
   window.visualViewport?.removeEventListener("resize",schedule);
   schedule();
  };
 },[id,ref,atHome,expanded,clearance]);
 return atHome?placement:null;
}
