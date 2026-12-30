import { useEffect, useRef, useState, type ReactNode } from "react";
import { Captions, CaptionsOff, Mic, MicOff, PhoneOff, RefreshCw, Volume2, VolumeX, X } from "lucide-react";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { UniStatus, type UniState } from "./UniStatusDot";
import type { UniCallState } from "../application/useUniRealtime";

const clock=(seconds:number)=>Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
const STATE:Record<UniCallState["phase"],UniState>={idle:"available",requesting:"connecting",connecting:"connecting",listening:"listening",thinking:"thinking",consulting:"consulting",speaking:"speaking",reconnecting:"reconnecting",ended:"available"};
const BARS=[.45,.75,1,.75,.45];

/** Modo de conversa por voz: cobre o chat enquanto a chamada existe. Os cartões do CRM continuam aqui. */
export function UniVoiceMode({call,mascot,cards,cardsKey,company,onMute,onOutputMute,onEnd,onRestart,onClose}:{
 call:UniCallState;mascot:ReactNode;cards?:ReactNode;cardsKey?:string;company:string;
 onMute:(value:boolean)=>void;onOutputMute:(value:boolean)=>void;onEnd:()=>void;onRestart:()=>void;onClose:()=>void;
}){
 const [captions,setCaptions]=useState(true);
 // Um cartão novo (por exemplo, a prévia com o botão de confirmar) não pode ficar escondido abaixo da dobra.
 // Rola só o necessário, para manter o mascote à vista quando couber.
 const body=useRef<HTMLDivElement>(null),cardsBox=useRef<HTMLDivElement>(null);
 useEffect(()=>{const scroll=body.current,box=cardsBox.current;if(!scroll||!box)return;const view=scroll.getBoundingClientRect(),card=box.getBoundingClientRect();scroll.scrollTop+=Math.max(0,Math.min(card.top-view.top,card.bottom-view.bottom));},[cardsKey]);
 const ended=call.phase==="ended",live=call.phase!=="ended"&&call.phase!=="idle";
 const label=ended?"Conversa encerrada":call.muted&&call.phase==="listening"?"Microfone desligado":call.interrupted?"Interrompido, ouvindo…":undefined;
 return <div role="region" aria-label="Conversa por voz com o Uni" className="absolute inset-0 z-20 flex min-h-0 flex-col bg-card">
  <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
   <div className="min-w-0 flex-1"><h2 className="text-sm font-bold text-foreground">Conversa por voz</h2><p className="truncate text-[11px] text-muted-foreground">{company}</p></div>
   {!!call.maxSeconds&&<span className="text-xs tabular-nums text-muted-foreground" aria-label="Duração da conversa">{clock(call.elapsed)} / {clock(call.maxSeconds)}</span>}
   {ended&&<AdminIconButton variant="ghost" ariaLabel="Voltar ao chat" title="Voltar ao chat" onClick={onClose}><X size={16}/></AdminIconButton>}
  </header>
  <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
   <div className="mx-auto flex max-w-2xl flex-col items-center gap-3">
    {mascot}
    <UniStatus state={STATE[call.phase]} label={label}/>
    {/* Intensidade real do microfone ou da fala do Uni. */}
    <div aria-hidden="true" className="flex h-8 items-center gap-1">{BARS.map((weight,i)=><span key={i} className="w-1.5 rounded-full bg-primary/70" style={{height:Math.max(4,Math.min(32,call.level*weight*220))}}/>)}</div>
    {call.message&&<p role="status" className="text-center text-sm text-muted-foreground">{call.message}</p>}
    {captions&&(call.captions.length>0||call.partial)&&<div aria-live="polite" aria-label="Legendas" className="w-full space-y-1 rounded-lg border border-border p-3 text-sm">
     {call.captions.map((text,i)=><p key={i} className={i===call.captions.length-1&&!call.partial?"text-foreground":"text-muted-foreground"}>{text}</p>)}
     {call.partial&&<p className="text-foreground">{call.partial}</p>}
    </div>}
    {cards&&<div ref={cardsBox} className="w-full">{cards}</div>}
   </div>
  </div>
  <footer className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-border p-3">
   {live&&<>
    <AdminButton variant="secondary" aria-pressed={call.muted} title={call.muted?"Ligar o microfone":"Desligar o microfone"} onClick={()=>onMute(!call.muted)}>{call.muted?<MicOff size={16}/>:<Mic size={16}/>} {call.muted?"Microfone desligado":"Microfone"}</AdminButton>
    <AdminIconButton ariaLabel={call.outputMuted?"Ligar o som":"Silenciar o som"} title={call.outputMuted?"Ligar o som":"Silenciar o som"} onClick={()=>onOutputMute(!call.outputMuted)}>{call.outputMuted?<VolumeX size={16}/>:<Volume2 size={16}/>}</AdminIconButton>
    <AdminIconButton ariaLabel={captions?"Ocultar legendas":"Mostrar legendas"} title={captions?"Ocultar legendas":"Mostrar legendas"} onClick={()=>setCaptions(v=>!v)}>{captions?<Captions size={16}/>:<CaptionsOff size={16}/>}</AdminIconButton>
    <AdminButton variant="danger" onClick={onEnd}><PhoneOff size={16}/> Encerrar</AdminButton>
   </>}
   {ended&&<>
    <AdminButton variant="secondary" onClick={onRestart}><RefreshCw size={16}/> Conversar de novo</AdminButton>
    <AdminButton onClick={onClose}>Voltar ao chat</AdminButton>
   </>}
  </footer>
 </div>;
}
