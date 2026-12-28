import { useEffect, useRef, useState } from "react";
import { Bot, Camera, ChevronDown, ChevronUp, History, ImagePlus, Images, Loader2, Mic, Plus, RefreshCw, Search, Send, Settings2, Sparkles, Square, X } from "lucide-react";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { ConfirmDialog } from "@/shared/ui/admin/AdminFeedback";
import { invokeUni, prepareUniImage, streamUni } from "../infrastructure/uni-client";
import { useUniVoice } from "../application/useUniVoice";
import { decisionPatch, failurePatch, supersedeExpenses } from "../domain/uni-actions-state.mjs";
import { UniMascot } from "./UniMascot";
import { UniGuidedDiagnosis } from "./UniGuidedDiagnosis";
import { UniMessage, type UniAction, type UniChatMessage } from "./UniMessage";
import { UniHistory, type UniThread } from "./UniHistory";
import { UniPhotoPicker } from "./UniPhotoPicker";
import { UniPreferences, type UniPrefs } from "./UniPreferences";

const MAX_IMAGES=3;
const turnMessages=(turns:any[]):UniChatMessage[]=>turns.flatMap(t=>[{role:"user" as const,text:t.question},{role:"assistant" as const,text:t.answer,model:t.model,sources:t.sources,consulted:t.consulted}]);
type Status={allow_advanced:boolean;allow_web_search:boolean;can_manage_knowledge:boolean};
export type UniScreen={tab:string;resource_id?:string|null};
export function UniChatPanel({organizationId,orderId,technicianContext=false,guided=false,screen}:{organizationId:string;orderId?:string;technicianContext?:boolean;guided?:boolean;screen?:UniScreen}){
 const [messages,setMessages]=useState<UniChatMessage[]>([]);
 const [threads,setThreads]=useState<UniThread[]>([]);
 const [threadId,setThreadId]=useState<string|null>(null);
 const [olderBefore,setOlderBefore]=useState<string|null>(null);
 const [loadingOlder,setLoadingOlder]=useState(false);
 const [conversationVersion,setConversationVersion]=useState(0);
 const [showHistory,setShowHistory]=useState(false);
 const [status,setStatus]=useState<Status|null>(null);
 const [statusLoading,setStatusLoading]=useState(true);
 const [preferences,setPreferences]=useState<UniPrefs|null>(null);
 const [showPreferences,setShowPreferences]=useState(false);
 const [showPhotos,setShowPhotos]=useState(false);
 const [compactMascot,setCompactMascot]=useState(false);
 const [copied,setCopied]=useState<number|null>(null);
 const [draft,setDraft]=useState("");
 const [photos,setPhotos]=useState<string[]>([]);
 const [consentFor,setConsentFor]=useState<(()=>void)|null>(null);
 const [deleting,setDeleting]=useState<UniThread|null>(null);
 const [advanced,setAdvanced]=useState(false);
 const [research,setResearch]=useState(false);
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [activity,setActivity]=useState("");
 const [error,setError]=useState("");
 const [reading,setReading]=useState(false);
 const [loadingHistory,setLoadingHistory]=useState(false);
 const [deciding,setDeciding]=useState(false);
 const lock=useRef(false),generation=useRef(0),abort=useRef<AbortController|null>(null),consent=useRef(false);
 const messageScroll=useRef<HTMLDivElement>(null),prependHeight=useRef<number|null>(null),gallery=useRef<HTMLInputElement>(null),camera=useRef<HTMLInputElement>(null);
 const voice=useUniVoice({organizationId,onTranscript:text=>setDraft(old=>(old+" "+text).trim().slice(0,4000)),onError:setError});
 const base={organization_id:organizationId,order_id:orderId,technician_context:technicianContext,guided:guided&&Boolean(orderId)};
 const listening=voice.listening,speaking=voice.speaking;

 useEffect(()=>{
  const id=++generation.current;
  abort.current?.abort();voice.reset();
  setConversationVersion(v=>v+1);setMessages([]);setThreads([]);setThreadId(null);setOlderBefore(null);setLoadingOlder(false);prependHeight.current=null;setShowHistory(false);setShowPhotos(false);setShowPreferences(false);setDraft("");setPhotos([]);setConsentFor(null);setDeleting(null);setError("");setBusy(false);setActivity("");setReading(false);setStatus(null);setPreferences(null);consent.current=false;setStatusLoading(true);setCompactMascot(false);setCopied(null);setAdvanced(false);setResearch(false);setConfirmed(false);setDeciding(false);lock.current=false;
  invokeUni({action:"uni_status",organization_id:organizationId}).then(data=>{if(id===generation.current)setStatus(data);}).catch(e=>{if(id===generation.current)setError(e.message);}).finally(()=>{if(id===generation.current)setStatusLoading(false);});
  invokeUni({action:"uni_preferences_get",organization_id:organizationId}).then(data=>{if(id===generation.current){setPreferences(data);consent.current=data.image_consent===true;}}).catch(()=>{/* O chat funciona sem preferências. */});
  return ()=>{generation.current++;abort.current?.abort();};
 },[organizationId,orderId,technicianContext,guided]);
 useEffect(()=>{const el=messageScroll.current;if(!el)return;if(prependHeight.current!==null){el.scrollTop+=Math.max(0,el.scrollHeight-prependHeight.current);prependHeight.current=null;return;}el.scrollTop=el.scrollHeight;},[messages,busy]);

 const disabled=busy||reading||loadingHistory||loadingOlder||listening||voice.transcribing||deciding;
 const fail=(e:unknown,fallback:string)=>setError(e instanceof Error?e.message:fallback);
 const retryStatus=async()=>{
  if(lock.current||statusLoading)return;const id=generation.current;setStatusLoading(true);setError("");
  try{const data=await invokeUni({action:"uni_status",organization_id:organizationId});if(id===generation.current)setStatus(data);}
  catch(e){if(id===generation.current)fail(e,"Uni indisponível.");}
  finally{if(id===generation.current)setStatusLoading(false);}
 };
 const loadThreads=async(query="")=>{
  const id=generation.current;setLoadingHistory(true);
  try{const data=await invokeUni({action:"uni_threads",...base,query});if(id===generation.current)setThreads(data.threads||[]);}
  catch(e){if(id===generation.current)fail(e,"Falha ao carregar histórico.");}
  finally{if(id===generation.current)setLoadingHistory(false);}
 };
 const resetConversation=()=>{voice.stopSpeech();setCompactMascot(false);setCopied(null);setConversationVersion(v=>v+1);setThreadId(null);setOlderBefore(null);setMessages([]);};
 const openThread=async(thread:UniThread)=>{
  if(lock.current||disabled)return;
  voice.stopSpeech();const id=++generation.current;lock.current=true;setLoadingHistory(true);setError("");
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:thread.id});
   if(id!==generation.current)return;
   const loaded=turnMessages(data.turns||[]);
   // Ações ainda pendentes voltam junto da última resposta.
   if(data.actions?.length&&loaded.length)loaded[loaded.length-1]={...loaded[loaded.length-1],actions:data.actions};
   setCompactMascot(true);setCopied(null);setConversationVersion(v=>v+1);setThreadId(thread.id);setOlderBefore(data.next_before||null);setMessages(loaded);setDraft("");setPhotos([]);setShowHistory(false);
  }catch(e){if(id===generation.current)fail(e,"Falha ao abrir conversa.");}
  finally{if(id===generation.current){setLoadingHistory(false);lock.current=false;}}
 };
 const loadOlder=async()=>{
  if(!threadId||!olderBefore||lock.current||disabled)return;
  lock.current=true;const id=generation.current;setLoadingOlder(true);setError("");
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:threadId,before:olderBefore});
   if(id!==generation.current)return;
   const older=turnMessages(data.turns||[]);setOlderBefore(data.next_before||null);
   if(older.length){prependHeight.current=messageScroll.current?.scrollHeight??null;setCopied(null);setMessages(old=>[...older,...old]);}
  }catch(e){if(id===generation.current)fail(e,"Falha ao carregar mensagens anteriores.");}
  finally{if(id===generation.current){lock.current=false;setLoadingOlder(false);}}
 };
 const newThread=()=>{
  if(lock.current||disabled)return;
  generation.current++;resetConversation();setDraft("");setPhotos([]);setError("");setShowHistory(false);setLoadingHistory(false);
 };
 const renameThread=async(thread:UniThread,title:string)=>{
  try{const data=await invokeUni({action:"uni_rename",...base,thread_id:thread.id,title});setThreads(old=>old.map(t=>t.id===thread.id?{...t,title:data.title}:t));return true;}
  catch(e){fail(e,"Falha ao renomear.");return false;}
 };
 const deleteThread=async(thread:UniThread)=>{
  const id=generation.current;
  try{
   await invokeUni({action:"uni_delete",...base,thread_id:thread.id});
   if(id!==generation.current)return;
   setThreads(old=>old.filter(t=>t.id!==thread.id));
   if(threadId===thread.id)resetConversation();
  }catch(e){if(id===generation.current)fail(e,"Falha ao excluir.");}
  finally{setDeleting(null);}
 };
 // A primeira imagem pede o consentimento explícito de envio ao provedor externo.
 const withConsent=(action:()=>void)=>{if(consent.current)action();else setConsentFor(()=>action);};
 const acceptConsent=()=>{
  consent.current=true;const action=consentFor;setConsentFor(null);
  void invokeUni({action:"uni_preferences_save",organization_id:organizationId,image_consent:true}).catch(()=>{/* Vale para esta sessão. */});
  action?.();
 };
 const attach=async(files:Blob[])=>{
  if(!files.length||lock.current||disabled||research)return;
  const id=generation.current;lock.current=true;setReading(true);setError("");
  try{
   const room=MAX_IMAGES-photos.length;
   if(files.length>room)setError(`Envie no máximo ${MAX_IMAGES} imagens por pergunta.`);
   const prepared:string[]=[];
   for(const file of files.slice(0,room))prepared.push(await prepareUniImage(file));
   if(id===generation.current)setPhotos(old=>[...old,...prepared].slice(0,MAX_IMAGES));
  }catch(e){if(id===generation.current)fail(e,"Não foi possível abrir a imagem.");}
  finally{if(id===generation.current){setReading(false);lock.current=false;}}
 };
 const attachOrderPhoto=async(url:string)=>{
  setShowPhotos(false);
  try{const response=await fetch(url);if(!response.ok)throw Error("Não foi possível baixar a foto.");await attach([await response.blob()]);}
  catch(e){fail(e,"Não foi possível usar a foto.");}
 };
 const send=async(question=draft):Promise<boolean>=>{
  if(lock.current||disabled||!status||!question.trim())return false;
  if(research&&!confirmed){setError("Confirme que a pesquisa contém apenas informações públicas.");return false;}
  voice.stopSpeech();lock.current=true;const id=++generation.current;
  const controller=new AbortController();abort.current=controller;
  const text=question.trim().slice(0,4000),images=photos;
  setBusy(true);setError("");setDraft("");setCopied(null);setActivity("");
  setMessages(old=>[...old,{role:"user",text,images:images.length||undefined},{role:"assistant",text:"",pending:true}]);
  const update=(change:(message:UniChatMessage)=>UniChatMessage)=>setMessages(old=>old.map((m,i)=>i===old.length-1&&m.pending?change(m):m));
  try{
   const data=await streamUni({action:"uni_chat",...base,message:text,persist:true,thread_id:threadId,request_id:crypto.randomUUID(),images,image_consent:consent.current,advanced,research,public_search_confirmed:confirmed,screen},{
    signal:controller.signal,
    onDelta:delta=>{if(id===generation.current){setCompactMascot(true);update(m=>({...m,text:m.text+delta}));}},
    onStatus:value=>{if(id===generation.current)setActivity(value);},
   });
   if(id!==generation.current)return false;
   setCompactMascot(true);setThreadId(data.thread_id||threadId);
   setMessages(old=>supersedeExpenses(old,data.actions));
   update(()=>({role:"assistant",text:data.text,model:data.model,sources:data.sources,consulted:data.consulted,actions:data.actions}));
   setPhotos([]);setConfirmed(false);
   if(data.history_saved===false)setError("Resposta recebida, mas o histórico não foi salvo.");
   else if(data.truncated)setError("A resposta atingiu o limite de tamanho. Peça para continuar.");
   if(preferences?.auto_speak)voice.speak(data.text);
   
   return true;
  }catch(e){
   if(id===generation.current){
    setMessages(old=>old.slice(0,-2));setDraft(text);
    if(controller.signal.aborted)setError("Resposta interrompida. O consumo já iniciado no provedor é contabilizado.");
    else fail(e,"Falha na consulta.");
   }
   return false;
  }finally{if(id===generation.current){setBusy(false);setActivity("");abort.current=null;lock.current=false;}}
 };
 const decide=async(action:UniAction,confirm:boolean,allowDuplicate=false)=>{
  if(deciding)return;setDeciding(true);setError("");
  const settle=(next:Partial<UniAction>)=>setMessages(old=>old.map(m=>m.actions?.some(a=>a.id===action.id)?{...m,actions:m.actions.map(a=>a.id===action.id?{...a,...next}:a)}:m));
  try{const data=await invokeUni({action:confirm?"uni_action_confirm":"uni_action_cancel",...base,action_id:action.id,fingerprint:action.fingerprint,allow_duplicate:allowDuplicate});settle(decisionPatch(data));}
  // Só mostra "gravado" com a confirmação do servidor.
  catch(e){settle(failurePatch(action,e instanceof Error?e.message:"Não foi possível concluir a ação."));}
  finally{setDeciding(false);}
 };
 const copyAnswer=async(text:string,index:number)=>{try{await navigator.clipboard.writeText(text);setCopied(index);}catch{setError("Não foi possível copiar a resposta.");}};

 const streaming=busy&&Boolean(messages[messages.length-1]?.text);
 const statusText=listening?"Ouvindo…":voice.transcribing?"Transcrevendo…":speaking?"Falando…":busy?(activity?activity+"…":photos.length?"Analisando imagem e contexto…":research?"Pesquisando documentação…":streaming?"Respondendo…":"Analisando sua dúvida…"):status?"Disponível":statusLoading?"Verificando disponibilidade…":"Uni indisponível";
 const suggestions=orderId?["Analise esta OS e sugira os próximos testes seguros","Quais são as hipóteses de defeito?","Já consertamos este modelo antes?"]:["Preciso de ajuda para diagnosticar um equipamento","Temos essa peça no estoque?","Como identificar um componente pela foto?"];

 return <section className="flex min-h-[480px] flex-col rounded-xl border border-border bg-card">
  <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
   <div className="flex items-center gap-2"><Bot size={20} className="text-primary"/><div><h2 className="font-bold">{guided?"Uni — Diagnóstico guiado":"Uni — Assistente técnico"}</h2><p className="text-xs text-muted-foreground">{orderId?"Contexto da OS selecionada":"Equipamentos, reparos e consultas no CRM"}</p></div></div>
   <div className="flex flex-wrap gap-2">
    <AdminButton variant="secondary" size="sm" disabled={disabled||!status} onClick={()=>{setShowHistory(!showHistory);if(!showHistory)void loadThreads();}}><History size={14}/> Conversas</AdminButton>
    <AdminButton variant="secondary" size="sm" disabled={disabled||!status} onClick={newThread}><Plus size={14}/> Nova conversa</AdminButton>
    <AdminButton variant="secondary" size="sm" aria-label="Preferências do Uni" title="Preferências" disabled={disabled||!preferences} onClick={()=>setShowPreferences(true)}><Settings2 size={14}/></AdminButton>
   </div>
  </header>
  {showHistory&&<UniHistory threads={threads} loading={loadingHistory} disabled={disabled} onSearch={loadThreads} onOpen={thread=>void openThread(thread)} onRename={renameThread} onDelete={setDeleting}/>}
  <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-5">
   <div className={`mx-auto flex w-full max-w-2xl items-center gap-2 ${compactMascot?"flex-row flex-wrap justify-center":"flex-col"}`}>
    <UniMascot busy={busy&&!streaming} acting={Boolean(activity)} speaking={speaking} listening={listening} photo={Boolean(photos.length)} research={research} error={Boolean(error)} unavailable={!status&&!statusLoading} compact={compactMascot} wordPulse={voice.wordPulse}/>
    <AdminButton variant="ghost" size="sm" aria-label={compactMascot?"Expandir mascote":"Recolher mascote"} onClick={()=>setCompactMascot(v=>!v)}>{compactMascot?<ChevronDown size={14}/>:<ChevronUp size={14}/>} {compactMascot?"Expandir mascote":"Recolher mascote"}</AdminButton>
    <p role="status" className="text-xs text-muted-foreground">{statusText}</p>
    {!status&&!statusLoading&&<AdminButton variant="secondary" size="sm" onClick={()=>retryStatus()}><RefreshCw size={14}/> Tentar novamente</AdminButton>}
   </div>
   {!guided&&!messages.length&&<div className="mx-auto flex w-full max-w-xl flex-wrap justify-center gap-2">{suggestions.map(s=><AdminButton variant="secondary" size="sm" className="max-w-full !whitespace-normal" key={s} disabled={disabled||!status||research} onClick={()=>{void send(s);}}>{s}</AdminButton>)}</div>}
   <div ref={messageScroll} className="mx-auto flex max-h-[48vh] w-full max-w-3xl flex-col gap-3 overflow-y-auto overscroll-contain" aria-live="polite">
    {olderBefore&&<AdminButton variant="secondary" size="sm" className="mx-auto" disabled={disabled} onClick={()=>loadOlder()}>{loadingOlder?"Carregando…":"Carregar mensagens anteriores"}</AdminButton>}
    {messages.map((m,i)=>m.pending&&!m.text?<span key={i} className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={15} className="animate-spin"/> Preparando resposta…</span>
     :<UniMessage key={i} message={m} organizationId={organizationId} copied={copied===i} speaking={speaking} busy={deciding} onCopy={()=>void copyAnswer(m.text,i)} onSpeak={()=>voice.speak(m.text)} onStop={voice.stopSpeech} onDecide={decide}/>)}
   </div>
  </div>
  {guided&&orderId&&<div className="px-3 pb-3"><UniGuidedDiagnosis key={conversationVersion} disabled={disabled||!status} hasMessages={messages.some(m=>m.role==="assistant")} onSend={send}/></div>}
  <form className="sticky bottom-0 z-10 rounded-b-xl border-t border-border bg-card p-3" onSubmit={e=>{e.preventDefault();void send();}}>
   <div className="mx-auto max-w-3xl space-y-2">
    {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    {!!photos.length&&<div className="flex flex-wrap items-center gap-3">{photos.map((photo,i)=><div key={i} className="flex items-center gap-1"><img src={photo} alt={`Imagem ${i+1} selecionada`} className="h-14 w-14 rounded-md object-cover"/><AdminButton variant="ghost" size="sm" aria-label={`Remover imagem ${i+1}`} disabled={disabled} onClick={()=>setPhotos(old=>old.filter((_,j)=>j!==i))}><X size={16}/></AdminButton></div>)}</div>}
    <div className="flex items-end gap-2">
     <textarea aria-label="Mensagem para o Uni" value={draft} onChange={e=>{setDraft(e.target.value);setConfirmed(false);}} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}} maxLength={4000} rows={2} disabled={busy||loadingHistory} placeholder={research?"Pesquise marca, modelo ou código público do componente...":orderId?"Descreva o defeito, modelo ou resultado de um teste...":"Descreva um defeito ou peça algo, como registrar uma despesa..."} className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background p-3 text-sm"/>
     {busy?<AdminButton variant="secondary" aria-label="Parar resposta" title="Parar resposta" onClick={()=>abort.current?.abort()}><Square size={18}/></AdminButton>
      :<AdminButton type="submit" aria-label="Enviar" disabled={disabled||!status||!draft.trim()||(research&&!confirmed)}><Send size={18}/></AdminButton>}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="flex flex-wrap gap-2">
      <input ref={camera} hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value="";void attach(files);}}/>
      <input ref={gallery} hidden multiple type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>{const files=Array.from(e.target.files||[]);e.target.value="";void attach(files);}}/>
      <AdminButton variant="secondary" size="sm" disabled={disabled||research||photos.length>=MAX_IMAGES} onClick={()=>withConsent(()=>camera.current?.click())}><Camera size={14}/> Câmera</AdminButton>
      <AdminButton variant="secondary" size="sm" disabled={disabled||research||photos.length>=MAX_IMAGES} onClick={()=>withConsent(()=>gallery.current?.click())}><ImagePlus size={14}/> Galeria</AdminButton>
      {orderId&&!technicianContext&&<AdminButton variant="secondary" size="sm" disabled={disabled||photos.length>=MAX_IMAGES} onClick={()=>withConsent(()=>setShowPhotos(true))}><Images size={14}/> Fotos da OS</AdminButton>}
      <AdminButton variant="secondary" size="sm" disabled={busy||reading||loadingHistory||voice.transcribing||!status} onClick={()=>{void voice.toggle();}}>{listening?<Square size={14}/>:<Mic size={14}/>} {listening?"Parar":voice.transcribing?"Transcrevendo…":"Falar"}</AdminButton>
     </div>
     <div className="flex flex-wrap gap-3">
      {status?.allow_advanced&&<label className="flex items-center gap-1.5 text-xs"><Sparkles size={14}/><input type="checkbox" checked={advanced} disabled={disabled} onChange={e=>setAdvanced(e.target.checked)}/> Avançado</label>}
      {!orderId&&status?.allow_web_search&&<label className="flex items-center gap-1.5 text-xs"><Search size={14}/><input type="checkbox" checked={research} disabled={disabled} onChange={e=>{setResearch(e.target.checked);setConfirmed(false);setPhotos([]);}}/> Pesquisar manuais</label>}
     </div>
    </div>
    {research&&<label className="flex items-start gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} disabled={disabled}/> Confirmo que a consulta contém somente informações públicas de equipamentos, sem dados de clientes. A pesquisa externa gera consumo adicional.</label>}
    <p className="text-[11px] text-muted-foreground">Não envie dados pessoais. Confirme hipóteses antes de reparar. Sem ditado local no navegador, o áudio é enviado ao provedor de IA e consome créditos.</p>
   </div>
  </form>
  {showPhotos&&orderId&&<UniPhotoPicker organizationId={organizationId} orderId={orderId} onClose={()=>setShowPhotos(false)} onPick={photo=>void attachOrderPhoto(photo.url)}/>}
  {showPreferences&&preferences&&<UniPreferences organizationId={organizationId} value={preferences} onClose={()=>setShowPreferences(false)} onSaved={setPreferences} onPurged={()=>{setThreads([]);resetConversation();}}/>}
  {consentFor&&<ConfirmDialog message="As imagens são enviadas ao provedor de IA para análise. Confirme que não mostram documentos, rostos ou outros dados pessoais de clientes." onConfirm={acceptConsent} onCancel={()=>setConsentFor(null)}/>}
  {deleting&&<ConfirmDialog message={`Excluir permanentemente a conversa “${deleting.title}”?`} onConfirm={()=>deleteThread(deleting)} onCancel={()=>setDeleting(null)}/>}
 </section>;
}
