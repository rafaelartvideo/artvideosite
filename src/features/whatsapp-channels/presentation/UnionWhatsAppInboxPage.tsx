import "./attendance-responsive.css";
import { WhatsAppImportOrderMedia, useWhatsAppImportTargets } from "./WhatsAppImportOrderMedia";
import { DeviceCaptureBridge } from "@/features/orders/presentation/DeviceCaptureBridge";
import { Camera, Video } from "lucide-react";
import { useCompactWhatsAppLayout } from "./useCompactWhatsAppLayout";
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, ChevronLeft, ChevronRight, FileText, Image as ImageIcon, LoaderCircle, MessageCircle, Paperclip, Sticker, Star, Settings, Settings2, MoreVertical, Search, Send, Smile, Mic, Square, Play, Pause, RotateCcw, RefreshCw, Reply, CheckCircle2, UserCheck, Volume2, X, Check, CheckCheck, ArrowRightLeft, Plus, History, Clock3, MapPin, BookmarkPlus, Users, ContactRound, Instagram, Facebook , ShieldCheck, Pencil, MessageSquareText, UserRound, ClipboardList, LockKeyhole } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { operateWhatsAppChannel } from "../infrastructure/whatsapp-channels.repository";
import { emptyChannelMode } from "../domain/initial-setup";
import { WhatsAppInitialSetupAssistant } from "./WhatsAppInitialSetupAssistant";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { createMediaPreviewUrls } from "../application/media-preview-urls.mjs";
import { saveDocumentBlob } from "../application/document-access";
import { actOnSharedDocument, getWhatsAppMediaLinks, getWhatsAppDocument, whatsappMediaKey } from "../application/private-media-access";
import { privateMediaCache } from "@/shared/application/private-media-cache";
import { parseWhatsAppLocation } from "../domain/whatsapp-location";
import { EmojiPicker } from "@/shared/ui/whatsapp/EmojiPicker";
import { listWhatsAppQuickReplies, type WhatsAppQuickReply } from "../infrastructure/whatsapp-quick-replies.repository";
import { renderWhatsAppQuickReply } from "../domain/quick-reply-variables.mjs";
import { AttendanceDailyNotes } from "./AttendanceDailyNotes";
import { UnionWhatsAppContactsDialog } from "./UnionWhatsAppContactsDialog";
import { UnionWhatsAppGroupsInbox } from "./UnionWhatsAppGroupsInbox";
import { UnionWhatsAppCrmMenu, type CrmConversationContext } from "./UnionWhatsAppCrmMenu";
import { useDetachedOrderEditor } from "@/features/orders/presentation/useDetachedOrderEditor";
import { countActiveIntakes, type IntakePrefill } from "@/features/orders/intake/order-intake.repository";
const OrderIntakeWorkspace = lazy(() => import("@/features/orders/intake/OrderIntakeWorkspace").then(m=>({default:m.OrderIntakeWorkspace})));
import { CrmAdditionalContactDialog } from "./CrmAdditionalContactDialog";
import { ContactCardOrderLinkDialog } from "./ContactCardOrderLinkDialog";
import { UnionWhatsAppContactEditDialog } from "./UnionWhatsAppContactEditDialog";
import { UnionWhatsAppContactDetails } from "./UnionWhatsAppContactDetails";
import { FutureOpportunityEditor,FutureOpportunitiesWorkspace } from "./FutureOpportunities";
import { countAvailableFutureOpportunities,futureOpportunityQueryKey,markFutureOpportunityConverted,type FutureOpportunity } from "../infrastructure/future-opportunities.repository";
import { UnionWhatsAppMediaViewer, WhatsAppVideoPreview } from "./UnionWhatsAppMediaViewer";
import { WhatsAppAttachmentPreview } from "./WhatsAppAttachmentPreview";
import { WhatsAppOrderImages, prepareWhatsAppOrderImage, type OrderImageOption } from "./WhatsAppOrderImages";
import { HistoricalMessageBody } from "./HistoricalMessageBody";
import { WhatsAppContactCards } from "./WhatsAppContactCards";
import { HistoryPager, ProtocolStatus, protocolTitle } from "./UnionWhatsAppProtocolHistory";
import { UnionWhatsAppStickerPicker } from "./UnionWhatsAppStickerPicker";
import { useWhatsAppActivity } from "./UnionWhatsAppActivityProvider";
import type { UnionWhatsAppSavedSticker, WhatsAppOrderAttachment } from "../infrastructure/union-whatsapp-inbox.repository";
import { prepareImageForUpload, prepareVideoForUpload } from "@/shared/application/upload-file-optimizer";
import { supabase } from "@/lib/supabase";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";
import {
  readAttendanceDisplayPreferences, saveAttendanceDisplayPreferences,
  canManageAttendanceDisplayPreferences, DEFAULT_ATTENDANCE_DISPLAY_PREFERENCES,
  type AttendanceDisplayPreferences, type WhatsAppStaffRole,
} from "../domain/attendance-display-preferences";
import { RequiredFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { LoadingDots, LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { ConversationListSkeleton, SelectConversationPlaceholder } from "./WhatsAppInboxLoading";
import { WhatsAppContactAvatar, WhatsAppFormattedText, formatWhatsAppPhone, waitingMinutes, waitingLabel, waitingClasses } from "./WhatsAppInboxVisuals";
import { systemErrorMessage } from "@/shared/domain/error-message";
import {
  listUnionWhatsAppConversations, listUnionWhatsAppConversationCounts, listUnionWhatsAppUnansweredCount, listUnionWhatsAppMessages, listUnionWhatsAppProtocols, listUnionWhatsAppProtocolMarkers, getUnionWhatsAppConversation, findUnionWhatsAppConversationByContact, openBoundHistoricalConversation, isUnifiedHistoryPilotEnabled,
  operateUnionWhatsAppInbox, startUnionWhatsAppWithFirstAttachment, startUnionWhatsAppWithFirstMessage, unionWhatsAppProtocolLabel, DEFAULT_WHATSAPP_QUEUE_SETTINGS, PROTOCOL_PAGE_SIZE,
  type UnionWhatsAppInboxAction, type UnionWhatsAppParticipant, type UnionWhatsAppConversation, type UnionWhatsAppMessage, type UnionWhatsAppContact, type UnionWhatsAppProtocol, type UnionWhatsAppProtocolMarker, type UnionWhatsAppQueueSettings, type UnionWhatsAppConversationCounts, type UnionWhatsAppInboxFilter, type UnionWhatsAppMessageCursor,
} from "../infrastructure/union-whatsapp-inbox.repository";

// Reutiliza exatamente a mesma Nova OS flutuante do WhatsApp aberto pela OS.
const loadEmbeddedNewOrder = () => import("@/features/orders/presentation/TabOrders").then(({TabOrders})=>({default:TabOrders}));
const EmbeddedNewOrder = lazy(loadEmbeddedNewOrder);

const quotedSummary=(body:string|null|undefined, kind:string|null|undefined):string =>
  kind==="location" ? (parseWhatsAppLocation(body)?.name || "Localização") :
  String(body||"").trim().slice(0,180) ||
  ({image:"Imagem",audio:"Áudio",video:"Vídeo",file:"Documento",sticker:"Figurinha",
    location:"Localização",contact:"Contato"} as Record<string,string>)[String(kind||"")] ||
  "Mensagem";

const filters = [
  { value: "waiting", label: "Aguardando", tone: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  { value: "in_att", label: "Em atendimento", tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  { value: "forwarded", label: "Encaminhadas", tone: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300" },
  { value: "finished", label: "Finalizados", tone: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300" },
] as const;
type Filter = UnionWhatsAppInboxFilter;
const supportsOperatorFilter=(value:Filter)=>value==="in_att" || value==="finished" || value==="forwarded";
// Photo lookups are only for contacts currently displayed, never the imported
// address book. Refresh lazily to notice profile-photo/privacy changes.
const hasForwarding=(item:UnionWhatsAppConversation)=>
  Boolean(item.forwarded_at && item.status!=="finished" && item.status!=="abandoned");
const queueOnly=(item:UnionWhatsAppConversation)=>item.status==="waiting" && !hasForwarding(item);
const isForwardedFor=(item:UnionWhatsAppConversation,userId:string|undefined)=>
  hasForwarding(item) && (!userId || item.forwarded_by===userId ||
    item.forwarded_to===userId || item.status==="waiting");
// Consistente com a ordenação paginada do servidor: mensagens novas no topo.
const latestMessageFirst=(a:UnionWhatsAppConversation,b:UnionWhatsAppConversation)=>
  (Date.parse(b.last_message_at||"")||0)-(Date.parse(a.last_message_at||"")||0)
  || b.id.localeCompare(a.id);

type CachedContactName={name:string;expires:number;version:number};
const applyCachedContactName=(item:UnionWhatsAppConversation,cache:Map<string,CachedContactName>)=>{
  if(item.contact_name_source && item.contact_name_source!=="phone")return item;
  const saved=cache.get(item.organization_id+":"+item.id);
  // Expiration means revalidate, not discard the last confirmed display name.
  return saved && saved.name!==item.contact_name ? {...item,contact_name:saved.name}:item;
};
const storeConfirmedContactName=(cache:Map<string,CachedContactName>,key:string,name:string,version:number,now=Date.now())=>{
  if(!name.trim() || (cache.get(key)?.version??0)>version)return false;
  cache.set(key,{name,version,expires:now+10*60_000});
  return true;
};
const brazilNumberDigits = (raw: string) => {
  const digits=raw.replace(/\D/g, "");
  const national=digits.startsWith("55") && digits.length>11 ? digits.slice(2) : digits;
  return national.slice(0,11);
};
const brazilPhoneMask = (raw: string) => {
  const digits=brazilNumberDigits(raw);
  if(!digits) return "";
  if(digits.length<3) return "(" + digits;
  const ddd=digits.slice(0,2);
  const local=digits.slice(2);
  const initial=local.startsWith("9")?5:4;
  return "(" + ddd + ") " + (local.length>initial
    ? local.slice(0,initial)+"-"+local.slice(initial):local);
};
const compactDate = (value: string | null) => value && !Number.isNaN(new Date(value).getTime())
  ? new Date(value).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
  : "";
const clock = (value: string) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
// Date separators use the SAME local timezone as the time printed on each
// message. Compare calendar days, not 24-hour intervals, so DST is safe.
const chatDayKey=(value:string|number|Date):string=>{
  const date=value instanceof Date?value:new Date(value);
  if(!Number.isFinite(date.getTime()))return "";
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),
    String(date.getDate()).padStart(2,"0")].join("-");
};
const chatDayLabel=(dayKey:string,now:number):string=>{
  if(!dayKey)return "Data indisponível";
  if(dayKey===chatDayKey(now))return "Hoje";
  const current=new Date(now);
  const yesterday=new Date(current.getFullYear(),current.getMonth(),current.getDate()-1,12);
  if(dayKey===chatDayKey(yesterday))return "Ontem";
  const [year,month,day]=dayKey.split("-").map(Number);
  if(!year||!month||!day)return "Data indisponível";
  return new Date(year,month-1,day,12).toLocaleDateString("pt-BR",{
    day:"numeric",month:"long",year:"numeric",
  });
};
// Short-lived cache: signed media URLs expire after 120 seconds.


const voiceTime=(value:number)=>{
  if(!Number.isFinite(value) || value<0)return "0:00";
  const total=Math.floor(value);
  return Math.floor(total/60)+":"+String(total%60).padStart(2,"0");
};
const voiceBars=[8,13,19,12,25,16,9,22,15,28,12,19,26,15,10,22,17,29,12,18,25,11,17,23,14,20,10,16];

function WhatsAppVoicePlayer({src,loading=false,error="",onRetry,compact=false}:{
  src?:string|null;loading?:boolean;error?:string;onRetry?:()=>void;compact?:boolean;
}) {
  const audioRef=useRef<HTMLAudioElement|null>(null);
  const [playing,setPlaying]=useState(false);
  const [duration,setDuration]=useState(0);
  const [elapsed,setElapsed]=useState(0);
  const [rate,setRate]=useState(1);
  const [playbackError,setPlaybackError]=useState("");
  useEffect(()=>{
    setPlaying(false);setDuration(0);setElapsed(0);setPlaybackError("");
  },[src]);
  const toggle=async()=>{
    const audio=audioRef.current;
    if(!audio || !src)return;
    if(!audio.paused){audio.pause();return;}
    setPlaybackError("");
    try {audio.playbackRate=rate;await audio.play();}
    catch {setPlaybackError("Não foi possível reproduzir este áudio.");}
  };
  const seek=(value:number)=>{
    const audio=audioRef.current;
    if(audio && duration>0){audio.currentTime=value;setElapsed(value);}
  };
  const progress=duration>0?Math.min(100,elapsed/duration*100):0;
  return <div className={`min-w-[230px] max-w-full ${compact?"w-full":"w-[300px]"}`}>
    <div className="flex items-center gap-2.5">
      <button type="button" disabled={!src || loading}
        onClick={()=>void toggle()} aria-label={playing?"Pausar áudio":"Reproduzir áudio"}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white transition hover:bg-emerald-700 disabled:opacity-50">
        {loading ? <LoaderCircle size={19} className="animate-spin"/> :
          playing ? <Pause size={19} fill="currentColor"/> : <Play size={19} fill="currentColor" className="ml-0.5"/>}
      </button>
      <div className="min-w-0 flex-1">
        <div className="relative flex h-8 items-center justify-between gap-[2px]" aria-hidden="true">
          {voiceBars.map((h,i)=><span key={i}
            className={`w-[3px] min-w-0 flex-1 rounded-full ${i/voiceBars.length*100<=progress?"bg-emerald-600 dark:bg-emerald-400":"bg-emerald-700/30 dark:bg-emerald-200/40"}`}
            style={{height:h}}/>)}
          <input type="range" aria-label="Posição do áudio" min={0} max={duration||1} step={0.1}
            value={Math.min(elapsed,duration||1)} disabled={!src||duration<=0}
            onChange={event=>seek(Number(event.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"/>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-emerald-900/70 dark:text-emerald-100/75">
          <span className="tabular-nums">{voiceTime(elapsed)} / {duration?voiceTime(duration):"--:--"}</span>
          <button type="button" disabled={!src} aria-label="Alterar velocidade de reprodução"
            title="Velocidade de reprodução"
            onClick={()=>{const next=rate===1?1.5:rate===1.5?2:1;setRate(next);if(audioRef.current)audioRef.current.playbackRate=next;}}
            className="rounded-full bg-emerald-600/10 px-2 py-0.5 font-bold text-emerald-900 disabled:opacity-50 dark:text-emerald-100">
            {rate}x
          </button>
        </div>
      </div>
    </div>
    {src && <audio ref={audioRef} src={src} preload="metadata"
      onLoadedMetadata={event=>{const d=event.currentTarget.duration;if(Number.isFinite(d))setDuration(d);}}
      onDurationChange={event=>{const d=event.currentTarget.duration;if(Number.isFinite(d))setDuration(d);}}
      onTimeUpdate={event=>setElapsed(event.currentTarget.currentTime)}
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)}
      onEnded={()=>{setPlaying(false);setElapsed(0);}}
      onError={()=>setPlaybackError("O arquivo de áudio não pôde ser reproduzido.")}/>}
    {(error||playbackError) && <div className="mt-2 flex items-center gap-2 text-xs text-red-700 dark:text-red-300">
      <span className="min-w-0 flex-1">{error||playbackError}</span>
      {onRetry && <button type="button" onClick={onRetry} className="shrink-0 underline">Tentar novamente</button>}
    </div>}
    {!src && !loading && !error && <p className="mt-1 text-[10px] opacity-70">Áudio indisponível</p>}
  </div>;
}

function WhatsAppVideoMessage({message,organizationId,content}:{
  message:UnionWhatsAppMessage;organizationId:string;content:string;
}){
  const [url,setUrl]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const active=useRef(true);
  const gate=useRef(false);
  const available=Boolean(organizationId&&(message.media_path||message.media_available));
  const name=message.media_name||"Vídeo";
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const getLinks=(force=false)=>getWhatsAppMediaLinks(organizationId,message.conversation_id,message.id,force);
  const open=async()=>{
    if(!available||gate.current)return;
    gate.current=true;setBusy(true);setError("");
    try{
      const links=await getLinks();
      if(active.current)setUrl(links.url);
    }catch(reason){if(active.current)setError(systemErrorMessage(reason,"Não foi possível abrir o vídeo. Tente novamente."));}
    finally{gate.current=false;if(active.current)setBusy(false);}
  };
  return <>
    <div className="space-y-2">
      <WhatsAppVideoPreview name={name} busy={busy} available={available} onOpen={()=>void open()}/>
      {content&&<p className="text-sm leading-5"><WhatsAppFormattedText text={content}/></p>}
      {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
    {url&&<UnionWhatsAppMediaViewer url={url} type="video" name={name}
      onClose={()=>setUrl("")}
      onDocumentAction={(action,owner)=>actOnSharedDocument(action,owner,()=>getLinks())}/>}
  </>;
}

export function MessageBody({ message, organizationId, onMediaLoad, onSaveSticker, stickerSaved = false, onStartContactConversation, onLinkContactToOrder }: {
  message: UnionWhatsAppMessage; organizationId: string; onMediaLoad?: () => void;
  /** Só informado com a permissão de nova conversa; sem ela o cartão não oferece ação de conversa. */
  onStartContactConversation?: (name: string, phone: string) => void;
  /** Só informado com permissão para criar contatos no cadastro; não cria conversa nem protocolo. */
  onLinkContactToOrder?: (name: string, phone: string) => void;
  onSaveSticker?: (message:UnionWhatsAppMessage)=>void;
  stickerSaved?: boolean;
}) {
  const [mediaUrl, setMediaUrl] = useState("");
  const imageRetry=useRef(false);
  const documentActionInFlight=useRef(false);
  const [documentAction,setDocumentAction]=useState<"open"|"download"|null>(null);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaError, setMediaError] = useState("");
  const [mediaRequested,setMediaRequested]=useState(false);
  const mediaTargetRef=useRef<HTMLDivElement|null>(null);
  const mediaRequestInFlight=useRef(false);
  const [stickerZoom,setStickerZoom]=useState(false);
  const [imageZoom,setImageZoom]=useState(false);
  useEffect(()=>{setImageZoom(false);setStickerZoom(false);},[message.id]);
  const hasStoredMedia = Boolean(message.media_path || message.media_available);
  const loadMedia = useCallback(async (force=false) => {
    if (!hasStoredMedia || mediaRequestInFlight.current || !organizationId) return;
    mediaRequestInFlight.current=true;
    setMediaLoading(true);
    setMediaError("");
    try {
      const data=await getWhatsAppMediaLinks(organizationId,message.conversation_id,message.id,force);
      setMediaUrl(data.url);
    }catch(reason){
      setMediaError(systemErrorMessage(reason,"Não foi possível abrir o arquivo."));
    }finally{
      mediaRequestInFlight.current=false;
      setMediaLoading(false);
    }
  },[message.id,message.conversation_id,message.message_type,organizationId,hasStoredMedia]);

  // Fotos e figurinhas são consultadas quando estiverem próximas da área visível,
  // evitando um download simultâneo para cada imagem do histórico.
  useEffect(()=>{
    setMediaUrl("");setMediaError("");setMediaRequested(false);
    imageRetry.current=false;
    if(!hasStoredMedia || !(["image","sticker","audio"].includes(message.message_type) ||
      (message.message_type==="file" && message.media_mime?.startsWith("audio/"))))return;
    const element=mediaTargetRef.current;
    if(!element || typeof IntersectionObserver==="undefined"){setMediaRequested(true);return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){setMediaRequested(true);observer.disconnect();}
    },{rootMargin:"150px"});
    observer.observe(element);
    return()=>observer.disconnect();
  },[message.id,hasStoredMedia,message.message_type,message.media_mime,organizationId]);
  useEffect(()=>{if(mediaRequested)void loadMedia();},[mediaRequested,loadMedia]);
  const actOnDocument=async(action:"open"|"download",owner:Window)=>{
    if(documentActionInFlight.current||!hasStoredMedia||!organizationId)return;
    const popup=action==="open"?owner.open("","_blank"):null;
    if(action==="open"&&!popup){setMediaError("Permita pop-ups para abrir o documento.");return;}
    if(popup){popup.opener=null;popup.document.title="Abrindo documento";popup.document.body.textContent="Abrindo documento...";}
    documentActionInFlight.current=true;setDocumentAction(action);setMediaError("");
    const getLinks=(force:boolean)=>getWhatsAppMediaLinks(organizationId,message.conversation_id,message.id,force);
    try{
      const links=await getLinks(false);
      const isPdf=String(message.media_mime||links.mime||"").toLowerCase().startsWith("application/pdf")||/\.pdf$/i.test(message.media_name||links.filename||"");
      if(popup&&!isPdf){
        // Do not create same-origin blob pages for arbitrary active content.
        if(!popup.closed)popup.location.replace(links.url);
      }else{
        const result=await getWhatsAppDocument(organizationId,message.conversation_id,message.id,message.media_name,message.media_mime);
        if(popup){
          if(popup.closed)return;
          const localUrl=URL.createObjectURL(result.blob);
          popup.location.replace(localUrl);
          const release=privateMediaCache.trackRelease(()=>{
            owner.clearInterval(timer);URL.revokeObjectURL(localUrl);
            if(!popup.closed)popup.close();
          });
          const timer=owner.setInterval(()=>{if(popup.closed)release();},5000);
        }else saveDocumentBlob(result.blob,result.name,owner);
      }
    }catch(reason){
      if(popup&&!popup.closed)popup.close();
      setMediaError(systemErrorMessage(reason,"Não foi possível abrir o arquivo."));
    }finally{documentActionInFlight.current=false;setDocumentAction(null);}
  };
  const onImageError=()=>{
    privateMediaCache.invalidate(whatsappMediaKey(organizationId,message.conversation_id,message.id));
    if(!imageRetry.current){imageRetry.current=true;void loadMedia(true);return;}
    setMediaUrl("");
    setMediaError("Imagem não carregada. Tente novamente.");
  };

  if(message.message_type==="audio" ||
    (message.message_type==="file" && message.media_mime?.startsWith("audio/"))) {
    return <WhatsAppVoicePlayer src={mediaUrl} loading={mediaLoading} error={mediaError}
      onRetry={()=>void loadMedia(true)}/>;
  }
  // The operator's name is displayed internally above the bubble instead of
  // duplicating the WhatsApp-facing signature inside the CRM history.
  const signature=message.direction==="outgoing" && message.sender_name
    ? "*"+message.sender_name+"*" : "";
  const content=signature && message.body_text===signature ? "" :
    signature && message.body_text.startsWith(signature+"\n\n")
      ? message.body_text.slice(signature.length+2) : message.body_text;
  if (message.message_type === "text" || message.message_type === "unknown") {
    return <p className="text-sm leading-5"><WhatsAppFormattedText text={content || "Mensagem"}/></p>;
  }
  if(message.message_type==="video" || (message.message_type==="file" && message.media_mime?.startsWith("video/"))){
    return <WhatsAppVideoMessage key={organizationId+":"+message.conversation_id+":"+message.id}
      message={message} organizationId={organizationId} content={content}/>;
  }
  if (message.message_type === "contact") {
    return <WhatsAppContactCards body={message.body_text} onStartConversation={onStartContactConversation} onLinkToOrder={onLinkContactToOrder}/>;
  }
  if (message.message_type === "location") {
    const position=parseWhatsAppLocation(message.body_text);
    return <div className="flex max-w-[320px] items-start gap-3 rounded-lg border border-border/70 bg-background/40 p-3">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <MapPin size={19}/>
      </span>
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm font-semibold">{position?.name || "Localização compartilhada"}</p>
        {position?.address && <p className="break-words text-xs text-muted-foreground">{position.address}</p>}
        {position ?
          <a href={position.mapsUrl} target="_blank" rel="noopener noreferrer"
            className="inline-block text-xs font-semibold text-primary underline-offset-2 hover:underline">
            Abrir no Google Maps
          </a> :
          <p className="text-xs text-muted-foreground">
            Coordenadas não disponíveis nesta mensagem. Solicite o reenvio da localização.
          </p>}
      </div>
    </div>;
  }
  if(message.message_type==="sticker"){
    return <>
      <div ref={mediaTargetRef} className="flex w-fit max-w-[130px] flex-col gap-1.5">
      {mediaUrl ? <button type="button" onClick={()=>setStickerZoom(true)}
        aria-label="Ampliar figurinha" title="Ampliar figurinha" className="block w-fit">
        <img src={mediaUrl} alt="Figurinha do WhatsApp" loading="lazy" decoding="async"
          onLoad={onMediaLoad} onError={onImageError} className="block max-h-[124px] max-w-[120px] object-contain"/>
      </button> : mediaLoading ? <div role="status" aria-label="Carregando figurinha"
        className="flex h-[70px] w-[100px] items-center justify-center">
        <LoaderCircle size={18} className="animate-spin text-muted-foreground"/>
      </div> : <div className="inline-flex items-center gap-1.5 rounded-lg bg-card/80 px-2 py-1.5 text-[11px] text-muted-foreground">
        <Sticker size={15}/>
        <span>{hasStoredMedia?"Figurinha indisponível":"Figurinha não sincronizada"}</span>
        {hasStoredMedia && <button type="button" onClick={()=>void loadMedia()}
          className="text-primary underline underline-offset-2">Tentar novamente</button>}
      </div>}
      {mediaUrl && onSaveSticker &&
        <div className="flex h-4 items-center text-muted-foreground">
          {stickerSaved ?
            <span role="status" aria-label="Figurinha salva na coleção" title="Salva na coleção da empresa"
              className="inline-flex h-4 w-4 items-center justify-center text-amber-500">
              <Star size={13} fill="currentColor" strokeWidth={1.6}/>
            </span> :
            <button type="button" onClick={()=>onSaveSticker(message)}
              aria-label="Salvar figurinha" title="Salvar figurinha na empresa"
              className="inline-flex h-4 items-center gap-0.5 text-[9px] leading-none hover:text-primary">
              <Star size={11} strokeWidth={1.8}/><span>Salvar</span>
            </button>}
        </div>}
      {mediaError && <span role="alert" className="text-[10px] text-red-600">{mediaError}</span>}
      </div>
      {stickerZoom && mediaUrl && <UnionWhatsAppMediaViewer url={mediaUrl} name="Figurinha do WhatsApp" type="sticker" onClose={()=>setStickerZoom(false)}/>}
    </>;
  }
  const mediaIcons = { image:ImageIcon, video:FileText, audio:Volume2, file:FileText,
    location:FileText, contact:FileText, sticker:ImageIcon };
  const Icon = (mediaIcons as Record<string, typeof FileText>)[message.message_type] || FileText;
  const label = ({image:"Imagem", video:"Vídeo", audio:"Áudio", file:"Documento",
    location:"Localização", contact:"Contato",sticker:"Figurinha"} as Record<string,string>)[message.message_type] || "Mensagem";
  return <>
    <div ref={mediaTargetRef} className="space-y-2">
    {mediaUrl && message.message_type==="image" && <button type="button"
      onClick={()=>setImageZoom(true)} aria-label="Visualizar imagem na conversa"
      title="Ampliar imagem" className="block max-w-full overflow-hidden rounded-md text-left">
      <img src={mediaUrl} alt={message.media_name || "Imagem do WhatsApp"}
        onLoad={onMediaLoad} onError={onImageError} loading="lazy"
        className="max-h-80 w-auto max-w-full rounded-md object-contain"/>
    </button>}

    {hasStoredMedia && message.message_type === "file" && <div className="flex min-w-0 max-w-full items-center gap-2 rounded-md border border-border/70 px-2.5 py-2 text-xs">
      <FileText size={14} className="shrink-0"/>
      <button type="button" disabled={Boolean(documentAction)} onClick={event=>void actOnDocument("open",event.currentTarget.ownerDocument.defaultView||window)}
        title={message.media_name||"Abrir documento"}
        className="min-w-0 break-all text-left !text-xs font-semibold leading-4 hover:underline disabled:opacity-50">{documentAction==="open"?"Abrindo...":"Abrir "+(message.media_name||"documento")}</button>
      <button type="button" disabled={Boolean(documentAction)} onClick={event=>void actOnDocument("download",event.currentTarget.ownerDocument.defaultView||window)}
        className="shrink-0 !text-xs font-semibold leading-4 hover:underline disabled:opacity-50">{documentAction==="download"?"Baixando...":"Baixar"}</button>
    </div>}
    {!mediaUrl && !(hasStoredMedia && message.message_type==="file") && (mediaLoading ?
      <div role="status" aria-label="Carregando arquivo" className="flex min-h-9 items-center justify-center">
        <LoaderCircle size={18} className="animate-spin text-muted-foreground"/>
      </div> :
      <div className="flex items-center gap-2 text-sm">
        <Icon size={17}/>
        <span className="font-semibold">{message.media_name || label}</span>
        {hasStoredMedia && <button type="button" onClick={() => void loadMedia()}
          className="text-xs font-semibold text-primary underline-offset-2 hover:underline">
          Abrir
        </button>}
        {!hasStoredMedia && <span className="text-[10px] opacity-70" title="Esta mensagem não contém os dados necessários para recuperar o anexo. Solicite o reenvio do arquivo.">(arquivo indisponível · solicite reenvio)</span>}
      </div>)}
    {content && <p className="text-sm leading-5"><WhatsAppFormattedText text={content}/></p>}
    {mediaError && <p role="alert" className="text-xs text-red-600">{mediaError}</p>}
    </div>
    {imageZoom && mediaUrl && <UnionWhatsAppMediaViewer url={mediaUrl} type="image"
      reuseImageCache onRefreshImage={()=>loadMedia(true)}
      name={message.media_name||"Imagem"} onClose={()=>setImageZoom(false)}/>}
  </>;
}

function WhatsAppIcon({size=19}:{size?:number}={}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.966-.273-.099-.471-.149-.67.149-.198.297-.768.966-.94 1.164-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.76-1.653-2.057-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.173.198-.298.297-.496.099-.198.05-.372-.025-.52-.074-.15-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.01-.372-.012-.57-.012s-.52.074-.793.372-1.04 1.016-1.04 2.479 1.065 2.875 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.71.306 1.263.489 1.695.625.712.226 1.36.194 1.872.118.571-.085 1.758-.718 2.006-1.412.248-.694.248-1.289.173-1.412-.074-.124-.272-.198-.57-.347zm-5.43 7.287h-.003a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.999-3.648-.236-.374a9.86 9.86 0 01-1.51-5.262c.002-5.442 4.429-9.87 9.874-9.87a9.81 9.81 0 016.986 2.895 9.81 9.81 0 012.89 6.99c-.002 5.444-4.43 9.87-9.866 9.87zm8.405-18.284A11.8 11.8 0 0012.04 0C5.495 0 .169 5.325.166 11.87a11.8 11.8 0 001.586 5.925L.064 23.968l6.318-1.657a11.86 11.86 0 005.653 1.44h.005c6.545 0 11.872-5.325 11.875-11.87a11.81 11.81 0 00-3.468-8.396z"/>
  </svg>;
}
export function UnionWhatsAppInboxPage({ onBack, onConfigure, onOpenSection, settingsOpen = false, onOpenCustomer, onOpenOrder, embedded = false, embeddedFullControls = false, compactSignatureControls = false, initialConversationId, onEmbeddedReady, onChangeRecipient, detachedWindow = false, orderDocumentOptions, orderDocumentsLoading=false, onPrepareOrderDocument, sourceOrderId, onEmbeddedNewOrder, embeddedNewOrderDisabled=false, initialMessage, onNotificationSent, embeddedDraft, shortcutToken, orderContactBlocked=false, orderContactFeedback }: {
  onBack: () => void; onConfigure: () => void; onOpenSection?: (section: "configuration"|"connections") => void; settingsOpen?: boolean; onOpenCustomer?: (customerId:string) => void; onOpenOrder?: (orderId:string) => void;
  embedded?: boolean; embeddedFullControls?: boolean; compactSignatureControls?:boolean; initialConversationId?: string | null;
  onEmbeddedReady?: (ready: "conversation" | "fallback") => void;
  onChangeRecipient?: () => void;
  initialMessage?:string;
  /** Read-only recipient resolved by the OS modal; the parent owns first send. */
  shortcutToken?:string;
  embeddedDraft?: {phone:string;name:string;starting:boolean;error:string;avatarIdentity?:{organizationId:string;accountPhone:string;chatJid:string;conversationId:null}|null;onSend:(message:string,attachment?:File|null,orderAttachment?:WhatsAppOrderAttachment|null)=>Promise<void>;onEditMessage:()=>void};
  onNotificationSent?:(conversationId:string,providerMessageId:string)=>void;
  /** The detached browser window uses a desktop composer at tablet widths. */
  detachedWindow?: boolean;
  orderDocumentOptions?: Array<{id:string;label:string}>;
  orderDocumentsLoading?: boolean;
  onPrepareOrderDocument?: (templateId:string) => Promise<File>;
  sourceOrderId?: string;
  orderContactBlocked?:boolean;
  orderContactFeedback?:ReactNode;
  onEmbeddedNewOrder?: () => void;
  embeddedNewOrderDisabled?: boolean;
}) {
  const { activeOrganizationId, hasPermission, user, profile } = useAuth();
  const futureQueryClient=useQueryClient();
  const sharedActivity = useWhatsAppActivity();
  const location = useLocation();
  const canView = hasPermission("whatsapp.inbox.view");
  // Personalização por operador + empresa, no próprio navegador (não são permissões).
  const preferenceScope=[activeOrganizationId||"",user?.id||""].join(":");
  const [standaloneStaffRole,setStandaloneStaffRole]=useState<{scope:string;role:WhatsAppStaffRole}>({scope:preferenceScope,role:null});
  const staffRole:WhatsAppStaffRole=sharedActivity
    ? sharedActivity.staffRole
    : standaloneStaffRole.scope===preferenceScope ? standaloneStaffRole.role : null;
  const canUseAttendancePreferences=canManageAttendanceDisplayPreferences(staffRole);
  const [storedAttendancePreferences,setStoredAttendancePreferences]=useState(()=>({
    scope:preferenceScope,values:readAttendanceDisplayPreferences(activeOrganizationId,user?.id),
  }));
  useEffect(()=>{
    setStoredAttendancePreferences({
      scope:preferenceScope,
      values:readAttendanceDisplayPreferences(activeOrganizationId,user?.id),
    });
  },[preferenceScope,activeOrganizationId,user?.id]);
  // O perfil Operador sempre usa os padrões. Preferências antigas de um gestor
  // rebaixado nunca substituem a marcação de leitura normal desse perfil.
  const attendancePreferences=storedAttendancePreferences.scope===preferenceScope
    ? canUseAttendancePreferences
      ? storedAttendancePreferences.values : DEFAULT_ATTENDANCE_DISPLAY_PREFERENCES
    : null;
  const updateAttendancePreference=(key:keyof AttendanceDisplayPreferences,checked:boolean)=>{
    if(!canUseAttendancePreferences||!activeOrganizationId||!user?.id||!attendancePreferences)return;
    const next={...attendancePreferences,[key]:checked};
    saveAttendanceDisplayPreferences(activeOrganizationId,user.id,next);
    setStoredAttendancePreferences({scope:preferenceScope,values:next});
  };
  const [capabilities,setCapabilities] = useState<Record<string,boolean>>({});
  const canAction=(key:string)=>capabilities[key]===true;
  const canSend=canAction("send");
  const canManage=canAction("view_all");
  // Contagem indexada apenas para gestores; preserva Realtime e nao consulta mensagens.
  const availableFutureOpportunities=useQuery({
    queryKey:[...futureOpportunityQueryKey(activeOrganizationId||""),"available-consented"],
    queryFn:()=>countAvailableFutureOpportunities(activeOrganizationId!),
    enabled:Boolean(!embedded&&canView&&canManage&&activeOrganizationId),
    staleTime:180_000,refetchInterval:300_000,refetchIntervalInBackground:false,
    refetchOnWindowFocus:false,retry:false,
  });
  const [conversations, setConversations] = useState<UnionWhatsAppConversation[]>([]);
  const [messageSnapshot,setMessageSnapshot]=useState<{scope:string;items:UnionWhatsAppMessage[]}|null>(null);
  const [messagesHasMore,setMessagesHasMore]=useState(false);
  const [messagesOlderLoading,setMessagesOlderLoading]=useState(false);
  const messageCursorRef=useRef<UnionWhatsAppMessageCursor|null>(null);
  const [protocolFilter,setProtocolFilter] = useState<{id:string;label:string}|null>(null);
  const [chatProtocolMarkers,setChatProtocolMarkers] = useState<{scope:string;items:UnionWhatsAppProtocolMarker[]}|null>(null);
  const [protocolsOpen,setProtocolsOpen] = useState(false);
  const [protocolsLoading,setProtocolsLoading] = useState(false);
  const [protocolsMoreLoading,setProtocolsMoreLoading] = useState(false);
  const [protocols,setProtocols] = useState<UnionWhatsAppProtocol[]>([]);
  const [protocolsHasMore,setProtocolsHasMore]=useState(false);
  const [protocolsPage,setProtocolsPage]=useState(0);
  const [protocolsVisiblePage,setProtocolsVisiblePage]=useState(0);
  const [protocolsCursor,setProtocolsCursor]=useState<UnionWhatsAppMessageCursor|null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedFallback,setSelectedFallback]=useState<UnionWhatsAppConversation|null>(null);
  const [fallbackErrorId,setFallbackErrorId]=useState<string|null>(null);
  const [fallbackRetry,setFallbackRetry]=useState(0);
  const [filter, setFilter] = useState<Filter>("waiting");
  const [query, setQuery] = useState("");
  const [debouncedQuery,setDebouncedQuery]=useState("");
  const [conversationPage,setConversationPage]=useState(0);
  const [conversationHasMore,setConversationHasMore]=useState(false);
  const [conversationTotal,setConversationTotal]=useState<number|null>(null);
  const [conversationPageLoading,setConversationPageLoading]=useState(true);
  const [conversationLoadMoreFailed,setConversationLoadMoreFailed]=useState(false);
  const [conversationFade,setConversationFade]=useState(false);
  const conversationListRef=useRef<HTMLDivElement>(null);
  const conversationRequestPendingRef=useRef(false);
  const [conversationStatusMenuOpen,setConversationStatusMenuOpen]=useState(false);
  const [conversationCounts,setConversationCounts]=useState<UnionWhatsAppConversationCounts>({
    waiting:0,in_att:0,forwarded:0,finished:0,total:0,unread:0,unanswered:0,
  });
  useEffect(()=>{
    const timer=window.setTimeout(()=>{if(query.trim()!==debouncedQuery){setConversationPage(0);setDebouncedQuery(query.trim());}},300);
    return()=>window.clearTimeout(timer);
  },[query,debouncedQuery]);
  const [readyAccount,setReadyAccount] = useState<string|null>(null);
  const [clockNow,setClockNow] = useState(()=>Date.now());
  const [documentVisible,setDocumentVisible]=useState(()=>document.visibilityState==="visible");
  useEffect(()=>{
    const handle=()=>setDocumentVisible(document.visibilityState==="visible");
    document.addEventListener("visibilitychange",handle);
    return()=>document.removeEventListener("visibilitychange",handle);
  },[]);
  const [queueSettings,setQueueSettings]=useState<UnionWhatsAppQueueSettings>(DEFAULT_WHATSAPP_QUEUE_SETTINGS);
  // Um snapshot compacto por empresa. Não abre outra conexão Realtime.
  const businessClock=useQuery<{
    configured:boolean;company_open:boolean|null;departments:Record<string,boolean|null>;
  }>({
    queryKey:["whatsapp","business-clock",activeOrganizationId],
    queryFn:async()=>{
      const {data,error}=await supabase.rpc("union_whatsapp_business_clock",{p_org:activeOrganizationId!});
      if(error)throw error;
      return data as {configured:boolean;company_open:boolean|null;departments:Record<string,boolean|null>};
    },
    enabled:Boolean(activeOrganizationId&&canView&&!embedded),
    staleTime:120_000,refetchInterval:180_000,refetchIntervalInBackground:false,
    refetchOnWindowFocus:false,retry:false,
  });
  const [routingLoading,setRoutingLoading]=useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesResolvedId,setMessagesResolvedId]=useState<string|null>(null);
  const [messagesErrorId,setMessagesErrorId]=useState<string|null>(null);
  const [historyUnavailableId,setHistoryUnavailableId]=useState<string|null>(null);
  const lastFeedbackRef = useRef<{message:string;at:number}|null>(null);
  const reportError = useCallback((message:string) => {
    if (!message) return;
    const now = Date.now();
    if (lastFeedbackRef.current?.message === message && now-lastFeedbackRef.current.at < 6000) return;
    lastFeedbackRef.current = {message,at:now};
    notifyAdmin(message,"error");
  },[]);

  const [draft, setDraft] = useState("");
  const notificationDraftLoaded=useRef(false);
  const [replyTarget,setReplyTarget] = useState<UnionWhatsAppMessage|null>(null);
  const swipeReplyRef=useRef<{id:string;x:number;y:number}|null>(null);
  const [highlightQuotedId,setHighlightQuotedId]=useState<string|null>(null);
  useEffect(()=>{
    setReplyTarget(null);setHighlightQuotedId(null);
  },[selectedId]);
  useEffect(()=>{
    if(!highlightQuotedId)return;
    const timeout=window.setTimeout(()=>setHighlightQuotedId(null),1700);
    return()=>window.clearTimeout(timeout);
  },[highlightQuotedId]);
  const [runningAction, setRunningAction] = useState<UnionWhatsAppInboxAction | null>(null);
  const [optimisticFinish,setOptimisticFinish]=useState<{id:string;organizationId:string;account:string|null}|null>(null);
  const attendanceActionGate=useRef(false);
  const finishedSendRef=useRef<{key:string;id:string}|null>(null);
  const finishedSendGate=useRef<object|null>(null);
  const [finishedFirstMessage,setFinishedFirstMessage] = useState("");
  const [finishedStartError,setFinishedStartError] = useState("");
  const [sendingFinishedMessage,setSendingFinishedMessage] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [actionPanel, setActionPanel] = useState<"actions"|"quick"|"documents"|"images"|null>(null);
  const [quickReplies,setQuickReplies] = useState<WhatsAppQuickReply[]>([]);
  const [quickReplyHasOperator,setQuickReplyHasOperator]=useState(false);
  const [quickLoading,setQuickLoading] = useState(false);
  const [quickError,setQuickError] = useState("");
  const [documentPreparing,setDocumentPreparing] = useState<string|null>(null);
  const [orderImagePreparing,setOrderImagePreparing]=useState(false);
  const orderImageGate=useRef<object|null>(null);
  const orderAttachmentRef=useRef<WhatsAppOrderAttachment|null>(null);
  const actionPanelRef=useRef<HTMLDivElement|null>(null);
  const [stickerOpen,setStickerOpen]=useState(false);
  const [stickers,setStickers]=useState<UnionWhatsAppSavedSticker[]>([]);
  const [savedStickerMessageIds,setSavedStickerMessageIds]=useState<Set<string>>(()=>new Set());
  const stickerSaveInFlightRef=useRef(new Set<string>());
  const favoriteToggleInFlightRef=useRef(new Set<string>());
  const stickerSavedScopeRef=useRef("");
  const [stickerLoading,setStickerLoading]=useState(false);
  const [stickerBusy,setStickerBusy]=useState<string|null>(null);
  const stickerFileInputRef=useRef<HTMLInputElement|null>(null);
  const [attachment, setAttachment] = useState<File | null>(null);
  const [mobileMediaQueue,setMobileMediaQueue]=useState<Array<{scope:string;file:File}>>([]);
  const [mediaPreview, setMediaPreview] = useState<string | null>(null);
  const [imageOptimizing, setImageOptimizing] = useState(false);
  const optimizeSeq = useRef(0);
  const previewUrls = useRef(createMediaPreviewUrls()).current;
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const cameraPhotoRef = useRef<HTMLInputElement | null>(null);
  const cameraVideoRef = useRef<HTMLInputElement | null>(null);
  const compactConversation = useCompactWhatsAppLayout();
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const discardRecordingRef = useRef(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [routingOpen, setRoutingOpen] = useState(false);
  const [routingMode,setRoutingMode] = useState<"operator"|"department">("operator");
  const [targetDepartmentId,setTargetDepartmentId] = useState("");
  const [departments,setDepartments] = useState<Array<{id:string;name:string;is_active:boolean}>>([]);
  const [departmentFilter,setDepartmentFilter] = useState("all");
  const [operatorFilter,setOperatorFilter] = useState("all");
  const [operatorChoices,setOperatorChoices] = useState<Array<{id:string;name:string}>>([]);
  const [operatorCounts,setOperatorCounts]=useState<Record<string,number>>({});
  const [operatorChoicesLoading,setOperatorChoicesLoading] = useState(false);
  const operatorChoicesCacheRef=useRef<{scope:string;loadedAt:number}|null>(null);
  const [ordersOpen,setOrdersOpen] = useState(false);
  const [orderSearch,setOrderSearch]=useState("");
  const [ordersLoading,setOrdersLoading]=useState(false);
  const [ordersSearched,setOrdersSearched]=useState(false);
  const [orderSearchError,setOrderSearchError]=useState("");
  const ordersRequestRef=useRef(0);
  const [possibleOrders,setPossibleOrders] = useState<Array<{id:string;os_number:string;created_at:string;customer_name?:string;same_registered_number?:boolean;already_linked?:boolean}>>([]);
  const [linkedOrders,setLinkedOrders]=useState<Array<{id:string;os_number:string;created_at:string;customer_name?:string}>>([]);
  const [savingOrder,setSavingOrder] = useState(false);
  const [handoffs,setHandoffs] = useState<Array<{id:string;protocol_id:string|null;action:string;actor_id:string;to_user_id:string|null;to_department_id:string|null;created_at:string}>>([]);
  const [newConversationOpen, setNewConversationOpen] = useState(false);
  const [contactsOpen,setContactsOpen] = useState(false);
  const [groupConversationsOpen,setGroupConversationsOpen] = useState(false);
  const [editContactId,setEditContactId]=useState<string|null>(null);
  const [contactDetailsOpen,setContactDetailsOpen]=useState(false);
  const [opportunitiesOpen,setOpportunitiesOpen]=useState(false);
  const [attendanceMenuOpen,setAttendanceMenuOpen]=useState(false);
  const [attendanceViewExpanded,setAttendanceViewExpanded]=useState(false);
  useEffect(()=>{setOpportunitiesOpen(false);setAttendanceMenuOpen(false);setAttendanceViewExpanded(false);},[activeOrganizationId]);
  const [opportunityCreateOpen,setOpportunityCreateOpen]=useState(false);
  useEffect(()=>setOpportunityCreateOpen(false),[selectedId,activeOrganizationId]);
  const closeContactDetails=useCallback(()=>setContactDetailsOpen(false),[]);
  useEffect(()=>setContactDetailsOpen(false),[selectedId]);
  const [newPhone, setNewPhone] = useState("");
  const [newName, setNewName] = useState("");
  const [starting, setStarting] = useState(false);
  const [newConversationDraft,setNewConversationDraft]=useState<{org:string;channel:string;account:string;phone:string;name:string;avatarUrl:string|null;existingId:string|null}|null>(null);
  const newDraftRef=useRef(newConversationDraft);
  newDraftRef.current=newConversationDraft;
  const [newDraftError,setNewDraftError]=useState("");
  const firstNewSendRef=useRef<{key:string;id:string}|null>(null);
  const newStartGate=useRef(false);
  const [checkingNumber, setCheckingNumber] = useState(false);
  const [numberNotice, setNumberNotice] = useState("");
  const [numberError, setNumberError] = useState("");
  const [verifiedContact,setVerifiedContact]=useState<{
    phone:string;name:string;avatarUrl:string|null;nameSource:"agenda"|"agenda_whatsapp"|"conversa"|"whatsapp"|null;
  }|null>(null);
  const numberCheckSequence=useRef(0);
  const [members, setMembers] = useState<Array<{id:string;name:string}>>([]);
  const [targetUserId, setTargetUserId] = useState("");
  const [participantsOpen,setParticipantsOpen] = useState(false);
  const [participants,setParticipants] = useState<UnionWhatsAppParticipant[]>([]);
  // Preserve the last verified membership while revalidating realtime updates.
  const [participantsResolvedId,setParticipantsResolvedId]=useState<string|null>(null);
  const [participantsErrorId,setParticipantsErrorId]=useState<string|null>(null);
  const [participantsRevision,setParticipantsRevision] = useState(0);
  const [participantsBusy,setParticipantsBusy] = useState(false);
  const [participantUserId,setParticipantUserId] = useState("");
  const [requestOpen,setRequestOpen] = useState(false);
  const [requestProtocol,setRequestProtocol] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const messagesContentRef = useRef<HTMLDivElement | null>(null);
  const [floatingDayKey,setFloatingDayKey]=useState<string|null>(null);
  const [showFloatingDay,setShowFloatingDay]=useState(false);
  const floatingDayFrameRef=useRef<number|null>(null);
  const floatingDayTimerRef=useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>{
    setFloatingDayKey(null);setShowFloatingDay(false);
  },[selectedId,protocolFilter?.id]);
  useEffect(()=>()=> {
    if(floatingDayFrameRef.current!==null)window.cancelAnimationFrame(floatingDayFrameRef.current);
    if(floatingDayTimerRef.current!==null)window.clearTimeout(floatingDayTimerRef.current);
  },[]);
  const chatScrollReadyRef = useRef(false);
  const messageHistoryLoadedRef = useRef(false);
  const followLatestRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  type PendingEntry = { id: string; conversationId: string; organizationId: string; text: string; previewUrl?:string;
    quoted?:{providerId:string;text:string;type:string;direction:"incoming"|"outgoing"};
    status: "sending" | "sent" | "unknown" | "failed"; providerMessageId?: string;
    error?: string; sentAt: string; fileName?: string; mediaType?: string };
  const [pending, setPending] = useState<PendingEntry[]>([]);
  const pendingMediaPreviewUrlsRef=useRef(new Set<string>());
  useEffect(()=>{
    const retained=new Set(pending.map(item=>item.previewUrl).filter((url):url is string=>Boolean(url)));
    for(const url of pendingMediaPreviewUrlsRef.current){
      if(!retained.has(url)){previewUrls.release(url);pendingMediaPreviewUrlsRef.current.delete(url);}
    }
  },[pending]);
  useEffect(()=>()=>{
    for(const url of pendingMediaPreviewUrlsRef.current)previewUrls.release(url);
    pendingMediaPreviewUrlsRef.current.clear();
    optimizeSeq.current++;
    previewUrls.clear();
  },[previewUrls]);
  const sendingIds = useRef(new Set<string>());
  const submitGateRef = useRef(false);
  // Preserve the same request ID if a network timeout leaves delivery uncertain.
  // Regenerating it automatically would risk sending the same message twice.
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // Keep the composer readable on phones/tablets without making the chat
  // jump for short messages. The textarea grows until four lines, then scrolls.
  useLayoutEffect(()=>{
    const field=inputRef.current;
    if(!field)return;
    field.style.height="48px";
    field.style.height=Math.min(Math.max(field.scrollHeight,48),132)+"px";
  },[draft,selectedId,newConversationDraft?.phone,finishedFirstMessage]);
  useEffect(() => {
    if(!actionPanel)return;
    const onPointer=(event:PointerEvent)=>{
      if((event.target as Element|null)?.closest?.("[data-crm-media-overlay]"))return;
      if(actionPanelRef.current && !actionPanelRef.current.contains(event.target as Node))setActionPanel(null);
    };
    const onKey=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!event.defaultPrevented)setActionPanel(null);};
    document.addEventListener("pointerdown",onPointer);
    document.addEventListener("keydown",onKey);
    return()=>{document.removeEventListener("pointerdown",onPointer);document.removeEventListener("keydown",onKey);};
  },[actionPanel]);
  useEffect(()=>{setActionPanel(null);setQuickReplies([]);setQuickError("");},[activeOrganizationId]);
  const [channelReady, setChannelReady] = useState<boolean | null>(null);
  // Quantas conexões a empresa já cadastrou: decide entre o assistente inicial (nenhuma) e "Reconectar" (já existe).
  const [connectionCount, setConnectionCount] = useState<number | null>(null);
  const canConfigureChannels = hasPermission("settings.channels.view") || hasPermission("settings.channels.manage");
  useEffect(() => {
    setConnectionCount(null);
    if (embedded || channelReady !== false || !activeOrganizationId || !canConfigureChannels) return;
    let cancelled = false;
    void operateWhatsAppChannel(activeOrganizationId, "list")
      .then(result => { if (!cancelled) setConnectionCount((result.channels || (result.channel ? [result.channel] : [])).length); })
      .catch(() => { if (!cancelled) setConnectionCount(1); });
    return () => { cancelled = true; };
  }, [embedded, channelReady, activeOrganizationId, canConfigureChannels]);
  const emptyMode = emptyChannelMode({ canConfigure: canConfigureChannels, connectionCount });
  const [activeChannelId,setActiveChannelId]=useState<string|null>(null);
  const [activeChannelPhone,setActiveChannelPhone]=useState<string|null>(null);
  // A response and its rendered rows belong to exactly one selected history.
  const selectedMessageScope=canView && channelReady===true && activeOrganizationId && activeChannelId && activeChannelPhone && selectedId
    ? JSON.stringify([user?.id,activeOrganizationId,activeChannelId,activeChannelPhone,selectedId,protocolFilter?.id||null]) : null;
  const selectedMessageScopeRef=useRef(selectedMessageScope);
  selectedMessageScopeRef.current=selectedMessageScope;
  const messages=useMemo(()=>messageSnapshot && messageSnapshot.scope===selectedMessageScope && selectedMessageScope
    ? messageSnapshot.items.filter(item=>item.organization_id===activeOrganizationId && item.conversation_id===selectedId) : [],
    [messageSnapshot,selectedMessageScope,activeOrganizationId,selectedId]);
  useEffect(()=>{
    setFinishedFirstMessage("");setFinishedStartError("");
    finishedSendRef.current=null;finishedSendGate.current=null;setSendingFinishedMessage(false);
    orderImageGate.current=null;setOrderImagePreparing(false);setActionPanel(null);
    optimizeSeq.current++;setImageOptimizing(false);setAttachment(null);setMobileMediaQueue([]);
    setMediaPreview(current=>{if(current && !pendingMediaPreviewUrlsRef.current.has(current))previewUrls.release(current);return null;});
  },[selectedId,activeOrganizationId,activeChannelId,activeChannelPhone]);
  useEffect(()=>setGroupConversationsOpen(false),[activeOrganizationId,activeChannelPhone]);
  // O provedor persistente escolhe um único som por mensagem recebida:
  // na conversa aberta usa "conversation"; fora dela usa "notification".
  // Não cria listener Realtime extra nem toca sons ao carregar históricos.
  useEffect(()=>{
    if(!sharedActivity||!selectedId||!canView||channelReady!==true||
       (!embedded&&!sharedActivity.isPageOpen))return;
    return sharedActivity.trackOpenConversation(selectedId);
  },[sharedActivity?.trackOpenConversation,sharedActivity?.isPageOpen,selectedId,
     channelReady,canView,embedded,activeOrganizationId]);

  const [linkedCustomers,setLinkedCustomers] = useState<Record<string,CrmConversationContext>>({});
  const [crmDetailsOpen,setCrmDetailsOpen]=useState(false);
  const [crmRefreshId,setCrmRefreshId]=useState<string|null>(null);
  const [newContact,setNewContact]=useState<{owner:{id:string;name:string}|null;organizationId:string;conversationId:string;loading:boolean;error:string;previewName?:string;launch:number;initialName?:string;initialPhone?:string;orderNumber?:string}|null>(null);
  const [cardOrderLink,setCardOrderLink]=useState<{organizationId:string;name:string;phone:string}|null>(null);
  const contactLaunch=useRef(0);
  const contactOpenRef=useRef(false);
  useEffect(()=>{contactLaunch.current++;contactOpenRef.current=false;setNewContact(null);},[selectedId,activeOrganizationId,activeChannelId,activeChannelPhone]);
  const [intakeContext,setIntakeContext]=useState<{org:string;conversationId?:string}|null>(null);
  // Reuse intake Realtime invalidation; a small foreground-only refresh also handles expired links.
  const activeIntakeCount=useQuery({
    queryKey:["order-intake",activeOrganizationId,user?.id,"active-count"],
    queryFn:()=>countActiveIntakes(activeOrganizationId!),
    enabled:Boolean(!embedded&&canView&&activeOrganizationId&&user?.id&&hasPermission("orders.create")&&hasPermission("orders.view")),
    staleTime:60_000,refetchInterval:120_000,refetchIntervalInBackground:false,refetchOnWindowFocus:true,retry:false,
  });
  useEffect(()=>{if(intakeContext)void loadEmbeddedNewOrder().catch(()=>undefined);},[intakeContext]);
  useEffect(()=>{setIntakeContext(current=>current && (current.org!==activeOrganizationId || (current.conversationId && current.conversationId!==selectedId))?null:current);},[selectedId,activeOrganizationId]);
  const [newOrder,setNewOrder]=useState<{customerId:string|null;customerLookup?:Promise<string|null>;key:string;organizationId:string;opportunityId?:string|null;conversationId?:string;intake?:IntakePrefill}|null>(null);
  const detachedNewOrder=useDetachedOrderEditor();
  const embeddedSwitchGuardRef=useRef<(()=>boolean)|null>(null);
  const newOrderGateRef=useRef(false);
  useEffect(()=>setNewOrder(null),[activeOrganizationId]);
  useEffect(()=>{if(!newOrder&&detachedNewOrder.detached)detachedNewOrder.reintegrate();},[newOrder,detachedNewOrder.detached]);
  useEffect(()=>{setCrmDetailsOpen(false);newOrderGateRef.current=false;},[selectedId,activeOrganizationId]);
  const messageIdentity = useRef(0);
  const olderMessageIdentity=useRef(0);

  const organizationRef = useRef(activeOrganizationId);
  organizationRef.current=activeOrganizationId;
  const accountRef=useRef(activeChannelPhone);
  accountRef.current=activeChannelPhone;
  const listQueryRef=useRef<{filter:UnionWhatsAppInboxFilter;department:string;operator:string;search:string;page:number;viewerId?:string;canViewAll?:boolean;priorityMinutes?:number}>({
    filter:"waiting",department:"all",operator:"all",search:"",page:0,
  });
  listQueryRef.current={filter,department:canManage?departmentFilter:"all",
    operator:canManage && supportsOperatorFilter(filter) ? operatorFilter : "all",
    search:debouncedQuery,page:conversationPage,viewerId:user?.id,canViewAll:canManage,
    priorityMinutes:queueSettings.unanswered_priority_minutes};
  const conversationLoadSeq=useRef(0);
  const contactNameCacheRef=useRef(new Map<string,CachedContactName>());
  const contactNameEpochRef=useRef(0);
  const contactNameVersionRef=useRef(0);
  const contactNamePendingRef=useRef(new Map<string,number>());
  const nameChannelRef=useRef(activeChannelId);
  nameChannelRef.current=activeChannelId;
  const withCachedContactName=(item:UnionWhatsAppConversation)=>applyCachedContactName(item,contactNameCacheRef.current);
  const resetContactNames=()=>{
    contactNameEpochRef.current++;
    contactNamePendingRef.current.clear();
    contactNameCacheRef.current.clear();
  };
  const invalidateContactNames=()=>{
    contactNameEpochRef.current++;
    contactNamePendingRef.current.clear();
    for(const entry of contactNameCacheRef.current.values())entry.expires=0;
  };
  const lastListQueryRef=useRef("");
  // Only retain paginated 50-row results, scoped to the organization,
  // channel, filters and page. Incoming realtime invalidates stale pages.
  const conversationPageCacheRef=useRef(new Map<string,{
    items:UnionWhatsAppConversation[];hasMore:boolean;total:number;savedAt:number;
  }>());
  // As contagens são reutilizadas entre páginas e atualizações realtime.
  const conversationTotalCacheRef=useRef(new Map<string,{total:number;savedAt:number}>());
  const refresh=useCallback(async(silent=false,append=false)=>{
    if(!activeOrganizationId||!activeChannelId||!activeChannelPhone||channelReady!==true||!canView)return;
    if(append && conversationRequestPendingRef.current)return;
    const currentOptions={...listQueryRef.current};
    const currentKey=JSON.stringify([activeOrganizationId,activeChannelId,activeChannelPhone,currentOptions]);
    if(append && lastListQueryRef.current!==currentKey)return;
    const sequence=++conversationLoadSeq.current;
    conversationRequestPendingRef.current=true;
    const options={...currentOptions,page:currentOptions.page+(append?1:0)};
    const queryKey=JSON.stringify([activeOrganizationId,activeChannelId,activeChannelPhone,options]);
    const countKey=JSON.stringify([activeOrganizationId,activeChannelId,activeChannelPhone,
      options.filter,options.department,options.operator,options.search,options.viewerId,options.canViewAll]);
    const cachedTotal=conversationTotalCacheRef.current.get(countKey);
    const includeCount=!cachedTotal || Date.now()-cachedTotal.savedAt>45_000;
    if(!silent || append)setConversationPageLoading(true);
    if(append)setConversationLoadMoreFailed(false);
    try{
      // Count requests are independent: never delay or blank the inbox page
      // just because a global count RPC is slow or times out.
      if(!append)void listUnionWhatsAppConversationCounts(activeOrganizationId,activeChannelId,
        activeChannelPhone,options.priorityMinutes,user?.id).then(counts=>{
          if(sequence===conversationLoadSeq.current &&
            organizationRef.current===activeOrganizationId &&
            accountRef.current===activeChannelPhone)
            setConversationCounts(counts);
        }).catch(()=>undefined);
      // Append only the next batch of 50; reconcile the loaded prefix on refresh.
      const page=await listUnionWhatsAppConversations(activeOrganizationId,
        activeChannelId,activeChannelPhone,{...options,page:append?options.page:0,includeCount:!append&&includeCount});
      if(!append){
        for(let index=1;index<=options.page && page.hasMore;index++){
          if(sequence!==conversationLoadSeq.current)return;
          const next=await listUnionWhatsAppConversations(activeOrganizationId,
            activeChannelId,activeChannelPhone,{...options,page:index,includeCount:false});
          page.items.push(...next.items);
          page.hasMore=next.hasMore;
        }
      }
      if(sequence!==conversationLoadSeq.current ||
        organizationRef.current!==activeOrganizationId||accountRef.current!==activeChannelPhone)return;
      const namesCache=contactNameCacheRef.current;
      const now=Date.now();
      const enriched=page.items.map(item=>applyCachedContactName(item,namesCache));
      const unique=(items:UnionWhatsAppConversation[])=>Array.from(new Map(items.map(item=>[item.id,item])).values());
      setConversations(current=>{
        const merged=unique(append?[...current,...enriched]:enriched);
        return options.filter==="in_att"?merged.sort(latestMessageFirst):merged;
      });
      const total=page.total??cachedTotal?.total??(append?options.page*50+page.items.length:page.items.length);
      if(page.total!==null){
        const totals=conversationTotalCacheRef.current;
        totals.set(countKey,{total,savedAt:Date.now()});
        while(totals.size>25)totals.delete(totals.keys().next().value!);
      }
      setConversationTotal(total);
      const cache=conversationPageCacheRef.current;
      if(!append){
        cache.delete(queryKey);
        if(options.page===0)cache.set(queryKey,{items:unique(enriched),hasMore:page.hasMore,total,savedAt:Date.now()});
        while(cache.size>12)cache.delete(cache.keys().next().value!);
      }
      // Keep the last resolved name while revalidating, deduplicate in-flight lookups.
      const pendingNames=contactNamePendingRef.current;
      const unresolved=page.items.filter(item=>{
        const key=activeOrganizationId+":"+item.id;
        const saved=namesCache.get(key);
        return !item.contact_name_source && (!saved || saved.expires<=now) && !pendingNames.has(key);
      });
      const epoch=contactNameEpochRef.current;
      for(let offset=0;offset<unresolved.length;offset+=100){
        const batch=unresolved.slice(offset,offset+100);
        const version=++contactNameVersionRef.current;
        batch.forEach(item=>pendingNames.set(activeOrganizationId+":"+item.id,version));
        void operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),
          "contact_names_batch",{conversation_ids:batch.map(item=>item.id)})
          .then(result=>{
            if(epoch!==contactNameEpochRef.current ||
               organizationRef.current!==activeOrganizationId ||
               nameChannelRef.current!==activeChannelId ||
               accountRef.current!==activeChannelPhone)return;
            const mapped=new Map((result.display_names||[]).map(item=>[item.id,item.name]));
            let changed=false;
            for(const item of batch){
              const name=mapped.get(item.id);
              if(name && storeConfirmedContactName(namesCache,activeOrganizationId+":"+item.id,name,version))
                changed=true;
            }
            if(changed){
              for(const [key,cachedPage] of cache)cache.set(key,{
                ...cachedPage,items:cachedPage.items.map(item=>applyCachedContactName(item,namesCache)),
              });
              setConversations(current=>current.map(item=>applyCachedContactName(item,namesCache)));
              setSelectedFallback(current=>current?applyCachedContactName(current,namesCache):current);
            }
          }).catch(()=>undefined).finally(()=>{
            for(const item of batch){
              const key=activeOrganizationId+":"+item.id;
              if(pendingNames.get(key)===version)pendingNames.delete(key);
            }
          });
      }
      lastListQueryRef.current=queryKey;
      if(append)setConversationPage(options.page);
      else if(!page.hasMore && options.page>Math.max(0,Math.ceil(page.items.length/50)-1)){
        const lastPage=Math.max(0,Math.ceil(page.items.length/50)-1);
        lastListQueryRef.current=JSON.stringify([activeOrganizationId,activeChannelId,activeChannelPhone,{...options,page:lastPage}]);
        setConversationPage(lastPage);
      }
      setConversationHasMore(page.hasMore);
      setConversationLoadMoreFailed(false);
      
    }catch(reason){
      if(sequence===conversationLoadSeq.current&&organizationRef.current===activeOrganizationId){
        if(append)setConversationLoadMoreFailed(true);
        else reportError(systemErrorMessage(reason,"Não foi possível consultar as conversas."));
      }
    }finally{
      if(sequence===conversationLoadSeq.current){
        conversationRequestPendingRef.current=false;
        setConversationPageLoading(false);
      }
    }
  },[activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,canView,reportError,user?.id]);

  const refreshMessages=useCallback(async(conversationId:string,silent=false)=>{
    if(!activeOrganizationId||!activeChannelId||!activeChannelPhone||channelReady!==true||!canView)return;
    const scope=JSON.stringify([user?.id,activeOrganizationId,activeChannelId,activeChannelPhone,conversationId,protocolFilter?.id||null]);
    // An earlier send or realtime callback can run after a different chat opened.
    // It must not supersede the newer chat's request, even before awaiting.
    if(selectedMessageScopeRef.current!==scope)return;
    const identity=++messageIdentity.current;
    const isCurrent=()=>identity===messageIdentity.current && selectedMessageScopeRef.current===scope;
    if(!silent)setMessagesLoading(true);
    try{
      const page=await listUnionWhatsAppMessages(activeOrganizationId,conversationId,
        activeChannelId,activeChannelPhone,protocolFilter?.id,null,silent&&messageHistoryLoadedRef.current);
      if(!isCurrent())return;
      const items=page.items.filter(item=>item.organization_id===activeOrganizationId && item.conversation_id===conversationId);
      // A realtime refresh can supersede the initial request; it must also unlock the chat.
      if(!silent || !messageHistoryLoadedRef.current){
        messageHistoryLoadedRef.current=true;
        setMessagesResolvedId(conversationId);
        setMessagesErrorId(null);
        setHistoryUnavailableId(page.historyUnavailable?conversationId:null);
      }
      setMessageSnapshot(current=>{
        if(!silent || current?.scope!==scope)return {scope,items};
        const merged=new Map<string,UnionWhatsAppMessage>(current.items.map(item=>[item.id,item]));
        for(const item of items)merged.set(item.id,item);
        return {scope,items:[...merged.values()].sort((a,b)=>
          Date.parse(a.sent_at)-Date.parse(b.sent_at)||a.id.localeCompare(b.id))};
      });
      if(!silent||!messageCursorRef.current){
        messageCursorRef.current=page.nextCursor;
        setMessagesHasMore(page.hasMore);
      }
    }catch(reason){
      if(isCurrent()){
        if(!silent || !messageHistoryLoadedRef.current)setMessagesErrorId(conversationId);
        reportError(systemErrorMessage(reason,"Não foi possível consultar as mensagens."));
      }
    }finally{
      if(isCurrent())setMessagesLoading(false);
    }
  },[activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,canView,protocolFilter?.id,reportError,user?.id]);

  const loadOlderMessages=async()=>{
    if(!selectedId||!activeOrganizationId||!activeChannelId||!activeChannelPhone ||
      !selectedMessageScope||messageSnapshot?.scope!==selectedMessageScope||
      !messagesHasMore||messagesOlderLoading||!messageCursorRef.current)return;
    const scope=selectedMessageScope;
    const cursor={...messageCursorRef.current};
    const threadId=selectedId;
    const identity=messageIdentity.current;
    const olderIdentity=++olderMessageIdentity.current;
    const ownsRequest=()=>olderIdentity===olderMessageIdentity.current && selectedMessageScopeRef.current===scope;
    const isCurrent=()=>ownsRequest() && identity===messageIdentity.current;
    const scroll=scrollRef.current;
    const previousHeight=scroll?.scrollHeight||0;
    const previousTop=scroll?.scrollTop||0;
    followLatestRef.current=false;
    setMessagesOlderLoading(true);
    try{
      const page=await listUnionWhatsAppMessages(activeOrganizationId,threadId,
        activeChannelId,activeChannelPhone,protocolFilter?.id,cursor);
      if(!isCurrent())return;
      const items=page.items.filter(item=>item.organization_id===activeOrganizationId && item.conversation_id===threadId);
      setMessageSnapshot(current=>{
        if(current?.scope!==scope)return current;
        const joined=new Map<string,UnionWhatsAppMessage>();
        for(const item of [...items,...current.items])joined.set(item.id,item);
        return {scope,items:[...joined.values()].sort((a,b)=>
          Date.parse(a.sent_at)-Date.parse(b.sent_at)||a.id.localeCompare(b.id))};
      });
      messageCursorRef.current=page.nextCursor;
      setMessagesHasMore(page.hasMore);
      requestAnimationFrame(()=>{
        if(!isCurrent())return;
        const area=scrollRef.current;
        if(area)area.scrollTop=area.scrollHeight-previousHeight+previousTop;
      });
    }catch(reason){
      if(isCurrent())reportError(systemErrorMessage(reason,"Não foi possível carregar mensagens anteriores."));
    }finally{if(ownsRequest())setMessagesOlderLoading(false);}
  };

  useEffect(() => {
    conversationLoadSeq.current++;
    lastListQueryRef.current="";
    conversationPageCacheRef.current.clear();
    conversationTotalCacheRef.current.clear();
    setConversationTotal(null);
    resetContactNames();
    setConversations([]);
    setMessagesHasMore(false);messageCursorRef.current=null;setMessagesOlderLoading(false);
    setConversationHasMore(false);
    setConversationPage(0);
    setQuery("");
    setDebouncedQuery("");
    setConversationCounts({waiting:0,in_att:0,forwarded:0,finished:0,total:0,unread:0,unanswered:0});
    setMessageSnapshot(null);
    setProtocolFilter(null);
    setProtocolsOpen(false);
    setProtocols([]);
    setLinkedCustomers({});
    setSelectedId(null);
    setSelectedFallback(null);
    setFilter("waiting");
    setDraft("");
    optimizeSeq.current++;
    setImageOptimizing(false);
    previewUrls.clear();
    setAttachment(null);
    setMediaPreview(null);
    setPending([]);
    setRoutingOpen(false);
    setNewConversationOpen(false);setNewConversationDraft(null);newDraftRef.current=null;firstNewSendRef.current=null;setNewDraftError("");
    setContactsOpen(false);
    setEditContactId(null);
    setOrdersOpen(false);
    setDepartments([]);
    setQueueSettings(DEFAULT_WHATSAPP_QUEUE_SETTINGS);
    setDepartmentFilter("all");
    setOperatorFilter("all");
    setOperatorChoices([]);
    operatorChoicesCacheRef.current=null;
    setMembers([]);
    
    messageIdentity.current += 1;
  }, [activeOrganizationId]);
  const shownAccountRef=useRef<string|null>(null);
  // Immediately clear the previous account on disconnect AND on number swap.
  // Never display account A's preview while account B's list is loading.
  useEffect(()=>{
    const identity=channelReady===true && activeChannelId && activeChannelPhone
      ? activeOrganizationId+":"+activeChannelId+":"+activeChannelPhone:null;
    if(shownAccountRef.current===identity)return;
    shownAccountRef.current=identity;
    conversationLoadSeq.current++;
    lastListQueryRef.current="";
    conversationPageCacheRef.current.clear();
    resetContactNames();
    listQueryRef.current={filter:"waiting",department:"all",operator:"all",search:"",page:0};
    setConversations([]);setMessagesHasMore(false);messageCursorRef.current=null;
    setConversationHasMore(false);setConversationPage(0);setQuery("");setDebouncedQuery("");
    setMessageSnapshot(null);setSelectedId(null);setSelectedFallback(null);setProtocolFilter(null);setProtocolsOpen(false);setProtocols([]);
    setLinkedCustomers({});setContactsOpen(false);
    setQueueSettings(DEFAULT_WHATSAPP_QUEUE_SETTINGS);
    setNewConversationOpen(false);setNewConversationDraft(null);newDraftRef.current=null;firstNewSendRef.current=null;setNewDraftError("");
    messageIdentity.current+=1;
  },[activeOrganizationId,channelReady,activeChannelId,activeChannelPhone]);
  // Não liberar os painéis até lista e departamentos terminarem de carregar.
  useEffect(()=>{
    if(channelReady!==true || !activeOrganizationId || !activeChannelId || !activeChannelPhone){
      setReadyAccount(null);return;
    }
    const identity=activeOrganizationId+":"+activeChannelId+":"+activeChannelPhone;
    let cancelled=false;
    // O identificador da conta ja esta validado. Configuracoes secundarias
    // nao podem bloquear a abertura de uma conversa no modal da OS.
    if(embedded)setReadyAccount(identity);
    void Promise.allSettled([
      embedded ? Promise.resolve() : refresh(true),
      // The transfer dialog loads departments on demand; no extra RPC at
      // each embedded OS/CRM conversation opening.
      embedded ? Promise.resolve() :
        operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),"departments_list")
          .then(result=>{if(!cancelled && organizationRef.current===activeOrganizationId)
            setDepartments(result.departments||[]);})
          .catch(reason=>{if(!cancelled)reportError(systemErrorMessage(reason,"Não foi possível carregar os departamentos."));}),
      operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),"queue_settings_get")
        .then(result=>{if(!cancelled && organizationRef.current===activeOrganizationId)
          setQueueSettings(result.queue_settings||DEFAULT_WHATSAPP_QUEUE_SETTINGS);})
        .catch(()=>undefined),
    ]).then(()=>{if(!embedded && !cancelled && organizationRef.current===activeOrganizationId &&
      accountRef.current===activeChannelPhone)setReadyAccount(identity);});
    return()=>{cancelled=true;};
  },[channelReady,activeOrganizationId,activeChannelId,activeChannelPhone,refresh,embedded]);

  // Carrega operadores ativos para as abas Em atendimento, Encaminhadas e
  // Finalizados. O endpoint exige view_all mesmo quando chamado fora da UI.
  useEffect(()=>{
    if(embedded || !supportsOperatorFilter(filter) || !canManage || !activeOrganizationId ||
       channelReady!==true)return;
    const scope=[activeOrganizationId,activeChannelId,activeChannelPhone,filter,departmentFilter].join(":");
    const cache=operatorChoicesCacheRef.current;
    if(cache?.scope===scope && Date.now()-cache.loadedAt<120000)return;
    let cancelled=false;
    const org=activeOrganizationId;
    setOperatorChoicesLoading(true);
    setOperatorCounts({});
    void operateUnionWhatsAppInbox(org,crypto.randomUUID(),"operator_filter_list",{
      filter:filter as "in_att"|"finished"|"forwarded",channel_id:activeChannelId||"",
      account_phone:activeChannelPhone||"",department_filter:canManage?departmentFilter:"all",
    }).then(result=>{
        if(cancelled || organizationRef.current!==org)return;
        const options=(result.operators||[]).map(item=>({id:item.id,name:item.name}));
        setOperatorChoices(options);
        setOperatorCounts(result.operator_counts||{});
        operatorChoicesCacheRef.current={scope,loadedAt:Date.now()};
      })
      .catch(error=>{
        if(!cancelled)reportError(systemErrorMessage(error,"Não foi possível consultar os operadores."));
      })
      .finally(()=>{if(!cancelled)setOperatorChoicesLoading(false);});
    return()=>{cancelled=true;};
  },[embedded,filter,departmentFilter,canManage,activeOrganizationId,activeChannelId,
     activeChannelPhone,channelReady,reportError]);

  // Mudanças de aba, departamento, operador ou pesquisa buscam diretamente uma página
  // nova no servidor, sem remontar toda a interface nem recarregar canais.
  useEffect(()=>{
    if(channelReady!==true||!activeOrganizationId||!activeChannelId||!activeChannelPhone)return;
    const identity=activeOrganizationId+":"+activeChannelId+":"+activeChannelPhone;
    if(readyAccount!==identity || embedded)return;
    const key=JSON.stringify([activeOrganizationId,activeChannelId,activeChannelPhone,listQueryRef.current]);
    if(lastListQueryRef.current===key)return;
    if(conversationListRef.current)conversationListRef.current.scrollTop=0;
    setConversationLoadMoreFailed(false);
    const cached=conversationPageCacheRef.current.get(key);
    if(cached){
      setConversations(cached.items.map(withCachedContactName));
      setConversationHasMore(cached.hasMore);
       setConversationTotal(cached.total);
      setConversationPageLoading(false);
      lastListQueryRef.current=key;
      if(Date.now()-cached.savedAt<45_000){
        conversationLoadSeq.current+=1;
        conversationRequestPendingRef.current=false;
        return;
      }
      // Show cached rows instantly, refresh silently in background.
      void refresh(true);
      return;
    }
    setConversationPageLoading(true);
    setConversationHasMore(false);
    setConversations([]);
    setConversationTotal(null);
    void refresh(true);
  },[filter,departmentFilter,operatorFilter,debouncedQuery,conversationPage,readyAccount,
      activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,refresh,
      queueSettings.unanswered_priority_minutes]);

  // Clock changes can make another chat overdue even with no new messages.
  // Requery the 50-row page only inside the Sem resposta filter. Elsewhere
  // refresh its cheap indexed COUNT, without reloading the inbox or its media.
  useEffect(()=>{
    if(embedded || !documentVisible || channelReady!==true ||
      !activeOrganizationId || !activeChannelId || !activeChannelPhone ||
      (sharedActivity && !sharedActivity.isPageOpen))return;
    let cancelled=false;
    let countPending=false;
    const id=window.setInterval(()=>{
      if(cancelled || document.hidden)return;
      if(filter==="unanswered"){
        conversationPageCacheRef.current.clear();
        void refresh(true);
      }else{
        if(countPending)return;
        countPending=true;
        void listUnionWhatsAppUnansweredCount(activeOrganizationId,activeChannelId,
          activeChannelPhone,queueSettings.unanswered_priority_minutes)
          .then(unanswered=>{
            if(!cancelled && organizationRef.current===activeOrganizationId &&
              accountRef.current===activeChannelPhone)
              setConversationCounts(current=>({...current,unanswered}));
          })
          .catch(()=>undefined)
          .finally(()=>{countPending=false;});
      }
    },60_000);
    return()=>{cancelled=true;window.clearInterval(id);};
  },[embedded,documentVisible,filter,queueSettings.unanswered_priority_minutes,
    activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,
    sharedActivity?.isPageOpen,refresh]);

  // Navegação contextual do Dashboard > Atendimentos e do Painel do Técnico.
  // Apenas filtros existentes; nunca recarregar o histórico completo de mensagens.
  useEffect(() => {
    if(channelReady!==true || !activeOrganizationId || !activeChannelId ||
      !activeChannelPhone ||
      readyAccount!==activeOrganizationId+":"+activeChannelId+":"+activeChannelPhone)return;
    // Na OS, no cadastro e no mini-atendimento a lista lateral fica oculta.
    // Selecionar o ID validado no join, caso contrario nada abre a conversa.
    if(embedded){
      if(initialConversationId && /^[0-9a-f-]{36}$/i.test(initialConversationId))
        setSelectedId(current=>current===initialConversationId?current:initialConversationId);
      return;
    }
    const params=new URLSearchParams(location.search);
    const dashboardFilter=params.get("dashboardFilter");
    const validFilters:Filter[]=["waiting","in_att","unanswered","unread","forwarded","finished"];
    if(dashboardFilter && validFilters.includes(dashboardFilter as Filter)){
      setFilter(dashboardFilter as Filter);
      setConversationPage(0);
    }
    const operatorId=params.get("dashboardOperator");
    if(operatorId && /^[0-9a-f-]{36}$/i.test(operatorId))setOperatorFilter(operatorId);
    const conversationId=initialConversationId||params.get("conversation");
    if(conversationId && /^[0-9a-f-]{36}$/i.test(conversationId)){
      if(!dashboardFilter)setFilter("in_att");
      setSelectedId(conversationId);
    }
  },[location.search,initialConversationId,embedded,activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,readyAccount]);

  const checkChannel = useCallback(async () => {
    if (!activeOrganizationId || !canView) return;
    // A instância persistente já verificou canal/permissões: não repetir RPC
    // a cada abertura do módulo ou do modal de atendimento.
    if (sharedActivity) {
      setCapabilities(sharedActivity.capabilities);
      setChannelReady(sharedActivity.channelReady);
      setActiveChannelId(sharedActivity.channelReady ? sharedActivity.channelId : null);
      setActiveChannelPhone(sharedActivity.channelReady ? sharedActivity.channelPhone : null);
      return;
    }
    try {
      const response = await operateUnionWhatsAppInbox(
        activeOrganizationId, crypto.randomUUID(), "channel_status",
      );
      if (organizationRef.current === activeOrganizationId) {
        const ready=Boolean(response.channel_connected && response.channel_id);
        setCapabilities(response.capabilities || {});
        setStandaloneStaffRole({scope:preferenceScope,role:response.staff_role||null});
        setChannelReady(ready);
        setActiveChannelId(ready?response.channel_id||null:null);
        setActiveChannelPhone(ready?response.channel_phone||null:null);
        
      }
    } catch (reason) {
      if (organizationRef.current === activeOrganizationId) {
        setChannelReady(false);setActiveChannelId(null);setActiveChannelPhone(null);
        setCapabilities({});
        setStandaloneStaffRole({scope:preferenceScope,role:null});
        reportError(systemErrorMessage(reason, "Não foi possível consultar o canal."));
      }
    }
  }, [activeOrganizationId, canView, reportError, preferenceScope, sharedActivity?.channelReady,
      sharedActivity?.channelId, sharedActivity?.channelPhone, sharedActivity?.capabilities,
      sharedActivity?.staffRole]);
  useEffect(() => { setChannelReady(null);setActiveChannelId(null);setActiveChannelPhone(null); setCapabilities({});  void checkChannel(); }, [checkChannel]);
  // When disconnected, the conversation subscription is deliberately absent.
  // Recheck identity on returning to the tab without continuously polling.
  useEffect(()=>{
    if(!activeOrganizationId||!canView)return;
    let last=0;
    const onResume=()=>{
      // No provider or database polling while disconnected. Users reconnect
      // from the Canais area.
      if(channelReady===false || document.visibilityState!=="visible"||
        Date.now()-last<30000)return;
      last=Date.now();
      void checkChannel();
    };
    window.addEventListener("focus",onResume);
    document.addEventListener("visibilitychange",onResume);
    return()=>{
      window.removeEventListener("focus",onResume);
      document.removeEventListener("visibilitychange",onResume);
    };
  },[activeOrganizationId,canView,channelReady,checkChannel]);

  // A assinatura é estável por conta, sem reconectar o websocket
  // a cada troca de conversa, protocolo ou filtro.
  const selectedIdRef=useRef(selectedId);
  selectedIdRef.current=selectedId;
  const attendanceViewMountedRef=useRef(false);
  useEffect(()=>{attendanceViewMountedRef.current=true;return()=>{attendanceViewMountedRef.current=false;};},[]);
  // Both embedded and full inboxes receive the confirmed documentary link.
  useEffect(()=>{
    const onOrderLinked=(event:Event)=>{
      const detail=(event as CustomEvent<{organizationId:string;conversationId:string;orderId:string;sameRegisteredNumber?:boolean}>).detail;
      if(!detail || detail.organizationId!==activeOrganizationId)return;
      const {conversationId,orderId}=detail;
      conversationPageCacheRef.current.clear();
      if(!detail.sameRegisteredNumber){
        setConversations(old=>old.map(item=>item.id===conversationId?{...item,service_order_id:orderId}:item));
        setSelectedFallback(old=>old?.id===conversationId?{...old,service_order_id:orderId}:old);
      }
      setLinkedCustomers(old=>{const next={...old};delete next[conversationId];return next;});
      setCrmRefreshId(conversationId);
      void futureQueryClient.invalidateQueries({queryKey:["whatsapp","crm-contact-owner",activeOrganizationId],refetchType:"none"});
      void futureQueryClient.invalidateQueries({queryKey:["whatsapp","new-order-customer",activeOrganizationId],refetchType:"none"});
    };
    window.addEventListener("union:whatsapp-order-linked",onOrderLinked);
    return()=>window.removeEventListener("union:whatsapp-order-linked",onOrderLinked);
  },[activeOrganizationId,futureQueryClient]);
  const refreshMessagesRef=useRef(refreshMessages);
  refreshMessagesRef.current=refreshMessages;
  const wasForegroundRef=useRef(embedded || !sharedActivity || sharedActivity.isPageOpen);
  useEffect(()=>{
    const foreground=embedded || !sharedActivity || sharedActivity.isPageOpen;
    const returning=!wasForegroundRef.current && foreground;
    wasForegroundRef.current=foreground;
    if(!returning || channelReady!==true || !activeChannelId || !activeChannelPhone)return;
    // Uma aba retida reabre com a lista atual, sem uma segunda assinatura.
    void refresh(true);
    if(selectedIdRef.current)void refreshMessagesRef.current(selectedIdRef.current,true);
  },[embedded,sharedActivity?.isPageOpen,channelReady,activeChannelId,activeChannelPhone,refresh]);
  // Realtime only while the inbox page is open. A bounded foreground refresh
  // is kept as fallback when tenant replication is temporarily unavailable.
  useEffect(() => {
    if (!activeOrganizationId || !activeChannelId || !activeChannelPhone || channelReady!==true || !canView) return;
    // Workspaces retidos fora da tela não executam consultas nem mantêm listeners.
    // Apenas o hub global permanece conectado; modais embedded continuam ativos.
    if(sharedActivity && !embedded && !sharedActivity.isPageOpen)return;
    let debounce:number|null=null;
    let refreshSelected=false;
    const schedule=(conversationId?:string,shouldReloadMessages=false)=>{
      conversationPageCacheRef.current.clear();
      if(shouldReloadMessages && (!conversationId||conversationId===selectedIdRef.current))
        refreshSelected=true;
      if(debounce!==null)window.clearTimeout(debounce);
      debounce=window.setTimeout(()=>{
        debounce=null;
        void refresh(true);
        if(refreshSelected && selectedIdRef.current)
          void refreshMessagesRef.current(selectedIdRef.current,true);
        refreshSelected=false;
      },350);
    };
    const changedConversation=(payload:{new?:Record<string,unknown>;old?:Record<string,unknown>})=>{
      const row=payload.new||payload.old||{};
      if(row.organization_id && row.organization_id!==activeOrganizationId)return;
      if(String(row.id||"")===selectedIdRef.current){
        setParticipantsRevision(value=>value+1);
        if(payload.new){
          setSelectedFallback(current=>{
            if(!current || current.id!==row.id)return current;
            const next={...current};
            if(typeof row.status==="string" &&
               ["waiting","in_att","abandoned","finished"].includes(row.status))
              next.status=row.status as UnionWhatsAppConversation["status"];
            if(typeof row.unread_count==="number")next.unread_count=row.unread_count;
            if(typeof row.last_message==="string")next.last_message=row.last_message;
            if(typeof row.last_message_at==="string")next.last_message_at=row.last_message_at;
            if(typeof row.awaiting_reply_since==="string" || row.awaiting_reply_since===null)
              next.awaiting_reply_since=row.awaiting_reply_since as string|null;
            if(typeof row.assigned_to==="string" || row.assigned_to===null)
              next.assigned_to=row.assigned_to as string|null;
            return next;
          });
        }
      }
      schedule(String(row.id||""),false);
    };
    const changedMessage=(payload:{eventType?:string;new?:Record<string,unknown>;old?:Record<string,unknown>})=>{
      const row=payload.new||payload.old||{};
      if(row.organization_id && row.organization_id!==activeOrganizationId)return;
      const threadId=String(row.conversation_id||"");
      // INSERT pode ser publicado antes do UPDATE do resumo da conversa.
      // Mover a conversa sem aguardar nova consulta; refresh reconcilia a paginação.
      if(payload.eventType==="INSERT" && (row.direction==="incoming" || row.direction==="outgoing") &&
          listQueryRef.current.filter==="in_att" && typeof row.sent_at==="string" &&
          Number.isFinite(Date.parse(row.sent_at))){
        const sentAt=row.sent_at as string;
        setConversations(current=>{
          let moved=false;
          const updated=current.map(item=>{
            if(item.id!==threadId || item.status!=="in_att" ||
                item.organization_id!==activeOrganizationId ||
                item.channel_id!==activeChannelId || item.account_phone!==activeChannelPhone ||
                (Date.parse(item.last_message_at||"")||0)>=Date.parse(sentAt))return item;
            moved=true;
            return {...item,last_message_at:sentAt,
              awaiting_reply_since:row.direction==="outgoing" ? null :
                (item.awaiting_reply_since||sentAt),
              last_message:quotedSummary(String(row.body_text||""),String(row.message_type||"text"))};
          });
          return moved ? updated.sort(latestMessageFirst) : current;
        });
      }
      schedule(threadId,true);
    };
    // No admin, os dois painéis consomem o mesmo canal persistente.
    // O fallback direto é reservado a contextos isolados sem o provedor.
    let stopShared:(()=>void)|null=null;
    let realtime:ReturnType<typeof supabase.channel>|null=null;
    if (sharedActivity) {
      stopShared=sharedActivity.subscribe(event=>{
        if(event.kind==="conversation")changedConversation({new:event.row});
        else changedMessage({eventType:event.eventType,new:event.row});
      });
    } else {
      realtime=supabase.channel(`union-whatsapp-${activeOrganizationId}-${activeChannelId}`)
        .on("postgres_changes",{event:"*",schema:"public",table:"union_whatsapp_conversations",
          filter:`account_phone=eq.${activeChannelPhone}`},changedConversation)
        .on("postgres_changes",{event:"*",schema:"public",table:"union_whatsapp_messages",
          filter:`account_phone=eq.${activeChannelPhone}`},changedMessage)
        .subscribe();
    }
    // Reconcile on returning to the tab, not an expensive 30-second poll.
    let lastResume = 0;
    const onResume = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastResume < 30000) return;
      lastResume = Date.now();
      schedule(undefined,true);
    };
    window.addEventListener("focus", onResume);
    document.addEventListener("visibilitychange", onResume);
    return () => {
      if (debounce !== null) window.clearTimeout(debounce);
      window.removeEventListener("focus", onResume);
      document.removeEventListener("visibilitychange", onResume);
      stopShared?.();
      if(realtime)void supabase.removeChannel(realtime);
    };
  }, [activeOrganizationId, activeChannelId, activeChannelPhone, channelReady, canView, refresh,
      checkChannel, embedded, sharedActivity?.isPageOpen, sharedActivity?.subscribe]);

  useLayoutEffect(() => {
    messageIdentity.current+=1;
    olderMessageIdentity.current+=1;
    setMessagesLoading(false);
    messageCursorRef.current=null;
    messageHistoryLoadedRef.current=false;
    setHistoryUnavailableId(null);
    setMessagesResolvedId(null);
    setMessagesErrorId(null);
    chatScrollReadyRef.current=false;
    followLatestRef.current=true;
    setShowJumpToLatest(false);
    setMessagesHasMore(false);
    setMessagesOlderLoading(false);
    if (!selectedId || !selectedMessageScope) {
      setMessageSnapshot(null);
      return;
    }
    setMessageSnapshot(null);
    void refreshMessages(selectedId);
  }, [selectedId, selectedMessageScope, refreshMessages]);
  useEffect(() => {setProtocolFilter(null);setProtocolsOpen(false);setProtocols([]);setProtocolsHasMore(false);setProtocolsPage(0);setProtocolsVisiblePage(0);setProtocolsCursor(null);setHandoffs([]);}, [selectedId]);
  const selectedNameSource=conversations.find(item=>item.id===selectedId)?.contact_name_source ||
    (selectedFallback?.id===selectedId?selectedFallback?.contact_name_source:undefined);
  // Reconcile WhatsApp address-book names by exact recipient JID, never
  // from the sender PushName of an outgoing mobile message.
  useEffect(() => {
    if(!selectedId || !activeOrganizationId || !canView || channelReady!==true || selectedNameSource!=="phone") return;
    let cancelled=false;
    const org=activeOrganizationId,channel=activeChannelId,account=activeChannelPhone;
    const epoch=contactNameEpochRef.current,version=++contactNameVersionRef.current;
    void operateUnionWhatsAppInbox(org,selectedId,"resolve_contact")
      .then(result=>{
        if(cancelled || epoch!==contactNameEpochRef.current || organizationRef.current!==org ||
          nameChannelRef.current!==channel || accountRef.current!==account || !result.contact_name) return;
        const cache=contactNameCacheRef.current;
        if(!storeConfirmedContactName(cache,org+":"+selectedId,result.contact_name,version))return;
        setConversations(current=>current.map(item=>item.id===selectedId
          ? applyCachedContactName(item,cache):item));
        setSelectedFallback(current=>current?.id===selectedId
          ? applyCachedContactName(current,cache):current);
      }).catch(()=>undefined);
    return ()=>{cancelled=true;};
  },[selectedId,activeOrganizationId,activeChannelId,activeChannelPhone,canView,channelReady,selectedNameSource]);

   useEffect(() => {
    if((!crmDetailsOpen && crmRefreshId!==selectedId) || !hasPermission("customers.view") || !selectedId ||
       !activeOrganizationId || channelReady!==true ||
       Object.prototype.hasOwnProperty.call(linkedCustomers,selectedId)) return;
    let cancelled=false;
    const org=activeOrganizationId;
    void operateUnionWhatsAppInbox(org,selectedId,"customer_match")
      .then(result=>{
        if(cancelled || organizationRef.current!==org) return;
        setLinkedCustomers(old=>({...old,[selectedId]:{
          customer:result.customer||null,equipments:result.equipments||[],
          orders:result.crm_orders||[],ambiguous:result.ambiguous===true,
          linkedViaOrder:result.linked_via_order===true,linkedOrders:result.linked_orders||[],
        }}));
        setCrmRefreshId(current=>current===selectedId?null:current);
      }).catch(()=>{if(!cancelled && organizationRef.current===org){
        setLinkedCustomers(old=>({...old,[selectedId]:{
          customer:null,equipments:[],orders:[],error:true,
        }}));
        setCrmRefreshId(current=>current===selectedId?null:current);
      }});
    return()=>{cancelled=true;};
  },[selectedId,activeOrganizationId,channelReady,hasPermission,linkedCustomers,crmDetailsOpen,crmRefreshId]);

  const startReplyTo=(message:UnionWhatsAppMessage)=>{
    if(message.read_only)return;
    if(!canReply || attachment){
      if(attachment)reportError("Remova o anexo antes de responder a uma mensagem.");
      return;
    }
    setReplyTarget(message);
    setActionPanel(null);setStickerOpen(false);setEmojiOpen(false);
    requestAnimationFrame(()=>inputRef.current?.focus({preventScroll:true}));
  };
  const jumpToQuoted=(providerId:string)=>{
    const element=Array.from(scrollRef.current?.querySelectorAll<HTMLElement>("[data-wa-provider-id]")||[])
      .find(item=>item.dataset.waProviderId===providerId);
    if(!element){
      notifyAdmin("A mensagem original está em uma parte anterior do histórico. Carregue as mensagens anteriores para encontrá-la.","info");
      return;
    }
    element.scrollIntoView({behavior:"smooth",block:"center"});
    setHighlightQuotedId(providerId);
  };
  const scrollToLatest = useCallback((behavior: ScrollBehavior = "auto") => {
    followLatestRef.current = true;
    setShowJumpToLatest(false);
    const box = scrollRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior });
  }, []);
  const handleMessagesScroll = () => {
    const box = scrollRef.current;
    if (!box || !chatScrollReadyRef.current || !messageHistoryLoadedRef.current) return;
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
    followLatestRef.current = atBottom;
    setShowJumpToLatest(!atBottom);
    // WhatsApp-style temporary floating date while the user scrolls.
    // Read only the visible day separators, without fetching extra messages.
    if(floatingDayFrameRef.current===null){
      floatingDayFrameRef.current=window.requestAnimationFrame(()=>{
        floatingDayFrameRef.current=null;
        const area=scrollRef.current;
        if(!area || area.scrollHeight<=area.clientHeight+8){
          setShowFloatingDay(false);
          return;
        }
        const edge=area.getBoundingClientRect().top+48;
        const sections=area.querySelectorAll<HTMLElement>("[data-chat-day]");
        let currentDay:string|null=null;
        for(const section of sections){
          if(section.getBoundingClientRect().top>edge)break;
          currentDay=section.dataset.chatDay||null;
        }
        if(!currentDay)currentDay=sections[0]?.dataset.chatDay||null;
        setFloatingDayKey(currentDay);
        setShowFloatingDay(Boolean(currentDay));
        if(floatingDayTimerRef.current!==null)window.clearTimeout(floatingDayTimerRef.current);
        floatingDayTimerRef.current=window.setTimeout(()=>setShowFloatingDay(false),1200);
      });
    }
  };

  const accountIdentity=channelReady===true && activeChannelId && activeChannelPhone && activeOrganizationId
    ? activeOrganizationId+":"+activeChannelId+":"+activeChannelPhone:null;
  const bootLoading=channelReady===null || (channelReady===true && readyAccount!==accountIdentity);
  useEffect(()=>{
    if(bootLoading || (filter!=="waiting" && filter!=="in_att" && !selectedId))return;
    setClockNow(Date.now());
    const id=window.setInterval(()=>setClockNow(Date.now()),selectedId?4000:30000);
    return()=>window.clearInterval(id);
  },[filter,bootLoading,selectedId]);

  const scopedConversations = conversations.filter(item => channelReady===true && item.organization_id === activeOrganizationId && item.channel_id === activeChannelId && item.account_phone===activeChannelPhone);
  const selectedInPage=scopedConversations.find(item=>item.id===selectedId)||null;
  const selected=selectedInPage||(selectedFallback?.id===selectedId?selectedFallback:null);
  const importTargets=useWhatsAppImportTargets(activeOrganizationId||"",selected?.id||"",sourceOrderId,
    Boolean(selected&&canView&&hasPermission("orders.details.view")&&hasPermission("orders.section.images")&&(sourceOrderId||hasPermission("customers.view"))&&!compactSignatureControls));

  // Somente Gestor e Gestor Operador veem o responsável, inclusive em conversas finalizadas.
  // Consultamos no máximo um perfil por atendente distinto, nunca por mensagem
  // nem por cada uma das 50 conversas da página.
  const showAssignedOperator=canView && (staffRole==="manager" || staffRole==="both");
  const showOperatorForConversation=showAssignedOperator &&
    (selected?.status==="in_att" || selected?.status==="finished");
  const assignedOperatorId=showOperatorForConversation ? selected?.assigned_to : null;
  const assignedOperatorScope=assignedOperatorId && activeOrganizationId
    ? activeOrganizationId+":"+assignedOperatorId : "";
  const assignedOperatorNamesRef=useRef(new Map<string,string>());
  const [assignedOperatorLookup,setAssignedOperatorLookup]=useState<{
    scope:string;name:string|null;loading:boolean;
  }>({scope:"",name:null,loading:false});
  useEffect(()=>{
    if(!assignedOperatorScope || !assignedOperatorId){
      setAssignedOperatorLookup(current=>current.scope==="" ? current
        :{scope:"",name:null,loading:false});
      return;
    }
    const available=operatorChoices.find(person=>person.id===assignedOperatorId)?.name?.trim();
    const cached=assignedOperatorNamesRef.current.get(assignedOperatorScope)||available;
    if(cached){
      assignedOperatorNamesRef.current.set(assignedOperatorScope,cached);
      setAssignedOperatorLookup({scope:assignedOperatorScope,name:cached,loading:false});
      return;
    }
    let cancelled=false;
    setAssignedOperatorLookup({scope:assignedOperatorScope,name:null,loading:true});
    void supabase.from("profiles").select("full_name,username")
      .eq("id",assignedOperatorId).maybeSingle()
      .then(({data,error})=>{
        if(cancelled)return;
        const name=error?"":String(data?.full_name||data?.username||"").trim();
        if(name)assignedOperatorNamesRef.current.set(assignedOperatorScope,name);
        setAssignedOperatorLookup({scope:assignedOperatorScope,name:name||null,loading:false});
      });
    return()=>{cancelled=true;};
  },[assignedOperatorScope,assignedOperatorId,operatorChoices]);
  const assignedOperatorName=assignedOperatorLookup.scope===assignedOperatorScope
    ? assignedOperatorLookup.name : null;
  const assignedOperatorLoading=assignedOperatorLookup.scope!==assignedOperatorScope ||
    assignedOperatorLookup.loading;
  // Fetch only protocol timestamps, scoped to the current chat and company.
  // No labels are rendered for conversations with a single attendance.
  useEffect(()=>{
    const scope=[activeOrganizationId,activeChannelId,activeChannelPhone,selectedId].join(":");
    setChatProtocolMarkers(null);
    if(!selectedId||!activeOrganizationId||!activeChannelId||!activeChannelPhone||
      !canView||channelReady!==true)return;
    let cancelled=false;
    void listUnionWhatsAppProtocolMarkers(activeOrganizationId,selectedId,activeChannelId,activeChannelPhone)
      .then(items=>{if(!cancelled)setChatProtocolMarkers({scope,items});})
      .catch(()=>{if(!cancelled)setChatProtocolMarkers({scope,items:[]});});
    return()=>{cancelled=true;};
  },[selectedId,activeOrganizationId,activeChannelId,activeChannelPhone,
    channelReady,canView,selected?.status,selected?.last_protocol_number]);



  // Retain the selected conversation outside of the currently visible page.
  // Switching tabs never causes a second conversation preparation.
  useEffect(()=>{
    if(selectedInPage)setSelectedFallback(selectedInPage);
  },[selectedInPage]);
  const openNewOrderFromFuture=(item:FutureOpportunity)=>{
    if(embedded||!activeOrganizationId||!hasPermission("orders.create")||!canSend||
      newOrderGateRef.current||newOrder)return;
    const org=activeOrganizationId;
    newOrderGateRef.current=true;
    const threadId=item.conversation_id;
    const customerLookup=threadId&&hasPermission("customers.view")
      ? futureQueryClient.fetchQuery({
          queryKey:["whatsapp","new-order-customer",org,user?.id,activeChannelId,activeChannelPhone,threadId],
          staleTime:15_000,gcTime:60_000,retry:false,
          queryFn:async()=>{
            const match=await operateUnionWhatsAppInbox(org,threadId,"customer_match",{customer_id_only:true});
            return !match.ambiguous ? match.matched_customer_id || match.customer?.id || null : null;
          },
        }).catch(()=>null) : undefined;
    setNewOrder({customerId:null,customerLookup,key:crypto.randomUUID(),organizationId:org,opportunityId:item.id});
    newOrderGateRef.current=false;
  };
  const contactOwnerKey=(org:string,threadId:string)=>["whatsapp","crm-contact-owner",org,user?.id,activeChannelId,activeChannelPhone,threadId] as const;
  const closeNewContact=()=>{
    contactLaunch.current++;contactOpenRef.current=false;setNewContact(null);
  };
  const resolveNewContactOwner=async(org:string,threadId:string,launch:number)=>{
    try{
      const owner=await futureQueryClient.fetchQuery({
        queryKey:contactOwnerKey(org,threadId),
        staleTime:30_000,gcTime:120_000,retry:false,
        queryFn:async()=>{
          const match=await operateUnionWhatsAppInbox(org,threadId,"customer_match",{contact_owner_only:true});
          if(match.ambiguous || !match.contact_owner?.id)
            throw new Error("Vincule uma OS ou identifique um único cadastro do cliente antes de adicionar outro número.");
          return match.contact_owner;
        },
      });
      if(contactLaunch.current!==launch || organizationRef.current!==org || selectedIdRef.current!==threadId)return;
      setNewContact(current=>current?.launch===launch?{...current,owner,loading:false,error:""}:current);
    }catch(reason){
      if(contactLaunch.current!==launch || organizationRef.current!==org || selectedIdRef.current!==threadId)return;
      setNewContact(current=>current?.launch===launch?{...current,loading:false,error:systemErrorMessage(reason,"Não foi possível localizar o cadastro.")}:current);
    }
  };
  const openNewContactFromConversation=()=>{
    if(!selectedId || !activeOrganizationId || contactOpenRef.current ||
      !hasPermission("registrations.contacts.manage") || !hasPermission("customers.view") || !canAction("create_contacts"))return;
    const org=activeOrganizationId, threadId=selectedId, launch=++contactLaunch.current;
    contactOpenRef.current=true;
    setCrmDetailsOpen(false);
    setNewContact({owner:null,organizationId:org,conversationId:threadId,loading:true,error:"",
      previewName:linkedCustomers[threadId]?.customer?.name,launch});
    void resolveNewContactOwner(org,threadId,launch);
  };
  const openNewOrderFromConversation=()=>{
    if(embedded || !selected || !activeOrganizationId || channelReady!==true ||
      !hasPermission("orders.create") || newOrderGateRef.current)return;
    const org=activeOrganizationId, threadId=selected.id;
    if(newOrder){
      const detached=detachedNewOrder.detached;
      if(!detached||detached.popup.closed)return;
      if(newOrder.conversationId===threadId){detached.popup.focus();return;}
      if(!embeddedSwitchGuardRef.current?.()){detached.popup.focus();return;}
    }
    newOrderGateRef.current=true;
    const cached=linkedCustomers[threadId];
    const canViewCustomer=hasPermission("customers.view");
    const hasCached=canViewCustomer && cached && !cached.error;
    const customerId=hasCached && !cached.ambiguous ? cached.customer?.id || null : null;
    // A synchronous open. The promise starts only for this editor, not for every conversation.
    const customerLookup=canViewCustomer && !hasCached ? futureQueryClient.fetchQuery({
      queryKey:["whatsapp","new-order-customer",org,user?.id,activeChannelId,activeChannelPhone,threadId],
      staleTime:15_000,gcTime:60_000,retry:false,
      queryFn:async()=>{
        const result=await operateUnionWhatsAppInbox(org,threadId,"customer_match",{customer_id_only:true});
        return !result.ambiguous ? result.matched_customer_id || result.customer?.id || null : null;
      },
    }).catch(()=>null) : undefined;
    setNewOrder({customerId,customerLookup,key:crypto.randomUUID(),organizationId:org,conversationId:threadId});
    detachedNewOrder.detached?.popup.focus();
    newOrderGateRef.current=false;
  };
  useEffect(()=>{
    if(!selectedId||!activeOrganizationId||!activeChannelId||!activeChannelPhone||
      channelReady!==true){
      setSelectedFallback(null);setFallbackErrorId(null);return;
    }
    if(conversations.some(item=>item.id===selectedId)){
      setFallbackErrorId(null);return;
    }
    if(selectedFallback?.id===selectedId)return;
    let cancelled=false;
    setFallbackErrorId(null);
    void getUnionWhatsAppConversation(activeOrganizationId,selectedId,activeChannelId,activeChannelPhone)
      .then(row=>{if(!cancelled && organizationRef.current===activeOrganizationId &&
        accountRef.current===activeChannelPhone){
        setSelectedFallback(row?withCachedContactName(row):null);
        setFallbackErrorId(row ? null : selectedId);
      }})
      .catch(()=>{if(!cancelled){setSelectedFallback(null);setFallbackErrorId(selectedId);}});
    return()=>{cancelled=true;};
  },[selectedId,activeOrganizationId,activeChannelId,activeChannelPhone,channelReady,conversations,fallbackRetry]);

  useEffect(()=>{
    if(!selected || !activeOrganizationId || selected.status!=="in_att" || channelReady!==true){
      setParticipants([]);
      setParticipantsResolvedId(null);
      setParticipantsErrorId(null);
      return;
    }
    let cancelled=false;
    void operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"participants")
      .then(result=>{
        if(cancelled)return;
        setParticipants(result.participants||[]);
        setParticipantsResolvedId(selected.id);
        setParticipantsErrorId(null);
      })
      .catch(()=>{
        if(cancelled)return;
        // A transient fetch failure must never appear as another operator owning this chat.
        if(participantsResolvedId!==selected.id)setParticipantsErrorId(selected.id);
      });
    return()=>{cancelled=true;};
  },[activeOrganizationId,selected?.id,selected?.status,participantsRevision,channelReady]);

  // Todos os filtros são executados no Supabase, não apenas na página atual.
  const counts=conversationCounts;
  // Nunca mostrar registros da aba anterior enquanto uma mudança de filtro
  // aguarda a resposta do Supabase. Assim "Em atendimento" não exibe
  // clientes com etiqueta/tempo da fila "Aguardando" por um frame.
  const visibleBeforeFinish=filter==="in_att"
    ? scopedConversations.filter(item=>item.status==="in_att" && !hasForwarding(item)).sort(latestMessageFirst)
    : filter==="waiting"
      ? scopedConversations.filter(queueOnly)
      : scopedConversations;
  const visible=optimisticFinish && optimisticFinish.organizationId===activeOrganizationId && optimisticFinish.account===activeChannelPhone
    ? visibleBeforeFinish.filter(item=>item.id!==optimisticFinish.id || item.status==="finished") : visibleBeforeFinish;
  const updateConversationFade=useCallback(()=>{
    const area=conversationListRef.current;
    if(area)setConversationFade(area.scrollHeight-area.scrollTop-area.clientHeight>2);
  },[]);
  const onConversationListScroll=()=>{
    const area=conversationListRef.current;
    updateConversationFade();
    if(area && conversationHasMore && !conversationLoadMoreFailed &&
       !conversationPageLoading && area.scrollHeight-area.scrollTop-area.clientHeight<160)
      void refresh(false,true);
  };
  useLayoutEffect(()=>{
    const area=conversationListRef.current;
    if(!area)return;
    updateConversationFade();
    const observer=new ResizeObserver(updateConversationFade);
    observer.observe(area);
    return()=>observer.disconnect();
  },[visible.length,selectedId,groupConversationsOpen,updateConversationFade]);
  const timeline=useMemo(()=>{
    const local=pending.filter(item=>item.conversationId===selectedId &&
      item.organizationId===activeOrganizationId);
    const persistedProviderIds=new Set(messages.map(message=>message.provider_message_id));
    // The server row is authoritative. Previously this filter was reversed:
    // the optimistic "sent" attachment hid the stored image/sticker/file
    // until leaving the conversation cleared pending state.
    return [
      ...messages.map(message=>({kind:"persisted" as const,id:message.id,sentAt:message.sent_at,message})),
      ...local.filter(item=>!item.providerMessageId || !persistedProviderIds.has(item.providerMessageId))
        .map(item=>({kind:"optimistic" as const,id:item.id,sentAt:item.sentAt,pending:item})),
    ].sort((a,b)=>Date.parse(a.sentAt)-Date.parse(b.sentAt)||a.id.localeCompare(b.id));
  },[pending,messages,selectedId,activeOrganizationId]);
  // Insert the real protocol boundaries into the chronological message stream.
  // Only the visible message window is annotated: older pages get their own
  // boundaries as they load, without showing distant events in the wrong place.
  const chatTimeline=useMemo(()=>{
    const scope=[activeOrganizationId,activeChannelId,activeChannelPhone,selectedId].join(":");
    if(protocolFilter||chatProtocolMarkers?.scope!==scope||
      !chatProtocolMarkers||chatProtocolMarkers.items.length<2||!timeline.length)return timeline;
    const oldest=Date.parse(timeline[0].sentAt);
    const latest=Date.parse(timeline[timeline.length-1].sentAt);
    if(!Number.isFinite(oldest)||!Number.isFinite(latest))return timeline;
    const boundaries:Array<{
      kind:"protocol_start"|"protocol_end";id:string;sentAt:string;protocolNumber:number;
    }>=[];
    const add=(kind:"protocol_start"|"protocol_end",id:string,at:string|null,protocolNumber:number)=>{
      if(!at)return;
      const timestamp=Date.parse(at);
      if(!Number.isFinite(timestamp))return;
      // The latest page is always loaded. Hide boundaries older than the
      // loaded window until the user requests the previous message page.
      if(messagesHasMore && timestamp<oldest)return;
      boundaries.push({kind,id, sentAt:at,protocolNumber});
    };
    for(const protocol of chatProtocolMarkers.items){
      add("protocol_start","protocol-start:"+protocol.id,protocol.opened_at,protocol.protocol_number);
      add("protocol_end","protocol-end:"+protocol.id,protocol.closed_at,protocol.protocol_number);
    }
    return [...timeline,...boundaries].sort((a,b)=>{
      const delta=Date.parse(a.sentAt)-Date.parse(b.sentAt);
      if(delta)return delta;
      // At a shared timestamp start precedes messages; finish follows them.
      const order=(kind:string)=>kind==="protocol_start"?-1:kind==="protocol_end"?1:0;
      return order(a.kind)-order(b.kind)||a.id.localeCompare(b.id);
    });
  },[timeline,chatProtocolMarkers,selectedId,activeOrganizationId,
    activeChannelId,activeChannelPhone,protocolFilter,messagesHasMore]);
  useEffect(()=>{
    // Reconcile only confirmed sends with the actual provider IDs. Never
    // remove unknown/failed sends: their warning prevents accidental resend.
    const persistedProviderIds=new Set(messages.map(item=>item.provider_message_id));
    if(!persistedProviderIds.size)return;
    setPending(current=>{
      const remaining=current.filter(item=>!(
        item.status==="sent" && item.providerMessageId &&
        item.conversationId===selectedId && item.organizationId===activeOrganizationId &&
        persistedProviderIds.has(item.providerMessageId)
      ));
      return remaining.length===current.length?current:remaining;
    });
  },[messages,selectedId,activeOrganizationId]);
  useEffect(()=>{
    // The persisted history is authoritative when returning to a conversation.
    // Keep only pending errors/in-flight sends for conversations no longer open.
    setPending(current=>current.some(item=>item.status==="sent" && item.conversationId!==selectedId)
      ? current.filter(item=>item.status!=="sent" || item.conversationId===selectedId) : current);
  },[selectedId]);
  const queuePositions=useMemo(()=>{
    return new Map(scopedConversations.filter(queueOnly).map((item,index)=>[
      item.id,index+1,
    ]));
  },[scopedConversations]);
  const forwardedBadge=(item:UnionWhatsAppConversation)=>{
    if(!queueSettings.show_forward_badges || !hasForwarding(item))return null;
    const label="Encaminhada por: "+(item.forwarded_by_name||"Atendente");
    return <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-violet-500/25 bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-violet-700 dark:text-violet-300">
      <ArrowRightLeft size={12} className="shrink-0"/>
      <span className="truncate">{label}</span>
    </span>;
  };

  const finalizedBadge=(item:UnionWhatsAppConversation)=>{
    // A etiqueta de autoria só se aplica ao encerramento feito por terceiros.
    if(item.status!=="finished" || !item.finished_by || !item.finished_by_name ||
       item.finished_by===item.assigned_to)return null;
    return <span className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300">
      <CheckCircle2 size={12} className="shrink-0"/>
      <span className="truncate">{"Finalizado por: "+item.finished_by_name}</span>
    </span>;
  };

  // Cada WhatsAppContactAvatar carrega apenas quando visível e assina o
  // cache global. Sem prefetch das primeiras linhas ou estados paralelos.
  const loadDepartments = async () => {
    if(!activeOrganizationId) return [];
    const result=await operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),"departments_list");
    const rows=result.departments||[];
    setDepartments(rows);
    return rows;
  };
  const viewProtocols = async () => {
    if(!selected || !activeOrganizationId || !activeChannelId || !activeChannelPhone || protocolsLoading)return;
    setProtocolsOpen(true);setProtocolsLoading(true);setProtocolsMoreLoading(false);
    try{
      const [data,audit]=await Promise.all([
        listUnionWhatsAppProtocols(activeOrganizationId,selected.id,activeChannelId,activeChannelPhone),
        canAction("view_history")
          ? operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"handoff_history").catch(()=>null)
          : Promise.resolve(null),
      ]);
      if(organizationRef.current===activeOrganizationId && accountRef.current===activeChannelPhone){
        setProtocols(data.items);setProtocolsCursor(data.nextCursor||null);
        setProtocolsHasMore(data.hasMore);
        setProtocolsPage(0);setProtocolsVisiblePage(0);
        setHandoffs(audit?.history||[]);
      }
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível consultar os protocolos."));}
    finally{setProtocolsLoading(false);}
  };
  const loadMoreProtocols=async()=>{
    if(!selected||!activeOrganizationId||!activeChannelId||!activeChannelPhone||
      protocolsLoading||protocolsMoreLoading||!protocolsHasMore)return;
    const next=protocolsPage+1;
    setProtocolsMoreLoading(true);
    try{
      const result=await listUnionWhatsAppProtocols(activeOrganizationId,selected.id,
        activeChannelId,activeChannelPhone,next,protocolsCursor);
      if(organizationRef.current!==activeOrganizationId||accountRef.current!==activeChannelPhone)return;
      setProtocols(old=>{
        const unique=new Map(old.map(item=>[item.id,item]));
        for(const item of result.items)unique.set(item.id,item);
        return [...unique.values()];
      });
      setProtocolsHasMore(result.hasMore);
      setProtocolsPage(next);setProtocolsVisiblePage(next);setProtocolsCursor(result.nextCursor||null);
    }catch(reason){
      reportError(systemErrorMessage(reason,"Não foi possível consultar protocolos anteriores."));
    }finally{setProtocolsMoreLoading(false);}
  };
  // Os resultados só são consultados quando o operador pressiona Buscar ou Enter.
  // Nenhuma pesquisa é disparada ao abrir o modal ou digitar uma tecla.
  const searchOrders=async()=>{
    const text=orderSearch.trim();
    if(!selected||!activeOrganizationId||!text||ordersLoading)return;
    const version=++ordersRequestRef.current;
    const conversationId=selected.id,organization=activeOrganizationId;
    setOrdersSearched(true);setOrdersLoading(true);setOrderSearchError("");
    setPossibleOrders([]);
    try{
      const result=await operateUnionWhatsAppInbox(organization,conversationId,"order_options",{
        search:text,
      });
      if(ordersRequestRef.current!==version||organizationRef.current!==organization||
        selectedIdRef.current!==conversationId)return;
      setPossibleOrders((result.orders||[]).map(order=>({...order,already_linked:order.already_linked||(result.linked_orders||[]).some(link=>link.id===order.id)})));
      setLinkedOrders(result.linked_orders||[]);
    }catch(error){
      if(ordersRequestRef.current!==version)return;
      setOrderSearchError(systemErrorMessage(error,"Não foi possível buscar esta OS."));
    }finally{
      if(ordersRequestRef.current===version)setOrdersLoading(false);
    }
  };
  const showOrders=()=>{
    ++ordersRequestRef.current;
    setOrderSearch("");setPossibleOrders([]);setLinkedOrders([]);
    setOrdersSearched(false);setOrderSearchError("");setOrdersLoading(false);
    setOrdersOpen(true);
  };
  const linkOrder = async (id:string,unlink=false) => {
    if(!activeOrganizationId || !selected)return;
    setSavingOrder(true);
    try{
      const result=await operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"order_link",{
        service_order_id:id,unlink,
      });
      if(!result.same_registered_number) setConversations(old=>old.map(item=>item.id===selected.id
        ?{...item,service_order_id:result.service_order_id??null}:item));
      setLinkedCustomers(old=>{const next={...old};delete next[selected.id];return next;});
      void futureQueryClient.invalidateQueries({queryKey:["whatsapp","crm-contact-owner",activeOrganizationId],refetchType:"none"});
      if(unlink){
        setLinkedOrders(old=>old.filter(order=>order.id!==id));
      }else if(!result.same_registered_number){
        setLinkedOrders(old=>{
          const result=possibleOrders.find(order=>order.id===id);
          return result&&!old.some(order=>order.id===id)?[...old,result]:old;
        });
      }
      setOrdersOpen(false);
      if(!unlink)window.dispatchEvent(new CustomEvent("union:whatsapp-order-linked",{detail:{organizationId:activeOrganizationId,conversationId:selected.id,orderId:id,sameRegisteredNumber:result.same_registered_number}}));
      notifyAdmin(unlink?"Vínculo da OS removido.":result.same_registered_number?"OS já associada pelo cadastro do cliente. Nenhum contato adicional criado.":"Contato WhatsApp vinculado à OS sem alterar o cadastro.","success");
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível atualizar o vínculo da OS."));}
    finally{setSavingOrder(false);}
  };
  const isMine = Boolean(selected && user?.id && selected.assigned_to === user.id);
  const canOperateSelected = Boolean(selected && (isMine || canManage));
  const isActiveCollaborator = Boolean(user?.id && selected && participantsResolvedId===selected.id &&
    participants.some(item=>item.user_id===user.id && item.status==="active"));
  const conversationOpening = Boolean(selectedId && (!selected || messageSnapshot?.scope!==selectedMessageScope || messagesResolvedId!==selectedId ||
    (selected.status==="in_att" && !isMine && !canManage && participantsResolvedId!==selectedId)));
  const conversationOpeningError = Boolean(selectedId && (messagesErrorId===selectedId || participantsErrorId===selectedId || fallbackErrorId===selectedId));
  // O modal controla um unico loading ate o historico inicial ficar pronto.
  useEffect(() => {
    if(!embedded || !onEmbeddedReady)return;
    if(channelReady===false){onEmbeddedReady("fallback");return;}
    if(channelReady!==true || !initialConversationId || selectedId!==initialConversationId ||
       readyAccount!==accountIdentity)return;
    // Metadata alone is not ready: the outer modal must reveal the conversation,
    // its first message snapshot and participation state together, without a
    // second header/banner transition while the timeline is still loading.
    if(conversationOpeningError){onEmbeddedReady("fallback");return;}
    if(selected?.id===initialConversationId && !conversationOpening)
      onEmbeddedReady("conversation");
  },[embedded,onEmbeddedReady,channelReady,initialConversationId,selectedId,readyAccount,
     accountIdentity,selected?.id,conversationOpening,conversationOpeningError]);
  const canReply = Boolean(selected && !conversationOpening && !protocolFilter && canSend && selected.status === "in_att" &&
    (isMine || canManage || isActiveCollaborator));
  // Bloqueio de orçamento: a conversa continua visível e só documentos/mídias da OS podem ser enviados.
  useEffect(()=>{if(orderContactBlocked)setReplyTarget(null);},[orderContactBlocked,replyTarget]);
  const canStartFinished = Boolean(selected && !conversationOpening && !conversationOpeningError && !protocolFilter && canSend &&
    selected.status==="finished" && selected.contact_phone && (canAction("start") || (embedded && Boolean(shortcutToken))) &&
    (embedded || canAction("reopen")) && activeOrganizationId && activeChannelId && activeChannelPhone);
  useEffect(()=>{
    if(!embedded||!initialMessage||orderContactBlocked||notificationDraftLoaded.current||!selected||selected.id!==initialConversationId||conversationOpening)return;
    if(canStartFinished){
      notificationDraftLoaded.current=true;setFinishedFirstMessage(initialMessage);
    }else if(canReply){
      notificationDraftLoaded.current=true;setDraft(current=>current||initialMessage);
    }
  },[embedded,initialMessage,orderContactBlocked,initialConversationId,selected,conversationOpening,canReply,canStartFinished]);
  // Resolve the actual provider identity for a new recipient. The directory
  // avatar endpoint only knows saved contacts/threads; a brand-new number
  // needs the same verification used by the inbox's New conversation flow.
  const embeddedDraftPhone=embeddedDraft?.phone||"";
  const embeddedAvatarScope=embedded && embeddedDraftPhone && activeOrganizationId && activeChannelPhone && readyAccount===accountIdentity
    ? JSON.stringify([activeOrganizationId,activeChannelPhone,embeddedDraftPhone]) : "";
  const [embeddedAvatar,setEmbeddedAvatar]=useState<{scope:string;url:string|null}|null>(null);
  useEffect(()=>{
    if(!embeddedAvatarScope || !activeOrganizationId)return;
    let cancelled=false;
    const org=activeOrganizationId;
    void operateUnionWhatsAppInbox(org,crypto.randomUUID(),"check_number",{phone:embeddedDraftPhone,shortcut_token:shortcutToken})
      .then(result=>{if(!cancelled)setEmbeddedAvatar({scope:embeddedAvatarScope,url:result.avatar_url||null});})
      .catch(()=>{if(!cancelled)setEmbeddedAvatar({scope:embeddedAvatarScope,url:null});});
    return()=>{cancelled=true;};
  },[embeddedAvatarScope,activeOrganizationId,embeddedDraftPhone,shortcutToken]);
  const resolvedEmbeddedAvatar=embeddedAvatarScope && embeddedAvatar?.scope===embeddedAvatarScope ? embeddedAvatar : null;
  // Only the OS modal supplies this draft; never create a conversation on mount.
  useEffect(()=>{
    if(!embedded || !embeddedDraft?.phone || !readyAccount)return;
    setDraft(initialMessage||"");
    requestAnimationFrame(()=>inputRef.current?.focus({preventScroll:true}));
  },[embedded,embeddedDraft?.phone,readyAccount,initialMessage]);
  // Focus once when a new conversation has finished preparing the composer.
  // Realtime updates must not steal the cursor while the operator types.
  const lastFocusedConversationRef=useRef<string|null>(null);
  useEffect(()=>{
    if(!selectedId){
      lastFocusedConversationRef.current=null;
      return;
    }
    if(!(canReply || canStartFinished) || !attendancePreferences?.focusComposerOnOpen || lastFocusedConversationRef.current===selectedId || !inputRef.current)return;
    lastFocusedConversationRef.current=selectedId;
    inputRef.current.focus({preventScroll:true});
  },[selectedId,canReply,canStartFinished,attendancePreferences?.focusComposerOnOpen]);
  // Open conversations must clear unread markers only when the messages and
  // collaboration permissions are ready, including for invited participants.
  // Avoid duplicate network calls while realtime refreshes are in progress.
  const markingReadRef=useRef(new Set<string>());
  useEffect(() => {
    if (!attendancePreferences || attendancePreferences.preserveUnreadOnView ||
      !documentVisible || !activeOrganizationId || !selected || conversationOpening ||
      selected.unread_count<=0 || messagesResolvedId!==selected.id ||
      !(isMine || canManage || isActiveCollaborator ||
        (selected.status==="waiting" && !selected.assigned_to && canAction("view_queues")))) return;
    const threadId=selected.id;
    const key=activeOrganizationId+":"+threadId;
    if(markingReadRef.current.has(key))return;
    markingReadRef.current.add(key);
    setConversations(current=>current.map(item=>
      item.id===threadId ? {...item,unread_count:0}:item));
    setSelectedFallback(current=>current?.id===threadId
      ? {...current,unread_count:0}:current);
    setConversationCounts(current=>({...current,unread:Math.max(0,current.unread-1)}));
    conversationPageCacheRef.current.clear();
    void operateUnionWhatsAppInbox(activeOrganizationId,threadId,"mark_read")
      .catch(reason=>{
        reportError(systemErrorMessage(reason,"Não foi possível marcar a conversa como lida."));
      })
      .finally(()=>{
        markingReadRef.current.delete(key);
        void refresh(true);
      });
  }, [activeOrganizationId,selected?.id,selected?.status,selected?.assigned_to,
      selected?.unread_count,documentVisible,conversationOpening,messagesResolvedId,
      isMine,canManage,isActiveCollaborator,capabilities,reportError,refresh,
      attendancePreferences?.preserveUnreadOnView]);

  const operatorFirstName=String(profile?.full_name||"").trim().split(/\s+/)[0]
    .replace(/[*_~`\r\n]/g,"");
  // The chat timeline is only mounted after both messages and participant access
  // finish loading. Scroll *after* that render, not while the loading UI is visible.
  useLayoutEffect(() => {
    if (!selectedId || conversationOpening || messagesLoading || !messageHistoryLoadedRef.current) return;
    if (!chatScrollReadyRef.current || followLatestRef.current) {
      scrollToLatest("auto");
      chatScrollReadyRef.current = true;
    }
  }, [selectedId, conversationOpening, messages.length, pending.length, messagesLoading, scrollToLatest]);
  useEffect(() => {
    if(conversationOpening)return;
    const box=scrollRef.current;
    const content=messagesContentRef.current;
    if(!box || !content || !selectedId || typeof ResizeObserver==="undefined") return;
    const observer=new ResizeObserver(() => {
      if(chatScrollReadyRef.current && followLatestRef.current && !messagesLoading) scrollToLatest("auto");
    });
    observer.observe(content);
    observer.observe(box);
    return ()=>observer.disconnect();
  }, [selectedId,conversationOpening,messagesLoading,scrollToLatest]);
  const openParticipants = async () => {
    if(!selected||!activeOrganizationId)return;
    setParticipantsOpen(true);setParticipantUserId("");setParticipantsBusy(true);
    try {
      const [list,operators]=await Promise.all([
        operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"participants"),
        canOperateSelected ? operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"members") : Promise.resolve({members:[]}),
      ]);
      setParticipants(list.participants||[]);
      setMembers(operators.members||[]);
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível consultar os participantes."));}
    finally{setParticipantsBusy(false);}
  };
  const changeParticipant = async(action:"participant_add"|"participant_respond"|"participant_remove",targetId:string,approve?:boolean) => {
    if(!selected||!activeOrganizationId||participantsBusy)return;
    setParticipantsBusy(true);
    try {
      await operateUnionWhatsAppInbox(activeOrganizationId,selected.id,action,
        {target_user_id:targetId,...(approve===undefined?{}:{approve})});
      const list=await operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"participants")
        .catch(()=>({participants:[] as UnionWhatsAppParticipant[]}));
      setParticipants(list.participants||[]);
      setParticipantUserId("");
      setParticipantsRevision(value=>value+1);
      if(action==="participant_remove"&&targetId===user?.id){
        setParticipantsOpen(false);setSelectedId(null);
      }
      notifyAdmin(action==="participant_add"?"Operador adicionado à conversa.":
        action==="participant_remove"?"Participação encerrada.":
        approve?"Participação aprovada.":"Solicitação recusada.","success");
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível atualizar a participação."));}
    finally{setParticipantsBusy(false);}
  };
  const requestParticipation=async()=>{
    if(!activeOrganizationId||participantsBusy)return;
    const input=requestProtocol.trim();
    const digits=input.replace(/\D/g,"");
    const isProtocol=/^ATD[-\s]*\d{1,12}$/i.test(input) || (/^\d{1,9}$/.test(input));
    const isPhone=!isProtocol && /^[\d\s+()\-.]+$/.test(input) && [10,11,12,13].includes(digits.length);
    if(!isProtocol && !isPhone){reportError("Informe um telefone com DDD ou um protocolo ATD-000020.");return;}
    setParticipantsBusy(true);
    try {
      const response=await operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),
        "participant_request_protocol",isProtocol ? {protocol_number:Number(digits)} : {phone:digits});
      setRequestOpen(false);setRequestProtocol("");
      if(response.participation_status==="active" && response.conversation_id){
        setFilter("in_att");setSelectedId(response.conversation_id);
        notifyAdmin("Você já participa desta conversa.","success");
      }else notifyAdmin("Solicitação enviada ao responsável pelo atendimento.","success");
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível solicitar participação."));}
    finally{setParticipantsBusy(false);}
  };

  const operate = async (action: Exclude<UnionWhatsAppInboxAction, "send_text" | "mark_read">) => {
    if (!selected || !activeOrganizationId || runningAction || attendanceActionGate.current) return;
    const original=selected;
    const org = activeOrganizationId, channel = activeChannelId, account = activeChannelPhone, conversationId = selected.id;
    const sameScope = () => organizationRef.current === org && accountRef.current === account;
    attendanceActionGate.current=true;
    setRunningAction(action);
    const closeEmbeddedOnSuccess=embedded && (action==="finish" || action==="return_queue");
    if(action==="finish" && !closeEmbeddedOnSuccess){
      setOptimisticFinish({id:conversationId,organizationId:org,account:account||null});
      setSelectedId(null);
      setSelectedFallback(null);
    }
    let confirmed=false;
    try {
      await operateUnionWhatsAppInbox(activeOrganizationId, selected.id, action);
      confirmed=true;
      if (action === "assume") {
        // Only mark messages read after successfully claiming the conversation.
        if(attendancePreferences?.markReadWhenAssuming)
          await operateUnionWhatsAppInbox(activeOrganizationId, selected.id, "mark_read").catch(() => null);
      }
      // O status da conversa muda, mas a aba escolhida pelo operador não muda.
      // Atualizar o filtro atual e manter a conversa assumida aberta, mesmo fora da lista.
      if (!sameScope()) return;
      // O modal não possui lista de conversas: fechar somente após confirmação do servidor.
      if(closeEmbeddedOnSuccess){
        conversationTotalCacheRef.current.clear();
        conversationPageCacheRef.current.clear();
        notifyAdmin(action==="finish"?"Atendimento finalizado com sucesso.":"Atendimento devolvido à fila.","success");
        if(attendanceViewMountedRef.current && selectedIdRef.current===conversationId)onBack();
        return;
      }
      if (action !== "assume" && selectedIdRef.current === conversationId) {
        setSelectedId(null);
        setSelectedFallback(null);
      }
      conversationTotalCacheRef.current.clear();
      conversationPageCacheRef.current.clear();
      if(action==="finish")setConversations(current=>current.filter(item=>item.id!==conversationId || item.status==="finished"));
      await refresh(true);
      if (action === "assume" && channel && account && sameScope() && selectedIdRef.current === conversationId) {
        const updated = await getUnionWhatsAppConversation(org, conversationId, channel, account).catch(() => null);
        if (sameScope() && selectedIdRef.current === conversationId) {
          if (updated) {
            setSelectedFallback(withCachedContactName(updated));
            setConversations(current => current.map(item => item.id === updated.id ? withCachedContactName(updated) : item));
          } else {
            // Não manter o status anterior se a conversa já saiu da fila.
            setSelectedFallback(null);
          }
        }
      }
      if (action==="assume" && sameScope() && selectedIdRef.current === conversationId && attendancePreferences?.focusComposerOnOpen)
        window.setTimeout(() => inputRef.current?.focus(), 100);
      const successMessages:Partial<Record<typeof action,string>> = {
        assume:"Atendimento assumido com sucesso.",
        finish:"Atendimento finalizado com sucesso.",
        return_queue:"Atendimento devolvido à fila.",
        reopen:"Atendimento reaberto com sucesso.",
      };
      if (successMessages[action]) notifyAdmin(successMessages[action],"success");
    } catch (reason) {
      if(sameScope() && attendanceViewMountedRef.current){
        if(action==="finish"&&!confirmed&&selectedIdRef.current===null){
          setSelectedFallback(original);
          setSelectedId(conversationId);
        }
        reportError(systemErrorMessage(reason, "Não foi possível atualizar o atendimento."));
      }
    } finally {
      if(action==="finish")setOptimisticFinish(null);
      attendanceActionGate.current=false;
      setRunningAction(null);
    }
  };

  // Visualizar ou digitar não abre protocolo. Apenas o envio confirmado.
  const sendFinishedFirstMessage = async () => {
    if(!selected || selected.status!=="finished" || !canStartFinished ||
       !selected.contact_phone || !activeOrganizationId || !activeChannelId ||
       !activeChannelPhone || sendingFinishedMessage || finishedSendGate.current ||
       imageOptimizing || recording || (orderContactBlocked && (!attachment || !orderAttachmentRef.current)) || (!finishedFirstMessage.trim() && !attachment))return;
    const org=activeOrganizationId, channel=activeChannelId, account=activeChannelPhone, threadId=selected.id;
    const message=orderContactBlocked ? "" : finishedFirstMessage.trim();
    const orderAttachment=attachment?orderAttachmentRef.current:null;
    const file=attachment;
    if(file?.type==="image/webp" && message){setFinishedStartError("Figurinhas não aceitam legenda.");return;}
    const key=JSON.stringify([org,channel,account,threadId,message,file?.name,file?.size,file?.type,file?.lastModified]);
    if(finishedSendRef.current?.key!==key)finishedSendRef.current={key,id:crypto.randomUUID()};
    const token={};
    finishedSendGate.current=token;
    const currentScope=()=>organizationRef.current===org && accountRef.current===account &&
      selectedIdRef.current===threadId && finishedSendGate.current===token;
    setSendingFinishedMessage(true);
    setFinishedStartError("");
    try {
      let conversationId:string;
      if(file){
        const requestId=finishedSendRef.current.id;
        const fileType=file.type==="image/webp"?"sticker":file.type.startsWith("image/")?"image":
          file.type.startsWith("audio/")?"audio":file.type.startsWith("video/")?"video":"file";
        const base={media_name:file.name,media_mime:file.type,media_type:fileType,media_size:file.size,
          client_message_id:requestId,first_media:true,shortcut_token:shortcutToken,service_order_id:sourceOrderId,
          ...(orderAttachment?{order_attachment:orderAttachment}:{})};
        const upload=await operateUnionWhatsAppInbox(org,threadId,"prepare_media",base);
        if(!upload.upload_path || !upload.upload_token)throw Error("O envio seguro do arquivo não foi autorizado.");
        if(!currentScope())return;
        const {error:uploadError}=await supabase.storage.from("union-whatsapp-media")
          .uploadToSignedUrl(upload.upload_path,upload.upload_token,file,{contentType:file.type});
        if(uploadError && !/already exists|duplicate|resource already/i.test(uploadError.message))throw uploadError;
        if(!currentScope())return;
        const result=await operateUnionWhatsAppInbox(org,threadId,"send_media",{...base,text:message,media_path:upload.upload_path});
        if(!result.provider_confirmed || !result.first_message_sent)throw Error("Não foi possível confirmar o novo protocolo após o envio do arquivo.");
        conversationId=result.conversation_id||"";
      }else{
        conversationId=await startUnionWhatsAppWithFirstMessage(
          org,selected.contact_phone,selected.contact_name,message,finishedSendRef.current.id,onNotificationSent,threadId,shortcutToken,sourceOrderId,
        );
      }
      if(!currentScope())return;
      if(conversationId!==threadId)
        throw new Error("A identidade da conversa mudou. Atualize o atendimento.");
      const updated=await getUnionWhatsAppConversation(org,threadId,channel,account);
      if(!currentScope())return;
      if(!updated || updated.status!=="in_att")
        throw new Error("Não foi possível confirmar a conversa depois do envio.");
      setSelectedFallback(withCachedContactName(updated));
      setConversations(current=>current.map(item=>item.id===updated.id?withCachedContactName(updated):item));
      setProtocolFilter(null);
      setFilter("in_att");
      finishedSendRef.current=null;
      setFinishedFirstMessage("");
      setAttachment(null);if(mediaPreview)previewUrls.release(mediaPreview);setMediaPreview(null);
      if(mediaInputRef.current)mediaInputRef.current.value="";setActionPanel(null);
      void refreshMessages(threadId,true);
    }catch(reason){
      if(currentScope())setFinishedStartError(systemErrorMessage(reason,"Não foi possível enviar a mensagem."));
    }finally{
      if(finishedSendGate.current===token){
        finishedSendGate.current=null;
        setSendingFinishedMessage(false);
      }
    }
  };

  useEffect(()=>{
    if(newConversationOpen)return;
    // Invalidate an in-flight verification when the dialog closes. No stale
    // result should unlock a conversation after the operator opens it again.
    numberCheckSequence.current+=1;
    setVerifiedContact(null);setNumberNotice("");setNumberError("");
    setCheckingNumber(false);setNewPhone("");setNewName("");
  },[newConversationOpen]);

  const openFromContact = async(contact:UnionWhatsAppContact):Promise<boolean> => {
    if(!activeOrganizationId||!activeChannelId||!activeChannelPhone)return false;
    // Busca exata no servidor, inclusive entre outras abas e fora da página 1.
    // A RLS impede abrir conversas às quais o operador não tem acesso.
    const org=activeOrganizationId,channel=activeChannelId,account=activeChannelPhone;
    let existing=await findUnionWhatsAppConversationByContact(org,channel,account,contact.chat_jid);
    if(!existing&&canManage&&contact.contact_phone&&contact.chat_jid===contact.contact_phone+"@s.whatsapp.net"&&isUnifiedHistoryPilotEnabled(org)&&hasPermission("whatsapp.history_import.view")&&hasPermission("whatsapp.history_import.manage")){
      // An archive lookup never verifies the WhatsApp number or opens an active attendance.
      const id=await openBoundHistoricalConversation(org,contact.id,channel,account);
      if(id){
        existing=await getUnionWhatsAppConversation(org,id,channel,account);
        if(!existing)throw Error("Conversa histórica indisponível.");
      }
    }
    if(organizationRef.current!==org||accountRef.current!==account)return false;
    if(existing){
      if(newStartGate.current)return false;closeNewConversationDraft();
      setDepartmentFilter("all");setOperatorFilter("all");
      setQuery("");setDebouncedQuery("");setConversationPage(0);
      setProtocolFilter(null);setSelectedFallback(withCachedContactName(existing));
      setFilter(hasForwarding(existing)?"forwarded":existing.status==="abandoned"?"waiting":existing.status);
      setSelectedId(existing.id);
      setContactsOpen(false);
      return true;
    }
    if(!canAction("start_new_conversation") || !contact.contact_phone){
      reportError("Este contato não possui conversa acessível nem permissão ou número para iniciar outra.");
      return false;
    }
    const display=contact.display_name||contact.imported_name||contact.profile_name||"";
    if(newStartGate.current)return false;closeNewConversationDraft();
    setNewPhone(brazilPhoneMask(contact.contact_phone));
    setNewName(display);
    setNewConversationOpen(true);
    setContactsOpen(false);
    return true;
  };

  const checkNewNumber = async () => {
    if(!activeOrganizationId || checkingNumber || starting)return;
    const sequence=++numberCheckSequence.current;
    setVerifiedContact(null);setNumberNotice("");setNumberError("");setCheckingNumber(true);
    try {
      const phone=brazilNumberDigits(newPhone);
      if(!/^[1-9][0-9][0-9]{8,9}$/.test(phone))throw Error("Informe DDD e número válido.");
      const result=await operateUnionWhatsAppInbox(activeOrganizationId,crypto.randomUUID(),
        "check_number",{phone:"55"+phone});
      if(sequence!==numberCheckSequence.current)return;
      if(!result.phone)throw Error("O WhatsApp não confirmou este número.");
      const displayName=String(result.contact_name||"").trim();
      setNewPhone(brazilPhoneMask(result.phone));
      setNewName(old=>displayName||old);
      setVerifiedContact({
        phone:result.phone,name:displayName,avatarUrl:result.avatar_url??null,
        nameSource:result.name_source??null,
      });
      setNumberNotice(result.distinct_identities
        ? "Número confirmado. As variantes do nono dígito correspondem a contas diferentes."
        : result.adjusted ? "Número confirmado e normalizado pelo WhatsApp."
        : "Número confirmado no WhatsApp.");
    }catch(err){
      if(sequence===numberCheckSequence.current){
        setVerifiedContact(null);
        setNumberError(systemErrorMessage(err,"Não foi possível verificar este número."));
      }
    }finally{
      if(sequence===numberCheckSequence.current)setCheckingNumber(false);
    }
  };

  const startConversation = async () => {
    if (!activeOrganizationId || !activeChannelId || !activeChannelPhone ||
        !canAction("start_new_conversation") || starting || checkingNumber || !verifiedContact || newStartGate.current)return;
    const digits=brazilNumberDigits(newPhone);
    if("55"+digits!==verifiedContact.phone || !/^[1-9][0-9][0-9]{8,9}$/.test(digits)){
      setVerifiedContact(null);setNumberError("O telefone foi alterado. Verifique novamente antes de abrir.");
      return;
    }
    const org=activeOrganizationId,channel=activeChannelId,account=activeChannelPhone;
    const sequence=numberCheckSequence.current;
    const currentScope=()=>organizationRef.current===org && accountRef.current===account && numberCheckSequence.current===sequence;
    newStartGate.current=true;setStarting(true);setNumberError("");
    try {
      // Opening a verified number is read-only. Reuse an accessible active
      // conversation; otherwise compose the first message before creating a protocol.
      const existing=await findUnionWhatsAppConversationByContact(org,channel,account,verifiedContact.phone+"@s.whatsapp.net");
      if(!currentScope())return;
      if(existing?.status==="in_att" || (existing?.status==="finished" && canAction("reopen") && canAction("start") && canSend)){
        setDepartmentFilter("all");setOperatorFilter("all");setQuery("");setDebouncedQuery("");setConversationPage(0);
        setProtocolFilter(null);setSelectedFallback(withCachedContactName(existing));
        setFilter(existing.status==="finished"?"finished":hasForwarding(existing)?"forwarded":"in_att");setSelectedId(existing.id);
        setNewConversationOpen(false);
        return;
      }
      if(!canAction("start") || !canAction("send") || !hasPermission("whatsapp.inbox.send")){
        setNumberError("Seu perfil não permite iniciar atendimento e enviar mensagens.");
        return;
      }
      const target={org,channel,account,phone:verifiedContact.phone,name:newName.trim()||verifiedContact.name||verifiedContact.phone,avatarUrl:verifiedContact.avatarUrl,existingId:existing?.id||null};
      newDraftRef.current=target;setNewConversationDraft(target);firstNewSendRef.current=null;setNewDraftError("");
      setDraft("");setQuickReplyHasOperator(false);setReplyTarget(null);setAttachment(null);setMediaPreview(null);setEmojiOpen(false);setStickerOpen(false);setActionPanel(null);
      setProtocolFilter(null);setSelectedFallback(existing?withCachedContactName(existing):null);setSelectedId(existing?.id||null);
      if(existing){setDepartmentFilter("all");setOperatorFilter("all");setQuery("");setDebouncedQuery("");setConversationPage(0);setFilter(hasForwarding(existing)?"forwarded":existing.status==="abandoned"?"waiting":existing.status);}
      setNewConversationOpen(false);
      requestAnimationFrame(()=>inputRef.current?.focus({preventScroll:true}));
    }catch(reason){
      if(currentScope())setNumberError(systemErrorMessage(reason,"Não foi possível abrir a conversa."));
    }finally{newStartGate.current=false;setStarting(false);}
  };

  // Cartão de contato recebido: abre o formulário de Nova conversa já preenchido. Não cria protocolo;
  // o envio continua passando pela validação de número e pela permissão do servidor (ação start).
  const startConversationFromCard=(name:string,phone:string)=>{
    if(!canAction("start_new_conversation")||newStartGate.current)return;
    numberCheckSequence.current+=1;closeNewConversationDraft();
    setNewPhone(brazilPhoneMask(phone));setNewName(name);setVerifiedContact(null);setNumberNotice("");setNumberError("");
    setNewConversationOpen(true);
  };
  // Cartão de contato: vincular a uma OS adiciona o número ao cadastro do cliente da OS (ação crm_contact_save,
  // validada de novo no servidor). Não abre conversa nem cria protocolo.
  const canLinkContactCard=hasPermission("registrations.contacts.manage")&&hasPermission("customers.view")&&hasPermission("orders.details.view")&&canAction("create_contacts");
  const linkContactCardToOrder=(name:string,phone:string)=>{
    if(!canLinkContactCard||!activeOrganizationId)return;
    setCardOrderLink({organizationId:activeOrganizationId,name,phone:brazilPhoneMask(phone)});
  };
  const closeNewConversationDraft=()=>{
    if(newStartGate.current || !newDraftRef.current)return;
    newDraftRef.current=null;setNewConversationDraft(null);firstNewSendRef.current=null;setNewDraftError("");
    setDraft("");setQuickReplyHasOperator(false);setEmojiOpen(false);setActionPanel(null);
    setAttachment(null);if(mediaPreview)previewUrls.release(mediaPreview);setMediaPreview(null);if(mediaInputRef.current)mediaInputRef.current.value="";
  };
  const sendNewConversationFirstMessage=async(message:string,file?:File|null)=>{
    const target=newDraftRef.current;
    if(!target || target.org!==activeOrganizationId || target.channel!==activeChannelId || target.account!==activeChannelPhone ||
       newStartGate.current || (!message.trim()&&!file) || !canAction("start_new_conversation") ||
       !canAction("start") || !canAction("send") || !hasPermission("whatsapp.inbox.send"))return;
    const {org,channel,account}=target;
    const currentScope=()=>organizationRef.current===org && accountRef.current===account && newDraftRef.current===target;
    const key=JSON.stringify([org,channel,account,target.phone,message.trim(),file?.name,file?.type,file?.size,file?.lastModified]);
    if(firstNewSendRef.current?.key!==key)firstNewSendRef.current={key,id:crypto.randomUUID()};
    newStartGate.current=true;setStarting(true);setNewDraftError("");
    try{
      const id=file ? await startUnionWhatsAppWithFirstAttachment(org,target.phone,target.name,message,file,firstNewSendRef.current.id) : await startUnionWhatsAppWithFirstMessage(org,target.phone,target.name,message,firstNewSendRef.current.id);
      if(!currentScope())return;
      firstNewSendRef.current=null;newDraftRef.current=null;setNewConversationDraft(null);setDraft("");setQuickReplyHasOperator(false);
      setAttachment(null);if(mediaPreview)previewUrls.release(mediaPreview);setMediaPreview(null);if(mediaInputRef.current)mediaInputRef.current.value="";
      setDepartmentFilter("all");setOperatorFilter("all");setQuery("");setDebouncedQuery("");setConversationPage(0);
      setProtocolFilter(null);setSelectedFallback(null);setFilter("in_att");setSelectedId(id);setEmojiOpen(false);setActionPanel(null);
      void getUnionWhatsAppConversation(org,id,channel,account).then(updated=>{
        if(updated && organizationRef.current===org && accountRef.current===account){
          setSelectedFallback(current=>current && current.id!==id?current:withCachedContactName(updated));
          setConversations(current=>current.some(item=>item.id===id)?current.map(item=>item.id===id?withCachedContactName(updated):item):[withCachedContactName(updated),...current]);
        }
      }).catch(()=>undefined);
      if(target.existingId===id)void refreshMessages(id,true);
    }catch(reason){
      if(currentScope())setNewDraftError(systemErrorMessage(reason,"Não foi possível enviar a primeira mensagem."));
    }finally{newStartGate.current=false;setStarting(false);}
  };

  const showRouting = async () => {
    if (!selected || !activeOrganizationId || !canAction("transfer") ||
      (!canManage && selected.assigned_to !== user?.id) || runningAction)return;
    setRoutingOpen(true);
    setRoutingLoading(true);
    setMembers([]);
    setTargetUserId("");
    setTargetDepartmentId("");
    setRoutingMode("operator");
    
    try {
      const [response]=await Promise.all([
        operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"members"),
        loadDepartments(),
      ]);
      setMembers(response.members||[]);
    }catch(reason){
      reportError(systemErrorMessage(reason,"Não foi possível carregar os destinos do encaminhamento."));
    }finally{setRoutingLoading(false);}
  };

  const transfer = async () => {
    if (!selected || !activeOrganizationId || !(routingMode==="department"?targetDepartmentId:targetUserId) || runningAction) return;
    setRunningAction("transfer");
    try {
      await operateUnionWhatsAppInbox(activeOrganizationId,selected.id,
        routingMode==="department"?"transfer_department":"transfer",
        routingMode==="department"?{department_id:targetDepartmentId}:{target_user_id:targetUserId});
      setRoutingOpen(false);
      setSelectedId(null);
      setSelectedFallback(null);
      if(filter!=="forwarded") {
        setConversationPage(0);
        setFilter("forwarded");
      } else {
        void refresh(true);
      }
      notifyAdmin("Atendimento encaminhado com sucesso.","success");
    } catch (reason) {
      reportError(systemErrorMessage(reason, "Não foi possível encaminhar o atendimento."));
    } finally {
      setRunningAction(null);
    }
  };

  const stopRecording = (discard = false) => {
    const recorder=recorderRef.current;
    if(!recorder) return;
    discardRecordingRef.current=discard;
    if(recorder.state!=="inactive") recorder.stop();
    micStreamRef.current?.getTracks().forEach(track=>track.stop());
    micStreamRef.current=null;
    setRecording(false);
  };

  const startRecording = async () => {
    if(!(canReply || canStartFinished) || recording || imageOptimizing || attachment) return;
    if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder==="undefined") {
      reportError("Este navegador não permite gravar áudio. Use o anexo para enviar um arquivo.");return;
    }
    const formats=["audio/ogg;codecs=opus","audio/webm;codecs=opus","audio/webm","audio/mp4"];
    const selectedFormat=formats.find(value=>MediaRecorder.isTypeSupported(value));
    if(!selectedFormat) {reportError("O navegador não oferece um formato de gravação compatível.");return;}
    let stream:MediaStream|null=null;
    try {
      const acquiredStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});
      stream=acquiredStream;
      const recorder=new MediaRecorder(acquiredStream,{mimeType:selectedFormat,audioBitsPerSecond:64000});
      micStreamRef.current=acquiredStream;
      recorderRef.current=recorder;
      discardRecordingRef.current=false;
      const pieces:Blob[]=[];
      recorder.ondataavailable=event=>{if(event.data.size) pieces.push(event.data);};
      recorder.onstop=()=>{
        acquiredStream.getTracks().forEach(track=>track.stop());
        if(recorderRef.current===recorder) recorderRef.current=null;
        if(micStreamRef.current===acquiredStream) micStreamRef.current=null;
        setRecording(false);
        if(discardRecordingRef.current || !pieces.length)return;
        const realMime=recorder.mimeType.split(";")[0];
        const ext=realMime==="audio/ogg"?"ogg":realMime==="audio/mp4"?"m4a":"webm";
        const file=new File(pieces,`gravacao-${new Date().toISOString().replace(/[:.]/g,"-")}.${ext}`,{
          type:realMime,lastModified:Date.now(),
        });
        void onChooseMedia(file);
      };
      recorder.onerror=()=>{
        acquiredStream.getTracks().forEach(track=>track.stop());
        setRecording(false);
        reportError("A gravação de áudio foi interrompida.");
      };
      // MP4/AAC timesliced chunks can contain independent fragment metadata.
      // Produce one finalized recording blob to avoid a 1-second playable file.
      recorder.start();
      setRecordingSeconds(0);
      setRecording(true);
      
    } catch (reason) {
      stream?.getTracks().forEach(track=>track.stop());
      const name=reason instanceof DOMException ? reason.name : "";
      reportError(name==="NotAllowedError" || name==="PermissionDeniedError"
        ? "Permita o acesso ao microfone nas configurações do navegador e tente novamente."
        : name==="NotFoundError"
          ? "Nenhum microfone foi encontrado neste dispositivo."
          : name==="NotReadableError"
            ? "Não foi possível usar o microfone. Verifique se outro aplicativo está utilizando-o."
            : "Não foi possível acessar o microfone. Verifique a permissão do navegador.");
    }
  };
  useEffect(() => {
    if(!recording) return;
    const ticker=window.setInterval(()=>setRecordingSeconds(s=>s+1),1000);
    return()=>window.clearInterval(ticker);
  },[recording]);
  useEffect(()=>()=>{
    discardRecordingRef.current=true;
    if(recorderRef.current && recorderRef.current.state!=="inactive") recorderRef.current.stop();
    micStreamRef.current?.getTracks().forEach(track=>track.stop());
  },[selectedId,activeOrganizationId]);

  const onChooseMedia = async (file: File | null, orderAttachment?: WhatsAppOrderAttachment | null) => {
    if(!file) return;
    if(orderContactBlocked && !orderAttachment) {
      reportError("Até o orçamento ser encaminhado, só é possível enviar documentos e mídias desta OS.");
      return;
    }
    const seq=++optimizeSeq.current;
    const type=file.type;
    const sticker=type==="image/webp";
    const image=["image/jpeg","image/png"].includes(type);
    const audio=["audio/ogg","audio/opus","audio/mp4","audio/mpeg","audio/webm"].includes(type);
    const video=["video/mp4","video/3gpp"].includes(type);
    const doc=["application/pdf","text/plain","application/zip","application/octet-stream",
      "application/msword","application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-powerpoint","application/vnd.openxmlformats-officedocument.presentationml.presentation"].includes(type);
    const sourceLimit=sticker ? 1048576 : image ? 25*1048576 : audio ? 16*1048576 : 25*1048576;
    if((!sticker && !image && !audio && !video && !doc) || !file.size || file.size>sourceLimit) {
      reportError("Formato não permitido ou arquivo maior que 25 MB. Áudios têm limite de 16 MB.");
      if(mediaInputRef.current) mediaInputRef.current.value="";
      return;
    }
    setImageOptimizing(image || (video && !orderAttachment));
    
    try {
      const prepared=image ? await prepareImageForUpload(file,"whatsapp-image") : video && !orderAttachment ? await prepareVideoForUpload(file) : file;
      if(seq!==optimizeSeq.current) return;
      const limit=sticker ? 1048576 : image ? 10*1048576 : audio ? 16*1048576 : 25*1048576;
      if(prepared.size>limit || (image && !["image/jpeg","image/png"].includes(prepared.type))) {
        reportError("O arquivo não pôde ser preparado dentro do limite permitido.");
        if(mediaInputRef.current) mediaInputRef.current.value="";
        return;
      }
      if(mediaPreview && !pendingMediaPreviewUrlsRef.current.has(mediaPreview)) previewUrls.release(mediaPreview);
      setMediaPreview(previewUrls.create(prepared));
      orderAttachmentRef.current=orderAttachment||null;
      setAttachment(prepared);
      inputRef.current?.focus({preventScroll:true});
    } catch(reason) {
      if(seq===optimizeSeq.current) reportError(systemErrorMessage(reason,"Falha ao preparar a mídia."));
      if(mediaInputRef.current) mediaInputRef.current.value="";
    } finally {
      if(seq===optimizeSeq.current) setImageOptimizing(false);
    }
  };

  const openQuickReplies = async () => {
    setActionPanel("quick");
    setQuickError("");
    if(!activeOrganizationId)return;
    const org=activeOrganizationId;
    setQuickLoading(true);
    try {
      const rows=await listWhatsAppQuickReplies(org,true);
      if(organizationRef.current===org)setQuickReplies(rows);
    }catch(reason){
      if(organizationRef.current===org)setQuickError(systemErrorMessage(reason,"Não foi possível carregar as mensagens rápidas."));
    }finally { if(organizationRef.current===org)setQuickLoading(false); }
  };
  const prepareOrderDocument = async (templateId:string) => {
    if(!onPrepareOrderDocument || documentPreparing || !(canReply || canStartFinished || (embeddedDraft && canSend && (canAction("start") || Boolean(shortcutToken)))))return;
    const org=activeOrganizationId,threadId=selectedId,account=activeChannelPhone;
    setDocumentPreparing(templateId);
    try {
      const file=await onPrepareOrderDocument(templateId);
      if(organizationRef.current!==org || selectedIdRef.current!==threadId || accountRef.current!==account)return;
      // Reuse the same attachment/preview checks and safe send_media pipeline.
      await onChooseMedia(file,{kind:"document",template_id:templateId});
      setActionPanel(null);
    }catch(reason){
      reportError(systemErrorMessage(reason,"Não foi possível gerar o documento da OS."));
    }finally{setDocumentPreparing(null);}
  };

  const prepareOrderImage = async (image:OrderImageOption) => {
    if(orderImageGate.current || !hasPermission("orders.section.images") ||
      !(canReply || canStartFinished || (embeddedDraft && canSend && (canAction("start") || Boolean(shortcutToken)))))return;
    const gate={};orderImageGate.current=gate;setOrderImagePreparing(true);
    const org=activeOrganizationId,threadId=selectedId,account=activeChannelPhone;
    const isCurrent=()=>orderImageGate.current===gate&&organizationRef.current===org&&selectedIdRef.current===threadId&&accountRef.current===account;
    try{
      const file=await prepareWhatsAppOrderImage(image);
      if(!isCurrent())return;
      await onChooseMedia(file,{kind:"media",media_id:image.id});
      if(isCurrent())setActionPanel(null);
    }catch(reason){
      if(isCurrent())reportError(systemErrorMessage(reason,"Não foi possível anexar a imagem da OS."));
    }finally{
      if(orderImageGate.current===gate){orderImageGate.current=null;setOrderImagePreparing(false);}
    }
  };

  const sendText = () => {
    if (!selected || !activeOrganizationId || !canReply || submitGateRef.current || imageOptimizing || (orderContactBlocked && (!attachment || !orderAttachmentRef.current)) || (!draft.trim() && !attachment)) return;
    if(replyTarget && attachment){
      reportError("Remova o anexo para enviar uma resposta vinculada.");
      return;
    }
    if(attachment?.type==="image/webp" && draft.trim()){
      reportError("Figurinhas não aceitam legenda. Envie o texto em uma mensagem separada.");return;
    }
    submitGateRef.current = true;
    queueMicrotask(() => { submitGateRef.current = false; });
    const text = orderContactBlocked ? "" : renderWhatsAppQuickReply(draft.trim(),{
      operatorName:profile?.full_name||"", customerName:selected.contact_name,
      protocol:selected.last_protocol_number ? unionWhatsAppProtocolLabel(selected.last_protocol_number) : "",
    }).trim();
    const omitOperatorPrefix=quickReplyHasOperator;
    const quoted=replyTarget;
    const optimisticText=text;
    const file = attachment;
    const orderAttachment = file ? orderAttachmentRef.current : null;
    const preview = mediaPreview;
    const fileType = file ? file.type==="image/webp" ? "sticker" : file.type.startsWith("image/") ? "image" :
      file.type.startsWith("audio/") ? "audio" : file.type.startsWith("video/") ? "video" : "file" : null;
    const threadId = selected.id;
    const organizationId = activeOrganizationId;
    const requestId = crypto.randomUUID();
    // Capture and clear the current draft before awaiting. The composer stays
    // interactive for subsequent messages, matching the SAC outbox UX.
    setDraft("");
    setReplyTarget(null);
    setQuickReplyHasOperator(false);
    setAttachment(null);
    setMediaPreview(null);
    if (mediaInputRef.current) mediaInputRef.current.value = "";
    setEmojiOpen(false);
    setStickerOpen(false);
    setActionPanel(null);
    if((fileType==="audio"||fileType==="sticker"||fileType==="image") && preview)
      pendingMediaPreviewUrlsRef.current.add(preview);
    setPending(current => [...current, {
      id: requestId, conversationId: threadId, organizationId,
      text:optimisticText, status: "sending", sentAt: new Date().toISOString(), fileName:file?.name,
      quoted:quoted ? {providerId:quoted.provider_message_id,text:quotedSummary(quoted.body_text,quoted.message_type),
        type:quoted.message_type,direction:quoted.direction} : undefined,
      mediaType:fileType || undefined,
      previewUrl:fileType==="audio"||fileType==="sticker"||fileType==="image"
        ? preview||undefined : undefined,
    }]);
    scrollToLatest("auto");
    inputRef.current?.focus({ preventScroll: true });
    sendingIds.current.add(requestId);
    void (async () => {
      try {
        let extra: {text:string;client_message_id:string;reply_to_message_id?:string;no_operator_prefix?:boolean;media_name?:string;media_mime?:string;
          media_type?:string;media_size?:number;media_path?:string;service_order_id?:string} =
          { text, client_message_id: requestId, no_operator_prefix:omitOperatorPrefix,service_order_id:sourceOrderId,
            ...(quoted ? {reply_to_message_id:quoted.id} : {}) };
        if (file && fileType) {
          const base={media_name:file.name,media_mime:file.type,
            media_type:fileType,media_size:file.size,client_message_id:requestId,service_order_id:sourceOrderId,
            ...(orderAttachment?{order_attachment:orderAttachment}:{})};
          const upload=await operateUnionWhatsAppInbox(organizationId,threadId,"prepare_media",base);
          if(!upload.upload_path || !upload.upload_token)
            throw Error("O envio seguro do arquivo não foi autorizado.");
          const {error:uploadError}=await supabase.storage.from("union-whatsapp-media")
            .uploadToSignedUrl(upload.upload_path,upload.upload_token,file,{contentType:file.type});
          if(uploadError) throw uploadError;
          extra={...extra,...base,media_path:upload.upload_path};
        }
        const result=await operateUnionWhatsAppInbox(organizationId, threadId, file ? "send_media" : "send_text", extra);
        if (organizationRef.current !== organizationId) return;
        setPending(current=>current.map(item=>item.id===requestId
          ? {...item,status:"sent",providerMessageId:result.provider_message_id||undefined,error:undefined}
          : item));
        if(!file&&result.provider_message_id&&threadId===initialConversationId)onNotificationSent?.(threadId,result.provider_message_id);
        void Promise.allSettled([refreshMessages(threadId, true), refresh(true)]);
      } catch (reason) {
        if (organizationRef.current !== organizationId) return;
        const detail = systemErrorMessage(reason, "Não foi possível confirmar o envio.");
        if (/mensagem ou anexo inv[aá]lido|assuma o atendimento|conversa n[aã]o atribu[ií]da|ponte WhatsApp da VPS precisa ser atualizada/i.test(detail) && selectedIdRef.current===threadId && selectedMessageScopeRef.current===selectedMessageScope) {
          if (!file) setDraft(current => current || text);
          if(quoted)setReplyTarget(current=>current||quoted);
          setPending(current => current.filter(item => item.id !== requestId));
          reportError(detail);
          return;
        }
        setPending(current => current.map(item => item.id === requestId
          ? { ...item, status: /confirm|pendente|verifique/i.test(detail) ? "unknown" : "failed", error: detail }
          : item));
      } finally {
        if (preview && !["audio","sticker","image"].includes(fileType||"")) previewUrls.release(preview);
        sendingIds.current.delete(requestId);
      }
    })();
  };


  const refreshStickers=useCallback(async()=>{
    if(!activeOrganizationId || !selected?.id)return;
    setStickerLoading(true);
    try{
      const result=await operateUnionWhatsAppInbox(activeOrganizationId,selected.id,"sticker_list");
      if(organizationRef.current===activeOrganizationId)setStickers(result.stickers||[]);
    }catch(reason){
      reportError(systemErrorMessage(reason,"Não foi possível abrir as figurinhas."));
    }finally{setStickerLoading(false);}
  },[activeOrganizationId,selected?.id,reportError]);

  useEffect(()=>{
    setStickerOpen(false);
    setStickers([]);
  },[activeOrganizationId,selected?.id]);
  useEffect(()=>{
    if(stickerOpen)void refreshStickers();
  },[stickerOpen,refreshStickers]);

  // Read the saved state once for visible sticker messages. Avoid loading
  // the entire company sticker library (and generating signed URLs) on every
  // conversation refresh. The action is scoped to this operator and thread.
  const visibleStickerIds=useMemo(()=>messages
    .filter(row=>!row.read_only&&row.message_type==="sticker").map(row=>row.id)
    .slice(-100).sort().join(","),[messages]);
  useEffect(()=>{
    stickerSavedScopeRef.current=String(activeOrganizationId||"")+":"+String(selectedId||"");
    setSavedStickerMessageIds(new Set());
    stickerSaveInFlightRef.current.clear();
  },[activeOrganizationId,selectedId]);
  useEffect(()=>{
    if(!activeOrganizationId || !selectedId || !canSend || !visibleStickerIds)return;
    const org=activeOrganizationId,threadId=selectedId,scope=org+":"+threadId;
    let cancelled=false;
    void operateUnionWhatsAppInbox(org,threadId,"sticker_saved_ids",{
      message_ids:visibleStickerIds.split(","),
    }).then(result=>{
      if(cancelled || stickerSavedScopeRef.current!==scope)return;
      setSavedStickerMessageIds(current=>{
        const next=new Set(current);
        for(const id of result.saved_message_ids||[])next.add(id);
        return next;
      });
    }).catch(()=>undefined);
    return()=>{cancelled=true;};
  },[activeOrganizationId,selectedId,canSend,visibleStickerIds]);

  const uploadStickerToLibrary=async(file:File)=>{
    if(!selected?.id || !activeOrganizationId)return;
    if(file.type!=="image/webp" || !file.size || file.size>1048576){
      reportError("Selecione uma figurinha WebP com até 1 MB.");
      return;
    }
    const org=activeOrganizationId,threadId=selected.id;
    setStickerBusy("upload");
    try{
      const prepare=await operateUnionWhatsAppInbox(org,threadId,"sticker_prepare",{
        media_size:file.size,media_mime:file.type,
      });
      if(!prepare.upload_path || !prepare.upload_token || !prepare.sticker_id)
        throw Error("Não foi possível autorizar o upload da figurinha.");
      const {error:uploadError}=await supabase.storage.from("union-whatsapp-media")
        .uploadToSignedUrl(prepare.upload_path,prepare.upload_token,file,{contentType:"image/webp"});
      if(uploadError)throw uploadError;
      await operateUnionWhatsAppInbox(org,threadId,"sticker_commit",{
        sticker_id:prepare.sticker_id,media_size:file.size,media_mime:"image/webp",
      });
      if(organizationRef.current===org){
        await refreshStickers();
        notifyAdmin("Figurinha adicionada à coleção da empresa.","success");
      }
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível adicionar a figurinha."));}
    finally{setStickerBusy(null);}
  };

  const stickerSendGateRef=useRef(false);
  const sendSavedSticker=async(stickerId:string,previewUrl?:string)=>{
    if(!canReply || !selected?.id || !activeOrganizationId || stickerSendGateRef.current)return;
    stickerSendGateRef.current=true;
    const threadId=selected.id, organizationId=activeOrganizationId;
    const requestId=crypto.randomUUID();
    setStickerBusy(stickerId);
    setPending(current=>[...current,{
      id:requestId,conversationId:threadId,organizationId,
      text:"",mediaType:"sticker",fileName:"Figurinha",previewUrl,
      sentAt:new Date().toISOString(),status:"sending",
    }]);
    scrollToLatest("auto");
    try{
      const result=await operateUnionWhatsAppInbox(organizationId,threadId,"sticker_send",{
        sticker_id:stickerId,client_message_id:requestId,service_order_id:sourceOrderId,
      });
      if(organizationRef.current!==organizationId)return;
      setPending(current=>current.map(item=>item.id===requestId
        ? {...item,status:"sent",providerMessageId:result.provider_message_id||undefined}
        : item));
      setStickerOpen(false);
      void Promise.allSettled([refreshMessages(threadId,true),refresh(true),refreshStickers()]);
    }catch(reason){
      if(organizationRef.current!==organizationId)return;
      const detail=systemErrorMessage(reason,"Não foi possível enviar a figurinha.");
      setPending(current=>current.map(item=>item.id===requestId
        ? {...item,status:/confirm|pendente|verifique/i.test(detail)?"unknown":"failed",error:detail}
        : item));
      reportError(detail);
    }finally{setStickerBusy(null);stickerSendGateRef.current=false;}
  };

  const saveReceivedSticker=(message:UnionWhatsAppMessage)=>{
    if(message.read_only)return;
    if(!activeOrganizationId || !selected?.id || savedStickerMessageIds.has(message.id) ||
      stickerSaveInFlightRef.current.has(message.id))return;
    const org=activeOrganizationId,threadId=selected.id,scope=org+":"+threadId;
    stickerSaveInFlightRef.current.add(message.id);
    // Optimistic state: the label vanishes at the click, not after the request.
    setSavedStickerMessageIds(current=>new Set(current).add(message.id));
    void operateUnionWhatsAppInbox(org,threadId,"sticker_save",{message_id:message.id})
      .then(()=>{
        if(stickerSavedScopeRef.current===scope && stickerOpen)void refreshStickers();
      })
      .catch(()=>{
        // Silent rollback: restore the small Save action without a toast.
        if(stickerSavedScopeRef.current!==scope)return;
        setSavedStickerMessageIds(current=>{
          const next=new Set(current);
          next.delete(message.id);
          return next;
        });
      })
      .finally(()=>stickerSaveInFlightRef.current.delete(message.id));
  };
  const toggleFavoriteSticker=async(sticker:UnionWhatsAppSavedSticker)=>{
    if(!selected?.id||!activeOrganizationId||
      favoriteToggleInFlightRef.current.has(sticker.id))return;
    const org=activeOrganizationId,threadId=selected.id;
    const nextFavorite=!sticker.is_favorite;
    favoriteToggleInFlightRef.current.add(sticker.id);
    // Immediate toggle. If the request fails, revert without changing the
    // selected tab or rebuilding the sticker collection.
    setStickers(current=>current.map(row=>row.id===sticker.id
      ? {...row,is_favorite:nextFavorite}:row));
    try{
      await operateUnionWhatsAppInbox(org,threadId,"sticker_favorite",{
        sticker_id:sticker.id,is_favorite:nextFavorite,
      });
    }catch{
      if(organizationRef.current===org){
        setStickers(current=>current.map(row=>row.id===sticker.id
          ? {...row,is_favorite:sticker.is_favorite}:row));
      }
    }finally{favoriteToggleInFlightRef.current.delete(sticker.id);}
  };
  const removeSavedSticker=async(sticker:UnionWhatsAppSavedSticker)=>{
    if(!selected?.id||!activeOrganizationId||stickerBusy)return;
    if(!window.confirm("Remover esta figurinha da coleção da empresa?"))return;
    const org=activeOrganizationId;
    setStickerBusy(sticker.id);
    try{
      await operateUnionWhatsAppInbox(org,selected.id,"sticker_remove",{sticker_id:sticker.id});
      if(organizationRef.current===org)setStickers(current=>current.filter(row=>row.id!==sticker.id));
    }catch(reason){reportError(systemErrorMessage(reason,"Não foi possível remover a figurinha."));}
    finally{setStickerBusy(null);}
  };

  // Captured files are already validated in the mobile gateway. Preserve an
  // existing attachment, then promote each received file in order for review.
  useEffect(()=>{
    if(!selectedMessageScope || orderContactBlocked || !(canReply||canStartFinished)){
      if(mobileMediaQueue.length)setMobileMediaQueue([]);
      return;
    }
    const next=mobileMediaQueue.find(item=>item.scope===selectedMessageScope);
    if(!next || attachment || imageOptimizing || recording || replyTarget || orderImagePreparing || sendingFinishedMessage)return;
    orderAttachmentRef.current=null;
    setAttachment(next.file);
    setMediaPreview(previewUrls.create(next.file));
    setMobileMediaQueue(current=>current.filter(item=>item!==next));
  },[selectedMessageScope,orderContactBlocked,canReply,canStartFinished,mobileMediaQueue,attachment,imageOptimizing,recording,replyTarget,orderImagePreparing,sendingFinishedMessage]);

  // Shared conversation composer, including the first message.
  const renderConversationComposer=(first:boolean,finished=false)=>{
    const restricted=Boolean(orderContactBlocked);
    const value=finished?finishedFirstMessage:draft;
    const authorizedAttachment=Boolean(attachment && orderAttachmentRef.current);
    const osDraft=first&&!finished&&embedded?embeddedDraft:undefined;
    const busy=orderImagePreparing || (first&&(finished?sendingFinishedMessage:osDraft?osDraft.starting:starting));
    const mediaEnabled=!first || finished || Boolean(canSend && ((osDraft && (canAction("start") || shortcutToken)) || (newConversationDraft && canAction("start"))));
    const mobileAvailable=Boolean(!compactConversation && !restricted && selectedMessageScope && mediaEnabled && selected && (canReply || canStartFinished) && (!first || finished));
    const localCaptureAvailable=Boolean(compactConversation && !restricted && mediaEnabled);
    const insertLocation=()=>{
      if(restricted || !navigator.geolocation || busy)return;
      const org=activeOrganizationId, thread=selectedId, account=activeChannelPhone;
      setActionPanel(null);
      navigator.geolocation.getCurrentPosition(position=>{
        if(organizationRef.current!==org||selectedIdRef.current!==thread||accountRef.current!==account)return;
        const link="https://maps.google.com/?q="+position.coords.latitude+","+position.coords.longitude;
        if(finished)setFinishedFirstMessage(current=>[current,link].filter(Boolean).join("\n"));
        else setDraft(current=>[current,link].filter(Boolean).join("\n"));
      },()=>notifyAdmin("Não foi possível obter a localização. Verifique a permissão do navegador.","error"),{enableHighAccuracy:true,timeout:15000,maximumAge:0});
    };
    const firstError=first?(finished?finishedStartError:osDraft?osDraft.error:newDraftError):"";
    const customerName=finished?(selected?.contact_name||""):(first?osDraft?.name||newConversationDraft?.name||"":selected?.contact_name||"");
    const setValue=(next:string)=>{
      if(finished){setFinishedFirstMessage(next);setFinishedStartError("");}
      else{setDraft(next);if(first){if(osDraft)osDraft.onEditMessage();else setNewDraftError("");}}
    };
    const submit=()=>{
      if(orderImagePreparing || (restricted && !authorizedAttachment))return;
      // The OS draft keeps its own authorized first-send flow. Preserve the
      // normal inbox and finished-conversation dispatch paths unchanged.
      if(osDraft){
        if(!osDraft.starting&&!imageOptimizing&&!recording&&(restricted?attachment:(value.trim()||attachment)))void osDraft.onSend(restricted?"":value.trim(),attachment,restricted?orderAttachmentRef.current:null);
        return;
      }
      if(first){if(finished)void sendFinishedFirstMessage();else if(!imageOptimizing&&!recording)void sendNewConversationFirstMessage(value,attachment);}else sendText();
    };
    return <div className="mx-auto max-w-4xl">
                {firstError && <p role="alert" className="mb-2 text-xs text-destructive">{firstError}</p>}
                {mediaEnabled && (imageOptimizing || orderImagePreparing) && <div role="status" className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
                  <LoaderCircle size={14} className="animate-spin"/> Otimizando mídia antes do envio...
                </div>}
                {mediaEnabled && recording && <div role="status" className="mb-2 flex items-center gap-2 text-xs font-semibold text-red-600">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-red-600"/>
                  Gravando · {String(Math.floor(recordingSeconds/60)).padStart(2,"0")}:{String(recordingSeconds%60).padStart(2,"0")}
                  <button type="button" onClick={()=>stopRecording(true)} className="ml-auto rounded-md border border-border px-2 py-1 text-muted-foreground hover:bg-muted">Cancelar</button>
                  <button type="button" onClick={()=>stopRecording(false)} className="rounded-md bg-primary px-2 py-1 text-primary-foreground">Concluir</button>
                </div>}
                {!first && replyTarget && <div className="mb-2 flex items-center gap-2 rounded-lg border-l-[3px] border-primary bg-muted/50 px-3 py-2 text-xs">
                  <Reply size={17} className="shrink-0 text-primary"/>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-primary">Respondendo {replyTarget.direction==="incoming"?"ao cliente":"à sua mensagem"}</p>
                    <p className="truncate text-muted-foreground">{quotedSummary(replyTarget.body_text,replyTarget.message_type)}</p>
                  </div>
                  <button type="button" aria-label="Cancelar resposta" title="Cancelar resposta"
                    onClick={()=>setReplyTarget(null)} className="rounded p-1 text-muted-foreground hover:bg-background">
                    <X size={18}/>
                  </button>
                </div>}
                {mediaEnabled && !restricted && mobileMediaQueue.some(item=>item.scope===selectedMessageScope) && <div className="mb-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Mais {mobileMediaQueue.filter(item=>item.scope===selectedMessageScope).length} mídia(s) recebida(s) do celular, aguardando revisão.</span>
                  <button type="button" className="font-semibold text-primary" onClick={()=>setMobileMediaQueue([])}>Limpar fila</button>
                </div>}
                {mediaEnabled && attachment && <WhatsAppAttachmentPreview file={attachment} url={mediaPreview} disabled={busy}
                  onRemove={()=>{setAttachment(null);if(mediaPreview)previewUrls.release(mediaPreview);setMediaPreview(null);if(mediaInputRef.current)mediaInputRef.current.value="";}}/>}
                <form ref={actionPanelRef} className={`attendance-composer relative flex min-w-0 flex-wrap items-end rounded-xl border border-border bg-muted/55 transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 xl:flex-nowrap ${detachedWindow ? "md:flex-nowrap" : ""}`}
                  onSubmit={event => { event.preventDefault(); submit(); }}>
                  <input ref={stickerFileInputRef} type="file" className="hidden"
                    accept="image/webp,.webp" aria-label="Enviar figurinha WebP"
                    onChange={event=>{const file=event.target.files?.[0]||null;
                      event.currentTarget.value="";
                      if(file)void uploadStickerToLibrary(file);
                    }}/>
                  <input ref={mediaInputRef} type="file" className="hidden"
                    accept="image/jpeg,image/png,image/webp,audio/ogg,audio/opus,audio/mp4,audio/mpeg,audio/webm,video/mp4,video/3gpp,application/pdf,text/plain,application/zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                    aria-label="Selecionar anexo" onChange={event => { void onChooseMedia(event.target.files?.[0] || null); }}/>
                  <button type="button" disabled={!mediaEnabled || busy || restricted || Boolean(replyTarget)} aria-label="Anexar imagem, áudio, vídeo ou arquivo"
                    title="Anexar (figurinhas WebP até 1 MB; imagens 10 MB; áudio 16 MB; vídeo/documentos 25 MB)"
                    onClick={() => mediaInputRef.current?.click()}
                    className={`attendance-composer-tools order-1 flex h-10 w-11 shrink-0 items-center justify-center border-r border-border text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 xl:order-none xl:h-12 xl:w-12 xl:rounded-l-[11px] ${detachedWindow ? "md:order-none md:h-12 md:w-12 md:rounded-l-[11px]" : ""}`}>
                    <Paperclip size={22}/>
                  </button>
                  {mobileAvailable && selectedMessageScope && <DeviceCaptureBridge
                    key={selectedMessageScope}
                    context="whatsapp" standalonePhotos
                    disabled={busy}
                    buttonClassName="attendance-composer-tools order-1 !rounded-none !border-y-0 !border-l-0 !border-r-border !bg-transparent xl:order-none xl:!h-12"
                    onPhoto={file=>{
                      if(selectedMessageScopeRef.current!==selectedMessageScope || restricted)throw Error("A conversa mudou. Conecte novamente.");
                      setMobileMediaQueue(current=>[...current,{scope:selectedMessageScope,file}]);
                    }}
                    onSerial={link=>{
                      if(selectedMessageScopeRef.current!==selectedMessageScope || restricted || !/^https:\/\/maps\.google\.com\/\?q=-?[0-9.eE+]+,-?[0-9.eE+]+$/.test(link))return;
                      if(finished)setFinishedFirstMessage(current=>[current,link].filter(Boolean).join("\n"));
                      else setDraft(current=>[current,link].filter(Boolean).join("\n"));
                    }}
                  />}
                  {localCaptureAvailable && <>
                    <input ref={cameraPhotoRef} type="file" accept="image/jpeg,image/png" capture="environment" className="hidden" aria-label="Tirar foto para a conversa"
                      onChange={event=>{const file=event.currentTarget.files?.[0]||null;event.currentTarget.value="";setActionPanel(null);void onChooseMedia(file);}}/>
                    <input ref={cameraVideoRef} type="file" accept="video/mp4,video/3gpp" capture="environment" className="hidden" aria-label="Gravar vídeo para a conversa"
                      onChange={event=>{const file=event.currentTarget.files?.[0]||null;event.currentTarget.value="";setActionPanel(null);void onChooseMedia(file);}}/>
                  </>}
                  <div className={`attendance-composer-tools relative order-1 flex h-10 shrink-0 xl:order-none xl:h-12 ${detachedWindow ? "md:order-none md:h-12" : ""}`}>
                    <button type="button" disabled={first || restricted || Boolean(replyTarget)} aria-label="Selecionar figurinha" aria-expanded={stickerOpen}
                      title="Figurinhas da empresa" onClick={()=>{setEmojiOpen(false);setStickerOpen(open=>!open);}}
                      className={`flex h-10 w-11 items-center justify-center border-r border-border text-foreground hover:bg-muted xl:h-12 ${detachedWindow ? "md:h-12" : ""} ${stickerOpen?"bg-primary-soft text-primary":""}`}>
                      <Sticker size={21}/>
                    </button>
                    {!first && stickerOpen && <UnionWhatsAppStickerPicker
                      stickers={stickers} loading={stickerLoading} busyId={stickerBusy}
                      onSend={sticker=>void sendSavedSticker(sticker.id,sticker.preview_url||undefined)}
                      onFavorite={sticker=>void toggleFavoriteSticker(sticker)}
                      onRemove={sticker=>void removeSavedSticker(sticker)}
                      onUpload={()=>stickerFileInputRef.current?.click()}
                      onClose={()=>setStickerOpen(false)}/>}
                    <button type="button" aria-label="Selecionar emoji" aria-expanded={emojiOpen}
                      disabled={busy || restricted} onClick={() => setEmojiOpen(v => !v)}
                      className={`flex h-10 w-11 items-center justify-center border-r border-border text-foreground hover:bg-muted xl:h-12 xl:w-12 ${detachedWindow ? "md:h-12 md:w-12" : ""} ${emojiOpen ? "bg-primary-soft text-primary" : ""}`}>
                      <Smile size={22}/>
                    </button>
                    {emojiOpen && <EmojiPicker recentEmojis={[]} onSelect={emoji => { setValue(value+emoji); inputRef.current?.focus(); setEmojiOpen(false); }}/>}
                  </div>
                  <div className={`attendance-composer-tools order-1 flex h-10 shrink-0 xl:order-none xl:h-12 ${detachedWindow ? "md:order-none md:h-12" : ""}`}>
                    <button type="button" aria-label="Mais opções da conversa" title="Mais opções da conversa"
                      disabled={busy} aria-expanded={Boolean(actionPanel)} aria-haspopup="menu"
                      onClick={()=>{setEmojiOpen(false);setStickerOpen(false);setActionPanel(current=>current ? null : "actions");}}
                      className={`flex h-10 w-11 items-center justify-center border-r border-border text-foreground hover:bg-muted xl:h-12 xl:w-10 ${detachedWindow ? "md:h-12 md:w-10" : ""} ${actionPanel?"bg-primary-soft text-primary":""}`}>
                      <ChevronUp size={20}/>
                    </button>
                    {actionPanel && <div role="menu" aria-label="Opções da conversa"
                      className={`absolute inset-x-0 bottom-[calc(100%+8px)] z-[60] flex w-full max-w-[640px] flex-col overflow-hidden rounded-xl border border-border bg-card p-3 text-foreground shadow-xl ${actionPanel==="actions"?"max-h-[min(44dvh,320px)]":"h-[min(44dvh,320px)]"}`}>
                      {actionPanel==="actions" ? <div className="min-h-0 space-y-1 overflow-y-auto">
                        <p className="px-2 pb-1 text-xs font-bold text-muted-foreground">Opções da conversa</p>
                        {localCaptureAvailable && <>
                          <button type="button" role="menuitem" disabled={busy||Boolean(replyTarget)} onClick={()=>cameraPhotoRef.current?.click()} className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-40"><Camera size={17}/> Tirar foto</button>
                              <button type="button" role="menuitem" disabled={busy||Boolean(replyTarget)} onClick={()=>cameraVideoRef.current?.click()} className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-40"><Video size={17}/> Gravar vídeo</button>
                        </>}
                        {!restricted && selected && (!first||finished) && <button type="button" role="menuitem" disabled={!navigator.geolocation || busy}
                          onClick={insertLocation} className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted disabled:opacity-40"><MapPin size={17}/> Inserir minha localização</button>}
                        {!restricted && <button type="button" role="menuitem" onClick={()=>void openQuickReplies()}
                          className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted">
                          <MessageSquareText size={17}/> Mensagens rápidas
                        </button>}
                        {mediaEnabled && onPrepareOrderDocument && <button type="button" role="menuitem"
                          onClick={()=>setActionPanel("documents")}
                          className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted">
                          <FileText size={17}/> Enviar documento da OS
                        </button>}
                        {mediaEnabled && !replyTarget && hasPermission("orders.details.view") && hasPermission("orders.section.images") &&
                          (sourceOrderId || ((!first || finished) && selectedId && hasPermission("customers.view"))) &&
                          <button type="button" role="menuitem" onClick={()=>setActionPanel("images")}
                            className="flex w-full items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted">
                            <ImageIcon size={17}/> Enviar imagem da OS
                          </button>}
                      </div> : <div className="flex min-h-0 flex-1 flex-col">
                        <div className="mb-3 flex shrink-0 items-center gap-2">
                          <button type="button" onClick={()=>setActionPanel("actions")}
                            title="Voltar às opções" aria-label="Voltar às opções"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                            <ChevronLeft size={18}/>
                          </button>
                          <p className="text-sm font-bold">{actionPanel==="quick"?"Mensagens rápidas":actionPanel==="images"?"Imagens da OS":"Documentos da OS"}</p>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto">
                        {actionPanel==="images" && activeOrganizationId ? <WhatsAppOrderImages
                          key={JSON.stringify([activeOrganizationId,selectedId,sourceOrderId,activeChannelPhone])}
                          organizationId={activeOrganizationId} conversationId={selectedId||null} orderId={sourceOrderId}
                          linkedOrderId={selected?.service_order_id} busy={orderImagePreparing || imageOptimizing || Boolean(documentPreparing)}
                          onPick={image=>void prepareOrderImage(image)}/> : actionPanel==="quick" ? quickLoading ?
                          <div role="status" aria-label="Carregando mensagens rápidas"
                            className="flex h-full min-h-16 items-center justify-center">
                            <LoaderCircle size={18} className="animate-spin text-muted-foreground"/>
                          </div> :
                          quickError ? <p role="alert" className="text-xs text-destructive">{quickError}</p> :
                          quickReplies.length===0 ? <p className="py-4 text-center text-xs text-muted-foreground">Nenhuma mensagem configurada. Abra Configurações dos Atendimentos → Mensagens rápidas.</p> :
                          <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-5">
                            {quickReplies.map(item=><button key={item.id} type="button" role="menuitem"
                              title={item.message} onClick={()=>{
                                setValue(renderWhatsAppQuickReply(item.message,{
                                  operatorName:profile?.full_name||"",customerName:customerName,
                                  protocol:!first && selected?.last_protocol_number ? unionWhatsAppProtocolLabel(selected.last_protocol_number) : "",
                                }).slice(0,first?3900:4000));
                                setQuickReplyHasOperator(/\{\s*operador(?:_completo)?\s*\}/i.test(item.message));
                                setActionPanel(null);inputRef.current?.focus({preventScroll:true});
                              }}
                              className="min-h-16 rounded-lg border border-border px-2 py-2 text-center text-xs font-semibold hover:border-primary hover:bg-primary/5">
                              <span className="line-clamp-2 break-words">{item.title}</span>
                            </button>)}
                          </div> : <div className="max-h-64 space-y-1 overflow-y-auto">
                            {orderDocumentsLoading && <div role="status" className="flex items-center justify-center gap-2 py-2 text-xs text-muted-foreground"><LoaderCircle size={14} className="animate-spin"/> Consultando documentos...</div>}
                            {(orderDocumentOptions||[]).length===0 ? (!orderDocumentsLoading && <p className="py-4 text-center text-xs text-muted-foreground">Não há documentos disponíveis para envio nesta OS.</p>) :
                              (orderDocumentOptions||[]).map(item=><button key={item.id} type="button" role="menuitem"
                                disabled={Boolean(documentPreparing)} onClick={()=>void prepareOrderDocument(item.id)}
                                className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs hover:bg-muted disabled:opacity-50">
                                <FileText size={16}/><span className="min-w-0 flex-1 truncate">{item.label}</span>
                                {documentPreparing===item.id && <LoaderCircle className="animate-spin" size={15}/>}
                              </button>)}
                          </div>}
                        {actionPanel==="images" && <p className="mt-2 text-xs text-muted-foreground">Selecione a seta para anexar a foto. Revise antes de enviar.</p>}
                        {actionPanel==="documents" && <p className="mt-2 text-xs text-muted-foreground">
                          O PDF será anexado ao campo de mensagem. Revise antes de enviar.
                        </p>}
                        </div>
                      </div>}
                    </div>}
                  </div>
                  <span aria-hidden="true" className={`attendance-composer-break order-1 block h-0 basis-full xl:hidden ${detachedWindow ? "md:hidden" : ""}`}/>
                  {restricted && <span title="Envio de mensagens bloqueado até o orçamento. Você pode enviar documentos e mídias desta OS." className="order-2 flex h-12 shrink-0 items-center pl-3 text-muted-foreground xl:order-none"><LockKeyhole size={17}/></span>}
                  <textarea ref={inputRef} rows={1} aria-label="Mensagem" value={restricted?"":value} maxLength={first?3900:4000} disabled={busy || restricted}
                    lang="pt-BR" spellCheck={true} autoCapitalize="sentences"
                    placeholder={restricted ? "Orçamento pendente" : mediaEnabled && attachment ? "Legenda (opcional)" : "Digite uma mensagem"}
                    onChange={event => setValue(event.target.value)}
                    onFocus={()=>setActionPanel(null)}
                    onKeyDown={event => {
                      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault(); submit();
                      }
                    }}
                    className={`order-2 min-h-12 max-h-[132px] min-w-0 flex-1 self-end resize-none overflow-y-auto bg-transparent px-3 py-3 text-base leading-6 text-foreground outline-none placeholder:text-muted-foreground/65 xl:order-none xl:text-sm ${detachedWindow ? "md:order-none md:text-sm" : ""}`}
                  />
                  {!restricted && !value.trim() && (!replyTarget && !attachment) && <button type="button" aria-label={recording?"Parar gravação":"Gravar áudio"}
                    disabled={!mediaEnabled || busy} title={!mediaEnabled?"Áudio disponível após a primeira mensagem":"Gravar áudio"} onClick={()=>recording ? stopRecording(false) : void startRecording()}
                    className={`order-2 flex h-12 w-11 shrink-0 self-end items-center justify-center border-l border-border hover:bg-muted xl:order-none xl:w-12 ${detachedWindow ? "md:order-none md:w-12" : ""} ${recording?"text-red-600":"text-foreground"}`}>
                    {recording ? <Square size={20}/> : <Mic size={21}/>}
                  </button>}
                  {restricted && !authorizedAttachment ? <div className="order-2 shrink-0 self-end p-1 xl:order-none">{orderContactFeedback}</div> : <button type="submit" disabled={busy || (mediaEnabled && (recording || imageOptimizing)) || (!value.trim() && (!mediaEnabled || !attachment))} aria-label="Enviar mensagem" title="Enviar mensagem"
                    className={`order-2 flex h-12 w-12 shrink-0 self-end items-center justify-center rounded-r-[11px] border-l border-primary/20 bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-45 xl:order-none ${detachedWindow ? "md:order-none" : ""}`}>
                    {busy ? <LoaderCircle size={20} className="animate-spin"/> : <Send size={22}/>}
                  </button>}
                </form>
              </div>;
  };

  if (!canView) return <div className="p-5 text-sm text-muted-foreground">Você não possui permissão para visualizar atendimentos WhatsApp nesta empresa.</div>;

  return <div className={embedded ? "flex h-full min-h-0 flex-col" : "attendance-inbox flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden md:gap-3"}>
    {!embedded && <header data-attendance-notes-header="true" className="attendance-page-header flex min-w-0 shrink-0 flex-col gap-2 border-b border-border pb-2 md:flex-row md:items-center md:justify-between md:pb-3">
      <div className="attendance-page-heading flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto md:flex-1 md:flex-nowrap md:gap-3">
        <AdminIconButton ariaLabel="Voltar" onClick={onBack} className="!size-9 !shrink-0"><ChevronLeft size={20}/></AdminIconButton>
        <h1 className="shrink-0 whitespace-nowrap text-lg font-black leading-tight text-foreground sm:text-2xl">Atendimentos</h1>
        <span aria-hidden="true" className="hidden h-8 w-px shrink-0 bg-border md:block"/>
        <nav aria-label="Canais de atendimento" className="attendance-channels flex max-w-full min-w-0 items-center gap-2 whitespace-nowrap">

      <button type="button" aria-current="page" aria-label="WhatsApp, canal selecionado"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-primary/35 bg-primary/10 px-2.5 py-1.5 text-xs font-bold text-primary md:min-h-10 md:gap-2 md:px-3.5 md:py-2 md:text-sm">
        <WhatsAppIcon/> WhatsApp
      </button>
      <button type="button" disabled aria-label="Instagram, em breve" title="Instagram · Em breve"
        className="hidden min-h-10 cursor-not-allowed items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-sm font-semibold text-muted-foreground opacity-65 md:inline-flex">
        <Instagram size={19}/><span className="attendance-channel-label">Instagram</span>
      </button>
      <button type="button" disabled aria-label="Facebook, em breve" title="Facebook · Em breve"
        className="hidden min-h-10 cursor-not-allowed items-center gap-2 rounded-lg border border-border px-3.5 py-2 text-sm font-semibold text-muted-foreground opacity-65 md:inline-flex">
        <Facebook size={19}/><span className="attendance-channel-label">Facebook</span>
      </button>
    </nav>
      </div>
      <div className="attendance-page-actions flex w-full min-w-0 flex-wrap items-center justify-end gap-2 md:w-auto md:shrink-0">
        {activeOrganizationId&&<AttendanceDailyNotes key={activeOrganizationId+":"+user?.id} organizationId={activeOrganizationId}/>}
        {!embedded&&activeOrganizationId&&hasPermission("orders.create")&&hasPermission("orders.view")&&<AdminButton variant="tertiary" onClick={()=>setIntakeContext({org:activeOrganizationId})} className="shrink-0"><ClipboardList size={16}/> Pré-OS{Boolean(activeIntakeCount.data?.active)&&<span aria-label={activeIntakeCount.data?.active+" solicitações em andamento"} className="rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-amber-700 dark:text-amber-300">{activeIntakeCount.data?.active}</span>}</AdminButton>}
        <Popover open={attendanceMenuOpen} onOpenChange={open=>{setAttendanceMenuOpen(open);if(!open)setAttendanceViewExpanded(false);}}>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Mais opções de atendimentos" title="Mais opções"
              data-attendance-preferences-trigger="true"
              className={`relative flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${attendanceMenuOpen?"border-primary/50 bg-primary/10 text-primary":"border-border bg-card text-foreground hover:bg-muted"}`}>
              <MoreVertical size={20}/>
              {Boolean(availableFutureOpportunities.data)&&<span aria-hidden="true" className="absolute right-1.5 top-1.5 size-2 rounded-full bg-emerald-500 ring-2 ring-card"/>}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" side="bottom" sideOffset={8} className="z-[90] w-[min(21rem,calc(100vw-1.5rem))] space-y-1 rounded-xl border border-border bg-card p-2 shadow-xl">
            <button type="button" onClick={()=>{setAttendanceMenuOpen(false);setAttendanceViewExpanded(false);setOpportunityCreateOpen(false);setOpportunitiesOpen(true);}}
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
              <BookmarkPlus size={16} className="shrink-0"/> <span className="flex-1">Oportunidades futuras</span>
              {Boolean(availableFutureOpportunities.data)&&<span aria-label={availableFutureOpportunities.data+" oportunidades disponíveis e autorizadas"} className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white tabular-nums">{availableFutureOpportunities.data}</span>}
            </button>
            {canUseAttendancePreferences && attendancePreferences && <>
              <button type="button" aria-expanded={attendanceViewExpanded} onClick={()=>setAttendanceViewExpanded(value=>!value)}
                className="flex min-h-10 w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <Settings2 size={16} className="shrink-0"/><span className="flex-1">Visualização</span>{attendanceViewExpanded?<ChevronUp size={15}/>:<ChevronRight size={15}/>}
              </button>
              {attendanceViewExpanded&&<div className="space-y-2 border-t border-border px-2 py-3">
            <div>
              <p className="text-sm font-bold text-foreground">Preferências de visualização</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Somente para você neste navegador. Não altera os acessos dos operadores.
              </p>
            </div>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg p-1.5 hover:bg-muted/60">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary"
                checked={attendancePreferences.preserveUnreadOnView}
                onChange={event=>updateAttendancePreference("preserveUnreadOnView",event.target.checked)}/>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground">Não marcar como lida ao visualizar</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  Permite acompanhar a conversa sem zerar as não lidas para o responsável.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg p-1.5 hover:bg-muted/60">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary"
                checked={attendancePreferences.markReadWhenAssuming}
                onChange={event=>updateAttendancePreference("markReadWhenAssuming",event.target.checked)}/>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground">Marcar como lida ao assumir</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  Controla a marcação automática quando você assume um atendimento.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg p-1.5 hover:bg-muted/60">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary"
                checked={attendancePreferences.focusComposerOnOpen}
                onChange={event=>updateAttendancePreference("focusComposerOnOpen",event.target.checked)}/>
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground">Focar resposta automaticamente</span>
                <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                  Posiciona o cursor no campo de mensagem ao abrir uma conversa.
                </span>
              </span>
            </label>
              </div>}
            </>}
          </PopoverContent>
        </Popover>
        {(hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete")) &&
          <button type="button" data-whatsapp-attendance-settings-trigger="true" aria-label="Configurações dos Atendimentos" title="Configurações dos Atendimentos"
            onClick={onConfigure}
            className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border admin-action-neutral-outline bg-card text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            <Settings size={20} strokeWidth={2}/>
          </button>}
        {canAction("collaborate") && canSend && <AdminButton variant="secondary" aria-label="Solicitar participação" title="Solicitar participação" className="!h-[42px] !w-[42px] !shrink-0 !p-0" onClick={()=>setRequestOpen(true)}>
          <Users size={20} className="shrink-0" aria-hidden="true"/>
        </AdminButton>}
      </div>
    </header>}
    {bootLoading && embedded
      ? <div className="flex min-h-[300px] flex-1 items-center justify-center"><LoadingState text="Carregando atendimentos..." delayMs={0}/></div>
      : channelReady === false ? <div className={embedded
      ? "flex min-h-0 flex-1 items-center justify-center bg-card px-6 py-8 text-center"
      : "flex min-h-0 flex-1 items-center justify-center overflow-y-auto bg-card px-6 py-12 text-center"}>
      <div className="flex w-full max-w-md flex-col items-center gap-3">
        <WhatsAppBrandIcon size={44} className="text-[#25D366]"/>
        <div className="flex w-full flex-col items-center gap-2">
          <p className="text-base font-bold text-foreground">Nenhum canal WhatsApp conectado</p>
          <p className="max-w-sm text-center text-sm leading-6 text-muted-foreground">Configure e conecte um canal para começar a receber e enviar mensagens.</p>
        </div>
        {(embedded ? canConfigureChannels : emptyMode === "reconectar") &&
          <div className="mt-2 flex justify-center">
            <AdminButton onClick={() => (onOpenSection ? onOpenSection("connections") : onConfigure())}>
              <Settings2 size={16}/> Reconectar WhatsApp
            </AdminButton>
          </div>}
      </div>
      {!embedded && emptyMode === "assistente" &&
        <WhatsAppInitialSetupAssistant settingsOpen={settingsOpen} onDismiss={onBack}
          onStart={() => (onOpenSection ? onOpenSection("configuration") : onConfigure())}/>}
    </div> : <div className={embedded ? "min-h-0 flex-1 overflow-hidden bg-card" : "min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-sm"}>
      {!bootLoading&&!embedded&&groupConversationsOpen&&canAction("manage_groups")&&activeOrganizationId&&activeChannelPhone
        ? <UnionWhatsAppGroupsInbox organizationId={activeOrganizationId} accountPhone={activeChannelPhone}
          canManage={canAction("manage_groups")} canSend={canSend} onBack={()=>setGroupConversationsOpen(false)}/>
        : <div className={embedded ? "grid h-full min-h-0 grid-cols-1 grid-rows-1" : "grid h-full min-h-0 grid-cols-1 grid-rows-1 lg:grid-cols-[clamp(16rem,30%,21.25rem)_minmax(0,1fr)] lg:grid-rows-1"}>
        <aside className={`${embedded ? "hidden" : (selectedId || newConversationDraft) ? "hidden lg:flex" : "flex"} h-full min-h-0 min-w-0 flex-col overflow-hidden border-b border-border bg-card lg:border-b-0 lg:border-r`}>
          <div className="shrink-0 border-b border-border bg-muted/35 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-black text-foreground sm:text-base" title={`${counts.total} conversa(s) · ${counts.unread} não lida(s) · ${conversationTotal??0} no filtro`}>Conversas</p>
            <div className="flex items-center gap-1" aria-label="Ações das conversas">
              {canAction("manage_groups") && <button type="button" onClick={()=>{if(newStartGate.current)return;closeNewConversationDraft();setSelectedId(null);setGroupConversationsOpen(true);}}
                title="Conversas de grupos" aria-label="Abrir conversas de grupos"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">
                <Users size={17}/>
              </button>}
              {canAction("view_contacts") && <button type="button" onClick={()=>{setEditContactId(null);setContactsOpen(true);}} title="Contatos" aria-label="Contatos"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">
                <ContactRound size={17}/>
              </button>}
              {canAction("start_new_conversation") && <button type="button" title="Nova conversa" aria-label="Nova conversa" onClick={() => {
                numberCheckSequence.current+=1;
                if(newStartGate.current)return;closeNewConversationDraft();setNewPhone("");setNewName("");setVerifiedContact(null);setNumberNotice("");setNumberError("");
                setNewConversationOpen(true);
              }} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-primary hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-primary">
                <Plus size={19}/>
              </button>}
            </div>
            </div>
            <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
              {filters.slice(0,2).map(item => <button key={item.value} type="button" onClick={() => {setConversationPage(0);setFilter(item.value);}}
                aria-pressed={filter === item.value}
                className={`flex min-h-9 shrink-0 items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-bold transition-colors md:min-w-0 md:shrink md:gap-1.5 md:px-2 md:text-[10px] ${filter === item.value ? "border-primary bg-primary-soft text-foreground" : "border-border bg-card text-muted-foreground hover:bg-muted"}`}>
                <span className="min-w-0 break-words leading-tight">{item.label}</span>
                <span className={`inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-black ${item.tone}`}>{counts[item.value]}</span>
              </button>)}
              <Popover open={conversationStatusMenuOpen} onOpenChange={setConversationStatusMenuOpen}>
                <PopoverTrigger asChild>
                  <button type="button" title={filter==="forwarded"?"Encaminhadas":filter==="finished"?"Finalizados":"Mais situações"} aria-label="Encaminhadas e finalizados"
                    className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${filter==="forwarded"||filter==="finished"?"border-primary bg-primary-soft text-primary":"border-border bg-card text-muted-foreground hover:bg-muted"}`}>
                    <ChevronDown size={16}/>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="z-[90] w-48 space-y-1 rounded-lg border border-border bg-card p-1.5">
                  {filters.slice(2).map(item=><button key={item.value} type="button" aria-pressed={filter===item.value}
                    onClick={()=>{setConversationPage(0);setFilter(item.value);setConversationStatusMenuOpen(false);}}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-2 text-xs font-semibold ${filter===item.value?"bg-primary-soft text-primary":"text-foreground hover:bg-muted"}`}>
                    {item.label}<span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${item.tone}`}>{counts[item.value]}</span>
                  </button>)}
                </PopoverContent>
              </Popover>
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5" aria-label="Filtros rápidos das conversas">
              <button type="button" aria-pressed={filter==="unread"}
                aria-label={"Ver todas as conversas não lidas: "+counts.unread}
                onClick={()=>{setConversationPage(0);setFilter("unread");}}
                className={`flex min-h-9 min-w-0 items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${filter==="unread" ? "border-primary bg-primary-soft text-primary" : "border-border bg-card text-foreground hover:bg-muted"}`}>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <MessageCircle size={14} className="shrink-0"/><span className="truncate">Não lidas</span>
                </span>
                <span className="shrink-0 rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">{counts.unread}</span>
              </button>
              <button type="button" aria-pressed={filter==="unanswered"}
                aria-label={"Ver atendimentos sem resposta: "+counts.unanswered}
                title={`Sem resposta há pelo menos ${queueSettings.unanswered_priority_minutes} minutos · todas as páginas`}
                onClick={()=>{setConversationPage(0);setFilter("unanswered");}}
                className={`flex min-h-9 min-w-0 items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors ${filter==="unanswered" ? "border-primary bg-primary-soft text-primary" : "border-border bg-card text-foreground hover:bg-muted"}`}>
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Clock3 size={14} className="shrink-0"/><span className="truncate">Sem resposta</span>
                </span>
                <span className="shrink-0 rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-white">{counts.unanswered}</span>
              </button>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5">
              <div className="relative min-w-0 flex-1">
                <Search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"/>
                <input value={query} onChange={event=>setQuery(event.target.value)} type="search" aria-label="Buscar conversa"
                  placeholder="Nome, telefone ou protocolo"
                  className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-2 text-xs outline-none focus:border-primary"/>
              </div>
              {canManage && <Popover>
                <PopoverTrigger asChild>
                  <button type="button" title="Filtrar departamento e operador" aria-label="Filtrar departamento e operador"
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${departmentFilter!=="all"||(supportsOperatorFilter(filter)&&operatorFilter!=="all")?"border-primary bg-primary-soft text-primary":"border-border bg-card text-muted-foreground hover:bg-muted"}`}>
                    <Settings2 size={17}/>
                  </button>
                </PopoverTrigger>
                <PopoverContent align="end" className="z-[90] w-64 space-y-2 rounded-lg border border-border bg-card p-2">
                  <p className="px-1 text-xs font-semibold text-foreground">Filtros de atendimento</p>
                  {canManage && <select aria-label="Filtrar departamento" value={departmentFilter}
                onChange={event=>{setConversationPage(0);setDepartmentFilter(event.target.value);}}
                className="min-w-0 w-full rounded-lg border border-border bg-card px-2 py-2 text-xs outline-none focus:border-primary">
                <option value="all">Todos os departamentos</option>
                <option value="none">Sem departamento</option>
                {departments.filter(d=>d.is_active).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}
              </select>}
              {canManage && supportsOperatorFilter(filter) && <select aria-label="Filtrar operador"
                value={operatorFilter} disabled={operatorChoicesLoading && operatorChoices.length===0}
                onChange={event=>{setConversationPage(0);setOperatorFilter(event.target.value);}}
                className="min-w-0 w-full rounded-lg border border-border bg-card px-2 py-2 text-xs outline-none focus:border-primary disabled:opacity-60">
                <option value="all">{operatorChoicesLoading && operatorChoices.length===0 ? "Carregando operadores..." : "Todos os operadores"}</option>
                {operatorChoices.map(person=><option key={person.id} value={person.id}
                  title={person.name}>{person.name.trim().split(/\s+/)[0]||"Operador"} ({operatorCounts[person.id]||0})</option>)}
              </select>}

                </PopoverContent>
              </Popover>}
            </div>
          </div>
          <div className="relative min-h-0 flex-1">
          <div ref={conversationListRef} onScroll={onConversationListScroll} className="h-full min-h-0 overflow-y-auto overscroll-contain">
            {(bootLoading || conversationPageLoading) && visible.length===0 ?
              <ConversationListSkeleton count={12}/>
            : visible.length === 0 ? <div className="flex flex-col items-center gap-2 p-6 text-center text-xs text-muted-foreground">
              <WhatsAppIcon size={30}/><p>{canManage && supportsOperatorFilter(filter) && operatorFilter!=="all"
                ? filter==="finished" ? "Nenhuma conversa finalizada por este operador."
                  : filter==="forwarded" ? "Nenhuma conversa encaminhada por este operador."
                  : "Nenhuma conversa em atendimento para este operador."
                : "Nenhuma conversa encontrada."}</p>
              {counts.total===0 && <p>Ative o recebimento do canal e envie uma mensagem de outro aparelho para testar.</p>}
            </div>
            : visible.map(item => {
              const selected = item.id === selectedId;
              const name = item.contact_name || item.contact_phone || "Contato";
               const isSlaPaused=businessClock.data?.configured===true &&
                 (item.department_id
                   ? businessClock.data.departments?.[item.department_id]===false
                   : businessClock.data.company_open===false);
              return <button key={item.id} type="button" onClick={() => {if(newStartGate.current)return;closeNewConversationDraft();if(item.id!==selectedId)setProtocolFilter(null);setSelectedFallback(item);setSelectedId(item.id);}}
                className={`box-border flex w-full min-w-0 items-start gap-2.5 border-b border-border px-2.5 py-2.5 text-left transition-colors last:border-b-0 md:gap-2.5 md:px-3 md:py-2 [@media(max-height:800px)]:py-1.5 ${selected ? "border-l-[3px] border-l-primary bg-primary-soft" : item.unread_count > 0 ? "border-l-[3px] border-l-emerald-500/70 bg-emerald-500/10 hover:bg-emerald-500/15" : "bg-card hover:bg-muted/55"}`}>
                <WhatsAppContactAvatar key={item.id} name={name} selected={selected}
                  identity={{organizationId:item.organization_id,accountPhone:item.account_phone,
                    chatJid:item.chat_jid,conversationId:item.id}}
                  gender={linkedCustomers[item.id]?.customer?.gender}/>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-black text-foreground">{name}</span>
                    <span className="shrink-0 whitespace-nowrap text-[9px] text-muted-foreground">{compactDate(item.last_message_at)}</span>
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">{formatWhatsAppPhone(item.contact_phone)}</span>
                  <span className="mt-1.5 flex items-center justify-between gap-2">
                    <span className="block min-w-0 truncate text-[11px] text-muted-foreground [&>span]:!whitespace-nowrap"><WhatsAppFormattedText text={item.last_message || "Conversa recebida"}/></span>
                    {item.unread_count > 0 && !selected && <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{item.unread_count}</span>}
                  </span>
                  {queueOnly(item) && (queueSettings.show_wait_time||queueSettings.show_queue_position) &&
                    <span className={`mt-1.5 inline-flex max-w-full items-center rounded-md border px-2 py-1 text-[10px] font-bold leading-tight ${isSlaPaused?"border-border bg-muted text-muted-foreground":waitingClasses(waitingMinutes(item.queue_entered_at||item.created_at,clockNow),queueSettings.warning_minutes,queueSettings.critical_minutes)}`}>
                      {queueSettings.show_queue_position && `#${queuePositions.get(item.id)||"–"} · `}
                      {queueSettings.show_wait_time && `Na fila ${waitingLabel(waitingMinutes(item.queue_entered_at||item.created_at,clockNow))}`}
                    </span>}
                  {item.status==="in_att" && item.awaiting_reply_since && queueSettings.show_wait_time &&
                    waitingMinutes(item.awaiting_reply_since,clockNow)>=queueSettings.unanswered_priority_minutes &&
                    <span className={`mt-1.5 inline-flex max-w-full items-center rounded-md border px-2 py-1 text-[10px] font-bold leading-tight ${isSlaPaused?"border-border bg-muted text-muted-foreground":waitingClasses(waitingMinutes(item.awaiting_reply_since,clockNow),Math.max(1,Math.floor(queueSettings.unanswered_priority_minutes/2)),queueSettings.unanswered_priority_minutes)}`}>
                      Sem resposta {waitingLabel(waitingMinutes(item.awaiting_reply_since,clockNow))}
                    </span>}
                  {isSlaPaused && (queueOnly(item)||(item.status==="in_att" && item.awaiting_reply_since)) &&
                     <span className="mt-1.5 inline-flex w-fit rounded-md border border-blue-500/20 bg-blue-500/10 px-2 py-1 text-[10px] font-bold text-blue-700 dark:text-blue-300">
                       Fora do horário · SLA pausado
                     </span>}
                   {item.viewer_participating && <span
                    className="mt-1.5 inline-flex w-fit items-center rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">Participando</span>}
                  {forwardedBadge(item)}
                  {finalizedBadge(item)}
                </span>
              </button>;
            })}
          {visible.length>0 && conversationPageLoading && <ConversationListSkeleton count={3} more/>}
            {conversationLoadMoreFailed && <button type="button" onClick={()=>void refresh(false,true)} className="w-full px-3 py-2 text-xs font-semibold text-primary hover:bg-muted">Tentar carregar mais conversas</button>}
            {!bootLoading && !conversationPageLoading && conversationHasMore && !conversationLoadMoreFailed && <button type="button" onClick={()=>void refresh(false,true)} className="w-full px-3 py-2 text-xs text-muted-foreground hover:bg-muted">Carregar mais conversas</button>}
          </div>
          {(conversationFade||conversationHasMore) && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-card via-card/60 to-transparent"/>}
          </div>
        </aside>
        <section className={`${embedded ? "relative flex h-full w-full overflow-hidden" : (selectedId || newConversationDraft) ? "fixed inset-x-0 bottom-0 top-[var(--admin-shell-header-height,4rem)] z-[45] flex w-full overflow-hidden overscroll-contain lg:relative lg:inset-auto lg:h-auto lg:w-auto" : "hidden lg:relative lg:flex"} attendance-chat min-h-0 min-w-0 flex-col overflow-hidden bg-card`}>
          {embedded && embeddedDraft ? <>
            <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0 border-b border-border bg-muted/30 px-2 py-2 lg:min-h-16 lg:flex-nowrap lg:gap-3 lg:px-4 lg:py-0">
              <WhatsAppContactAvatar name={embeddedDraft.name||embeddedDraft.phone} size="header" src={resolvedEmbeddedAvatar?.url} identity={resolvedEmbeddedAvatar?.url ? null : embeddedDraft.avatarIdentity || (activeOrganizationId && activeChannelPhone && embeddedDraft.phone.replace(/\D/g,"").length>=12 ? {organizationId:activeOrganizationId,accountPhone:activeChannelPhone,chatJid:embeddedDraft.phone.replace(/\D/g,"")+"@s.whatsapp.net",conversationId:null} : null)}/>
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-black text-foreground">{embeddedDraft.name||formatWhatsAppPhone(embeddedDraft.phone)}</p><p className="truncate text-xs text-muted-foreground">{formatWhatsAppPhone(embeddedDraft.phone)} <span className="ml-2 inline-flex rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold">Nova conversa</span></p></div>
              {onChangeRecipient && <AdminButton variant="secondary" size="sm" disabled={embeddedDraft.starting} onClick={onChangeRecipient} className="!h-8 !px-2.5" title="Escolher outro número desta OS" aria-label="Trocar número">Trocar número</AdminButton>}
            </header>
            {onEmbeddedNewOrder && hasPermission("orders.create") && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-3 py-2">
              <AdminButton variant="tertiary" size="sm" className="!h-7 !shrink-0 !rounded-md !px-2.5" aria-label="Nova OS pelo atendimento" onClick={onEmbeddedNewOrder} disabled={embeddedNewOrderDisabled}><Plus size={14}/> Nova OS</AdminButton>
            </div>}
            <div className="relative min-h-0 flex-1 overflow-hidden"><div className="h-full overflow-y-auto overscroll-contain bg-muted/25 px-3 py-4 [scrollbar-gutter:stable] sm:px-5" style={{ backgroundImage: "url('/assets/crm/whatsapp-chat-pattern.svg')", backgroundRepeat:"repeat", backgroundSize:"270px 270px", overflowAnchor:"none" }} /></div>
            <footer className="relative z-30 shrink-0 border-t border-border bg-card px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-3 sm:pt-3 sm:pb-3">{renderConversationComposer(true)}</footer>
          </> : newConversationDraft && !selectedId ? <>
            <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0 border-b border-border bg-muted/30 px-2 py-2 lg:min-h-16 lg:flex-nowrap lg:gap-3 lg:px-4 lg:py-0">
              <button type="button" disabled={starting} onClick={closeNewConversationDraft} aria-label="Voltar para conversas" className="flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted lg:hidden"><ChevronLeft size={25}/></button>
              <WhatsAppContactAvatar name={newConversationDraft.name} src={newConversationDraft.avatarUrl} size="header"/>
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-black text-foreground">{newConversationDraft.name}</p><p className="truncate text-xs text-muted-foreground">{formatWhatsAppPhone(newConversationDraft.phone)} <span className="ml-2 inline-flex rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold">Nova conversa</span></p></div>
              <AdminButton variant="tertiary" size="sm" disabled={starting} onClick={closeNewConversationDraft}><X size={16}/> Fechar</AdminButton>
            </header>
            <div className="relative min-h-0 flex-1 overflow-hidden"><div className="h-full overflow-y-auto overscroll-contain bg-muted/25 px-3 py-4 [scrollbar-gutter:stable] sm:px-5" style={{ backgroundImage: "url('/assets/crm/whatsapp-chat-pattern.svg')", backgroundRepeat:"repeat", backgroundSize:"270px 270px", overflowAnchor:"none" }} /></div>
            <footer className="relative z-30 shrink-0 border-t border-border bg-card px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-3 sm:pt-3 sm:pb-3">{renderConversationComposer(true)}</footer>
          </> : !selected ? <div role="status" className="flex h-full flex-col items-center justify-center gap-3 px-6 py-10 text-center">
            {selectedId ? <>
              {conversationOpeningError
                ? <p className="text-sm text-muted-foreground">Não foi possível preparar a conversa.</p>
                : <div className="flex flex-col items-center gap-3 text-center" aria-live="polite" aria-busy="true">
                    <p className="text-sm font-semibold text-muted-foreground">Preparando conversa...</p>
                    <LoadingDots />
                  </div>}
              {conversationOpeningError && <AdminButton size="sm" variant="secondary"
                onClick={()=>{
                  setMessagesErrorId(null);setParticipantsErrorId(null);setFallbackErrorId(null);
                  setFallbackRetry(value=>value+1);
                  if(selectedId){void refreshMessages(selectedId);setParticipantsRevision(value=>value+1);}
                }}>Tentar novamente</AdminButton>}
            </> : <SelectConversationPlaceholder/>}
          </div> : <>
            <header className="attendance-contact-header flex shrink-0 flex-wrap items-center gap-x-2 gap-y-0 border-b border-border bg-muted/30 px-2 pt-2 lg:min-h-16 lg:gap-3 lg:px-4 lg:py-2">
              <button type="button" onClick={()=>{
                  if (embedded) { onBack(); return; }
                  if(newStartGate.current)return;closeNewConversationDraft();setSelectedId(null);setProtocolFilter(null);setEmojiOpen(false);
                }} aria-label={embedded ? "Fechar conversa" : "Voltar para conversas"}
                className={`flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted ${embedded ? "" : "lg:hidden"}`}><ChevronLeft size={25}/></button>
              <button type="button" aria-label="Ver detalhes do contato" title="Ver detalhes do contato"
                onClick={()=>{setCrmDetailsOpen(false);setContactDetailsOpen(true);}} className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                <WhatsAppContactAvatar key={selected.id} name={selected.contact_name} size="header"
                  identity={{organizationId:selected.organization_id,accountPhone:selected.account_phone,
                    chatJid:selected.chat_jid,conversationId:selected.id}}
                  gender={linkedCustomers[selected.id]?.customer?.gender}/>
              </button>
              <div className="attendance-contact-identity min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <button type="button" onClick={()=>{setCrmDetailsOpen(false);setContactDetailsOpen(true);}}
                    title="Ver detalhes do contato" className="min-w-0 flex-1 truncate text-left text-sm font-black text-foreground hover:text-primary focus-visible:outline-none focus-visible:underline">
                    {selected.contact_name}
                  </button>

                </div>
                <p className="truncate text-xs text-muted-foreground md:whitespace-normal">
                   <button type="button" onClick={()=>{setCrmDetailsOpen(false);setContactDetailsOpen(true);}}
                     className="text-xs font-medium leading-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:underline"
                     title="Ver detalhes do contato">{formatWhatsAppPhone(selected.contact_phone)}</button>{embedded && selected.status==="finished" ? " · Histórico completo" : selected.last_protocol_number ? ` · ${unionWhatsAppProtocolLabel(selected.last_protocol_number)}` : ""}
                   <span className="ml-2 inline-flex max-w-full min-w-0 items-center gap-1 align-middle">
                   {!(embedded && selected.status==="finished") && <span className={`inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-[10px] font-bold ${hasForwarding(selected)?"bg-violet-500/15 text-violet-700 dark:text-violet-300":selected.status==="in_att"?"bg-emerald-500/15 text-emerald-700 dark:text-emerald-300":selected.status==="waiting"?"bg-amber-500/15 text-amber-700 dark:text-amber-300":selected.status==="finished"?"bg-blue-500/15 text-blue-700 dark:text-blue-300":"bg-red-500/15 text-red-700 dark:text-red-300"}`}>
                     {hasForwarding(selected)?"Encaminhada":filters.find(item=>item.value===selected.status)?.label}
                   </span>}
                   {isActiveCollaborator && !isMine && selected.status==="in_att" &&
                     <span className="inline-flex shrink-0 items-center rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">Participando</span>}
                   {hasForwarding(selected) && <span className="shrink-0 text-muted-foreground">›</span>}
                   {forwardedBadge(selected)}
                   {!embedded && finalizedBadge(selected)}
                   </span>

                 </p>
                {showOperatorForConversation && !(embedded && selected.status==="finished") && <p
                  className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground"
                  title={assignedOperatorId
                    ? (assignedOperatorName ? (selected.status==="finished" ? "Atendido por: " : "Responsável: ")+assignedOperatorName : "Responsável pelo atendimento")
                    : (selected.status==="finished" ? "Atendente não registrado" : "Atendimento ainda sem responsável")}>
                  <UserRound size={12} className="shrink-0" aria-hidden="true"/>
                  <span className="truncate">{!assignedOperatorId
                    ? (selected.status==="finished" ? "Atendente não registrado" : "Sem atendente responsável")
                    : assignedOperatorName
                      ? (selected.status==="finished" ? "Atendido por: " : "Atendimento com: ")+assignedOperatorName
                      : assignedOperatorLoading
                        ? "Identificando responsável..."
                        : "Responsável não identificado"}</span>
                </p>}

              </div>
              {!conversationOpening && (!embedded || embeddedFullControls || (!protocolFilter && selected.status==="in_att" && canAction("collaborate") &&
                  (canOperateSelected || isActiveCollaborator))) && <div className="attendance-contact-actions flex w-full min-w-0 flex-wrap items-center gap-1.5 border-t border-border/60 py-2 lg:w-auto lg:justify-end lg:border-t-0 lg:py-0 whitespace-nowrap">
                {embedded && onChangeRecipient && <AdminButton variant="secondary" size="sm"
                  title="Escolher outro número desta OS" aria-label="Trocar número"
                  onClick={onChangeRecipient} className="!h-8 !px-2.5">Trocar número</AdminButton>}
                {!compactSignatureControls && (!embedded || embeddedFullControls) && canSend && !protocolFilter &&
                  <AdminButton variant="secondary" size="sm" title="Registrar oportunidade futura" aria-label="Registrar oportunidade futura"
                    onClick={()=>setOpportunityCreateOpen(true)} className="!h-8 !gap-1.5 !px-2">
                    <BookmarkPlus size={15}/><span className="attendance-action-label hidden xl:inline">Oportunidade</span>
                  </AdminButton>}
                {!compactSignatureControls && (!embedded || embeddedFullControls) && canAction("view_history") && <AdminButton variant="secondary" size="sm" title="Histórico de atendimentos" aria-label="Histórico de atendimentos" onClick={()=>void viewProtocols()} className="!h-8 !gap-1.5 !px-2"><History size={15}/><span className="attendance-action-label hidden xl:inline">Protocolos</span></AdminButton>}
                {!embedded && !compactSignatureControls && canAction("manage_contacts") && <AdminButton
                  variant="tertiary" size="sm" title="Editar contato" aria-label="Editar contato"
                  onClick={()=>{setContactsOpen(false);setEditContactId(selected.id);}}
                  className="!h-8 !gap-1.5 !px-2">
                  <Pencil size={15}/><span className="attendance-action-label hidden xl:inline">Editar</span>
                </AdminButton>}
                {!protocolFilter && selected.status==="in_att" && canAction("collaborate") &&
                  (canOperateSelected || isActiveCollaborator) &&
                  <AdminButton variant="secondary" size="sm" title="Participantes" aria-label="Participantes" onClick={()=>void openParticipants()}>
                    <Users size={15}/> <span className="attendance-action-label hidden sm:inline">Participantes</span>
                    {participants.filter(item=>item.status==="requested").length>0 && canOperateSelected &&
                      <span className="rounded-full bg-amber-100 px-1.5 text-[10px] text-amber-900">
                        {participants.filter(item=>item.status==="requested").length}
                      </span>}
                  </AdminButton>}
                {!compactSignatureControls && (!embedded || embeddedFullControls) && !protocolFilter && selected.status === "waiting" && canAction("assume") &&
                  <AdminButton size="sm" disabled={Boolean(runningAction)} onClick={() => void operate("assume")}><UserCheck size={15}/> Assumir</AdminButton>}
                {(!embedded || embeddedFullControls) && !protocolFilter && selected.status === "in_att" && canOperateSelected && <>
                  {!compactSignatureControls && onOpenOrder && hasPermission("orders.details.view") && canAction("link_orders") && <AdminButton
                    variant="secondary" size="sm" title="Vincular OS deste cliente" aria-label="Vincular OS deste cliente"
                    onClick={()=>void showOrders()} disabled={savingOrder}>
                    <ClipboardList size={15}/> <span className="attendance-action-label">Vincular OS</span>
                  </AdminButton>}
                  
                  {canAction("transfer") && <AdminButton variant="tertiary" size="sm" title="Encaminhar atendimento" aria-label="Encaminhar atendimento" disabled={Boolean(runningAction)} onClick={() => void showRouting()}>
                    <ArrowRightLeft size={15}/> <span className="attendance-action-label hidden sm:inline">Encaminhar</span>
                  </AdminButton>}
                  {!compactSignatureControls && canAction("return_queue") && <AdminButton variant="warning" size="sm" title="Devolver à fila" aria-label="Devolver à fila" disabled={Boolean(runningAction)} onClick={() => void operate("return_queue")}><RotateCcw size={15}/> <span className="attendance-action-label hidden sm:inline">Devolver</span></AdminButton>}
                  {canAction("finish") && <AdminButton size="sm" disabled={Boolean(runningAction)} onClick={() => void operate("finish")}>
                     {runningAction==="finish" ? <LoaderCircle size={15} className="animate-spin"/> : <CheckCircle2 size={15}/>}
                     {runningAction==="finish" ? "Finalizando..." : "Finalizar"}
                   </AdminButton>}
                </>}

              </div>}
            </header>
            {contactDetailsOpen && <UnionWhatsAppContactDetails key={`contact-details:${selected.id}`}
              conversation={selected} organizationId={activeOrganizationId||selected.organization_id}
              gender={linkedCustomers[selected.id]?.customer?.gender}
              canRecordOpportunity={canSend}
              onClose={closeContactDetails}
              onEdit={canAction("manage_contacts")?()=>{
                setContactDetailsOpen(false);setEditContactId(selected.id);
              }:undefined}/>}
            {!contactDetailsOpen && !compactSignatureControls && hasPermission("customers.view") && <UnionWhatsAppCrmMenu key={`crm-menu:${selected.id}`}
              context={linkedCustomers[selected.id]}
              open={crmDetailsOpen}
              onToggle={()=>setCrmDetailsOpen(open=>!open)}
              onRetry={()=>setLinkedCustomers(previous=>{
                const next={...previous};delete next[selected.id];return next;
              })}
              organizationId={activeOrganizationId || ""}
              canViewOrders={hasPermission("orders.details.view")}
              onOpenCustomer={onOpenCustomer}
              onNewOrder={hasPermission("orders.create") ? (embedded ? onEmbeddedNewOrder : ()=>void openNewOrderFromConversation()) : undefined}
              newOrderLoading={false}
              newOrderDisabled={embedded ? embeddedNewOrderDisabled : Boolean(newOrder&&!detachedNewOrder.detached)}
              onIntake={!embedded && canSend && hasPermission("orders.create") && activeOrganizationId ? ()=>setIntakeContext({org:activeOrganizationId,conversationId:selected.id}):undefined}
              onNewContact={hasPermission("registrations.contacts.manage") && canAction("create_contacts") ? ()=>void openNewContactFromConversation():undefined}
              newContactLoading={false}
            />}
            {!contactDetailsOpen && embedded && !compactSignatureControls && !hasPermission("customers.view") && onEmbeddedNewOrder && hasPermission("orders.create") && <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-3 py-2">
              <AdminButton variant="tertiary" size="sm" className="!h-7 !shrink-0 !rounded-md !px-2.5" aria-label="Nova OS pelo atendimento" onClick={onEmbeddedNewOrder} disabled={embeddedNewOrderDisabled}><Plus size={14}/> Nova OS</AdminButton>
            </div>}
            {protocolFilter && <div className="flex items-center justify-between gap-2 border-b border-border bg-primary/5 px-4 py-2 text-xs">
              <span>Protocolo <strong>{protocolFilter.label}</strong></span>
              <button type="button" onClick={()=>setProtocolFilter(null)} className="font-bold text-primary hover:underline">Ver conversa completa</button>
            </div>}
            <div className="relative min-h-0 flex-1 overflow-hidden">
              {showFloatingDay && floatingDayKey && <div aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-2 z-20 flex justify-center px-3">
                <span className="rounded-lg border border-border/70 bg-card/95 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm backdrop-blur-sm">
                  {chatDayLabel(floatingDayKey,clockNow)}
                </span>
              </div>}
              <div ref={scrollRef} onScroll={handleMessagesScroll}
                className="h-full overflow-y-auto overscroll-contain bg-muted/25 px-3 py-4 [scrollbar-gutter:stable] sm:px-5"
                style={{ backgroundImage: "url('/assets/crm/whatsapp-chat-pattern.svg')", backgroundRepeat:"repeat", backgroundSize:"270px 270px", overflowAnchor:"none" }}>
              <div ref={messagesContentRef} className="min-h-full">
              {historyUnavailableId===selectedId&&selectedId&&<div role="status" className="mx-auto mb-3 flex max-w-md flex-wrap items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-center text-xs">Não foi possível consultar as mensagens anteriores.<AdminButton size="sm" variant="secondary" onClick={()=>void refreshMessages(selectedId)}>Tentar novamente</AdminButton></div>}
              {messageSnapshot?.scope===selectedMessageScope && messagesHasMore && <div className="mb-3 flex justify-center">
                <button type="button" disabled={messagesOlderLoading}
                  onClick={()=>void loadOlderMessages()}
                  className="rounded-full border border-border bg-card px-4 py-2 text-xs font-semibold shadow-sm hover:bg-muted disabled:opacity-50">
                  {messagesOlderLoading?"Carregando mensagens anteriores...":"Carregar mensagens anteriores"}
                </button>
              </div>}
              {conversationOpeningError && <div role="alert" className="mx-auto mb-3 flex max-w-md flex-col items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-center text-xs text-destructive">
                Não foi possível carregar todas as informações da conversa.
                <AdminButton size="sm" variant="secondary" onClick={()=>{
                  setMessagesErrorId(null);setParticipantsErrorId(null);setFallbackErrorId(null);
                  setFallbackRetry(value=>value+1);
                  if(selectedId){void refreshMessages(selectedId);setParticipantsRevision(value=>value+1);}
                }}>Tentar novamente</AdminButton>
              </div>}
              {(messagesLoading || ((messageSnapshot?.scope!==selectedMessageScope && !conversationOpeningError) || (messagesResolvedId!==selectedId && !conversationOpeningError))) && timeline.length===0
                ? <LoadingState text="Carregando mensagens..." delayMs={0}/>
                : timeline.length===0 ?
                  conversationOpeningError
                    ? <p className="p-5 text-center text-xs text-muted-foreground">Histórico temporariamente indisponível.</p>
                    : <p className="p-5 text-center text-xs text-muted-foreground">Nenhuma mensagem armazenada nesta conversa.</p>
              : <div className="mx-auto flex max-w-4xl flex-col gap-1">
                {chatTimeline.map((entry,index) => <Fragment key={entry.id}>
                  {(index===0 || chatDayKey(entry.sentAt)!==chatDayKey(chatTimeline[index-1].sentAt)) &&
                    <div data-chat-day={chatDayKey(entry.sentAt)}
                      className="my-3 flex justify-center" role="separator"
                      aria-label={chatDayLabel(chatDayKey(entry.sentAt),clockNow)}>
                      <span className="rounded-lg border border-border/60 bg-card/90 px-3 py-1 text-[11px] font-medium text-muted-foreground shadow-sm">
                        {chatDayLabel(chatDayKey(entry.sentAt),clockNow)}
                      </span>
                    </div>}
                  {entry.kind==="protocol_start" || entry.kind==="protocol_end" ?
                    <div className="my-1.5 flex justify-center px-2" role="note"
                      aria-label={`${unionWhatsAppProtocolLabel(entry.protocolNumber)}: atendimento ${entry.kind==="protocol_start"?"iniciado":"finalizado"}`}>
                      <span className="rounded-lg border border-border/60 bg-card/80 px-3 py-1 text-center text-[10px] font-medium text-muted-foreground">
                        {entry.protocolNumber===0?"SAC Digital":unionWhatsAppProtocolLabel(entry.protocolNumber)} · Atendimento {entry.kind==="protocol_start"?"iniciado":"finalizado"} · {clock(entry.sentAt)}
                      </span>
                    </div>
                  : entry.kind==="persisted" ? (
                  <div key={entry.id} data-wa-provider-id={entry.message.provider_message_id}
                    onTouchStart={event=>{const t=event.touches[0];if(t)swipeReplyRef.current={id:entry.id,x:t.clientX,y:t.clientY};}}
                    onTouchEnd={event=>{
                      const start=swipeReplyRef.current;swipeReplyRef.current=null;
                      const t=event.changedTouches[0];
                      if(start?.id===entry.id && t && t.clientX-start.x>75 &&
                        Math.abs(t.clientY-start.y)<45)startReplyTo(entry.message);
                    }}
                    className={`mt-2 flex ${entry.message.direction === "outgoing" ? "justify-end" : "justify-start"}`}>
                    <div className={(highlightQuotedId===entry.message.provider_message_id ? "ring-2 ring-primary ring-offset-2 " : "") + (entry.message.message_type==="sticker"
                      ? "w-fit max-w-[140px] bg-transparent p-0 shadow-none"
                      : `max-w-[88%] rounded-lg px-3 py-2 shadow-sm sm:max-w-[72%] ${entry.message.direction === "outgoing" ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-950/55 dark:text-emerald-50" : "border border-border bg-card text-foreground"}`)}>
                      {entry.message.historical_system&&<div className="mb-1 text-[10px] font-bold text-muted-foreground">Sistema · SAC Digital</div>}
                      {entry.message.direction==="outgoing" && entry.message.sender_name &&
                        <div className="mb-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                          {entry.message.sender_name} <span className="font-normal opacity-70">· Operador</span>
                        </div>}
                      {entry.message.reply_to_provider_message_id &&
                        <button type="button" onClick={()=>jumpToQuoted(entry.message.reply_to_provider_message_id!)}
                          title="Ir para mensagem original"
                          className="mb-1.5 flex w-full max-w-[320px] flex-col gap-0.5 rounded-md border-l-[3px] border-primary bg-background/65 px-2.5 py-1.5 text-left hover:bg-background/90">
                          <span className="text-[10px] font-bold text-primary">
                            {entry.message.reply_to_direction==="incoming"?"Cliente":
                              entry.message.reply_to_direction==="outgoing"?"Você":"Mensagem original"}
                          </span>
                          <span className="truncate text-xs text-foreground/80">
                            {quotedSummary(entry.message.reply_to_text,entry.message.reply_to_message_type)}
                          </span>
                        </button>}
                      {entry.message.read_only?<HistoricalMessageBody message={entry.message}/>:<MessageBody message={entry.message} organizationId={activeOrganizationId || ""}
                        onSaveSticker={canSend?message=>void saveReceivedSticker(message):undefined}
                        stickerSaved={savedStickerMessageIds.has(entry.message.id)}
                        onStartContactConversation={canAction("start_new_conversation")?startConversationFromCard:undefined}
                        onLinkContactToOrder={canLinkContactCard?linkContactCardToOrder:undefined}
                        onMediaLoad={() => { if (followLatestRef.current) scrollToLatest("auto"); }}/>}
                      <span className="mt-1 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
                        {canReply && !entry.message.read_only && <button type="button" aria-label="Responder mensagem" title="Responder"
                          onClick={()=>startReplyTo(entry.message)}
                          className="mr-1 inline-flex min-h-6 items-center gap-1 rounded px-0.5 py-0.5 text-[10px] font-semibold leading-none text-primary underline-offset-2 transition-colors hover:underline hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1">
                          <Reply size={13} aria-hidden="true"/><span>Responder</span>
                        </button>}
                        {activeOrganizationId && importTargets.data && <WhatsAppImportOrderMedia
                          key={activeOrganizationId+":"+selected.id+":"+entry.message.id}
                          message={entry.message} organizationId={activeOrganizationId} conversationId={selected.id}
                          targets={importTargets.data} sourceOrderId={sourceOrderId}
                          isCurrent={()=>organizationRef.current===activeOrganizationId&&selectedIdRef.current===selected.id&&accountRef.current===activeChannelPhone}/>}
                        {clock(entry.message.sent_at)}
                        {!entry.message.read_only && entry.message.direction === "outgoing" && (entry.message.delivery_status === "read"
                          ? <CheckCheck size={13} className="text-sky-600" aria-label="Visualizada"/>
                          : entry.message.delivery_status === "delivered"
                            ? <CheckCheck size={13} aria-label="Entregue"/>
                            : <Check size={13} aria-label="Enviada"/>)}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div key={entry.id} className="mt-2 flex justify-end">
                    <div className={entry.pending.mediaType==="sticker"
                      ? "w-fit max-w-[140px] bg-transparent p-0 shadow-none"
                      : "max-w-[88%] rounded-lg bg-emerald-100 px-3 py-2 text-emerald-950 shadow-sm dark:bg-emerald-950/55 dark:text-emerald-50 sm:max-w-[72%]"}>
                      {operatorFirstName && <p className="mb-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        {operatorFirstName} <span className="font-normal opacity-70">· Operador</span>
                      </p>}
                      {entry.pending.previewUrl && ["sticker","image"].includes(entry.pending.mediaType||"") &&
                        <img src={entry.pending.previewUrl}
                          alt={entry.pending.mediaType==="sticker"?"Figurinha":"Imagem"}
                          className={entry.pending.mediaType==="sticker"
                            ? "max-h-[124px] max-w-[120px] object-contain"
                            : "max-h-72 max-w-full rounded-md object-contain"} loading="lazy"/>}
                      {entry.pending.mediaType==="audio"
                        ? <WhatsAppVoicePlayer src={entry.pending.previewUrl} compact/>
                        : entry.pending.fileName &&
                          !(entry.pending.previewUrl && ["sticker","image"].includes(entry.pending.mediaType||"")) &&
                          <p className="mb-1 flex items-center gap-2 text-xs"><Paperclip size={13}/>{entry.pending.fileName}</p>}
                      {entry.pending.quoted && <div className="mb-1.5 flex max-w-[320px] flex-col gap-0.5 rounded-md border-l-[3px] border-primary bg-background/60 px-2.5 py-1.5">
                        <span className="text-[10px] font-bold text-primary">{entry.pending.quoted.direction==="incoming"?"Cliente":"Você"}</span>
                        <span className="truncate text-xs">{entry.pending.quoted.text}</span>
                      </div>}
                      {entry.pending.text && <p className="text-sm"><WhatsAppFormattedText text={entry.pending.text}/></p>}
                      <div className="mt-1 flex min-h-4 items-center justify-end gap-1.5 text-[10px] opacity-70">
                        {entry.pending.status==="sending" ?
                          <LoaderCircle size={13} className="animate-spin" aria-label="Enviando mensagem"/>
                          : entry.pending.status==="sent" ? <>
                            {messages.find(message=>message.provider_message_id===entry.pending.providerMessageId)?.delivery_status==="read"
                              ? <CheckCheck size={13} className="text-sky-600" aria-label="Visualizada"/>
                              : messages.find(message=>message.provider_message_id===entry.pending.providerMessageId)?.delivery_status==="delivered"
                                ? <CheckCheck size={13} aria-label="Entregue"/>
                                : <Check size={13} aria-label="Enviada"/>}
                            {clock(entry.pending.sentAt)}
                          </>
                          : <span role="alert" className="text-red-700 dark:text-red-300">{entry.pending.error||"Envio não confirmado"}</span>}
                      </div>
                      {(entry.pending.status==="unknown" || entry.pending.status==="failed") && <p className="mt-1 text-[10px] opacity-70">
                        Confira no WhatsApp antes de tentar outro envio.
                      </p>}
                    </div>
                  </div>
                )}
                </Fragment>)}
              </div>}
              </div>
              </div>
              {runningAction==="assume" && <div
                className="absolute inset-0 z-30 flex items-center justify-center bg-card/75 backdrop-blur-[1px]">
                <LoadingState text="Assumindo atendimento..." delayMs={0}/>
              </div>}
              {showJumpToLatest && <button type="button" onClick={() => scrollToLatest("smooth")}
                className="absolute bottom-4 right-4 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-lg transition hover:bg-muted"
                aria-label="Ir para a última mensagem" title="Ir para a última mensagem"><ChevronDown size={19}/></button>}
            </div>
            <footer className="relative z-30 shrink-0 border-t border-border bg-card px-2 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-3 sm:pt-3 sm:pb-3">
              {conversationOpening ? <div role="status" className="mx-auto max-w-4xl py-2 text-center text-xs text-muted-foreground">
                {conversationOpeningError ? "Aguardando recuperação das informações da conversa." : "Preparando atendimento..."}
              </div> : newConversationDraft?.existingId===selected.id ? renderConversationComposer(true) : canReply ? renderConversationComposer(false) : canStartFinished ? renderConversationComposer(true,true) : <p className="py-2 text-center text-xs text-muted-foreground">
                {selected.status === "waiting" ? "Assuma o atendimento para responder." :
                  selected.status === "finished" ? "Atendimento finalizado. Não é possível iniciar um novo atendimento." :
                  "Esta conversa está atribuída a outro atendente."}
              </p>}
            </footer>
          </>}
        </section>
      </div>}
    </div>}
    {opportunitiesOpen && !embedded && activeOrganizationId && <FutureOpportunitiesWorkspace
      modal key={activeOrganizationId} organizationId={activeOrganizationId} canEdit={canSend}
      onNewOrder={hasPermission("orders.create")&&canSend?item=>{setOpportunitiesOpen(false);void openNewOrderFromFuture(item);}:undefined}
      onClose={()=>setOpportunitiesOpen(false)} onOpenConversation={id=>{
        setOpportunitiesOpen(false);setSelectedFallback(null);setSelectedId(id);
      }}/>}
    {opportunityCreateOpen && selected && activeOrganizationId &&
      <FutureOpportunityEditor key={"new:"+selected.id}
        identity={{organization_id:activeOrganizationId,channel_id:selected.channel_id,
          account_phone:selected.account_phone,chat_jid:selected.chat_jid,
          conversation_id:selected.id,contact_name:selected.contact_name,
          contact_phone:selected.contact_phone}}
        onClose={()=>setOpportunityCreateOpen(false)}/>}
    {contactsOpen && !editContactId && activeOrganizationId && <UnionWhatsAppContactsDialog
      key={activeChannelPhone}
      organizationId={activeOrganizationId} accountPhone={activeChannelPhone!} channelId={activeChannelId!}
      canImport={canAction("import_contacts")}
      canCreate={canAction("create_contacts")}
      canEdit={canAction("manage_contacts")}
      onClose={()=>setContactsOpen(false)}
      onSaved={()=>{invalidateContactNames();void refresh(true);}}
      onChoose={openFromContact}
    />}
    {editContactId && selected?.id===editContactId && activeOrganizationId && activeChannelPhone &&
      <UnionWhatsAppContactEditDialog
        key={activeOrganizationId+":"+editContactId}
        organizationId={activeOrganizationId} accountPhone={activeChannelPhone}
        contact={{id:selected.id,chat_jid:selected.chat_jid,
          contact_phone:selected.contact_phone,display_name:selected.contact_name,
          device_name:null,imported_name:null,profile_name:null,updated_at:""}}
        initialName={selected.contact_name}
        gender={linkedCustomers[selected.id]?.customer?.gender}
        onClose={()=>setEditContactId(null)}
        onSaved={saved=>{
          // Only rename the open conversation when the WhatsApp identity stays
          // the same; a changed phone can point to a different WhatsApp JID.
          invalidateContactNames();
          if(saved.chat_jid===selected.chat_jid) {
            if(saved.display_name){
              const key=selected.organization_id+":"+editContactId;
              storeConfirmedContactName(contactNameCacheRef.current,key,saved.display_name,++contactNameVersionRef.current);
              const entry=contactNameCacheRef.current.get(key);
              if(entry)entry.expires=0;
            }
            setConversations(current=>current.map(item=>item.id===editContactId
              ? {...item,contact_name:saved.display_name||item.contact_name}:item));
            setSelectedFallback(current=>current?.id===editContactId
              ? {...current,contact_name:saved.display_name||current.contact_name}:current);
          }
          void refresh(true);
        }}
      />}
    {newConversationOpen && canAction("start_new_conversation") && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-3"
      onClick={event => { if (event.target === event.currentTarget && !starting) setNewConversationOpen(false); }}>
      <form onSubmit={event => {
          event.preventDefault();
          if(verifiedContact)void startConversation();
          else void checkNewNumber();
        }}
        role="dialog" aria-modal="true" aria-label="Nova conversa WhatsApp"
        className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <p className="font-black">Nova conversa</p>
          <button type="button" disabled={starting} aria-label="Fechar" onClick={() => setNewConversationOpen(false)} className="rounded p-1 hover:bg-muted"><X size={18}/></button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Informe o DDD e o telefone. O código do Brasil (+55) é aplicado automaticamente.</p>
        <label className="mt-4 block text-xs font-semibold" htmlFor="union-new-phone"><RequiredFieldLabel label="WhatsApp" required/></label>
        <div className="mt-1 flex w-full items-stretch overflow-hidden rounded-lg border border-border bg-background focus-within:border-primary">
          <span className="flex shrink-0 items-center border-r border-border bg-muted/45 px-3 text-sm font-semibold text-foreground">+55</span>
          <input id="union-new-phone" required autoFocus disabled={starting} inputMode="tel" autoComplete="tel-national"
            value={newPhone} onChange={event => {
              numberCheckSequence.current+=1;
              setNewPhone(brazilPhoneMask(event.target.value));setNumberNotice("");setNumberError("");
              setVerifiedContact(null);setNewName("");setCheckingNumber(false);
            }}
            maxLength={16} placeholder="(79) 98803-7605"
            className="min-w-0 flex-1 px-3 py-2.5 text-sm outline-none"/>
          <button type="button" onClick={()=>void checkNewNumber()}
            disabled={checkingNumber || starting || !newPhone.trim()}
            aria-label="Verificar número no WhatsApp" title="Verificar número no WhatsApp"
            className="inline-flex shrink-0 items-center justify-center gap-2 border-l border-border px-3 text-xs font-semibold text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50">
            {checkingNumber ? <LoaderCircle size={16} className="animate-spin"/> :
              verifiedContact ? <CheckCircle2 size={16}/> : <ShieldCheck size={16}/>}
            <span className="hidden sm:inline">{checkingNumber?"Verificando":"Verificar"}</span>
          </button>
        </div>
        {numberNotice && <p role="status" className="mt-2 text-xs font-medium text-emerald-600">{numberNotice}</p>}
        {numberError && <p role="alert" className="mt-2 text-xs font-medium text-red-600">{numberError}</p>}
        {checkingNumber && <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-border bg-muted/35 p-3 text-xs text-muted-foreground">
          <LoaderCircle size={16} className="animate-spin"/> Verificando WhatsApp e buscando o contato...
        </div>}
        {verifiedContact && <div className="mt-3 space-y-3">
          <div className="flex items-center gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
            <WhatsAppContactAvatar name={verifiedContact.name||newName||"Contato WhatsApp"}
              src={verifiedContact.avatarUrl} size="list"
              onError={()=>setVerifiedContact(current=>current?{...current,avatarUrl:null}:null)}/>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-foreground">{verifiedContact.name||newName||"Nome não disponível"}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{formatWhatsAppPhone(verifiedContact.phone)}</p>
              <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 size={12} className="mr-1 inline"/>
                {verifiedContact.nameSource==="agenda"?"Salvo na agenda da Union":
                 verifiedContact.nameSource==="agenda_whatsapp"?"Salvo na agenda do WhatsApp":
                 verifiedContact.nameSource==="conversa"?"Nome do atendimento anterior":
                 verifiedContact.nameSource==="whatsapp"?"Nome disponível no WhatsApp":
                 "Conta confirmada no WhatsApp"}
              </p>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold" htmlFor="union-new-name">Nome do contato (opcional)</label>
            <input id="union-new-name" disabled={starting} value={newName} maxLength={120} onChange={event => setNewName(event.target.value)}
              placeholder="Informe um nome, se desejar"
              className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary"/>
            {!verifiedContact.name && <p className="mt-1 text-xs text-muted-foreground">
              O WhatsApp não disponibilizou um nome público para este número.
            </p>}
          </div>
        </div>}
        <div className="mt-5 flex justify-end gap-2">
          <AdminButton variant="secondary" disabled={starting} onClick={() => setNewConversationOpen(false)}>Cancelar</AdminButton>
          {verifiedContact && <AdminButton disabled={starting || checkingNumber} onClick={() => void startConversation()}>
            {starting ? "Abrindo..." : "Abrir conversa"}
          </AdminButton>}
        </div>
      </form>
    </div>}
    <AdminDialog open={routingOpen && Boolean(selected)}
      onClose={()=>{if(!routingLoading && runningAction!=="transfer")setRoutingOpen(false);}}
      title="Encaminhar atendimento" className="w-full max-w-lg"
      footer={<div className="flex justify-end gap-2">
        <AdminButton variant="secondary" disabled={routingLoading||Boolean(runningAction)}
          onClick={()=>setRoutingOpen(false)}>Cancelar</AdminButton>
        <AdminButton loading={runningAction==="transfer"} disabled={routingLoading||
          Boolean(runningAction)||!(routingMode==="department"?targetDepartmentId:targetUserId)}
          onClick={()=>void transfer()}>Encaminhar</AdminButton>
      </div>}>
      {routingLoading ? <div className="flex min-h-44 items-center justify-center">
        <LoadingState text="Carregando destinos de encaminhamento..." delayMs={0}/>
      </div> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={()=>setRoutingMode("operator")}
            className={`rounded-lg border px-3 py-2.5 text-xs font-semibold ${routingMode==="operator"?"border-primary bg-primary/10 text-primary":"border-border"}`}>Atendente</button>
          <button type="button" onClick={()=>setRoutingMode("department")}
            className={`rounded-lg border px-3 py-2.5 text-xs font-semibold ${routingMode==="department"?"border-primary bg-primary/10 text-primary":"border-border"}`}>Departamento</button>
        </div>
        {routingMode==="operator" ? <label className="block text-xs font-semibold">
          Atendente <span className="text-red-600">*</span>
          <select value={targetUserId} onChange={event=>setTargetUserId(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-3 text-sm">
            <option value="">Selecione um atendente</option>
            {members.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          {members.length===0 && <span className="mt-2 block text-xs font-normal text-muted-foreground">Nenhum atendente autorizado.</span>}
        </label> : <label className="block text-xs font-semibold">
          Departamento <span className="text-red-600">*</span>
          <select value={targetDepartmentId} onChange={event=>setTargetDepartmentId(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-3 text-sm">
            <option value="">Selecione o departamento</option>
            {departments.filter(item=>item.is_active).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>}
      </div>}
    </AdminDialog>

    <AdminDialog open={requestOpen} onClose={()=>{if(!participantsBusy)setRequestOpen(false);}}
      title="Solicitar participação" description="Informe o telefone com DDD ou um protocolo ATD. Se houver atendimento ativo, o responsável receberá seu pedido."
      className="max-w-md" footer={<div className="flex justify-end gap-2">
        <AdminButton variant="secondary" disabled={participantsBusy} onClick={()=>setRequestOpen(false)}>Cancelar</AdminButton>
        <AdminButton disabled={participantsBusy || !requestProtocol.trim()} loading={participantsBusy}
          onClick={()=>void requestParticipation()}>Solicitar</AdminButton>
      </div>}>
      <label className="block text-sm font-semibold">Telefone com DDD ou protocolo
        <input value={requestProtocol} onChange={event=>setRequestProtocol(event.target.value)}
          placeholder="(79) 99999-9999 ou ATD-000020" maxLength={28}
          className="mt-2 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary"/>
      </label>
    </AdminDialog>
    <AdminDialog open={participantsOpen} onClose={()=>{if(!participantsBusy)setParticipantsOpen(false);}}
      title="Participantes da conversa" description="O operador responsável continua com o controle do atendimento."
      className="max-w-lg" footer={<AdminButton variant="secondary" disabled={participantsBusy}
        onClick={()=>setParticipantsOpen(false)}>Fechar</AdminButton>}>
      {participantsBusy && participants.length===0 ? <LoadingState text="Carregando participantes..." delayMs={0}/> :
      <div className="space-y-3">
        {canOperateSelected && selected?.status==="in_att" && <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-xs font-semibold">Adicionar operador
            <select value={participantUserId} onChange={event=>setParticipantUserId(event.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-border bg-background px-2 text-sm">
              <option value="">Selecione um operador</option>
              {members.filter(member=>member.id!==selected.assigned_to &&
                !participants.some(p=>p.user_id===member.id && p.status==="active"))
                .map(member=><option key={member.id} value={member.id}>{member.name}</option>)}
            </select>
          </label>
          <AdminButton disabled={!participantUserId||participantsBusy}
            onClick={()=>void changeParticipant("participant_add",participantUserId)}>Adicionar</AdminButton>
        </div>}
        {participants.length===0 ? <p className="py-5 text-center text-xs text-muted-foreground">
          Nenhum participante adicional neste atendimento.
        </p> : <div className="divide-y divide-border rounded-lg border border-border">
          {participants.map(participant=><div key={participant.user_id}
            className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{participant.name}</p>
              <p className="text-xs text-muted-foreground">
                {participant.status==="requested"?"Solicitou participação":"Participando"}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {participant.status==="requested"&&canOperateSelected && <>
                <AdminButton size="sm" disabled={participantsBusy}
                  onClick={()=>void changeParticipant("participant_respond",participant.user_id,true)}>Aprovar</AdminButton>
                <AdminButton size="sm" variant="secondary" disabled={participantsBusy}
                  onClick={()=>void changeParticipant("participant_respond",participant.user_id,false)}>Recusar</AdminButton>
              </>}
              {participant.status==="active" && (canOperateSelected||participant.user_id===user?.id) &&
                <AdminButton variant="secondary" size="sm" disabled={participantsBusy}
                  onClick={()=>void changeParticipant("participant_remove",participant.user_id)}>
                  {participant.user_id===user?.id?"Sair":"Remover"}
                </AdminButton>}
            </div>
          </div>)}
        </div>}
      </div>}
    </AdminDialog>
    {ordersOpen && selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-3"
      role="presentation" onClick={event=>{if(event.target===event.currentTarget)setOrdersOpen(false);}}>
      <div role="dialog" aria-modal="true" aria-label="Vincular ordem de serviço"
        className="w-full max-w-md rounded-xl border border-border bg-card p-5 shadow-xl">
        <div className="flex items-center justify-between">
          <p className="font-bold">Vincular ordem de serviço</p>
          <button type="button" aria-label="Fechar" onClick={()=>setOrdersOpen(false)}><X size={18}/></button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Vincule este WhatsApp à OS desejada sem substituir o telefone do cliente cadastrado.
        </p>
        <form onSubmit={event=>{event.preventDefault();void searchOrders();}}
          role="search" className="mt-4 flex w-full overflow-hidden rounded-lg border border-border bg-background transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/10">
          <input type="search" aria-label="Buscar OS por número ou CPF/CNPJ"
            placeholder="Número da OS, CPF ou CNPJ" value={orderSearch} autoComplete="off"
            onChange={event=>{
              ++ordersRequestRef.current;
              setOrderSearch(event.target.value);setOrdersSearched(false);
              setOrderSearchError("");setPossibleOrders([]);
            }}
            className="admin-input min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-foreground outline-none"/>
          <button type="submit" disabled={!orderSearch.trim()||ordersLoading}
            className="inline-flex shrink-0 items-center gap-1.5 border-l border-primary/25 bg-primary px-3 text-xs font-bold text-primary-foreground hover:bg-primary/90 disabled:opacity-45">
            {ordersLoading?<LoaderCircle size={16} className="animate-spin"/>:<Search size={16}/>}
            Buscar
          </button>
        </form>
        {orderSearchError&&<p role="alert" className="mt-3 text-xs text-destructive">{orderSearchError}</p>}
        {ordersSearched&&<div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
          {ordersLoading&&<div role="status" aria-label="Buscando ordens de serviço" className="space-y-2">
            {[0,1,2].map(n=><div key={n} className="h-12 animate-pulse rounded-lg bg-muted"/>)}
          </div>}
          {!ordersLoading&&!orderSearchError&&possibleOrders.length===0&&
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nenhuma OS nova encontrada para esta busca.
            </p>}
          {!ordersLoading&&!orderSearchError&&possibleOrders.map(order=><button key={order.id} type="button"
            onClick={()=>void linkOrder(order.id)} disabled={savingOrder||order.already_linked||order.same_registered_number}
            className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-3 text-left text-sm hover:border-primary/40 hover:bg-primary/5 disabled:opacity-60">
            <span className="min-w-0 truncate"><strong>OS {order.os_number}</strong>
              <span className="block truncate text-[11px] text-muted-foreground">{order.customer_name||"Cliente"}</span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1 text-xs font-semibold text-primary">{order.same_registered_number&&<span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">Mesmo número da OS</span>}{order.already_linked?"Já vinculada":order.same_registered_number?"Associada pelo cadastro":"Vincular"}</span>
          </button>)}
        </div>}
        <div className="mt-4 flex justify-end">
          <AdminButton variant="secondary" onClick={()=>setOrdersOpen(false)}>Fechar</AdminButton>
        </div>
      </div>
    </div>}
    <AdminDialog open={protocolsOpen} onClose={()=>setProtocolsOpen(false)}
      title="Histórico de atendimentos" className="w-full max-w-2xl"
      footer={<div className="flex justify-end">
        <AdminButton variant="secondary" onClick={()=>setProtocolsOpen(false)}>Fechar</AdminButton>
      </div>}>
      {protocolsLoading ? <LoadingState text="Consultando protocolos..." delayMs={0}/> :
        protocols.length ? <div className="overflow-hidden rounded-lg border border-border">
          <div className="divide-y divide-border">{protocols.slice(protocolsVisiblePage*PROTOCOL_PAGE_SIZE,(protocolsVisiblePage+1)*PROTOCOL_PAGE_SIZE).map(protocol=>{
            const label=protocolTitle(protocol);
            const duration=protocol.closed_at && !protocol.unknown_date ? Math.max(0,Math.round(
              (Date.parse(protocol.closed_at)-Date.parse(protocol.opened_at))/60000
            )) : null;
            return <button key={protocol.id} type="button" onClick={()=>{
                setProtocolFilter({id:protocol.id,label});
                setProtocolsOpen(false);
              }}
              className="flex w-full flex-col gap-2 px-4 py-3 text-left transition-colors hover:bg-muted/35">
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-foreground">{label}</span>
                <ProtocolStatus item={protocol}/>
              </span>
              <span className="text-xs text-muted-foreground">
                Abertura: {protocol.unknown_date?"Não informada":new Date(protocol.opened_at).toLocaleString("pt-BR")}
                {protocol.closed_at ? ` · Encerramento: ${new Date(protocol.closed_at).toLocaleString("pt-BR")}` : protocol.read_only?" · Encerramento não informado":" · Em aberto"}
              </span>
              <span className="text-xs text-muted-foreground">
                {protocol.message_count} mensagem(ns)
                {duration!==null ? ` · Duração corrida: ${duration} min` : ""}
                {protocol.first_reply_at ? " · Resposta registrada" : ""}
              </span>
              {canAction("view_history") && handoffs.filter(event=>event.protocol_id===protocol.id).slice(0,6)
                .map(event=><span key={event.id} className="text-[11px] text-muted-foreground">
                  {({
                    assume:"Assumido",return_queue:"Devolvido à fila",finish:"Finalizado",
                    reopen:"Reaberto",transfer_operator:"Encaminhado ao atendente",
                    transfer_department:"Encaminhado ao departamento",start:"Iniciado",
                  } as Record<string,string>)[event.action]||event.action}
                  {" · "}{new Date(event.created_at).toLocaleString("pt-BR")}
                </span>)}
              <span className="text-xs font-semibold text-primary">Visualizar mensagens deste protocolo</span>
            </button>;
          })}</div>
          <HistoryPager page={protocolsVisiblePage} pageSize={PROTOCOL_PAGE_SIZE}
            count={protocols.slice(protocolsVisiblePage*PROTOCOL_PAGE_SIZE,(protocolsVisiblePage+1)*PROTOCOL_PAGE_SIZE).length}
            hasMore={protocolsVisiblePage<protocolsPage||protocolsHasMore} busy={protocolsLoading||protocolsMoreLoading}
            onPrevious={()=>setProtocolsVisiblePage(v=>Math.max(0,v-1))}
            onNext={()=>protocolsVisiblePage<protocolsPage?setProtocolsVisiblePage(v=>v+1):void loadMoreProtocols()}/>
        </div> : <p className="py-6 text-center text-sm text-muted-foreground">Nenhum protocolo encontrado.</p>}
    </AdminDialog>
    {cardOrderLink && cardOrderLink.organizationId===activeOrganizationId && <ContactCardOrderLinkDialog organizationId={cardOrderLink.organizationId} contactName={cardOrderLink.name}
      onClose={()=>setCardOrderLink(null)}
      onFound={(owner,orderNumber)=>{
        const card=cardOrderLink;setCardOrderLink(null);
        const launch=++contactLaunch.current;contactOpenRef.current=true;
        setNewContact({owner,organizationId:card.organizationId,conversationId:selectedId||"",loading:false,error:"",launch,initialName:card.name,initialPhone:card.phone,orderNumber});
      }}/>}
    {newContact && <CrmAdditionalContactDialog key={newContact.launch} initialName={newContact.initialName} initialPhone={newContact.initialPhone}
      organizationId={newContact.organizationId} owner={newContact.owner}
      ownerLoading={newContact.loading} ownerError={newContact.error} previewName={newContact.previewName} orderNumber={newContact.orderNumber}
      onClose={closeNewContact}
      onRetryOwner={()=>{
        if(newContact.loading)return;
        const {organizationId:org,conversationId:threadId,launch}=newContact;
        setNewContact(current=>current?.launch===launch?{...current,loading:true,error:""}:current);
        void resolveNewContactOwner(org,threadId,launch);
      }}
      onSaved={()=>{
        const id=newContact.conversationId;
        setLinkedCustomers(old=>{const next={...old};delete next[id];return next;});
        void futureQueryClient.invalidateQueries({queryKey:["whatsapp","crm-contact-owner",newContact.organizationId],refetchType:"none"});
        if(contactLaunch.current===newContact.launch)closeNewContact();
        notifyAdmin("Contato adicionado ao cadastro e disponível nas OS.","success");
      }}/>}
    {intakeContext && intakeContext.org===activeOrganizationId && (!intakeContext.conversationId||intakeContext.conversationId===selectedId) && <Suspense fallback={null}><OrderIntakeWorkspace key={intakeContext.org+":"+(intakeContext.conversationId||"all")} organizationId={intakeContext.org} conversationId={intakeContext.conversationId}
      onClose={()=>setIntakeContext(null)}
      onShare={intakeContext.conversationId?message=>{if(!canSend || selectedIdRef.current!==intakeContext.conversationId || organizationRef.current!==intakeContext.org)return;setDraft(current=>current?current+"\n\n"+message:message);notifyAdmin("Mensagem inserida no WhatsApp.","success");}:undefined}
      onConvert={(customerId,prefill)=>{if(newOrder){notifyAdmin("Feche ou conclua a Nova OS aberta antes de converter outra solicitação.","error");return;}setNewOrder({customerId,key:prefill.id,organizationId:intakeContext.org,conversationId:prefill.conversationId||intakeContext.conversationId,intake:prefill});setIntakeContext(null);}}/></Suspense>}
    {newOrder && <Suspense fallback={newOrder.intake?null:<AdminDialog open onClose={()=>setNewOrder(null)} title="Nova OS" description="Cadastre os dados do atendimento" preparing preparingText="Carregando Nova OS..." floating showOverlay={false} minimizable={false}>{null}</AdminDialog>}>
      <EmbeddedNewOrder key={newOrder.key} initialOrderId="new"
        initialCustomerId={newOrder.customerId}
        initialCustomerLookup={newOrder.customerLookup}
        initialIntake={newOrder.intake}
        organizationIdOverride={newOrder.organizationId}
        detailOnly embeddedCreate
        embeddedDetachedEditor={detachedNewOrder}
        embeddedSwitchGuardRef={embeddedSwitchGuardRef}
        onEmbeddedClose={()=>setNewOrder(null)}
        onEmbeddedCreated={(orderId:string)=>{
          const opportunityId=newOrder.opportunityId;
          const org=newOrder.organizationId;
          const conversationId=newOrder.conversationId;
          setNewOrder(null);
          if(conversationId){
            void operateUnionWhatsAppInbox(org,conversationId,"order_created_link",{service_order_id:orderId})
              .then(result=>{
                window.dispatchEvent(new CustomEvent("union:whatsapp-order-linked",{detail:{organizationId:org,conversationId,orderId,sameRegisteredNumber:result.same_registered_number}}));
                notifyAdmin(result.same_registered_number?"OS criada com sucesso.":"OS criada e vinculada ao atendimento.","success");
              })
              .catch(reason=>notifyAdmin("OS criada, mas o vínculo com a conversa ficou pendente: "+systemErrorMessage(reason,"Tente vincular a OS."),"error"));
          }
          if(newOrder.intake)void futureQueryClient.invalidateQueries({queryKey:["order-intake",org]});
          if(opportunityId){
            void markFutureOpportunityConverted(org,opportunityId,orderId)
              .then(()=>{
                void futureQueryClient.invalidateQueries({queryKey:futureOpportunityQueryKey(org)});
                void futureQueryClient.invalidateQueries({queryKey:["dashboard","future-opportunities",org]});
                notifyAdmin("OS criada e oportunidade convertida com sucesso.","success");
              })
              .catch(reason=>notifyAdmin(
                "OS criada, mas não foi possível vincular a oportunidade: "+
                  systemErrorMessage(reason,"Tente vincular manualmente."),"error"));
          }else if(!conversationId)notifyAdmin("OS criada com sucesso.","success");
        }}/>
    </Suspense>}
  </div>;
}
