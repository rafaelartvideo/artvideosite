import { useEffect, useRef, useState, type ReactNode } from "react";

export function AdminProgressiveViewport({children,resetKey,className=""}:{children:ReactNode;resetKey:string;className?:string}){
 const scroll=useRef<HTMLDivElement>(null);
 const [fade,setFade]=useState(false);
 useEffect(()=>{if(scroll.current)scroll.current.scrollTop=0;},[resetKey]);
 useEffect(()=>{
  const el=scroll.current;if(!el)return;
  const update=()=>setFade(el.scrollHeight-el.clientHeight-el.scrollTop>4);
  update();el.addEventListener("scroll",update,{passive:true});
  const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(update);
  observer?.observe(el);if(el.firstElementChild)observer?.observe(el.firstElementChild);
  return()=>{el.removeEventListener("scroll",update);observer?.disconnect();};
 },[resetKey]);
 return <div className="relative min-h-0 min-w-0">
  <div ref={scroll} data-admin-progressive-scroll className={"h-[clamp(300px,calc(100dvh_-_280px),680px)] overflow-y-auto overscroll-contain "+className}><div className="min-w-0">{children}</div></div>
  {fade&&<div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 bg-gradient-to-t from-card to-transparent"/>}
 </div>;
}
