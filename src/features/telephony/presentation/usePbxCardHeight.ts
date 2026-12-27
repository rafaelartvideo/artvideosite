import { useLayoutEffect, useRef } from "react";

function scrollParent(node: HTMLElement){
 let parent=node.parentElement;
 while(parent){
  if(/auto|scroll/.test(window.getComputedStyle(parent).overflowY))return parent;
  parent=parent.parentElement;
 }
 return null;
}

/** Size the entire card grid, not the scrolling table inside it. */
export function usePbxCardHeight(active:boolean){
 const gridRef=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const grid=gridRef.current;
  if(!active||!grid)return;
  const root=scrollParent(grid);
  const measure=()=>{
   if(!grid.getClientRects().length)return;
   const viewportBottom=window.innerHeight;
   const rootRect=root?.getBoundingClientRect();
   const bottom=root&&rootRect?Math.min(viewportBottom,rootRect.top+root.clientTop+root.clientHeight):viewportBottom;
   const bottomPadding=root?parseFloat(window.getComputedStyle(root).paddingBottom)||0:16;
   // Remove current page scroll from the measurement: scrolling a short/mobile
   // layout must not resize the cards or change the inner scroll position.
   const top=grid.getBoundingClientRect().top+(root?.scrollTop??window.scrollY);
   const height=Math.max(300,Math.floor(bottom-bottomPadding-top));
   const value=height+"px";
   if(grid.style.getPropertyValue("--pbx-card-height")!==value)grid.style.setProperty("--pbx-card-height",value);
  };
  measure();
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(measure);
  if(root)observer?.observe(root);
  if(grid.previousElementSibling)observer?.observe(grid.previousElementSibling);
  window.addEventListener("resize",measure);
  return ()=>{observer?.disconnect();window.removeEventListener("resize",measure);};
 },[active]);
 return gridRef;
}
