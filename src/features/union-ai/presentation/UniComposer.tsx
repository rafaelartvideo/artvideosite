import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AudioLines, Camera, Check, FileText, FolderOpen, ImagePlus, Loader2, Mic, Paperclip, Plus, RefreshCw, Search, Send, Sparkles, Square, X } from "lucide-react";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import type { VoiceCapture } from "../application/useUniVoice";

const BARS=32,MAX_HEIGHT=168;
const clock=(ms:number)=>`${Math.floor(ms/60000)}:${String(Math.floor(ms/1000)%60).padStart(2,"0")}`;

/** Barras com a intensidade real captada pelo microfone. */
function LevelBars({level,elapsedMs}:{level:number;elapsedMs:number}){
 const [history,setHistory]=useState<number[]>(()=>Array(BARS).fill(0));
 useEffect(()=>{setHistory(old=>[...old.slice(1),level]);},[level,elapsedMs]);
 return <div aria-hidden="true" className="flex h-8 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
  {history.map((value,i)=><span key={i} className="w-1 shrink-0 rounded-full bg-primary" style={{height:`${Math.max(3,Math.min(1,value*6)*32)}px`}}/>)}
 </div>;
}

/** Anexo ainda não enviado: foto do aparelho, documento do aparelho ou registro já guardado na OS. */
export type UniAttachment={key:string;name:string;detail:string;preview?:string};

export type UniComposerProps={
 draft:string;onDraft:(value:string)=>void;inputRef:RefObject<HTMLTextAreaElement|null>;placeholder:string;
 onSend:()=>void;onStopAnswer:()=>void;busy:boolean;locked:boolean;ready:boolean;error:string;
 voice:VoiceCapture&{start:()=>void;finish:()=>void;cancel:()=>void;retry:()=>void};
 /** Presente só quando a conversa por voz está contratada e liberada. */
 onLiveVoice?:()=>void;
 attachments:UniAttachment[];maxAttachments:number;onRemoveAttachment:(key:string)=>void;onViewAttachment:(key:string)=>void;reading:boolean;
 onAttach:(files:File[])=>void;onRequestAttach:(open:()=>void)=>void;onRecords?:()=>void;allowImages:boolean;allowDocuments:boolean;
 allowAdvanced:boolean;advanced:boolean;onAdvanced:(value:boolean)=>void;
 allowResearch:boolean;research:boolean;onResearch:(value:boolean)=>void;confirmed:boolean;onConfirmed:(value:boolean)=>void;
};

