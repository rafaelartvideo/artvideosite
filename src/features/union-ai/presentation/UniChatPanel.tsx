import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowDown, ArrowLeft, Building2, ChevronUp, Copy, ExternalLink, Loader2, PanelLeft, PanelTop, Plus, RefreshCw, Settings2, Square, X } from "lucide-react";
import { useNavigate } from "react-router";
import { uniWindow, useUniWindow } from "../application/use-uni-window";
import { uniContextKey } from "../domain/uni-window.mjs";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { ConfirmDialog, LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { DialogMinimizeButton } from "@/shared/ui/primitives/dialog";
import { invokeUni, prepareUniImage, streamUni } from "../infrastructure/uni-client";
import { useUniVoice } from "../application/useUniVoice";
import { useUniRealtime } from "../application/useUniRealtime";
import { UniVoiceMode } from "./UniVoiceMode";
import { useUniLocalPrefs } from "../application/use-uni-local-prefs";
import { decisionPatch, failurePatch, supersedeExpenses } from "../domain/uni-actions-state.mjs";
import { conversationFromHistory, greeting, isNearBottom, readPrompt, uniState, uniSuggestions, UNI_STATE_LABELS } from "../domain/uni-chat-view.mjs";
import { UniMascot } from "./UniMascot";
import { UniGuidedDiagnosis } from "./UniGuidedDiagnosis";
import { UniMessage, type UniAction, type UniChatMessage } from "./UniMessage";
import type { UniChoice, UniPrompt } from "./UniChoicePrompt";
import { UniHistory, type UniThread } from "./UniHistory";
import { createPortal } from "react-dom";
import { getUniOrderNumber } from "../infrastructure/uni-records.repository";
import { UniRecordPicker, uniRecordKey, type UniPickedRecords } from "./UniRecordPicker";
import { UnionWhatsAppMediaViewer } from "@/features/whatsapp-channels/presentation/UnionWhatsAppMediaViewer";
import { UniPreferences, type UniPrefs } from "./UniPreferences";
import { UniSettingsDialog, type UniAdminSection, type UniToolInfo } from "./UniSettingsDialog";
import { UniEmptyState, type UniSuggestion } from "./UniEmptyState";
import { UniComposer, type UniAttachment } from "./UniComposer";
import { UniMark } from "./UniBrand";
import { UniStatus, type UniState } from "./UniStatusDot";

const MAX_IMAGES=3,MAX_ATTACHMENTS=5,MAX_DOCUMENTS=2;
type LocalDocument={key:string;name:string;size:number;data:string};
const readDataUrl=(file:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error("Não foi possível abrir o documento."));reader.readAsDataURL(file);});
type Status={allow_advanced:boolean;allow_web_search:boolean;can_manage_knowledge:boolean;company?:{name:string};user?:{first_name:string};tools?:UniToolInfo[];features?:Record<string,boolean>};
export type UniScreen={tab:string;resource_id?:string|null};
/** O que acompanha a conversa entre a janela principal e a destacada; só trafega em memória. */
export type UniHandoff={threadId:string|null;draft:string;photos:string[];documents:LocalDocument[];records:UniPickedRecords|null;consent:boolean;advanced:boolean;screen?:UniScreen};
const WIDE_PANEL=720;
function useWidePanel(ref:RefObject<HTMLElement|null>,minimum=WIDE_PANEL){
 const [wide,setWide]=useState(false);
 useLayoutEffect(()=>{
  const el=ref.current;if(!el)return;
  const measure=()=>{if(el.clientWidth)setWide(el.clientWidth>=minimum);};
  measure();
  if(typeof ResizeObserver==="undefined")return;
  const observer=new ResizeObserver(measure);observer.observe(el);
  return ()=>observer.disconnect();
 },[]);
 return wide;
}

function useMediaQuery(query:string){
 const [matches,setMatches]=useState(()=>typeof window!=="undefined"&&window.matchMedia(query).matches);
 useEffect(()=>{
  const media=window.matchMedia(query),update=()=>setMatches(media.matches);
  update();media.addEventListener("change",update);
  return ()=>media.removeEventListener("change",update);
 },[query]);
 return matches;
}

type PanelProps={
 organizationId:string;orderId?:string;orderNumber?:string;technicianContext?:boolean;guided?:boolean;screen?:UniScreen;
 onBack?:()=>void;onClose?:()=>void;inDialog?:boolean;adminSections?:UniAdminSection[];
 /** Reabre o modal que hospedava o painel quando a conversa volta da janela destacada. */
 onReopen?:()=>void;maximized?:boolean;onToggleMaximize?:()=>void;
 /** Presente só dentro da janela destacada. */
 detached?:{initial:UniHandoff|null;onState:(state:UniHandoff)=>void;onReturn:()=>void};
};

/** Com a conversa numa janela própria, o CRM não mantém uma segunda cópia ativa (nem segunda chamada de voz). */
export function UniChatPanel(props:PanelProps){
 const floating=useUniWindow();
 if(!props.detached&&floating.open&&floating.organizationId===props.organizationId)return <section aria-label="Uni" className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center">
  <UniMark size={40} className="text-primary"/>
  <p role="status" className="max-w-xs text-sm text-muted-foreground">O Uni está aberto em outra janela.</p>
  <div className="flex flex-wrap items-center justify-center gap-2">
   <AdminButton onClick={()=>uniWindow.focus()}><ExternalLink size={15}/> Mostrar janela</AdminButton>
   <AdminButton variant="secondary" onClick={()=>uniWindow.bringBack()}><PanelTop size={15}/> Trazer para cá</AdminButton>
   {props.onClose&&<AdminButton variant="ghost" onClick={props.onClose}>Fechar</AdminButton>}
   {props.onBack&&<AdminButton variant="ghost" onClick={props.onBack}><ArrowLeft size={15}/> Voltar</AdminButton>}
  </div>
 </section>;
 return <UniChatView {...props}/>;
}

