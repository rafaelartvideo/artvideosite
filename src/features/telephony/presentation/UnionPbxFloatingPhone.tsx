import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronDown, ChevronUp, CornerDownRight, ExternalLink, GripHorizontal, PhoneIncoming, PhoneCall, PhoneMissed, X } from "lucide-react";
import { useFloatingToolbarClearance } from "@/shared/ui/admin/useFloatingToolbarClearance";
import { PbxMiniMissedCalls, useMiniPbxMissedCalls } from "./PbxMiniMissedCalls";
import { useFloatingHomeLayout } from "@/shared/ui/admin/useFloatingHomeLayout";

type CallState = "idle" | "dialing" | "incoming" | "active";
type Connection = "offline" | "connecting" | "registered" | "error";
type Point = { x: number; y: number };
type DragState = { id: number; startX: number; startY: number; x: number; y: number; moved: boolean };
type DockedSide = "top" | "right" | "bottom" | "left";
type Dock = { side: DockedSide; progress: number };

const MARGIN = 12;
const DEFAULT_MARGIN = 20;
function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, Math.max(min, max)));
}
function bounds(node: HTMLElement, toolbarClearance=0) {
  const box = node.getBoundingClientRect();
  return { width: box.width, height: box.height,
    maxX: Math.max(MARGIN, window.innerWidth - box.width - MARGIN),
    maxY: Math.max(MARGIN, window.innerHeight - box.height - Math.max(MARGIN,toolbarClearance)) };
}
function snapToEdge(point: Point, node: HTMLElement, toolbarClearance=0): {point: Point;dock: Dock} {
  const { maxX, maxY } = bounds(node,toolbarClearance);
  const x = clamp(point.x, MARGIN, maxX);
  const y = clamp(point.y, MARGIN, maxY);
  const distances: { side: DockedSide; distance: number }[] = [
    { side: "left", distance: x - MARGIN },
    { side: "right", distance: maxX - x },
    { side: "top", distance: y - MARGIN },
    { side: "bottom", distance: maxY - y },
  ];
  distances.sort((a,b)=>a.distance-b.distance);
  const side=distances[0].side;
  const horizontal=side==="top" || side==="bottom";
  // When the expanded dialer occupies almost the entire viewport there is
  // no meaningful Y travel to preserve. Prefer bottom docking on resize so
  // switching to the shorter external dialer does not leave a large gap below.
  const progress=clamp(horizontal ? (maxX-MARGIN < 24 ? 1 : (x-MARGIN)/(maxX-MARGIN))
    : (maxY-MARGIN < 24 ? 1 : (y-MARGIN)/(maxY-MARGIN)),0,1);
  const dock={side,progress};
  return {point:positionForDock(dock,node,toolbarClearance),dock};
}
function positionForDock(dock: Dock, node: HTMLElement, toolbarClearance=0): Point {
  const {maxX,maxY}=bounds(node,toolbarClearance);
  const x=MARGIN+(maxX-MARGIN)*dock.progress;
  const y=MARGIN+(maxY-MARGIN)*dock.progress;
  switch(dock.side){
    case "left": return {x:MARGIN,y};
    case "right": return {x:maxX,y};
    case "top": return {x,y:MARGIN};
    case "bottom": return {x,y:maxY};
  }
}

