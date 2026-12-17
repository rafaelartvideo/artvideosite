import { useEffect, useRef, useState } from "react";
import { Bot, Camera, ImagePlus, Send, Plus, Sparkles, X, History, Trash2, Mic, Volume2, Square, Search, Loader2, ChevronUp, ChevronDown, Copy, RefreshCw } from "lucide-react";
import { invokeUni, prepareUniImage } from "../infrastructure/uni-client";
import { UniMascot } from "./UniMascot";
import { UniGuidedDiagnosis } from "./UniGuidedDiagnosis";
type Source={title:string;url:string|null;scope:string;kind?:string;brand?:string;model?:string};
const sourceKinds:Record<string,string>={manual:"Manual",bulletin:"Boletim técnico",validated_repair:"Reparo validado",procedure:"Procedimento"};
type Message={role:"user"|"assistant";text:string;model?:string;sources?:Source[]};
type Thread={id:string;title:string;updated_at:string};
const turnMessages=(turns:any[]):Message[]=>turns.flatMap(t=>[{role:"user" as const,text:t.question},{role:"assistant" as const,text:t.answer,model:t.model,sources:t.sources}]);
type Status={allow_advanced:boolean;allow_web_search:boolean;can_manage_knowledge:boolean};
export function UniChatPanel({organizationId,orderId,technicianContext=false,guided=false}:{organizationId:string;orderId?:string;technicianContext?:boolean;guided?:boolean}){
 const [messages,setMessages]=useState<Message[]>([]);
 const [threads,setThreads]=useState<Thread[]>([]);
 const [threadId,setThreadId]=useState<string|null>(null);
 const [olderBefore,setOlderBefore]=useState<string|null>(null);
 const [loadingOlder,setLoadingOlder]=useState(false);
 const messageScroll=useRef<HTMLDivElement>(null),prependHeight=useRef<number|null>(null);
 const [conversationVersion,setConversationVersion]=useState(0);
 const [showHistory,setShowHistory]=useState(false);
 const [status,setStatus]=useState<Status|null>(null);
 const [statusLoading,setStatusLoading]=useState(true);
 const [compactMascot,setCompactMascot]=useState(false);
 const [copied,setCopied]=useState<number|null>(null);
 const [draft,setDraft]=useState("");
 const [photo,setPhoto]=useState<string|null>(null);
 const [advanced,setAdvanced]=useState(false);
 const [research,setResearch]=useState(false);
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [reading,setReading]=useState(false);
 const [loadingHistory,setLoadingHistory]=useState(false);
 const [listening,setListening]=useState(false);
 const [speaking,setSpeaking]=useState(false);
 const lock=useRef(false),generation=useRef(0),gallery=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null),end=useRef<HTMLDivElement>(null),recognition=useRef<any>(null);
 const voiceEpoch=useRef(0);
 const stopSpeech=()=>{voiceEpoch.current++;if(typeof speechSynthesis!=="undefined")speechSynthesis.cancel();setSpeaking(false);};
 const base={organization_id:organizationId,order_id:orderId,technician_context:technicianContext,guided:guided&&Boolean(orderId)};
 useEffect(()=>{
  const id=++generation.current;setConversationVersion(v=>v+1);setMessages([]);setThreads([]);setThreadId(null);setOlderBefore(null);setLoadingOlder(false);prependHeight.current=null;setShowHistory(false);setDraft("");setPhoto(null);setError("");setBusy(false);setReading(false);setStatus(null);setStatusLoading(true);setCompactMascot(false);setCopied(null);setAdvanced(false);setResearch(false);setConfirmed(false);setSpeaking(false);setListening(false);lock.current=false;
  invokeUni({action:"uni_status",organization_id:organizationId}).then(data=>{if(id===generation.current)setStatus(data);}).catch(e=>{if(id===generation.current)setError(e.message);}).finally(()=>{if(id===generation.current)setStatusLoading(false);});
  return ()=>{generation.current++;voiceEpoch.current++;recognition.current?.abort();recognition.current=null;if(typeof speechSynthesis!=="undefined")speechSynthesis.cancel();};
 },[organizationId,orderId,technicianContext,guided]);
 useEffect(()=>{const el=messageScroll.current;if(prependHeight.current!==null&&el){el.scrollTop+=Math.max(0,el.scrollHeight-prependHeight.current);prependHeight.current=null;return;}if(el)el.scrollTop=el.scrollHeight;},[messages,busy]);
 const retryStatus=async()=>{
  if(lock.current||statusLoading)return;const id=generation.current;setStatusLoading(true);setError("");
  try{const data=await invokeUni({action:"uni_status",organization_id:organizationId});if(id===generation.current)setStatus(data);}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Uni indisponível.");}
  finally{if(id===generation.current)setStatusLoading(false);}
 };
 const reloadThreads=async()=>{
  const id=generation.current;setLoadingHistory(true);
  try{const data=await invokeUni({action:"uni_threads",...base});if(id===generation.current)setThreads(data.threads||[]);}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao carregar histórico.");}
  finally{if(id===generation.current)setLoadingHistory(false);}
 };
 const openThread=async(thread:Thread)=>{
  if(lock.current||busy||reading||listening)return;
  stopSpeech();const id=++generation.current;lock.current=true;setLoadingHistory(true);setError("");
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:thread.id});
   if(id!==generation.current)return;
   setCompactMascot(true);setCopied(null);setConversationVersion(v=>v+1);setThreadId(thread.id);setOlderBefore(data.next_before||null);setMessages(turnMessages(data.turns||[]));setDraft("");setPhoto(null);setShowHistory(false);
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao abrir conversa.");}
  finally{if(id===generation.current){setLoadingHistory(false);lock.current=false;}}
 };
 const loadOlder=async()=>{
  if(!threadId||!olderBefore||lock.current||loadingOlder||busy||reading||listening)return;
  lock.current=true;const id=generation.current;setLoadingOlder(true);setError("");
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:threadId,before:olderBefore});
   if(id!==generation.current)return;
   const older=turnMessages(data.turns||[]);setOlderBefore(data.next_before||null);
   if(older.length){prependHeight.current=messageScroll.current?.scrollHeight??null;setCopied(null);setMessages(old=>[...older,...old]);}
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao carregar mensagens anteriores.");}
  finally{if(id===generation.current){lock.current=false;setLoadingOlder(false);}}
 };
 const newThread=()=>{
  if(lock.current||busy||reading||listening)return;
  stopSpeech();generation.current++;setCompactMascot(false);setCopied(null);setConversationVersion(v=>v+1);setThreadId(null);setOlderBefore(null);setMessages([]);setDraft("");setPhoto(null);setError("");setShowHistory(false);setLoadingHistory(false);
 };
 const deleteThread=async(thread:Thread)=>{
  if(lock.current||busy||reading||listening||!window.confirm("Excluir permanentemente esta conversa?"))return;
  lock.current=true;const id=generation.current;setLoadingHistory(true);
  try{
   await invokeUni({action:"uni_delete",...base,thread_id:thread.id});
   if(id!==generation.current)return;
   setThreads(old=>old.filter(t=>t.id!==thread.id));
   if(threadId===thread.id){stopSpeech();setCompactMascot(false);setCopied(null);setConversationVersion(v=>v+1);setThreadId(null);setOlderBefore(null);setMessages([]);}
  }catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Falha ao excluir.");}
  finally{if(id===generation.current){lock.current=false;setLoadingHistory(false);}}
 };
 const attach=async(file?:File)=>{
  if(!file||lock.current||busy||reading||research||listening)return;
  const id=generation.current;lock.current=true;setReading(true);setError("");
  try{const data=await prepareUniImage(file);if(id===generation.current)setPhoto(data);}
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:"Não foi possível abrir a imagem.");}
  finally{if(id===generation.current){setReading(false);lock.current=false;}}
 };
 const speak=(text:string)=>{
  if(typeof speechSynthesis==="undefined")return;
  stopSpeech();
  const voice=speechSynthesis.getVoices().find(v=>v.localService&&v.lang.toLowerCase()==="pt-br");
  if(!voice){setError("Não há voz local em português disponível neste dispositivo.");return;}
  const id=++voiceEpoch.current;const utterance=new SpeechSynthesisUtterance(text);utterance.voice=voice;utterance.lang="pt-BR";
  utterance.onend=utterance.onerror=()=>{if(id===voiceEpoch.current)setSpeaking(false);};
  setSpeaking(true);speechSynthesis.speak(utterance);
 };
 const dictate=async()=>{
  if(listening){recognition.current?.stop();return;}
  if(lock.current||busy||reading)return;
  stopSpeech();
  const API=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;
  if(!API){setError("Ditado indisponível neste navegador.");return;}
  const id=generation.current;
  try{
   const instance=new API();
   if(!("processLocally" in instance)){setError("Este navegador não suporta ditado local. Nenhum áudio foi enviado.");return;}
   instance.processLocally=true;instance.lang="pt-BR";instance.interimResults=false;instance.continuous=false;
   instance.onresult=(e:any)=>{if(id!==generation.current)return;const transcript=Array.from(e.results as any[]).map((r:any)=>r[0]?.transcript||"").join(" ");setDraft(old=>(old+" "+transcript).trim().slice(0,4000));};
   instance.onerror=()=>{if(id===generation.current){setListening(false);setError("Ditado local indisponível. Confira o idioma e a permissão do microfone.");}};
   instance.onend=()=>{if(id===generation.current)setListening(false);recognition.current=null;};
   recognition.current=instance;setListening(true);instance.start();
  }catch{setListening(false);setError("Não foi possível iniciar o microfone.");}
 };
 const send=async(question=draft):Promise<boolean>=>{
  if(lock.current||busy||reading||listening||!status||!question.trim())return false;
  if(research&&!confirmed){setError("Confirme que a pesquisa contém apenas informações públicas.");return false;}
  stopSpeech();lock.current=true;const id=++generation.current;
  const text=question.trim().slice(0,4000);
  setBusy(true);setError("");setDraft("");setCopied(null);setMessages(old=>[...old,{role:"user",text}]);
  try{
   const data=await invokeUni({action:"uni_chat",...base,message:text,persist:true,thread_id:threadId,request_id:crypto.randomUUID(),image:photo,advanced,research,public_search_confirmed:confirmed});
   if(id!==generation.current)return false;
   setCompactMascot(true);setThreadId(data.thread_id||threadId);setMessages(old=>[...old,{role:"assistant",text:data.text,model:data.model,sources:data.sources}]);setPhoto(null);setConfirmed(false);
   if(data.history_saved===false)setError("Resposta recebida, mas o histórico não foi salvo.");
   window.dispatchEvent(new CustomEvent("union-ai-consumption",{detail:{organizationId}}));
   return true;
  }catch(e){if(id===generation.current){setMessages(old=>old.slice(0,-1));setDraft(text);setError(e instanceof Error?e.message:"Falha na consulta.");}return false;}
  finally{if(id===generation.current){setBusy(false);lock.current=false;}}
 };
 const copyAnswer=async(text:string,index:number)=>{const id=generation.current;try{await navigator.clipboard.writeText(text);if(id===generation.current)setCopied(index);}catch{if(id===generation.current)setError("Não foi possível copiar a resposta.");}};
 const disabled=busy||reading||loadingHistory||loadingOlder||listening;
 return <section className="flex min-h-[480px] flex-col rounded-xl border border-border bg-card">
  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
   <div className="flex items-center gap-2"><Bot size={20} className="text-primary"/><div><h2 className="font-bold">{guided?"Uni — Diagnóstico guiado":"Uni — Assistente técnico"}</h2><p className="text-xs text-muted-foreground">{orderId?"Contexto da OS selecionada":"Dúvidas sobre equipamentos, marcas e modelos"}</p></div></div>
   <div className="flex gap-2">
    <button type="button" disabled={disabled||!status} onClick={()=>{setShowHistory(!showHistory);if(!showHistory)void reloadThreads();}} className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs"><History size={14}/> Conversas</button>
    <button type="button" disabled={disabled||!status} onClick={newThread} className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs"><Plus size={14}/> Nova conversa</button>
   </div>
  </header>
  {showHistory&&<div className="max-h-56 overflow-y-auto border-b border-border px-4 py-3">
   {loadingHistory?<p className="text-xs text-muted-foreground">Carregando conversas…</p>:!threads.length?<p className="text-xs text-muted-foreground">Nenhuma conversa salva.</p>:threads.map(t=><div key={t.id} className="flex items-center justify-between gap-2 border-b border-border py-2 last:border-0"><button type="button" disabled={disabled} onClick={()=>void openThread(t)} className="min-w-0 flex-1 truncate text-left text-sm">{t.title}</button><button type="button" disabled={disabled} aria-label="Excluir conversa" onClick={()=>void deleteThread(t)}><Trash2 size={15} className="text-destructive"/></button></div>)}
  </div>}
  <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-5">
   <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-2">
    <UniMascot busy={busy} speaking={speaking} listening={listening} photo={Boolean(photo)} research={research} error={Boolean(error)} unavailable={!status&&!statusLoading} compact={compactMascot}/>
    <button type="button" aria-label={compactMascot?"Expandir mascote":"Recolher mascote"} onClick={()=>setCompactMascot(v=>!v)} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">{compactMascot?<ChevronDown size={14}/>:<ChevronUp size={14}/>} {compactMascot?"Expandir mascote":"Recolher mascote"}</button>
    <p role="status" className="text-xs text-muted-foreground">{listening?"Ouvindo…":speaking?"Falando…":busy?(photo?"Analisando imagem e contexto…":research?"Pesquisando documentação…":"Analisando sua dúvida…"):status?"Pronto para auxiliar no diagnóstico":statusLoading?"Verificando disponibilidade…":"Uni indisponível"}</p>
    {!status&&!statusLoading&&<button type="button" onClick={()=>void retryStatus()} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-2 text-xs"><RefreshCw size={14}/> Tentar novamente</button>}
   </div>
   {!guided&&!messages.length&&<div className="mx-auto flex max-w-xl flex-wrap justify-center gap-2">{(orderId?["Analise esta OS e sugira os próximos testes seguros","Quais são as hipóteses de defeito?"]:["Preciso de ajuda para diagnosticar um equipamento","Como identificar um componente pela foto?"]).map(s=><button type="button" key={s} disabled={disabled||!status||research} onClick={()=>void send(s)} className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted">{s}</button>)}</div>}
   <div ref={messageScroll} className="mx-auto flex max-h-[48vh] w-full max-w-3xl flex-col gap-3 overflow-y-auto overscroll-contain" aria-live="polite">
    {olderBefore&&<button type="button" disabled={disabled} onClick={()=>void loadOlder()} className="mx-auto rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground disabled:opacity-50">{loadingOlder?"Carregando…":"Carregar mensagens anteriores"}</button>}
    {messages.map((m,i)=><div key={i} className={m.role==="user"?"ml-auto max-w-[85%] rounded-xl bg-primary px-3 py-2 text-sm text-primary-foreground":"mr-auto max-w-[95%] rounded-xl border border-border bg-muted/20 px-3 py-2 text-sm"}><div className="whitespace-pre-wrap break-words">{m.text}</div>{!!m.sources?.length&&<div className="mt-3 space-y-1 border-t border-border pt-2 text-xs"><p className="font-semibold">Referências recuperadas</p><p className="text-muted-foreground">Consulte a fonte e confirme a compatibilidade com o equipamento.</p>{m.sources.map((s,j)=><div key={j} className="rounded-md border border-border bg-background/60 p-2">{s.url?.startsWith("https://")?<a href={s.url} target="_blank" rel="noopener noreferrer" className="underline">{s.title}</a>:s.title} <span className="text-muted-foreground">· {s.scope==="company"?"Base da empresa":s.scope==="union"?"Base Union":"Web"}{s.kind&&sourceKinds[s.kind]?" · "+sourceKinds[s.kind]:""}</span>{(s.brand||s.model)&&<p className="mt-1 text-muted-foreground">{[s.brand,s.model].filter(Boolean).join(" · ")}</p>}</div>)}</div>}{m.model&&<div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-muted-foreground"><span>Uni · {m.model}</span><div className="flex items-center gap-3"><button type="button" aria-label="Copiar resposta" onClick={()=>void copyAnswer(m.text,i)} className="inline-flex items-center gap-1"><Copy size={14}/>{copied===i?"Copiado":""}</button><button type="button" aria-label={speaking?"Parar leitura":"Ouvir resposta"} onClick={()=>speaking?stopSpeech():speak(m.text)}>{speaking?<Square size={14}/>:<Volume2 size={14}/>}</button></div></div>}</div>)}
    {busy&&<span className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={15} className="animate-spin"/> Preparando resposta…</span>}
    <div ref={end}/>
   </div>
  </div>
  {guided&&orderId&&<div className="px-3 pb-3"><UniGuidedDiagnosis key={conversationVersion} disabled={disabled||!status} hasMessages={messages.some(m=>m.role==="assistant")} onSend={send}/></div>}
  <form className="border-t border-border p-3" onSubmit={e=>{e.preventDefault();void send();}}>
   <div className="mx-auto max-w-3xl space-y-2">
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    {photo&&<div className="flex items-center gap-2"><img src={photo} alt="Imagem selecionada" className="h-14 w-14 rounded-md object-cover"/><button type="button" disabled={disabled} onClick={()=>setPhoto(null)} aria-label="Remover foto"><X size={16}/></button></div>}
    <div className="flex items-end gap-2"><textarea aria-label="Dúvida técnica" value={draft} onChange={e=>{setDraft(e.target.value);setConfirmed(false);}} maxLength={4000} rows={2} disabled={busy||loadingHistory} placeholder={research?"Pesquise marca, modelo ou código público do componente...":"Descreva o defeito, modelo ou resultado de um teste..."} className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background p-3 text-sm"/><button type="submit" disabled={disabled||!status||!draft.trim()||(research&&!confirmed)} aria-label="Enviar" className="rounded-lg bg-primary p-3 text-primary-foreground disabled:opacity-50"><Send size={18}/></button></div>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="flex flex-wrap gap-2"><input ref={camera} hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>{void attach(e.target.files?.[0]);e.target.value="";}}/><input ref={gallery} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{void attach(e.target.files?.[0]);e.target.value="";}}/>
      <button type="button" disabled={disabled||research} onClick={()=>camera.current?.click()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs"><Camera size={14}/> Câmera</button>
      <button type="button" disabled={disabled||research} onClick={()=>gallery.current?.click()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs"><ImagePlus size={14}/> Galeria</button>
      <button type="button" disabled={busy||reading||loadingHistory} onClick={()=>void dictate()} className="flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs">{listening?<Square size={14}/>:<Mic size={14}/>} {listening?"Parar":"Falar"}</button></div>
     <div className="flex flex-wrap gap-3">
      {status?.allow_advanced&&<label className="flex items-center gap-1.5 text-xs"><Sparkles size={14}/><input type="checkbox" checked={advanced} disabled={disabled} onChange={e=>setAdvanced(e.target.checked)}/> Avançado</label>}
      {!orderId&&status?.allow_web_search&&<label className="flex items-center gap-1.5 text-xs"><Search size={14}/><input type="checkbox" checked={research} disabled={disabled} onChange={e=>{setResearch(e.target.checked);setConfirmed(false);setPhoto(null);}}/> Pesquisar manuais</label>}
     </div>
    </div>
    {research&&<label className="flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={disabled}/> Confirmo que a consulta contém somente informações públicas de equipamentos, sem dados de clientes. A pesquisa externa gera consumo adicional.</label>}
    <p className="text-[11px] text-muted-foreground">Não envie dados pessoais. Confirme hipóteses antes de reparar. O histórico é privado e pode ser excluído.</p>
   </div>
  </form>
 </section>;
}