function UniChatView({organizationId,orderId,orderNumber:givenNumber,technicianContext=false,guided=false,screen,onBack,onClose,inDialog=false,adminSections,onReopen,maximized=false,onToggleMaximize,detached}:PanelProps){
 const {user,profile,organizations,hasPermission}=useAuth();
 const navigate=useNavigate();
 const contextKey=uniContextKey({userId:user?.id,organizationId,orderId,technicianContext,guided});
 // Estado vindo da outra janela; é aplicado uma vez, depois que o Uni carrega.
 const [initial]=useState<UniHandoff|null>(()=>detached?detached.initial:uniWindow.peek(contextKey));
 const [settled,setSettled]=useState(!initial);
 const restored=useRef(false);
 const [local,saveLocal]=useUniLocalPrefs(user?.id);
 // O histórico fica ao lado conforme a largura que o painel tem de fato, não a da tela.
 const panel=useRef<HTMLElement>(null);
 const roomy=useWidePanel(panel,440),wide=useWidePanel(panel),shortScreen=useMediaQuery("(max-height: 700px)");
 const [messages,setMessages]=useState<UniChatMessage[]>([]);
 const [threads,setThreads]=useState<UniThread[]>([]);
 const [threadId,setThreadId]=useState<string|null>(null);
 const [olderBefore,setOlderBefore]=useState<string|null>(null);
 const [loadingOlder,setLoadingOlder]=useState(false);
 const [conversationVersion,setConversationVersion]=useState(0);
 const [historyOpen,setHistoryOpen]=useState(false);
 const [status,setStatus]=useState<Status|null>(null);
 const [statusLoading,setStatusLoading]=useState(true);
 const [preferences,setPreferences]=useState<UniPrefs|null>(null);
 const [showSettings,setShowSettings]=useState(false);
 const [showRecords,setShowRecords]=useState(false);
 const [records,setRecords]=useState<UniPickedRecords|null>(null);
 const [documents,setDocuments]=useState<LocalDocument[]>([]);
 const [documentConsent,setDocumentConsent]=useState<(()=>void)|null>(null);
 const [viewing,setViewing]=useState<{url:string;name:string;type:"image"|"video"|"file";pdf?:string}|null>(null);
 const [mascotExpanded,setMascotExpanded]=useState(false);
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
 const [notice,setNotice]=useState("");
 const [reading,setReading]=useState(false);
 const [loadingHistory,setLoadingHistory]=useState(false);
 const [deciding,setDeciding]=useState(false);
 // Conversa sendo aberta: a anterior sai da tela na hora e a inicial não aparece no meio.
 const [opening,setOpening]=useState<{thread:UniThread;failed:boolean}|null>(null);
 const [historyFailed,setHistoryFailed]=useState(false);
 const [failedRecently,setFailedRecently]=useState(false);
 const [atBottom,setAtBottom]=useState(true);
 const lock=useRef(false),generation=useRef(0),abort=useRef<AbortController|null>(null),consent=useRef(false),nextId=useRef(0),stick=useRef(true);
 const messageScroll=useRef<HTMLDivElement>(null),prependHeight=useRef<number|null>(null),input=useRef<HTMLTextAreaElement>(null),pendingActions=useRef<any[]>([]);
 const voice=useUniVoice({organizationId,aiVoice:status?.features?.read_aloud===true,onSpeechError:text=>flash(text,6000),onTranscript:text=>{setDraft(old=>(old+" "+text).trim().slice(0,4000));setError("");input.current?.focus();},onError:setError});
 const base={organization_id:organizationId,order_id:orderId,technician_context:technicianContext,guided:guided&&Boolean(orderId)};
 const recording=voice.phase!=="idle";
 // Uma falha recuperável aparece no indicador por pouco tempo; a mensagem continua junto do campo.
 useEffect(()=>{setFailedRecently(Boolean(error));if(!error)return;const timer=window.setTimeout(()=>setFailedRecently(false),6000);return ()=>window.clearTimeout(timer);},[error]);
 const numbered=(list:any[]):UniChatMessage[]=>list.map(message=>({...message,id:++nextId.current}));
 const flash=(text:string,ms=2500)=>{setNotice(text);window.setTimeout(()=>setNotice(old=>old===text?"":old),ms);};

 useEffect(()=>{
  const id=++generation.current;
  abort.current?.abort();voice.reset();pendingActions.current=[];stick.current=true;
  setConversationVersion(v=>v+1);setOpening(null);setHistoryFailed(false);setMessages([]);setThreads([]);setThreadId(null);setOlderBefore(null);setLoadingOlder(false);prependHeight.current=null;setShowRecords(false);setRecords(null);setDocuments([]);setDocumentConsent(null);setViewing(null);setShowSettings(false);setDraft("");setPhotos([]);setConsentFor(null);setDeleting(null);setError("");setNotice("");setBusy(false);setActivity("");setReading(false);setStatus(null);setPreferences(null);consent.current=false;setStatusLoading(true);setMascotExpanded(false);setCopied(null);setAdvanced(false);setResearch(false);setConfirmed(false);setDeciding(false);setAtBottom(true);lock.current=false;
  invokeUni({action:"uni_status",organization_id:organizationId}).then(data=>{if(id===generation.current)setStatus(data);}).catch(e=>{if(id===generation.current)setError(e.message);}).finally(()=>{if(id===generation.current)setStatusLoading(false);});
  invokeUni({action:"uni_preferences_get",organization_id:organizationId}).then(data=>{if(id===generation.current){setPreferences(data);consent.current=data.image_consent===true;}}).catch(()=>{/* O chat funciona sem preferências. */});
  return ()=>{generation.current++;abort.current?.abort();};
 },[organizationId,orderId,technicianContext,guided]);
 useEffect(()=>{setVoiceOpen(false);},[organizationId,orderId]);

 // A conversa acompanha o final apenas quando o usuário já está perto dele.
 useLayoutEffect(()=>{
  const el=messageScroll.current;if(!el)return;
  if(prependHeight.current!==null){el.scrollTop+=Math.max(0,el.scrollHeight-prependHeight.current);prependHeight.current=null;return;}
  if(stick.current)el.scrollTop=messages.length?el.scrollHeight:0;
 },[messages,busy,recording]);
 const onScroll=()=>{const el=messageScroll.current;if(!el)return;const near=isNearBottom(el);stick.current=near;setAtBottom(near);};
 const toLatest=()=>{const el=messageScroll.current;if(!el)return;stick.current=true;setAtBottom(true);el.scrollTop=el.scrollHeight;};

 const disabled=busy||reading||loadingHistory||loadingOlder||recording||deciding;
 const fail=(e:unknown,fallback:string)=>setError(e instanceof Error?e.message:fallback);
 const retryStatus=async()=>{
  if(lock.current||statusLoading)return;const id=generation.current;setStatusLoading(true);setError("");
  try{const data=await invokeUni({action:"uni_status",organization_id:organizationId});if(id===generation.current)setStatus(data);}
  catch(e){if(id===generation.current)fail(e,"Uni indisponível.");}
  finally{if(id===generation.current)setStatusLoading(false);}
 };
 const loadThreads=async(query="")=>{
  const id=generation.current;setLoadingHistory(true);setHistoryFailed(false);
  try{const data=await invokeUni({action:"uni_threads",...base,query});if(id===generation.current)setThreads(data.threads||[]);}
  catch(e){if(id===generation.current){setHistoryFailed(true);fail(e,"Falha ao carregar histórico.");}}
  finally{if(id===generation.current)setLoadingHistory(false);}
 };
 useEffect(()=>{if(historyOpen&&status)void loadThreads();},[historyOpen,Boolean(status),organizationId,orderId]);
 // Ao estreitar a janela, o histórico deixa de cobrir a conversa; ao alargar, volta a preferência.
 useEffect(()=>{setHistoryOpen(!orderId&&wide&&local.historyOpen);},[wide]);
 const toggleHistory=()=>{const next=!historyOpen;setHistoryOpen(next);if(wide&&!orderId)saveLocal({historyOpen:next});};
 const closeOverlayHistory=()=>{if(!wide)setHistoryOpen(false);};
 const resetConversation=()=>{voice.stopSpeech();pendingActions.current=[];stick.current=true;setAtBottom(true);setMascotExpanded(false);setCopied(null);setOpening(null);setConversationVersion(v=>v+1);setThreadId(null);setOlderBefore(null);setMessages([]);};
 const openThread=async(thread:UniThread)=>{
  if(lock.current||disabled)return;
  voice.stopSpeech();const id=++generation.current;lock.current=true;setLoadingHistory(true);setError("");
  setOpening({thread,failed:false});setMessages([]);setThreadId(thread.id);setOlderBefore(null);closeOverlayHistory();
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:thread.id});
   if(id!==generation.current)return;
   // Os cartões voltam junto da resposta que os criou, com o estado atual.
   const loaded=conversationFromHistory(data.turns,data.actions,{partial:Boolean(data.next_before)});
   pendingActions.current=loaded.rest;stick.current=true;setAtBottom(true);
   setCopied(null);setOpening(null);setConversationVersion(v=>v+1);setOlderBefore(data.next_before||null);setMessages(numbered(loaded.messages));setDraft("");clearAttachments();
  }catch(e){if(id===generation.current){setOpening({thread,failed:true});fail(e,"Falha ao abrir conversa.");}}
  finally{if(id===generation.current){setLoadingHistory(false);lock.current=false;}}
 };
 const loadOlder=async()=>{
  if(!threadId||!olderBefore||lock.current||disabled)return;
  lock.current=true;const id=generation.current;setLoadingOlder(true);setError("");
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:threadId,before:olderBefore});
   if(id!==generation.current)return;
   const older=conversationFromHistory(data.turns,pendingActions.current,{partial:Boolean(data.next_before)});
   setOlderBefore(data.next_before||null);
   if(older.messages.length){pendingActions.current=older.rest;prependHeight.current=messageScroll.current?.scrollHeight??null;const added=numbered(older.messages);setMessages(old=>[...added,...old]);}
  }catch(e){if(id===generation.current)fail(e,"Falha ao carregar mensagens anteriores.");}
  finally{if(id===generation.current){lock.current=false;setLoadingOlder(false);}}
 };
 const newThread=()=>{
  if(lock.current||disabled)return;
  generation.current++;resetConversation();setDraft("");clearAttachments();setError("");setLoadingHistory(false);closeOverlayHistory();input.current?.focus();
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
 const clearAttachments=()=>{setPhotos([]);setRecords(null);setDocuments([]);};
 const attachmentCount=photos.length+documents.length+(records?.items.length||0);
 // A primeira imagem pede o consentimento explícito de envio ao provedor externo.
 const withConsent=(action:()=>void)=>{if(consent.current)action();else setConsentFor(()=>action);};
 const acceptConsent=()=>{
  consent.current=true;const action=consentFor;setConsentFor(null);
  void invokeUni({action:"uni_preferences_save",organization_id:organizationId,image_consent:true}).catch(()=>{/* Vale para esta sessão. */});
  action?.();
 };
 const addDocuments=async(files:File[])=>{
  if(!files.length||lock.current||disabled||research)return;
  const id=generation.current,room=Math.min(MAX_DOCUMENTS-documents.length,MAX_ATTACHMENTS-attachmentCount);
  if(files.length>room)setError(`Envie no máximo ${MAX_DOCUMENTS} documentos e ${MAX_ATTACHMENTS} anexos por pergunta.`);
  lock.current=true;setReading(true);
  try{
   const prepared:LocalDocument[]=[];
   for(const file of files.slice(0,Math.max(0,room))){
    if(file.size>5_000_000)throw Error(`${file.name}: documentos para análise têm limite de 5 MB.`);
    prepared.push({key:"doc:"+crypto.randomUUID(),name:file.name,size:file.size,data:await readDataUrl(file)});
   }
   if(id===generation.current&&prepared.length)setDocuments(old=>[...old,...prepared].slice(0,MAX_DOCUMENTS));
  }catch(e){if(id===generation.current)fail(e,"Não foi possível abrir o documento.");}
  finally{if(id===generation.current){setReading(false);lock.current=false;}}
 };
 // "Arquivos e documentos" aceita imagens e PDF: cada um segue a sua regra de consentimento.
 const attachFiles=(files:File[])=>{
  const pdfs=files.filter(file=>file.type==="application/pdf"),images=files.filter(file=>file.type!=="application/pdf");
  const addImages=()=>{if(images.length)withConsent(()=>void attach(images));};
  if(!pdfs.length){addImages();return;}
  setDocumentConsent(()=>()=>{void addDocuments(pdfs).then(addImages);});
 };
 const attachRecords=(picked:UniPickedRecords)=>{
  setShowRecords(false);setError("");
  const others=photos.length+documents.length;
  if(others+picked.items.length>MAX_ATTACHMENTS){setError(`Envie no máximo ${MAX_ATTACHMENTS} anexos por pergunta.`);return;}
  const apply=()=>setRecords(picked);
  const images=()=>{if(picked.items.some(item=>item.type==="image"))withConsent(apply);else apply();};
  if(picked.items.some(item=>item.type!=="image"))setDocumentConsent(()=>images);else images();
 };
 const allowImages=status?.features?.image_analysis!==false,allowDocuments=status?.features?.document_analysis===true;
 const canPickRecords=!technicianContext&&hasPermission("orders.view")&&hasPermission("orders.details.view")&&(allowImages||allowDocuments);
 // Fotos, documentos do aparelho e registros da OS numa lista só, com a origem de cada um.
 const attachments:UniAttachment[]=[
  ...photos.map((photo,i)=>({key:"local:"+i,name:`Imagem ${i+1}`,detail:"Deste aparelho",preview:photo})),
  ...documents.map(item=>({key:item.key,name:item.name,detail:"Documento deste aparelho"})),
  ...(records?.items||[]).map(item=>({key:uniRecordKey(item),name:item.name,detail:`${records!.orderNumber} · ${item.origin}`,preview:item.type==="image"?item.url:undefined})),
 ];
 const removeAttachment=(key:string)=>{
  if(key.startsWith("local:"))setPhotos(old=>old.filter((_,i)=>"local:"+i!==key));
  else if(key.startsWith("doc:"))setDocuments(old=>old.filter(item=>item.key!==key));
  else setRecords(old=>{const items=old?.items.filter(item=>uniRecordKey(item)!==key)||[];return old&&items.length?{...old,items}:null;});
 };
 // O visualizador fica dentro do modal quando o Uni está num modal, para não abrir atrás dele.
 const viewerHost=()=>panel.current?.closest<HTMLElement>('[data-admin-dialog-content="true"]')||document.body;
 const viewAttachment=(key:string)=>{
  const item=attachments.find(a=>a.key===key);if(!item)return;
  const document_=documents.find(d=>d.key===key),record=records?.items.find(r=>uniRecordKey(r)===key);
  if(document_)setViewing({url:document_.data,name:item.name,type:"file",pdf:document_.data});
  else if(record)setViewing({url:record.url,name:record.name,type:record.type==="image"?"image":record.type==="video"?"video":"file",pdf:record.type==="pdf"?record.url:undefined});
  else if(item.preview)setViewing({url:item.preview,name:item.name+".jpg",type:"image"});
 };
 const attach=async(files:Blob[])=>{
  if(!files.length||lock.current||disabled||research)return;
  const id=generation.current;lock.current=true;setReading(true);setError("");
  try{
   const room=Math.max(0,Math.min(MAX_IMAGES-photos.length,MAX_ATTACHMENTS-attachmentCount));
   if(files.length>room)setError(`Envie no máximo ${MAX_IMAGES} imagens por pergunta.`);
   const prepared:string[]=[];
   for(const file of files.slice(0,room))prepared.push(await prepareUniImage(file));
   if(id===generation.current)setPhotos(old=>[...old,...prepared].slice(0,MAX_IMAGES));
  }catch(e){if(id===generation.current)fail(e,"Não foi possível abrir a imagem.");}
  finally{if(id===generation.current){setReading(false);lock.current=false;}}
 };
 const speak=(text:string,id?:number)=>voice.speak(text,{id:String(id??""),rate:local.rate,voiceURI:local.voiceURI||undefined});
 // Relê a conversa aberta pela voz sem tirar a tela do lugar: os cartões chegam com o estado real.
 const syncVoice=async(id:string|null)=>{
  if(!id)return;const current=generation.current;
  try{
   const data=await invokeUni({action:"uni_history",...base,thread_id:id});
   if(current!==generation.current)return;
   const loaded=conversationFromHistory(data.turns,data.actions,{partial:Boolean(data.next_before)});
   pendingActions.current=loaded.rest;stick.current=true;setThreadId(id);setOlderBefore(data.next_before||null);setMessages(numbered(loaded.messages));
  }catch{/* Conversa sem histórico salvo: não há o que mostrar. */}
  if(historyOpen)void loadThreads();
 };
 const [voiceOpen,setVoiceOpen]=useState(false);
 const call=useUniRealtime({organizationId,orderId,onToolRound:id=>void syncVoice(id),onEnd:id=>window.setTimeout(()=>void syncVoice(id),1500),params:()=>({
  ...base,full:advanced,save_history:local.voiceHistory,transcribe:local.voiceHistory&&local.voiceTranscript,
  // A voz continua a conversa aberta: o servidor confere a posse antes de usar o trecho anterior.
  ...(threadId?{thread_id:threadId}:{}),
  ...(records?{records:records.items.map(item=>({source:item.source,id:item.id})),records_order_id:records.orderId,image_consent:consent.current,document_consent:records.items.some(item=>item.type!=="image")}:{}),
 })});
 const liveVoice=status?.features?.realtime_voice===true;
 const startCall=()=>{voice.stopSpeech();setError("");setVoiceOpen(true);call.start();};
 const closeCall=()=>{call.reset();setVoiceOpen(false);};

 const handoffState=():UniHandoff=>({threadId,draft,photos,documents,records,consent:consent.current,advanced,screen});
 useEffect(()=>{
  if(!initial||!status||restored.current)return;restored.current=true;uniWindow.forget(contextKey);
  const apply=()=>{if(initial.consent)consent.current=true;setDraft(initial.draft);setPhotos(initial.photos);setDocuments(initial.documents);setRecords(initial.records);setAdvanced(initial.advanced&&status.allow_advanced===true);setSettled(true);};
  if(initial.threadId)void openThread({id:initial.threadId,title:"Conversa"} as UniThread).then(apply);else apply();
 },[status]);
 useEffect(()=>{if(detached&&settled)detached.onState(handoffState());},[settled,threadId,draft,photos,documents,records,advanced]);
 const detach=()=>{
  voice.stopSpeech();setError("");
  const opened=uniWindow.detach({userId:user?.id,organizationId,orderId,technicianContext,guided},handoffState(),{onReturn:onReopen,navigate:(path:string)=>navigate(path)});
  if(!opened){setError("O navegador bloqueou a janela. Permita pop-ups do Union World e tente novamente.");return;}
  if(inDialog)onClose?.();
 };

 // Uma pergunta e a sua resposta: mensagem digitada ou opção escolhida.
 const exchange=async(question:{text:string;attachments?:string[]},request:(signal:AbortSignal,update:(change:(message:UniChatMessage)=>UniChatMessage)=>void,id:number)=>Promise<any>,onFailure:()=>void)=>{
  voice.stopSpeech();lock.current=true;const id=++generation.current;
  const controller=new AbortController();abort.current=controller;stick.current=true;setAtBottom(true);
  setBusy(true);setError("");setNotice("");setCopied(null);setActivity("");
  const [asked,answer]=numbered([{role:"user",...question},{role:"assistant",text:"",pending:true}]);
  setMessages(old=>[...old,asked,answer]);
  const update=(change:(message:UniChatMessage)=>UniChatMessage)=>setMessages(old=>old.map(m=>m.id===answer.id?change(m):m));
  try{
   const data=await request(controller.signal,update,id);
   if(id!==generation.current)return false;
   setThreadId(data.thread_id||threadId);
   setMessages(old=>supersedeExpenses(old,data.actions));
   update(()=>({id:answer.id,role:"assistant",text:data.text,model:data.model,sources:data.sources,consulted:data.consulted,actions:data.actions,prompt:readPrompt(data.prompt) as UniPrompt|undefined}));
   if(data.history_saved===false)setError("Resposta recebida, mas o histórico não foi salvo.");
   else if(data.truncated)setError("A resposta atingiu o limite de tamanho. Peça para continuar.");
   if(historyOpen)void loadThreads();
   if(preferences?.auto_speak)speak(data.text,answer.id);
   return true;
  }catch(e){
   if(id===generation.current){
    setMessages(old=>old.filter(m=>m.id!==asked.id&&m.id!==answer.id));onFailure();
    if(controller.signal.aborted){flash("Cancelado");setError("Resposta interrompida. O consumo já iniciado no provedor é contabilizado.");}
    else fail(e,"Falha na consulta.");
   }
   return false;
  }finally{if(id===generation.current){setBusy(false);setActivity("");abort.current=null;lock.current=false;}}
 };
 const send=async(question=draft):Promise<boolean>=>{
  if(lock.current||disabled||!status||!question.trim())return false;
  if(research&&!confirmed){setError("Confirme que a pesquisa contém apenas informações públicas.");return false;}
  const text=question.trim().slice(0,4000),images=photos,names=attachments.map(item=>item.name);
  const picked=records?{records:records.items.map(item=>({source:item.source,id:item.id})),records_order_id:records.orderId}:{};
  const files=documents.map(item=>({name:item.name,data:item.data}));
  // O consentimento de documentos é dado no momento de anexar; o servidor confere a presença dele.
  const documentsAccepted=files.length>0||Boolean(records?.items.some(item=>item.type!=="image"));
  setDraft("");
  const sent=await exchange({text,attachments:names.length?names:undefined},(signal,update,id)=>streamUni({action:"uni_chat",...base,...picked,documents:files,document_consent:documentsAccepted,message:text,persist:true,thread_id:threadId,request_id:crypto.randomUUID(),images,image_consent:consent.current,advanced,research,public_search_confirmed:confirmed,screen},{
   signal,
   onDelta:delta=>{if(id===generation.current)update(m=>({...m,text:m.text+delta}));},
   onStatus:value=>{if(id===generation.current)setActivity(value);},
  }),()=>setDraft(text));
  if(sent){clearAttachments();setConfirmed(false);}
  return sent;
 };
 // Opção escolhida num botão: o servidor confere os dados de novo, sem consultar o modelo.
 const choose=(prompt:UniPrompt,choice:UniChoice)=>{
  if(lock.current||disabled||!status)return;
  void exchange({text:choice.label},signal=>invokeUni({action:"uni_choose",...base,thread_id:threadId,request_id:crypto.randomUUID(),field:choice.field,value:choice.value,label:choice.label,draft:prompt.draft},signal),()=>{});
 };
 const decide=async(action:UniAction,confirm:boolean,allowDuplicate=false)=>{
  if(deciding)return;setDeciding(true);setError("");
  const settle=(next:Partial<UniAction>)=>setMessages(old=>old.map(m=>m.actions?.some(a=>a.id===action.id)?{...m,actions:m.actions.map(a=>a.id===action.id?{...a,...next}:a)}:m));
  try{const data=await invokeUni({action:confirm?"uni_action_confirm":"uni_action_cancel",...base,action_id:action.id,fingerprint:action.fingerprint,allow_duplicate:allowDuplicate});settle(decisionPatch(data));}
  // Só mostra "gravado" com a confirmação do servidor.
  catch(e){settle(failurePatch(action,e instanceof Error?e.message:"Não foi possível concluir a ação."));}
  finally{setDeciding(false);}
 };
 const copyAnswer=async(message:UniChatMessage)=>{try{await navigator.clipboard.writeText(message.text);setCopied(message.id??null);}catch{setError("Não foi possível copiar a resposta.");}};
 const pickSuggestion=(suggestion:UniSuggestion)=>{
  if(suggestion.send){void send(suggestion.text);return;}
  setDraft(suggestion.text);window.requestAnimationFrame(()=>{const el=input.current;if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);}});
 };

 const streaming=busy&&Boolean(messages[messages.length-1]?.text);
 const phaseText={requesting:"Solicitando permissão…",recording:"Ouvindo…",finalizing:"Finalizando gravação…",transcribing:"Transcrevendo…"} as Record<string,string>;
  const stateKey=uniState({phase:voice.phase,speech:voice.speech.state,busy,activity,streaming,ready:Boolean(status),loading:statusLoading,failed:failedRecently}) as UniState;
 const statusText=phaseText[voice.phase]
  ||(voice.speech.state==="loading"?"Preparando a voz…":voice.speech.state==="speaking"?"Falando…":"")
  ||(busy?(activity?activity+"…":streaming?"Respondendo…":attachmentCount?"Analisando anexos…":research?"Pesquisando documentação…":"Pensando…"):"")
  ||notice||(voice.speech.state==="paused"?"Leitura pausada":stateKey==="available"&&voice.speech.state==="idle"?"":UNI_STATE_LABELS[stateKey]);
 const company=status?.company?.name||organizations.find(o=>o.organization_id===organizationId)?.organization_name||"";
 const hello=greeting({firstName:status?.user?.first_name||profile?.full_name,company});
 const suggestions=guided?[]:uniSuggestions({orderId,tools:status?.tools,can:hasPermission}) as UniSuggestion[];
 const conversing=messages.length>0||Boolean(opening);
 const compactMascot=conversing||shortScreen;
 const mascot={busy:busy&&!streaming,acting:Boolean(activity),speaking:voice.speech.state==="speaking",listening:voice.phase==="recording",photo:Boolean(attachmentCount),research,error:failedRecently,unavailable:!status&&!statusLoading,calm:local.calm,wordPulse:voice.wordPulse};
 // Aberto pelo cabeçalho do CRM, o número da OS ainda não veio junto.
 const [fetchedNumber,setFetchedNumber]=useState("");
 useEffect(()=>{
  setFetchedNumber("");
  if(!orderId||givenNumber)return;
  let active=true;
  void getUniOrderNumber(organizationId,orderId).then(value=>{if(active)setFetchedNumber(value);}).catch(()=>{/* O cabeçalho segue sem o número. */});
  return ()=>{active=false;};
 },[organizationId,orderId,givenNumber]);
 const orderNumber=givenNumber||fetchedNumber;
 const subtitle=guided?"Diagnóstico guiado":orderId?(orderNumber?"Contexto da OS":"Contexto da OS selecionada"):"Assistente inteligente do Union World";
 const newConversationInSidebar=historyOpen&&wide;

 return <section ref={panel} aria-label="Uni" className="relative flex h-full min-h-0 w-full min-w-0 overflow-hidden bg-card">
  {historyOpen&&<>
   {!wide&&<button type="button" aria-label="Fechar histórico" className="absolute inset-0 z-20 bg-black/40" onClick={()=>setHistoryOpen(false)}/>}
   <aside aria-label="Histórico de conversas" className={`border-r border-border bg-card ${wide?"w-64 shrink-0":"absolute inset-y-0 left-0 z-30 w-[min(17rem,85%)]"}`}>
    <UniHistory threads={threads} activeId={threadId} failed={historyFailed} loading={loadingHistory} disabled={disabled||!status} onSearch={loadThreads} onOpen={thread=>void openThread(thread)} onNew={newThread} onRename={renameThread} onDelete={setDeleting} onCollapse={toggleHistory}/>
   </aside>
  </>}
  <div className="flex min-h-0 min-w-0 flex-1 flex-col">
   <header className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
    {onBack&&<AdminIconButton variant="ghost" ariaLabel="Voltar" title="Voltar" onClick={onBack}><ArrowLeft size={17}/></AdminIconButton>}
    {!historyOpen&&<AdminIconButton variant="ghost" ariaLabel="Abrir histórico" title="Histórico" onClick={toggleHistory}><PanelLeft size={17}/></AdminIconButton>}
    <div className="min-w-0 flex-1">
     <div className="flex items-center gap-2"><UniMark size={16} className="shrink-0 text-primary"/><h1 className="text-base font-bold leading-tight text-foreground">Uni</h1><UniStatus state={stateKey} label={statusText||undefined} className="text-[11px] text-muted-foreground"/></div>
     <p className="line-clamp-2 text-[11px] leading-tight text-muted-foreground">{subtitle}{orderId&&orderNumber&&<> · {onClose?<button type="button" onClick={onClose} title="Voltar para a OS" className="motion-interactive !text-[11px] font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">{orderNumber}</button>:<span className="font-semibold text-foreground">{orderNumber}</span>}</>}</p>
    </div>
    {company&&wide&&<span title="Empresa ativa" className="inline-flex max-w-48 shrink items-center gap-1 truncate rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground"><Building2 size={12} aria-hidden="true" className="shrink-0"/><span className="truncate">{company}</span></span>}
    {!status&&!statusLoading&&<AdminButton variant="secondary" size="sm" onClick={()=>retryStatus()}><RefreshCw size={14}/> <span className="hidden sm:inline">Tentar novamente</span></AdminButton>}
    {conversing&&!local.hideMascot&&!mascotExpanded&&<button type="button" aria-label="Expandir mascote" title="Expandir mascote" onClick={()=>setMascotExpanded(true)} className="motion-interactive hidden shrink-0 rounded-lg sm:block hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><UniMascot {...mascot} mini/></button>}
    {!newConversationInSidebar&&<AdminIconButton variant="ghost" ariaLabel="Nova conversa" title="Nova conversa" disabled={disabled||!status} onClick={newThread}><Plus size={17}/></AdminIconButton>}
    <AdminIconButton variant="ghost" ariaLabel="Configurações do Uni" title="Configurações" disabled={recording} onClick={()=>{voice.stopSpeech();setShowSettings(true);}}><Settings2 size={17}/></AdminIconButton>
    {detached?<AdminButton variant="secondary" size="sm" aria-label="Voltar ao CRM" title="Voltar ao CRM" disabled={busy||recording} onClick={detached.onReturn}><PanelTop size={14}/> <span className="hidden sm:inline">Voltar ao CRM</span></AdminButton>
     :<AdminIconButton variant="ghost" className="admin-desktop-window-control !hidden md:!inline-flex" ariaLabel="Destacar janela" title="Abrir o Uni numa janela separada" disabled={disabled||!status} onClick={detach}><ExternalLink size={16}/></AdminIconButton>}
    {onToggleMaximize&&<AdminIconButton variant="ghost" className="!hidden md:!inline-flex" ariaLabel={maximized?"Restaurar tamanho":"Maximizar"} title={maximized?"Restaurar tamanho":"Maximizar"} onClick={onToggleMaximize}>{maximized?<Copy size={15}/>:<Square size={15}/>}</AdminIconButton>}
    {inDialog&&<DialogMinimizeButton title="Uni"/>}
    {onClose&&<AdminIconButton ariaLabel="Fechar" title="Fechar" onClick={onClose} data-admin-modal-control="true"><X size={15}/></AdminIconButton>}
   </header>
   {conversing&&!local.hideMascot&&mascotExpanded&&<div className="flex shrink-0 items-center justify-center gap-3 border-b border-border py-1">
    <UniMascot {...mascot} compact={compactMascot}/>
    <AdminButton variant="ghost" size="sm" aria-label="Recolher mascote" onClick={()=>setMascotExpanded(false)}><ChevronUp size={14}/> Recolher</AdminButton>
   </div>}
   <div className="relative min-h-0 flex-1">
    <div ref={messageScroll} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden overscroll-contain">
     {opening?opening.failed?<div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center text-sm text-muted-foreground"><p role="alert">Não foi possível carregar a conversa.</p><AdminButton size="sm" variant="secondary" disabled={loadingHistory} onClick={()=>{const thread=opening.thread;setOpening(null);void openThread(thread);}}>Tentar novamente</AdminButton></div>
        :<div className="flex h-full items-center justify-center"><LoadingState text="Carregando conversa..."/></div>
     :!conversing&&statusLoading?<div className="flex h-full items-center justify-center"><LoadingState text="Preparando o Uni..."/></div>
     :!conversing?<UniEmptyState title={hello.title} subtitle={hello.subtitle} suggestions={suggestions} disabled={disabled||!status||research} onPick={pickSuggestion}
       mascot={local.hideMascot?<UniMark size={40} className="text-primary"/>:<UniMascot {...mascot} compact={compactMascot}/>}/>
      :<div className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-4" aria-live="polite" aria-busy={busy}>
       {olderBefore&&<AdminButton variant="secondary" size="sm" className="self-center" disabled={disabled} onClick={()=>loadOlder()}>{loadingOlder?"Carregando…":"Carregar mensagens anteriores"}</AdminButton>}
       {messages.map((m,i)=>m.pending&&!m.text?<p key={m.id} className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 size={15} className="animate-spin"/> {activity?activity+"…":"Preparando resposta…"}</p>
        :<UniMessage key={m.id} message={m} organizationId={organizationId} copied={copied===m.id} busy={deciding||busy} promptOpen={i===messages.length-1&&!busy}
          reading={voice.speech.speakingId===String(m.id)?voice.speech.state:"idle"} onCopy={()=>void copyAnswer(m)} onSpeak={()=>speak(m.text,m.id)} onPause={voice.pause} onResume={voice.resume} onStop={voice.stopSpeech} onDecide={decide} onChoose={choose} onPick={text=>void send(text)} onNavigate={inDialog?onClose:undefined}/>)}
      </div>}
     {guided&&orderId&&<div className="px-3 pb-3"><UniGuidedDiagnosis key={conversationVersion} disabled={disabled||!status} hasMessages={messages.some(m=>m.role==="assistant")} onSend={send}/></div>}
    </div>
    {conversing&&!atBottom&&<AdminButton variant="secondary" size="sm" className="!absolute bottom-2 left-1/2 z-10 -translate-x-1/2 shadow-sm" onClick={toLatest}><ArrowDown size={14}/> Mensagem mais recente</AdminButton>}
   </div>
   <UniComposer draft={draft} onDraft={value=>{setDraft(value);setConfirmed(false);}} inputRef={input}
    placeholder={research?"Pesquise marca, modelo ou código público do componente…":orderId?"Descreva o defeito, modelo ou resultado de um teste…":roomy?"Pergunte ou peça algo ao Uni…":"Peça algo ao Uni…"}
    onSend={()=>void send()} onStopAnswer={()=>abort.current?.abort()} busy={busy} locked={disabled} ready={Boolean(status)} error={error}
    voice={{phase:voice.phase,level:voice.level,elapsedMs:voice.elapsedMs,canRetry:voice.canRetry,start:()=>{setError("");voice.start();},finish:voice.finish,cancel:()=>{if(voice.cancel())flash("Cancelado");},retry:()=>{setError("");voice.retry();}}}
    attachments={attachments} maxAttachments={MAX_ATTACHMENTS} onRemoveAttachment={removeAttachment} onViewAttachment={viewAttachment} reading={reading}
    onAttach={attachFiles} onRequestAttach={withConsent} allowImages={allowImages} allowDocuments={allowDocuments}
    onRecords={canPickRecords?()=>{setError("");setShowRecords(true);}:undefined}
    onLiveVoice={liveVoice?startCall:undefined}
    allowAdvanced={status?.allow_advanced===true} advanced={advanced} onAdvanced={setAdvanced}
    allowResearch={!orderId&&status?.allow_web_search===true} research={research} onResearch={value=>{setResearch(value);setConfirmed(false);clearAttachments();}} confirmed={confirmed} onConfirmed={setConfirmed}/>
  </div>
  {showRecords&&<UniRecordPicker organizationId={organizationId} orderId={orderId} initial={records} limit={Math.max(1,MAX_ATTACHMENTS-photos.length-documents.length)} onClose={()=>setShowRecords(false)} onAttach={attachRecords}/>}
  {documentConsent&&<ConfirmDialog title="Enviar documentos à IA" confirmLabel="Enviar" busyLabel="Enviando..." tone="primary" message="Os documentos são enviados ao provedor de IA para análise e podem conter dados pessoais (nome, CPF, endereço). Envie apenas o necessário. Confirma o envio?" onConfirm={()=>{const action=documentConsent;setDocumentConsent(null);action();}} onCancel={()=>setDocumentConsent(null)}/>}
  {viewing&&createPortal(<UnionWhatsAppMediaViewer url={viewing.url} name={viewing.name} type={viewing.type} pdfSource={viewing.pdf} onClose={()=>setViewing(null)} placement={viewerHost()===document.body?"viewport":"drawer"}/>,viewerHost())}
  {showSettings&&<UniSettingsDialog onClose={()=>setShowSettings(false)} tools={status?.tools} adminSections={adminSections}
   preferences={<UniPreferences organizationId={organizationId} value={preferences} local={local} aiVoice={status?.features?.read_aloud===true} liveVoice={status?.features?.realtime_voice===true} voiceTranscript={status?.features?.voice_transcript===true} onLocal={saveLocal} onTestVoice={()=>speak(`Olá! Eu sou o Uni, o assistente inteligente do Union World.`)}
    onSaved={setPreferences} onPurged={()=>{setThreads([]);resetConversation();}}/>}/>}
  {consentFor&&<ConfirmDialog title="Enviar imagens à IA" confirmLabel="Concordo" busyLabel="Enviando..." tone="primary" message="As imagens são enviadas ao provedor de IA para análise. Confirme que não mostram documentos, rostos ou outros dados pessoais de clientes." onConfirm={acceptConsent} onCancel={()=>setConsentFor(null)}/>}
  {deleting&&<ConfirmDialog message={`Excluir permanentemente a conversa “${deleting.title}”?`} onConfirm={()=>deleteThread(deleting)} onCancel={()=>setDeleting(null)}/>}
  {voiceOpen&&<UniVoiceMode call={call.state} company={company} onMute={call.setMuted} onOutputMute={call.setOutputMuted} onEnd={call.end} onRestart={startCall} onClose={closeCall}
    cardsKey={messages.filter(m=>m.role==="assistant"&&(m.actions?.length||m.consulted?.some(item=>item.card))).slice(-1)[0]?.id}
    mascot={local.hideMascot?<UniMark size={56} className="text-primary"/>:<UniMascot speaking={call.state.phase==="speaking"} listening={call.state.phase==="listening"&&!call.state.muted} busy={call.state.phase==="thinking"} acting={call.state.phase==="consulting"} unavailable={call.state.phase==="ended"} wordPulse={call.wordPulse} calm={local.calm} compact={shortScreen||messages.some(m=>m.actions?.length||m.consulted?.some(item=>item.card))}/>}
    cards={messages.filter(m=>m.role==="assistant"&&(m.actions?.length||m.consulted?.some(item=>item.card))).slice(-1).map(m=><UniMessage key={m.id} cardsOnly message={m} organizationId={organizationId} copied={false} busy={deciding} promptOpen={false} reading="idle" onCopy={()=>{}} onSpeak={()=>{}} onPause={()=>{}} onResume={()=>{}} onStop={()=>{}} onDecide={decide} onChoose={choose}/>)[0]}/>}
 </section>;
}