/** Campo de mensagem fixo, com anexos e gravação no mesmo lugar. O rascunho sobrevive a qualquer falha. */
export function UniComposer(props:UniComposerProps){
 const {draft,inputRef,voice,attachments,busy,locked,ready,research}=props;
 const camera=useRef<HTMLInputElement>(null),gallery=useRef<HTMLInputElement>(null),files=useRef<HTMLInputElement>(null);
 const recording=voice.phase!=="idle";
 const canAttach=!locked&&!research&&attachments.length<props.maxAttachments;
 const images="image/jpeg,image/png,image/webp";
 useLayoutEffect(()=>{
  const el=inputRef.current;if(!el)return;
  el.style.height="auto";el.style.height=Math.min(el.scrollHeight,MAX_HEIGHT)+"px";
 },[draft,recording]);
 const pick=(event:{target:HTMLInputElement})=>{const files=Array.from(event.target.files||[]);event.target.value="";props.onAttach(files);};
 const options=props.allowAdvanced||props.allowResearch;
 return <form className="shrink-0 border-t border-border bg-card px-3 py-2 sm:px-4" onSubmit={e=>{e.preventDefault();props.onSend();}}>
  <div className="mx-auto w-full max-w-4xl space-y-2">
   {props.error&&<p role="alert" className="text-xs text-destructive">{props.error}</p>}
   {voice.canRetry&&!recording&&<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>O áudio gravado continua aqui.</span><AdminButton variant="secondary" size="sm" onClick={()=>voice.retry()}><RefreshCw size={14}/> Tentar transcrever novamente</AdminButton></div>}
   {!!attachments.length&&<ul className="flex flex-wrap gap-2 pt-1" aria-label="Anexos para enviar">{attachments.map(item=><li key={item.key} className="relative">
    <button type="button" onClick={()=>props.onViewAttachment(item.key)} title={`${item.name} · ${item.detail}`} aria-label={`Visualizar ${item.name}`}
     className="motion-interactive flex h-14 max-w-[13rem] items-center gap-2 overflow-hidden rounded-lg border border-border bg-background pr-2 text-left hover:border-primary/60">
     {item.preview?<img src={item.preview} alt="" className="h-full w-14 shrink-0 object-cover"/>:<span className="flex h-full w-14 shrink-0 items-center justify-center bg-muted text-muted-foreground"><FileText size={18}/></span>}
     <span className="min-w-0 text-[11px] leading-tight"><span className="block truncate font-semibold text-foreground">{item.name}</span><span className="block truncate text-muted-foreground">{item.detail}</span></span>
    </button>
    <AdminIconButton className="!absolute -right-2 -top-2 !size-6" ariaLabel={`Remover ${item.name}`} title="Remover" disabled={locked} onClick={()=>props.onRemoveAttachment(item.key)}><X size={13}/></AdminIconButton>
   </li>)}</ul>}
   {props.reading&&<p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin"/> Preparando anexo…</p>}
   {(props.advanced||research)&&<div className="flex flex-wrap gap-2">
    {props.advanced&&<AdminButton variant="secondary" size="sm" disabled={locked} title="Desativar análise avançada" onClick={()=>props.onAdvanced(false)}><Sparkles size={13}/> Avançado <X size={12}/></AdminButton>}
    {research&&<AdminButton variant="secondary" size="sm" disabled={locked} title="Desativar pesquisa de manuais" onClick={()=>props.onResearch(false)}><Search size={13}/> Pesquisar manuais <X size={12}/></AdminButton>}
   </div>}
   {research&&<label className="flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={props.confirmed} onChange={e=>props.onConfirmed(e.target.checked)} disabled={locked}/> Confirmo que a consulta contém somente informações públicas de equipamentos, sem dados de clientes. A pesquisa externa gera consumo adicional.</label>}
   <input ref={camera} hidden type="file" accept={images} capture="environment" onChange={pick}/>
   <input ref={gallery} hidden multiple type="file" accept={images} onChange={pick}/>
   <input ref={files} hidden multiple type="file" accept={[props.allowDocuments?"application/pdf":"",props.allowImages?images:""].filter(Boolean).join(",")} onChange={pick}/>
   {recording?<div role="group" aria-label="Gravação de voz" className="flex min-h-12 items-center gap-2 rounded-2xl border border-border bg-background px-2 py-1.5">
     <AdminIconButton ariaLabel="Cancelar gravação sem enviar" title="Cancelar" onClick={()=>voice.cancel()}><X size={16}/></AdminIconButton>
     {voice.phase==="recording"?<>
      <LevelBars level={voice.level} elapsedMs={voice.elapsedMs}/>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground" aria-label="Tempo de gravação">{clock(voice.elapsedMs)}</span>
      <AdminButton size="sm" autoFocus onClick={()=>voice.finish()}><Check size={14}/> Concluir</AdminButton>
     </>:<p role="status" className="flex min-w-0 flex-1 items-center gap-2 text-sm text-muted-foreground"><Loader2 size={15} className="shrink-0 animate-spin"/>
      {voice.phase==="requesting"?"Aguardando a permissão do microfone…":voice.phase==="finalizing"?"Finalizando a gravação…":"Transcrevendo…"}</p>}
    </div>
    :<div className="flex items-end gap-1 rounded-2xl border border-border bg-background p-1.5 focus-within:border-primary/60">
     <DropdownMenu>
      {/* AdminButton repassa a referência que o menu usa para se posicionar. */}
      <DropdownMenuTrigger asChild><AdminButton variant="ghost" size="sm" className="!size-9 !p-0" aria-label="Anexar e opções" title="Anexar" disabled={locked||!ready}><Plus size={18}/></AdminButton></DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="z-[var(--z-popover)] w-56">
       {props.allowImages&&<DropdownMenuItem disabled={!canAttach} onSelect={()=>props.onRequestAttach(()=>camera.current?.click())}><Camera size={15}/> Câmera</DropdownMenuItem>}
       {props.allowImages&&<DropdownMenuItem disabled={!canAttach} onSelect={()=>props.onRequestAttach(()=>gallery.current?.click())}><ImagePlus size={15}/> Galeria</DropdownMenuItem>}
       {(props.allowImages||props.allowDocuments)&&<DropdownMenuItem disabled={!canAttach} onSelect={()=>files.current?.click()}><FolderOpen size={15}/> Arquivos e documentos</DropdownMenuItem>}
       {props.onRecords&&<DropdownMenuItem disabled={locked||research} onSelect={props.onRecords}><Paperclip size={15}/> Registros da OS</DropdownMenuItem>}
       {options&&<DropdownMenuSeparator/>}
       {props.allowAdvanced&&<DropdownMenuCheckboxItem checked={props.advanced} disabled={locked} onCheckedChange={value=>props.onAdvanced(value===true)}>Análise avançada</DropdownMenuCheckboxItem>}
       {props.allowResearch&&<DropdownMenuCheckboxItem checked={research} disabled={locked} onCheckedChange={value=>props.onResearch(value===true)}>Pesquisar manuais na web</DropdownMenuCheckboxItem>}
      </DropdownMenuContent>
     </DropdownMenu>
     <textarea ref={inputRef} aria-label="Mensagem para o Uni" value={draft} rows={1} maxLength={4000} onChange={e=>props.onDraft(e.target.value)}
      onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();props.onSend();}}} placeholder={props.placeholder}
      className="min-h-9 min-w-0 flex-1 resize-none !border-0 !bg-transparent px-1 py-2 text-base leading-5 !shadow-none outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-[13px] placeholder:text-muted-foreground focus-visible:!ring-0 sm:px-2 sm:text-sm sm:placeholder:text-sm"/>
     <AdminIconButton variant="ghost" ariaLabel="Falar" title="Ditar: a fala vira texto para você revisar" disabled={locked||!ready} onClick={()=>voice.start()}><Mic size={18}/></AdminIconButton>
     {props.onLiveVoice&&<AdminIconButton variant="ghost" ariaLabel="Conversar por voz" title="Conversar por voz em tempo real" disabled={locked||!ready||research} onClick={props.onLiveVoice}><AudioLines size={18}/></AdminIconButton>}
     {busy?<AdminButton variant="secondary" size="sm" className="!size-9 !p-0" aria-label="Interromper resposta" title="Interromper resposta" onClick={props.onStopAnswer}><Square size={15}/></AdminButton>
      :<AdminButton type="submit" size="sm" className="!size-9 !p-0" aria-label="Enviar" title="Enviar" disabled={locked||!ready||!draft.trim()||(research&&!props.confirmed)}><Send size={16}/></AdminButton>}
    </div>}
   <p className="text-[11px] leading-tight text-muted-foreground [@media(max-height:560px)]:hidden">{recording?"O áudio é enviado ao provedor de IA para virar texto e consome créditos. Você revisa antes de enviar.":<><span className="hidden sm:inline">Enter envia · Shift+Enter quebra a linha. </span>Não envie dados pessoais e confirme hipóteses antes de reparar.</>}</p>
  </div>
 </form>;
}