export function UnionPbxFloatingPhone({
  registration, callState, queueDeferred=false, extension, caller, callResult="", children, onOpenFull, onClose, canReturnMissed, onReturnMissed, ownLineNumbers,
}:{
  registration: Connection;
  callState: CallState;
  queueDeferred?: boolean;
  extension: number | null;
  caller?: string;
  callResult?: string;
  children: ReactNode;
  onOpenFull: () => void;
  onClose: () => void;
  canReturnMissed: boolean;
  onReturnMissed: (number: string) => void;
  ownLineNumbers: readonly string[];
}) {
  const [expanded,setExpanded]=useState(false);
  const [missedOpen,setMissedOpen]=useState(false);
  const contentRef=useRef<HTMLDivElement|null>(null);
  const dialerHeightRef=useRef<number|null>(null);
  const missed=useMiniPbxMissedCalls();
  const [viewportHeight,setViewportHeight]=useState(()=>window.innerHeight);
  useLayoutEffect(()=>{
    const update=()=>setViewportHeight(window.innerHeight);
    update();window.addEventListener("resize",update);
    return()=>window.removeEventListener("resize",update);
  },[]);
  const [compactViewport,setCompactViewport]=useState(()=>window.matchMedia("(max-width: 639px)").matches);
  useEffect(()=>{
    const media=window.matchMedia("(max-width: 639px)");
    const update=()=>setCompactViewport(media.matches);
    update();media.addEventListener("change",update);
    return()=>media.removeEventListener("change",update);
  },[]);
  const [position,setPosition]=useState<Point|null>(null);
  const nodeRef=useRef<HTMLElement|null>(null);
  const toolbarClearance=useFloatingToolbarClearance(nodeRef,position,expanded);
  const home=useFloatingHomeLayout("pbx",nodeRef,compactViewport||!position,expanded,toolbarClearance);
  const availableHeight=home?.maxHeight ?? (viewportHeight-Math.max(DEFAULT_MARGIN,toolbarClearance)-MARGIN);
  const compactLayout=compactViewport||availableHeight<700;
  const shortLayout=availableHeight<490;
  const missedHeight=Math.max(120,Math.min(dialerHeightRef.current??(compactLayout?460:560),availableHeight-72));
  useLayoutEffect(()=>{
    if(!expanded||missedOpen||callState!=="idle")return;
    const node=contentRef.current;if(!node)return;
    const measure=()=>{if(node.clientHeight>0)dialerHeightRef.current=node.clientHeight;};
    measure();
    const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(measure);
    observer?.observe(node);return()=>observer?.disconnect();
  },[expanded,missedOpen,callState,compactLayout]);
  const drag=useRef<DragState|null>(null);
  const lastCallState=useRef<CallState>("idle");
  const lastDeferred=useRef(false);
  const dockRef=useRef<Dock|null>(null);

  useLayoutEffect(()=>{
    if (callState!=="idle" && (lastCallState.current==="idle" || lastCallState.current!==callState || lastDeferred.current!==queueDeferred)) {
      setMissedOpen(false);
      setExpanded(true);
    }
    if(callState==="idle"&&lastCallState.current!=="idle"){
      // Collapse and return to the coordinated bottom home before painting.
      // Do not retain the expanded call's top/side dock or an unfinished drag.
      drag.current=null;
      dockRef.current=null;
      setPosition(null);
      setMissedOpen(false);
      setExpanded(false);
    }
    lastCallState.current=callState;
    lastDeferred.current=queueDeferred;
  },[callState,queueDeferred]);
  // The floating panel changes height between Internal/External and during a call.
  // Reapply the chosen edge whenever its intrinsic size changes; never let buttons
  // fall behind the bottom of the viewport, nor leave the panel in its old position.
  useLayoutEffect(()=>{
    const node=nodeRef.current;
    if(!node)return;
    let frame=0;
    const update=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const dock=dockRef.current;
        if(!dock)return;
        const next=positionForDock(dock,node,toolbarClearance);
        setPosition(current=>current && current.x===next.x && current.y===next.y?current:next);
      });
    };
    const observer=typeof ResizeObserver==="undefined"?null:new ResizeObserver(update);
    observer?.observe(node);
    window.addEventListener("resize",update);
    return()=>{observer?.disconnect();window.removeEventListener("resize",update);cancelAnimationFrame(frame);};
  },[toolbarClearance]);

  const pointerDown=(event:ReactPointerEvent<HTMLDivElement>)=>{
    if(compactViewport||event.button!==0)return;
    const node=nodeRef.current;
    if(!node)return;
    const box=node.getBoundingClientRect();
    const state={id:event.pointerId,startX:event.clientX,startY:event.clientY,
      x:box.left,y:box.top,moved:false};
    drag.current=state;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const pointerMove=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const state=drag.current;
    const node=nodeRef.current;
    if(!state||state.id!==event.pointerId||!node)return;
    const dx=event.clientX-state.startX;
    const dy=event.clientY-state.startY;
    if(!state.moved && Math.abs(dx)+Math.abs(dy)<4)return;
    if(!state.moved) dockRef.current=null;
    state.moved=true;
    const {maxX,maxY}=bounds(node,toolbarClearance);
    setPosition({x:clamp(state.x+dx,MARGIN,maxX),y:clamp(state.y+dy,MARGIN,maxY)});
  };
  const pointerUp=(event:ReactPointerEvent<HTMLDivElement>)=>{
    const state=drag.current;
    drag.current=null;
    if(event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    if(!state?.moved||!nodeRef.current)return;
    const {maxX,maxY}=bounds(nodeRef.current,toolbarClearance);
    const point={x:clamp(state.x+event.clientX-state.startX,MARGIN,maxX),
      y:clamp(state.y+event.clientY-state.startY,MARGIN,maxY)};
    const snapped=snapToEdge(point,nodeRef.current,toolbarClearance);
    dockRef.current=snapped.dock;
    setPosition(snapped.point);
  };
  const reset=()=>{dockRef.current=null;setPosition(null);};
  const status=callState==="incoming"&&!queueDeferred?"Chamada recebida":
    callState==="dialing"?"Chamando...":callState==="active"?"Em ligação":
    registration==="registered"?(callResult||"Conectado"):registration==="connecting"?"Conectando...":"Desconectado";
  const tone=callState==="incoming"&&!queueDeferred?"bg-amber-500":registration==="registered"?"bg-emerald-500":
    registration==="connecting"?"bg-amber-500":"bg-red-500";
  const style:CSSProperties=!compactViewport&&position?{
    left:position.x,
    top:nodeRef.current?clamp(position.y,MARGIN,bounds(nodeRef.current,toolbarClearance).maxY):position.y,
    right:"auto",bottom:"auto",
  }:{right:DEFAULT_MARGIN,bottom:Math.max(DEFAULT_MARGIN,toolbarClearance)};
  if(toolbarClearance>0)style.maxHeight=`max(140px, calc(100dvh - ${toolbarClearance+MARGIN}px))`;
  if(home){style.right=home.right;style.bottom=home.bottom;style.maxHeight=home.maxHeight;}
  if(compactViewport){style.left=12;style.right=12;style.top="auto";style.bottom=`max(${Math.max(MARGIN,toolbarClearance,home?.bottom ?? 0)}px, env(safe-area-inset-bottom, 0px))`;style.width="auto";}
  const keyboardMove=(event:ReactKeyboardEvent<HTMLDivElement>)=>{
    if(compactViewport||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home"].includes(event.key))return;
    event.preventDefault();
    if(event.key==="Home"){reset();return;}
    const node=nodeRef.current;
    if(!node)return;
    const box=node.getBoundingClientRect();
    const delta=event.shiftKey?40:16;
    const x=box.left+(event.key==="ArrowLeft"?-delta:event.key==="ArrowRight"?delta:0);
    const y=box.top+(event.key==="ArrowUp"?-delta:event.key==="ArrowDown"?delta:0);
    const {maxX,maxY}=bounds(node,toolbarClearance);
    dockRef.current=null;
    setPosition({x:clamp(x,MARGIN,maxX),y:clamp(y,MARGIN,maxY)});
  };

  return <section
    ref={nodeRef}
    role={callState==="incoming"&&!queueDeferred?"alert":"region"}
    aria-label="Mini-PABX Union"
    data-pbx-floating="true"
    data-admin-floating-panel="true"
    data-pbx-expanded={expanded?"true":"false"}
    data-pbx-compact={compactLayout?"true":"false"}
    data-pbx-short={shortLayout?"true":"false"}
    style={style}
    className={`admin-crm fixed z-[105] flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-[0_16px_52px_rgba(0,0,0,0.19)] ${expanded?"w-[min(430px,calc(100vw-1.5rem))]":"w-[min(370px,calc(100vw-1.5rem))]"}`}
  >
    <div data-pbx-floating-header className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-2">
      <div role={compactViewport?undefined:"button"} tabIndex={compactViewport?undefined:0} aria-label={compactViewport?undefined:"Arrastar mini-PABX; use as setas para mover e Home para reposicionar"}
        title="Arraste para mover o mini-PABX" onKeyDown={keyboardMove}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
        onPointerCancel={pointerUp} className="flex min-w-0 flex-1 touch-none select-none items-center gap-2 rounded-lg px-1 py-1.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary/50"
        style={{cursor:compactViewport?"default":"grab"}}>
        {!compactViewport&&<GripHorizontal size={17} className="shrink-0 text-muted-foreground"/>}
        <span className="relative flex h-2.5 w-2.5 shrink-0">
          <span className={`absolute inset-0 animate-ping rounded-full opacity-30 ${tone}`}/>
          <span className={`relative h-2.5 w-2.5 rounded-full ${tone}`}/>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block overflow-hidden text-ellipsis whitespace-nowrap text-xs font-bold">PABX Union · {extension?"Ramal "+extension:"Ramal"}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{status}{caller && callState!=="idle"?" · "+caller:""}</span>
        </span>
      </div>
      {!compactViewport&&<button type="button" title="Alinhar no canto inicial" aria-label="Restaurar posição do mini-PABX"
        onClick={reset} className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-primary">
        <CornerDownRight size={17}/>
      </button>}
      <button type="button" title={missed.count===undefined?"Chamadas não atendidas":missed.count+" números com chamadas não atendidas nos últimos 30 dias"} aria-label="Chamadas não atendidas" aria-expanded={expanded&&missedOpen} disabled={callState!=="idle"&&!queueDeferred}
        onClick={()=>{if(expanded&&missedOpen)setMissedOpen(false);else{setMissedOpen(true);setExpanded(true);}}}
        className={`relative flex h-9 w-9 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg disabled:opacity-40 ${expanded&&missedOpen?"bg-red-500/10 text-red-600 dark:text-red-400":"text-muted-foreground hover:bg-muted hover:text-primary"}`}>
        <PhoneMissed size={17}/>{missed.count!==undefined&&missed.count>0&&<span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-bold leading-none text-white ring-2 ring-card">{missed.count>99?"99+":missed.count}</span>}
      </button>
      <button type="button" title="Abrir módulo completo" aria-label="Abrir PABX completo" onClick={onOpenFull}
        className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-primary">
        <ExternalLink size={16}/>
      </button>
      <button type="button" aria-expanded={expanded} aria-label={expanded?"Recolher mini-PABX":"Expandir discador"}
        title={expanded?"Recolher":"Expandir discador"} onClick={()=>{setMissedOpen(false);setExpanded(v=>!v);}}
        className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-primary hover:bg-primary/10">
        {expanded?<ChevronDown size={19}/>:<ChevronUp size={19}/>}
      </button>
      <button type="button" title="Fechar" aria-label="Fechar mini-PABX" onClick={onClose}
        className="flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50">
        <X size={17}/>
      </button>
    </div>
    <div ref={contentRef} data-pbx-floating-content style={expanded&&missedOpen?{height:missedHeight}:undefined} className={expanded ? missedOpen?"min-h-0 overflow-hidden px-3 pb-3 pt-3":"min-h-0 overflow-y-auto overscroll-contain px-3 pb-3 pt-3" : "hidden"}>
      {expanded && (missedOpen ? <PbxMiniMissedCalls history={missed} canReturn={canReturnMissed&&(callState==="idle"||queueDeferred)&&registration==="registered"} onReturn={number=>{setMissedOpen(false);onReturnMissed(number);}} ownLineNumbers={ownLineNumbers}/> : children)}
    </div>
    {!expanded&&callState==="incoming"&&!queueDeferred&&<p className="flex shrink-0 items-center gap-2.5 px-3 py-2.5 text-sm font-semibold leading-5 text-amber-700 dark:text-amber-300">
      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center" aria-hidden="true"><PhoneIncoming size={17} className="pbx-incoming-ring-icon"/></span> Nova chamada
    </p>}
    {!expanded&&callState==="active"&&<p className="flex items-center gap-2 px-3 pb-2 pt-3 text-xs text-emerald-700">
      <PhoneCall size={14}/> Chamada em andamento
    </p>}
  </section>;
}
