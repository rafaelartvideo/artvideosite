import { useEffect, useRef, useState } from "react";

const SCROLL_SELECTOR="[data-admin-progressive-scroll]";
const ROW_SELECTOR="[data-pbx-contact-phone]";
const PREFETCH_PX=120;

export function usePbxVisibleContactNumbers(active:boolean,scope:string){
 const container=useRef<HTMLElement>(null);
 const [windowState,setWindowState]=useState({scope:"",numbers:[] as string[]});
 useEffect(()=>{
  const panel=container.current;
  if(!active||!panel)return;
  let root:HTMLElement|null=null,observer:IntersectionObserver|null=null;
  const observed=new Set<HTMLElement>(),near=new Set<HTMLElement>();
  let timer:ReturnType<typeof setTimeout>|undefined;
  const publish=()=>{
   if(timer)clearTimeout(timer);
   timer=setTimeout(()=>{
    const numbers=document.visibilityState==="hidden"?[]:Array.from(new Set(Array.from(near)
     .filter(row=>row.isConnected&&row.getClientRects().length>0)
     .map(row=>row.dataset.pbxContactPhone||"").filter(Boolean))).sort();
    setWindowState(old=>old.scope===scope&&old.numbers.join("|")===numbers.join("|")?old:{scope,numbers});
   },50);
  };
  const measure=()=>{
   if(!root){near.clear();publish();return;}
   const bounds=root.getBoundingClientRect();
   near.clear();
   if(document.visibilityState!=="hidden")for(const row of observed){
    const rect=row.getBoundingClientRect();
    if(rect.width>0&&rect.height>0&&rect.bottom>=bounds.top-PREFETCH_PX&&rect.top<=bounds.bottom+PREFETCH_PX)near.add(row);
   }
   publish();
  };
  const disconnect=()=>{
   observer?.disconnect();observer=null;
   root?.removeEventListener("scroll",measure);
   observed.clear();near.clear();
  };
  const sync=()=>{
   const next=Array.from(panel.querySelectorAll<HTMLElement>(SCROLL_SELECTOR)).find(el=>el.getClientRects().length>0)||null;
   if(root!==next){
    disconnect();root=next;
    if(root&&typeof IntersectionObserver!=="undefined"){
     observer=new IntersectionObserver(entries=>{
      for(const entry of entries){
       const row=entry.target as HTMLElement;
       if(!observed.has(row))continue;
       if(entry.isIntersecting&&entry.boundingClientRect.height>0)near.add(row);else near.delete(row);
      }
      publish();
     },{root,rootMargin:"120px 0px"});
    }else root?.addEventListener("scroll",measure,{passive:true});
   }
   const current=new Set(root?.querySelectorAll<HTMLElement>(ROW_SELECTOR)||[]);
   for(const row of observed)if(!current.has(row)){observer?.unobserve(row);observed.delete(row);near.delete(row);}
   for(const row of current)if(!observed.has(row)){observed.add(row);observer?.observe(row);}
   if(!observer)measure();else publish();
  };
  const resume=()=>{if(document.visibilityState==="hidden"){if(timer)clearTimeout(timer);setWindowState({scope,numbers:[]});}else{sync();measure();}};
  const resize=()=>{sync();measure();};
  const mutation=typeof MutationObserver==="undefined"?null:new MutationObserver(sync);
  mutation?.observe(panel,{childList:true,subtree:true,attributes:true,attributeFilter:["data-pbx-contact-phone"]});
  window.addEventListener("resize",resize);
  document.addEventListener("visibilitychange",resume);
  sync();
  return ()=>{
   mutation?.disconnect();disconnect();if(timer)clearTimeout(timer);
   window.removeEventListener("resize",resize);
   document.removeEventListener("visibilitychange",resume);
  };
 },[active,scope]);
 return {container,numbers:active&&windowState.scope===scope?windowState.numbers:[]};
}
