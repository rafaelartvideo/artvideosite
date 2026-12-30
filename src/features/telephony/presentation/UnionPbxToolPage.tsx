import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { myCallMode, boundCallMode, canOriginate, type BoundCallMode } from "../application/call-modes";
import { FInput, AdminSelect, AdminFieldLabel } from "@/shared/ui/admin/AdminFormControls";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Headphones, LoaderCircle, Mic, MicOff, Phone, PhoneIncoming, PhoneOff, ChevronDown, ChevronUp, ShieldCheck, Unplug, Delete, Radio, ArrowLeft, RefreshCw } from "lucide-react";
import { PageHeader, AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { useAuth } from "@/lib/auth";
import { checkOrderCallQuoteGate, orderCallQuoteFeedback } from "@/features/orders/infrastructure/order-call-quote-gate.repository";
import { PHONE_CALL_EVENT } from "@/features/orders/domain/order-contact-actions";
import { CHAT_PBX_PREFILL, publishChatPbxState } from "@/features/internal-chat/application/pbx-chat-bridge";
import { supabase } from "@/lib/supabase";
import { UnionPbxAudioDiagnostics } from "./UnionPbxAudioDiagnostics";
import { UnionPbxCallActions } from "./UnionPbxCallActions";
import { UnionPbxFloatingPhone } from "./UnionPbxFloatingPhone";
import { PbxCrmContactPanel } from "./PbxCrmContactPanel";
import { PbxContactActivity } from "./PbxContactActivity";
import { UnionPbxAudioDevices } from "./UnionPbxAudioDevices";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";
import { UnionPbxOperatorWorkspace, formatPbxNumber } from "./UnionPbxOperatorWorkspace";
import { PbxConnectionButton } from "./PbxConnectionButton";
import { microphoneConstraints } from "../application/audio-devices";
import { normalizeNationalDestination } from "../application/outbound-dialing";
import { callEndMessage } from "../application/call-result";
import { isOwnPbxLine } from "../domain/pbx-display";
import { pbxContactPhoneKey, usePbxSavedContactCards } from "../application/pbx-saved-contact-cards";
import {externalDialingAllowed,type ExternalDialGrant} from '../application/external-access';
import { holdCall, transferCall, type CallControlSession } from "../application/call-controls";
import { sendPbxDigit, type PbxDigitSession } from "../application/dtmf";
import { pbxRequest } from "../application/pbx-request";
import { usePbxRemoteCommands, claimRemotePbxCommand, finishRemotePbxCommand, type RemotePbxCommand, type RemotePbxResult } from "../application/remote-connection-commands";
import {usePbxTabPresence} from "../application/pbx-tab-presence";
import { bindRemoteAudio } from "../application/remote-audio";
import { bindOutgoingRingback, createCallRingback } from "../application/call-ringback";
import { createPhoneSounds, insertedDialDigit } from "../application/phone-sounds";
import { acquireManagedPbxCredentials, findMyManagedPbxExtension, type ManagedPbxExtension } from "@/features/telephony/application/managed-browser-credentials";

// Acesso piloto da Union World; diretório e filas são consultados por organização.
// Credenciais SIP sao inseridas pelo operador e nunca persistidas no navegador.
const SIP_USER = "union-301";
const SIP_HOST = "pbx.unionworld.com.br";
const SIP_WSS = `wss://${SIP_HOST}/ws`;

type RegistrationState = "offline" | "connecting" | "registered" | "error";
type CallState = "idle" | "dialing" | "incoming" | "active";
// Only an intent is persisted, scoped to the CRM login, company and tab.
// The managed SIP secret is always obtained again through the encrypted handoff.
function pbxSessionKey(token: string | undefined, userId: string | undefined, organizationId: string | null | undefined) {
  if (!token || !userId || !organizationId) return null;
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sessionId = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "="))).session_id;
    return typeof sessionId === "string" && sessionId ? `union-pbx:intent:${userId}:${organizationId}:${sessionId}` : null;
  } catch { return null; }
}
function readPbxIntent(key: string | null) {
  try { return Boolean(key && sessionStorage.getItem(key) === "1"); } catch { return false; }
}
function writePbxIntent(key: string | null, enabled: boolean) {
  if (!key) return;
  try { if (enabled) sessionStorage.setItem(key, "1"); else sessionStorage.removeItem(key); } catch { /* private mode */ }
}
type InternalDirectoryEntry = { number: number; endpoint_name: string; display_name: string; desired_enabled: boolean; provisioning_status: string; is_managed: boolean };

type SipSession = CallControlSession & PbxDigitSession & {
  direction?: string;
  isEnded: () => boolean;
  isInProgress: () => boolean;
  remote_identity?: { uri?: { user?: string } };
  connection?: RTCPeerConnection;
  on: (event: string, handler: (...args: any[]) => void) => void;
  answer: (options: Record<string, unknown>) => void;
  terminate: (options?: { status_code?: number; reason_phrase?: string }) => void;
  mute: (options: { audio: boolean }) => void;
  unmute: (options: { audio: boolean }) => void;
};

export function UnionPbxToolPage({ onBack, onOpen, onManage, onManageQueues, onManageFlows, onManageTrunks, onManageInbound, onManageAudios, onHistory, onRecordings, isPageOpen, allowExternalCalls = false }: { onBack: () => void; onOpen: () => void; onManage?: () => void; onManageQueues?: () => void; onManageFlows?: () => void; onManageTrunks?: () => void; onManageInbound?: () => void; onManageAudios?: () => void; onHistory?: () => void; onRecordings?: () => void; isPageOpen: boolean; allowExternalCalls?: boolean }) {
  const { activeOrganizationId, organizations, user, session: authSession } = useAuth();
  const intentKey = pbxSessionKey(authSession?.access_token, user?.id, activeOrganizationId);
  const isPlatformOperatorOrganization = organizations.find(item => item.organization_id === activeOrganizationId)?.is_platform_operator === true;
  const [password, setPassword] = useState("");
  const [headerAnchors,setHeaderAnchors]=useState<HTMLElement[]>([]);
  useEffect(()=>{
    setHeaderAnchors(["pbx-connection-desktop","pbx-connection-mobile"].map(id=>document.getElementById(id)).filter((node):node is HTMLElement=>Boolean(node)));
  },[]);

  const [deviceDialogOpen, setDeviceDialogOpen] = useState(false);
  const [sipUser, setSipUser] = useState(isPlatformOperatorOrganization ? SIP_USER : "");
  const [managedExtension, setManagedExtension] = useState<ManagedPbxExtension | null>(null);
  const [externalGrant,setExternalGrant]=useState<ExternalDialGrant|null>(null);
  const canUseExternal=externalDialingAllowed(allowExternalCalls,isPlatformOperatorOrganization,activeOrganizationId,sipUser,externalGrant);
  const [lineNumbers,setLineNumbers]=useState<{organizationId:string;numbers:string[]}|null>(null);
  const [checkingManaged, setCheckingManaged] = useState(true);
  const [managedLookupError, setManagedLookupError] = useState("");
  const [directoryRevision, setDirectoryRevision] = useState(0);
  const [manualMode, setManualMode] = useState(false);
  const [directory, setDirectory] = useState<InternalDirectoryEntry[]>([]);
  const [testQueues, setTestQueues] = useState<{number:number; name:string}[]>([]);
  const [testFlows, setTestFlows] = useState<{number:number; name:string}[]>([]);
  const [testFlowError, setTestFlowError] = useState("");
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryError, setDirectoryError] = useState("");
  const [testQueueError, setTestQueueError] = useState("");
  const [dialTarget, setDialTarget] = useState("");
  const [dialMode, setDialMode] = useState<"internal" | "external">("internal");
  const [externalTarget, setExternalTarget] = useState("");
  const [pendingDialRequest, setPendingDialRequest] = useState<{ phone: string; orderId?:string; organizationId?:string } | null>(null);
  const armedDialRef=useRef<{phone:string;orderId?:string;organizationId?:string}|null>(null);
  const [callResult,setCallResult]=useState("");
  useEffect(()=>{if(!callResult)return;const timer=setTimeout(()=>{setCallResult("");setNotice(current=>current===callResult?"":current);},6500);return()=>clearTimeout(timer);},[callResult]);
  const [registration, setRegistration] = useState<RegistrationState>("offline");
  const needsLineNumbers=isPageOpen||registration==="connecting"||registration==="registered";
  useEffect(()=>{
    if(!needsLineNumbers||!activeOrganizationId)return;
    const controller=new AbortController();
    void pbxRequest(signal=>supabase.rpc('pbx_operator_line_numbers',{
      p_organization_id:activeOrganizationId,
    }).abortSignal(signal),'Número da linha',{signal:controller.signal})
      .then(({data,error})=>{
        if(!controller.signal.aborted&&!error&&Array.isArray(data)){
          const numbers=[...new Set(data.filter((number):number is string=>typeof number==="string"&&/^[0-9]{10,13}$/.test(number)).map(formatPbxNumber))];
          setLineNumbers({organizationId:activeOrganizationId,numbers});
        }
      }).catch(()=>{});
    return()=>controller.abort();
  },[activeOrganizationId,needsLineNumbers]);
  const configuredLineLabel=lineNumbers?.organizationId===activeOrganizationId?lineNumbers.numbers.join(" · "):"";
  const ownLineNumbers=lineNumbers?.organizationId===activeOrganizationId&&lineNumbers.numbers.length?lineNumbers.numbers:isPlatformOperatorOrganization?["(11) 4290-1575"]:[];
  const ownLineRef=useRef(ownLineNumbers);
  ownLineRef.current=ownLineNumbers;

  // External authorization remains active while the shared phone is registered,
  // or a CRM click-to-call dialog needs the assigned extension.
  const needsExternalGrant=isPageOpen||registration==="registered"||Boolean(pendingDialRequest);
  const grantEndpoint=registration==="registered"?sipUser:managedExtension?.endpoint_name;
  useEffect(()=>{
    const controller=new AbortController();
    setExternalGrant(null);
    if(!activeOrganizationId||!grantEndpoint||isPlatformOperatorOrganization||!needsExternalGrant)return()=>controller.abort();
    let inFlight=false;
    const refresh=()=>{
      if(inFlight||controller.signal.aborted)return;
      inFlight=true;
      void pbxRequest(signal=>supabase.rpc('pbx_can_dial_external',{
        p_organization_id:activeOrganizationId,p_endpoint_name:grantEndpoint,
      }).abortSignal(signal),'Autorização de saída',{signal:controller.signal})
        .then(({data,error})=>{if(!controller.signal.aborted)setExternalGrant({organizationId:activeOrganizationId,endpoint:grantEndpoint,allowed:!error&&data===true});})
        .catch(()=>{if(!controller.signal.aborted)setExternalGrant(null);})
        .finally(()=>{inFlight=false;});
    };
    refresh();const timer=setInterval(refresh,30000);
    return()=>{controller.abort();clearInterval(timer);};
  },[activeOrganizationId,grantEndpoint,isPlatformOperatorOrganization,needsExternalGrant]);

  // O número exibido acompanha a tentativa real de conexão, inclusive antes da entrega das credenciais SIP.
  const [connectionNumber, setConnectionNumber] = useState<number | null>(null);
  // A lista de ramais só é relida quando existe uma mudança publicada
  // no Supabase. A assinatura existe enquanto o painel está aberto ou
  // o ramal está registrado; nunca inicia polling de toda a tabela.
  const watchPbxDirectory=isPageOpen||registration==="registered";
  useEffect(() => {
    if (!activeOrganizationId || !watchPbxDirectory) return;
    // Uma alteração pode publicar vários registros; agrupe o diretório em uma leitura.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        setDirectoryRevision(previous => previous + 1);
      }, 500);
    };
    const channel = supabase.channel("pbx-extension-updates-" + activeOrganizationId)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "pbx_extensions",
        filter: "organization_id=eq." + activeOrganizationId,
      }, schedule)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "pbx_queues",
        filter: "organization_id=eq." + activeOrganizationId,
      }, schedule)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "pbx_call_flows",
        filter: "organization_id=eq." + activeOrganizationId,
      }, schedule)
      .subscribe();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [activeOrganizationId, watchPbxDirectory]);
  const [callState, setCallState] = useState<CallState>("idle");
  const [queueDeferred,setQueueDeferred]=useState(false);
  const [queueReofferSeconds,setQueueReofferSeconds]=useState(0);
  const queueReofferRef=useRef<{organizationId:string;endpoint:string;seconds:number}|null>(null);
  const queueOfferRef=useRef<SipSession|null>(null);
  const queueReofferTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const clearQueueReoffer=()=>{if(queueReofferTimer.current!==null)clearTimeout(queueReofferTimer.current);queueReofferTimer.current=null;setQueueDeferred(false);};
  useEffect(()=>{
    const controller=new AbortController();
    queueReofferRef.current=null;
    setQueueReofferSeconds(0);
    if(!activeOrganizationId||!grantEndpoint||registration!=="registered")return()=>controller.abort();
    void pbxRequest(signal=>supabase.from("pbx_extensions").select("queue_reoffer_seconds").eq("organization_id",activeOrganizationId).eq("endpoint_name",grantEndpoint).abortSignal(signal).maybeSingle(),"Nova oferta da fila",{signal:controller.signal})
      .then(({data,error})=>{
        if(controller.signal.aborted||error||!data)return;
        const seconds=Number(data.queue_reoffer_seconds);
        if(!Number.isInteger(seconds)||(seconds!==0&&(seconds<5||seconds>120)))return;
        queueReofferRef.current={organizationId:activeOrganizationId,endpoint:grantEndpoint,seconds};
        setQueueReofferSeconds(seconds);
      }).catch(()=>{});
    return()=>controller.abort();
  },[activeOrganizationId,grantEndpoint,registration,directoryRevision]);
  const [miniClosed,setMiniClosed]=useState(false);
  useEffect(()=>{setMiniClosed(false);},[activeOrganizationId]);
  useEffect(()=>{if(isPageOpen)setMiniClosed(false);},[isPageOpen]);
  // Reopen on a new/changed call state so incoming calls remain actionable.
  useEffect(()=>{if(callState!=="idle")setMiniClosed(false);},[callState]);
  useEffect(()=>{
    if(!activeOrganizationId)return;
    publishChatPbxState(activeOrganizationId,callState!=="idle"&&!queueDeferred);
    return()=>publishChatPbxState(activeOrganizationId,false);
  },[activeOrganizationId,callState,queueDeferred]);
  useEffect(()=>{
    if(!activeOrganizationId)return;
    const onChatDial=(event:Event)=>{
      const detail=(event as CustomEvent<{organizationId:string;number:number}>).detail;
      if(detail?.organizationId!==activeOrganizationId||!Number.isSafeInteger(detail.number)||detail.number<1)return;
      if(!outboundAvailable()||outputPendingRef.current){
        setNotice("Já existe uma chamada em andamento.");onOpen();event.preventDefault();return;
      }
      setDialMode("internal");setDialTarget(String(detail.number));onOpen();event.preventDefault();
    };
    window.addEventListener(CHAT_PBX_PREFILL,onChatDial);
    return()=>window.removeEventListener(CHAT_PBX_PREFILL,onChatDial);
  },[activeOrganizationId,callState,queueDeferred,onOpen]);
  const [callKeypadExpanded, setCallKeypadExpanded] = useState(false);
  useEffect(() => { if (callState !== "active") setCallKeypadExpanded(false); }, [callState]);
  const [remoteParty, setRemoteParty] = useState("");
  const locallyRejectedRef = useRef<SipSession | null>(null);
  const callerCards=usePbxSavedContactCards(activeOrganizationId,callState!=="idle",[remoteParty]);
  const currentCallerCard=callerCards[pbxContactPhoneKey(remoteParty)];
  const callerInitials=(currentCallerCard?.name||"").trim().split(/\s+/)
    .filter(Boolean).map(part=>part[0]).slice(0,2).join("").toUpperCase()||"☎";
  const [completedCall, setCompletedCall] = useState<{sequence:number;number:string;startedAt:number;at:number}>({sequence:0,number:"",startedAt:0,at:0});
  const [muted, setMuted] = useState(false);
  const [microphoneId, setMicrophoneId] = useState("");
  const [outputPending, setOutputPending] = useState(false);
  const outputPendingRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [ringbackBlocked, setRingbackBlocked] = useState(false);
  const [incomingSoundBlocked, setIncomingSoundBlocked] = useState(false);
  const [held, setHeld] = useState(false);
  const [holdUncertain, setHoldUncertain] = useState(false);
  const [transferUncertain, setTransferUncertain] = useState(false);
  const [controlBusy, setControlBusy] = useState<'hold' | 'transfer' | null>(null);
  const [transferDestination, setTransferDestination] = useState("");

  const uaRef = useRef<any>(null);
  const releaseTabLockRef = useRef<(() => void) | null>(null);
  const lockedEndpointRef=useRef<string|null>(null);
  const releaseTabLock = () => { releaseTabLockRef.current?.(); releaseTabLockRef.current = null;lockedEndpointRef.current=null; };
  const acquireTabLock = async (endpoint: string, generation: number, automatic = false) => {
    if (releaseTabLockRef.current) return lockedEndpointRef.current===endpoint;
    // Unsupported browsers may still connect manually; do not auto-register
    // without cross-tab coordination.
    if (!navigator.locks) return !automatic;
    return new Promise<boolean>(resolve => {
      void navigator.locks.request("union-pbx:sip:" + endpoint, { ifAvailable: true }, async lock => {
        if (!lock || generationRef.current !== generation) { resolve(false); return; }
        await new Promise<void>(release => {
          releaseTabLockRef.current = release;lockedEndpointRef.current=endpoint;
          resolve(true);
        });
      }).catch(() => resolve(false));
    });
  };
  const sessionRef = useRef<SipSession | null>(null);
  const finishSessionRef = useRef<((failed:boolean,event?:{cause?:unknown;message?:{status_code?:number;getHeader?:(name:string)=>unknown}})=>void)|null>(null);
  const sessionWatchRef = useRef<ReturnType<typeof setInterval>|null>(null);
  const answerPendingRef = useRef<SipSession|null>(null);
  const [answerPending,setAnswerPending]=useState(false);
  const clearSessionWatch=()=>{if(sessionWatchRef.current!==null)clearInterval(sessionWatchRef.current);sessionWatchRef.current=null;};
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const ringbackRef = useRef<ReturnType<typeof createCallRingback> | null>(null);
  const phoneSoundsRef = useRef<ReturnType<typeof createPhoneSounds> | null>(null);
  const phoneSounds = () => {
    try {
      return phoneSoundsRef.current ??= createPhoneSounds({getOutput:()=>remoteAudioRef.current,onRingBlocked:setIncomingSoundBlocked});
    } catch { return null; }
  };
  // Browsers may restore the SIP registration without a trusted gesture.
  // Unlock on the next real interaction, including when the mini phone is hidden.
  useEffect(()=>{
    if(registration==="offline")return;
    const unlock=()=>{phoneSounds()?.prepare();};
    window.addEventListener("pointerdown",unlock,true);
    window.addEventListener("keydown",unlock,true);
    return()=>{window.removeEventListener("pointerdown",unlock,true);window.removeEventListener("keydown",unlock,true);};
  },[registration]);
  const generationRef = useRef(0);
  const controlAbortRef = useRef<AbortController | null>(null);
  const controlLockRef = useRef(false);
  const transferUncertainRef = useRef(false);
  const credentialAbortRef = useRef<AbortController | null>(null);
  const registrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uaOrganizationRef = useRef<string | null>(null);
  const presenceEndpoint=(registration==="registered"||registration==="connecting")&&lockedEndpointRef.current?lockedEndpointRef.current:managedExtension&&!manualMode?managedExtension.endpoint_name:isPlatformOperatorOrganization?SIP_USER:undefined;
  const presenceScopeRef=useRef(intentKey);presenceScopeRef.current=intentKey;
  const [takingOver,setTakingOver]=useState(false);
  const transferPendingRef=useRef(false);
  const {remote:otherTab,requestTransfer}=usePbxTabPresence(intentKey,presenceEndpoint,
    {status:registration,busy:callState!=="idle"||outputPending||Boolean(pendingDialRequest)},
    ()=>Boolean(releaseTabLockRef.current&&lockedEndpointRef.current===presenceEndpoint&&uaOrganizationRef.current===activeOrganizationId),
    ()=>{
      if(registration!=="registered"||!uaRef.current?.isRegistered?.()||sessionRef.current||outputPendingRef.current||credentialAbortRef.current||pendingDialRequest||callState!=="idle"||!managedExtension||managedExtension.endpoint_name!==lockedEndpointRef.current||manualMode)return false;
      stop();return true;
    });
  const connectedElsewhere=otherTab?.status==="registered";
  const displayRegistration:RegistrationState=connectedElsewhere?"registered":otherTab?.status==="connecting"||takingOver?"connecting":registration;
  const useHere=async()=>{
    if(!otherTab||otherTab.status!=="registered"||otherTab.busy||!managedExtension||manualMode||managedExtension.endpoint_name!==presenceEndpoint||transferPendingRef.current)return;
    const scope=intentKey,extension=managedExtension,generation=generationRef.current;
    transferPendingRef.current=true;setTakingOver(true);
    try{
      const allowed=await requestTransfer();
      if(scope!==presenceScopeRef.current||generation!==generationRef.current)return;
      if(!allowed){setNotice("Não foi possível transferir o ramal. Confira a outra aba.");return;}
      await connectManaged(extension);
    }finally{transferPendingRef.current=false;setTakingOver(false);}
  };
  const [callModeGrant, setCallModeGrant] = useState<BoundCallMode | null>(null);
  const [callModeUnavailable, setCallModeUnavailable] = useState(false);
  const appliedCallMode = boundCallMode(activeOrganizationId, sipUser, callModeGrant);
  const canMakeInternalCalls = canOriginate(appliedCallMode, "internal");
  const canMakeExternalCalls = canOriginate(appliedCallMode, "external");
  const canMakeCalls = dialMode === "external" ? canMakeExternalCalls : canMakeInternalCalls;
  useEffect(() => {
    const controller = new AbortController();
    const organizationId = activeOrganizationId, endpoint = sipUser, generation = generationRef.current;
    setCallModeUnavailable(false);
    if (!organizationId || !endpoint || uaOrganizationRef.current !== organizationId || registration !== "registered") return () => controller.abort();
    const refresh = () => void myCallMode(supabase, organizationId, endpoint, {signal:controller.signal})
      .then(value => {
        if (controller.signal.aborted || generation !== generationRef.current) return;
        setCallModeGrant({organizationId, endpoint, value}); setCallModeUnavailable(false);
      }).catch(() => { if (!controller.signal.aborted && generation === generationRef.current) setCallModeUnavailable(true); });
    refresh(); const timer = setInterval(refresh, 30_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [activeOrganizationId, sipUser, registration]);


  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (!activeOrganizationId) { setCheckingManaged(false); return () => { cancelled = true; }; }
    setCheckingManaged(true);
    setManagedLookupError("");
    void findMyManagedPbxExtension(activeOrganizationId, controller.signal)
      .then(extension => { if (!cancelled) setManagedExtension(extension); })
      .catch(error => { if (!cancelled) {
        setManagedExtension(null);
        setManagedLookupError(error instanceof Error ? error.message : 'Falha na consulta do ramal vinculado.');
      } })
      .finally(() => { if (!cancelled) setCheckingManaged(false); });
    return () => { cancelled = true; controller.abort(); };
  // A consulta do ramal pertence ao telefone persistente, não à rota.
  // Navegar entre módulos não deve reiniciar o indicador do cabeçalho.
  }, [activeOrganizationId,Boolean(pendingDialRequest),directoryRevision]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (!activeOrganizationId || !isPageOpen) { setDirectoryLoading(false); return () => { cancelled = true; }; }
    setDirectoryLoading(true);
    setDirectoryError("");
    void pbxRequest(signal => supabase.from("pbx_extensions")
      .select("number,endpoint_name,display_name,desired_enabled,provisioning_status,is_managed")
      .eq("organization_id",activeOrganizationId)
      .order("number")
      .limit(100)
      .abortSignal(signal), 'Consulta dos ramais internos', { signal: controller.signal })
      .then(({data,error}) => {
        if (cancelled) return;
        if (error) setDirectoryError("Não foi possível carregar os ramais internos.");
        else setDirectory(((data || []) as InternalDirectoryEntry[]).filter(item =>
          item.desired_enabled && (item.provisioning_status === "applied" || item.provisioning_status === "manual") &&
          (isPlatformOperatorOrganization || item.is_managed && item.endpoint_name !== SIP_USER)
        ));
      })
      .catch(error => { if (!cancelled) setDirectoryError(error instanceof Error ? error.message : 'Falha na consulta dos ramais internos.'); })
      .finally(() => { if (!cancelled) setDirectoryLoading(false); });
    return () => { cancelled = true; controller.abort(); };
  }, [activeOrganizationId,isPageOpen,directoryRevision]);

  useEffect(() => {
    let cancelled=false;
    const controller = new AbortController();
    setTestQueueError("");
    if(!activeOrganizationId || !isPageOpen) return () => { cancelled=true; };
    void pbxRequest(signal => supabase.rpc("pbx_available_test_queues",{p_organization_id:activeOrganizationId}).abortSignal(signal),
      'Consulta das filas', { signal: controller.signal })
      .then(({data,error})=>{
        if(cancelled) return;
        if(error) { setTestQueueError('Não foi possível consultar as filas da empresa.'); return; }
        setTestQueues(((data||[]) as {test_extension:number;name:string}[]).map(item=>({
          number:item.test_extension,name:item.name,
        })));
      }).catch(error => { if (!cancelled) setTestQueueError(error instanceof Error ? error.message : 'Falha na consulta das filas.'); });
    return () => { cancelled=true; controller.abort(); };
  },[activeOrganizationId,isPageOpen,directoryRevision]);

  useEffect(() => {
    const controller=new AbortController();let cancelled=false;
setTestFlowError('');
    // Destinos URA são consultados apenas no modo interno, fora da chamada.
    // Falhas nessa consulta opcional não devem aparecer como erro de telefonia.
    if(!activeOrganizationId || !isPageOpen || callState !== "idle" || (canUseExternal && dialMode !== "internal"))
      return()=>{cancelled=true;controller.abort();};
    void pbxRequest(signal=>supabase.rpc("pbx_available_test_flows",{p_organization_id:activeOrganizationId}).abortSignal(signal),
      'Consulta dos fluxos de atendimento',{signal:controller.signal})
      .then(({data,error})=>{
        if(cancelled)return;
        if(error){setTestFlowError('Não foi possível consultar os fluxos de atendimento.');return;}
        setTestFlows(((data||[]) as {test_extension:number;name:string}[]).map(item=>({number:item.test_extension,name:item.name})));
      }).catch(()=>{if(!cancelled)setTestFlowError('Não foi possível consultar os fluxos de atendimento.');});
    return()=>{cancelled=true;controller.abort();};
  },[activeOrganizationId,isPageOpen,directoryRevision,callState,dialMode,canUseExternal]);

  const ownNumber = connectionNumber ?? (
    managedExtension && !manualMode ? managedExtension.number :
    sipUser === SIP_USER ? 301 : directory.find(item => item.endpoint_name === sipUser)?.number
  );
  const dialableExtensions = directory.filter(item => item.number !== ownNumber && item.endpoint_name !== sipUser);
  const transferExtensions = dialableExtensions.filter(item => String(item.number) !== remoteParty && item.endpoint_name !== remoteParty);
  const dialableNumbers = new Set([
    ...dialableExtensions.map(item=>item.number),
    ...testQueues.map(item=>item.number),
    ...testFlows.map(item=>item.number),
  ]);

  const internalDestinationReady = dialTarget === "900" || dialableNumbers.has(Number(dialTarget));
  const registeredAndIdle = registration === "registered" && (callState === "idle" || queueDeferred) && !outputPending;
  const selectSection = (section: UnionPbxSection) => {
    if (section === "historico") onHistory?.();
    else if (section === "gravacoes") onRecordings?.();
    else if (section === "ramais") onManage?.();
    else if (section === "filas") onManageQueues?.();
    else if (section === "fluxos") onManageFlows?.();
    else if (section === "troncos") onManageTrunks?.();
    else if (section === "entrada") onManageInbound?.();
    else if (section === "audios") onManageAudios?.();
  };

  const clearAudio = () => {
    phoneSoundsRef.current?.stopIncoming();
    phoneSoundsRef.current?.stopKey();
    setIncomingSoundBlocked(false);
    ringbackRef.current?.dispose();
    ringbackRef.current = null;
    setRingbackBlocked(false);
    const element = remoteAudioRef.current;
    if (element) {
      element.pause();
      element.srcObject = null;
    }
    setAudioBlocked(false);
  };

  const stop = () => {
    writePbxIntent(intentKey, false);
    locallyRejectedRef.current = null;
    clearQueueReoffer();queueOfferRef.current=null;
    clearSessionWatch();finishSessionRef.current=null;answerPendingRef.current=null;setAnswerPending(false);
    generationRef.current += 1;
    credentialAbortRef.current?.abort();
    credentialAbortRef.current = null;
    if (registrationTimerRef.current) clearTimeout(registrationTimerRef.current);
    registrationTimerRef.current = null;
    controlAbortRef.current?.abort();
    controlAbortRef.current = null;
    controlLockRef.current = false;
    transferUncertainRef.current = false;
    setTransferUncertain(false);
    setHoldUncertain(false);
    setControlBusy(null);
    setHeld(false);
    try { sessionRef.current?.terminate(); } catch { /* chamada ja encerrada */ }
    sessionRef.current = null;
    try { uaRef.current?.stop(); } catch { /* websocket ja desconectado */ }
    uaRef.current = null;
    releaseTabLock();
    clearAudio();
    phoneSoundsRef.current?.dispose();phoneSoundsRef.current=null;
    setMuted(false);
    setRemoteParty("");
    setCallState("idle");
    setRegistration("offline");
    setConnectionNumber(null);
    setPassword("");
    armedDialRef.current = null;
    setPendingDialRequest(null);
    setSipUser(isPlatformOperatorOrganization ? SIP_USER : "");
    setNotice("Ramal desconectado.");
  };

  useEffect(() => () => {
    phoneSoundsRef.current?.dispose();phoneSoundsRef.current=null;
    ringbackRef.current?.dispose();
    if(queueReofferTimer.current!==null)clearTimeout(queueReofferTimer.current);queueReofferTimer.current=null;queueOfferRef.current=null;
    clearSessionWatch();finishSessionRef.current=null;answerPendingRef.current=null;
    generationRef.current += 1;
    credentialAbortRef.current?.abort();
    if (registrationTimerRef.current) clearTimeout(registrationTimerRef.current);
    controlAbortRef.current?.abort();
    try { sessionRef.current?.terminate(); } catch { /* liberacao */ }
    try { uaRef.current?.stop(); } catch { /* liberacao */ }
    uaRef.current = null;
    releaseTabLock();
    const audio = remoteAudioRef.current;
    if (audio) { audio.pause(); audio.srcObject = null; }
  }, []);

  const attachMedia = (session: SipSession, generation: number) => {
    bindRemoteAudio(session, {
      isCurrent: () => generationRef.current === generation && sessionRef.current === session,
      getAudio: () => remoteAudioRef.current,
      onBlocked: setAudioBlocked,
      onStream: stream => ringbackRef.current?.observe(stream),
    });
  };

  const startSip = async (username: string, secret: string, generation: number) => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setRegistration("error");
      setNotice("Este navegador precisa de HTTPS e permissao de microfone para usar WebRTC.");
      releaseTabLock();
      return;
    }

    setSipUser(username);
    setRegistration("connecting");
    setNotice("Conectando ao PABX Union...");
    try {
      if (!await acquireTabLock(username, generation)) {
        if (generation !== generationRef.current) return;
        setRegistration("error");
        setNotice("Este ramal já está em uso em outra aba. Desconecte-o nela antes de conectar aqui.");
        return;
      }
      if (generation !== generationRef.current) return;
      // Carregado somente ao abrir o telefone: nao pesa no restante do CRM.
      const module = await pbxRequest(() => import("jssip"), 'Carregamento do telefone');
      if (generation !== generationRef.current) return;
      const JsSIP = (module as any).default || module;
      const ua = new JsSIP.UA({
        sockets: [new JsSIP.WebSocketInterface(SIP_WSS)],
        uri: `sip:${username}@${SIP_HOST}`,
        authorization_user: username,
        password: secret,
        display_name: "Union World",
        register: true,
        // The Asterisk queue owns the deadline (up to 300 seconds).
        // Do not reject a still-ringing offer at JsSIP's default 60s.
        no_answer_timeout: 310,
        session_timers: false,
      });
      uaOrganizationRef.current = activeOrganizationId;
      uaRef.current = ua;
      setPassword(""); // O segredo fica apenas na instancia SIP enquanto conectada.

      const isCurrent = () => generationRef.current === generation && uaRef.current === ua;
      let transportConnected = false;
      ua.on('connected', () => {
        if (!isCurrent()) return;
        transportConnected = true;
        if (!sessionRef.current) setNotice('Conexão segura aberta. Aguardando o registro SIP...');
      });
      ua.on("registered", () => {
        if (!isCurrent()) return;
        if (registrationTimerRef.current) clearTimeout(registrationTimerRef.current);
        registrationTimerRef.current = null;
        setRegistration("registered");
        if (username !== SIP_USER && navigator.locks) writePbxIntent(intentKey, true);
        setNotice("");
      });
      ua.on("registrationFailed", () => {
        if (!isCurrent()) return;
        if (registrationTimerRef.current) clearTimeout(registrationTimerRef.current);
        registrationTimerRef.current = null;
        setRegistration("error");
        setNotice("O Asterisk recusou o registro. Confira a autorização do ramal e tente novamente.");
      });
      ua.on("disconnected", () => {
        if (!isCurrent()) return;
        // Registration/transport is not the call lifecycle. Let JsSIP deliver
        // a terminal session event (or the session watchdog observe isEnded()).
        // Never manufacture a hangup or stop ringback from a transport event.
        if (!sessionRef.current) {
          setRemoteParty("");
          ringbackRef.current?.dispose();
        }
        setRegistration("connecting");
        setNotice("Reconectando ao PABX automaticamente...");
      });
      ua.on("newRTCSession", ({ session, request }: { session: SipSession; request?: {getHeader?:(name:string)=>unknown} }) => {
        if (!isCurrent()) {
          try { session.terminate(); } catch { /* sessao encerrada */ }
          return;
        }
        if(sessionRef.current?.isEnded())finishSessionRef.current?.(false);
        if (sessionRef.current && sessionRef.current !== session) {
          try { session.terminate(); } catch { /* ocupada */ }
          return;
        }
        const reportedPhone = session.remote_identity?.uri?.user || "Chamada";
        const phone = session.direction === "incoming" && isOwnPbxLine(reportedPhone,ownLineRef.current)
          ? "Número não identificado" : reportedPhone;
        if(sessionRef.current===session||session.isEnded())return;
        clearSessionWatch();
        clearQueueReoffer();
        sessionRef.current = session;
        queueOfferRef.current=session.direction==="incoming"&&request?.getHeader?.("X-Union-Queue-Offer")==="1"?session:null;
        answerPendingRef.current=null;setAnswerPending(false);
        setNotice("");
        // A new call supersedes any queued CRM click; never dial after an unrelated call ends.
        armedDialRef.current=null;
        setPendingDialRequest(null);
        setCallResult("");
        if (session.direction === 'outgoing' && ringbackRef.current) {
          bindOutgoingRingback(session, ringbackRef.current, () => isCurrent() && sessionRef.current === session);
        }
        const sessionStartedAt = Date.now();
        controlAbortRef.current?.abort();
        controlAbortRef.current = new AbortController();
        controlLockRef.current = false;
        transferUncertainRef.current = false;
        setTransferUncertain(false);
        setHoldUncertain(false);
        setControlBusy(null);
        setHeld(false);
        setTransferDestination("");
        setRemoteParty(phone);
        setMuted(false);
        setCallState(session.direction === "incoming" ? "incoming" : "dialing");
        phoneSoundsRef.current?.stopKey();
        if(session.direction==="incoming") { const sounds=phoneSounds();if(sounds)sounds.startIncoming();else setIncomingSoundBlocked(true); }
        let wasConfirmed = false;
        let wasAccepted = false;
        session.on("accepted", () => { if(isCurrent() && sessionRef.current===session){phoneSoundsRef.current?.stopIncoming();wasAccepted=true;setNotice("Conectando chamada...");} });
        session.on("confirmed", () => {
          if (!isCurrent() || sessionRef.current!==session) return;
          wasConfirmed = true;
          phoneSoundsRef.current?.stopIncoming();
          answerPendingRef.current=null;setAnswerPending(false);
          setCallState("active");
          setNotice("Chamada em andamento.");
        });
        const finish = (failed: boolean, event?: {cause?:unknown;message?:{status_code?:number;getHeader?:(name:string)=>unknown}}) => {
          if (!isCurrent() || sessionRef.current !== session) return;
          clearQueueReoffer();queueOfferRef.current=null;
          clearSessionWatch();finishSessionRef.current=null;answerPendingRef.current=null;setAnswerPending(false);
          controlAbortRef.current?.abort();
          controlAbortRef.current = null;
          controlLockRef.current = false;
          transferUncertainRef.current = false;
          setTransferUncertain(false);
          setHoldUncertain(false);
          setControlBusy(null);
          setHeld(false);
          sessionRef.current = null;
          setCallState("idle");
          setMuted(false);
          clearAudio();
          const locallyRejected = locallyRejectedRef.current === session;
          if (locallyRejected) locallyRejectedRef.current = null;
          // A completed SIP session releases the operator immediately. A new INVITE is handled independently.
          setRemoteParty("");
          const result=callEndMessage(failed,wasConfirmed||wasAccepted,locallyRejected,event?.cause,event?.message?.status_code,{incoming:session.direction==="incoming",reasonHeader:event?.message?.getHeader?.("Reason")});
          setNotice(result);
          setCallResult(result);
          setCompletedCall(previous => ({
            sequence:previous.sequence+1,number:phone,
            startedAt:sessionStartedAt,at:Date.now(),
          }));
        };
        finishSessionRef.current=finish;
        session.on("ended", () => finish(false));
        session.on("failed", (event) => finish(true,event));
        // Listen before attaching media. Reconcile the actual SDK state if a
        // terminal event was missed, including browser visibility changes.
        const reconcile=()=>{if(!isCurrent()||sessionRef.current!==session)return;if(session.isEnded())finish(false);};
        sessionWatchRef.current=setInterval(reconcile,500);
        attachMedia(session, generation);
        reconcile();
      });
      registrationTimerRef.current = setTimeout(() => {
        if (!isCurrent() || ua.isRegistered?.()) return;
        registrationTimerRef.current = null;
        if (!sessionRef.current?.isEstablished()) {
          uaRef.current = null;
          try { ua.stop(); } catch { /* conexão já encerrada */ }
          releaseTabLock();
        }
        setRegistration('error');
        setNotice(transportConnected
          ? 'Registro SIP: o PABX não confirmou o ramal em 25 segundos. Verifique o ramal e tente novamente.'
          : 'Conexão segura: o WebSocket do PABX não ficou disponível em 25 segundos. Verifique a rede e tente novamente.');
      }, 25_000);
      ua.start();
    } catch (error) {
      if (generation !== generationRef.current) return;
      if (registrationTimerRef.current) clearTimeout(registrationTimerRef.current);
      registrationTimerRef.current = null;
      if (!uaRef.current) releaseTabLock();
      setRegistration("error");
      setNotice(error instanceof Error ? `Inicialização do telefone: ${error.message}` : 'Não foi possível iniciar o telefone. Desconecte e tente novamente.');
    }
  };


  const connect = () => {
    if (!isPlatformOperatorOrganization) return;
    if (uaRef.current || registration === "connecting") return;
    if (!password.trim()) { setNotice("Informe a senha SIP exclusiva do ramal union-301."); return; }
    phoneSounds()?.prepare();
    const generation = ++generationRef.current;
    setConnectionNumber(301);
    void startSip(SIP_USER,password,generation);
  };

  const connectManaged = async (extension = managedExtension, automatic = false) => {
    if (uaRef.current || credentialAbortRef.current || registration === "connecting" || !activeOrganizationId ||
        !extension || extension.provisioning_status !== "applied") return;
    if(!automatic)phoneSounds()?.prepare();
    const generation=++generationRef.current;
    setConnectionNumber(extension.number);
    credentialAbortRef.current?.abort();
    const controller = new AbortController();
    credentialAbortRef.current = controller;
    setRegistration("connecting");
    setNotice("Solicitando acesso criptografado ao seu ramal...");
    try {
      if (!await acquireTabLock(extension.endpoint_name, generation, automatic)) {
        if (generation !== generationRef.current) return;
        if (automatic) { setRegistration("offline"); writePbxIntent(intentKey, false); }
        else { setRegistration("error"); setNotice("Este ramal já está em uso em outra aba."); }
        return;
      }
      if (generation !== generationRef.current) return;
      const sip=await acquireManagedPbxCredentials(
        activeOrganizationId,
        () => generationRef.current !== generation,
        message => { if (generationRef.current === generation) setNotice(message); },
        controller.signal,
      );
      if(generationRef.current !== generation) return;
      if (sip.username !== extension.endpoint_name) {
        throw new Error("A credencial recebida não corresponde ao ramal vinculado. Tente novamente.");
      }
      await startSip(sip.username,sip.password,generation);
    } catch (error) {
      if(generationRef.current !== generation) return;
      if (!uaRef.current) releaseTabLock();
      setRegistration("error");
      setNotice(error instanceof Error?error.message:"Não foi possível conectar o ramal.");
    } finally {
      if (credentialAbortRef.current === controller) credentialAbortRef.current = null;
    }
  };


  // A remote action is explicit, expiring and scoped to this employee.
  // It registers SIP only; microphone and answering remain operator actions.
  const remoteCommands=usePbxRemoteCommands(intentKey&&user?.id&&managedExtension&&!manualMode?activeOrganizationId:null,user?.id);
  const remoteOperation=useRef<{command:RemotePbxCommand;token:string;scope:string;timer?:ReturnType<typeof setTimeout>}|null>(null);
  const remoteLatest=useRef({intentKey,managedExtension,registration,callState,manualMode,otherTab,outputPending});
  remoteLatest.current={intentKey,managedExtension,registration,callState,manualMode,otherTab,outputPending};
  const finishRemote=(result:RemotePbxResult)=>{
    const running=remoteOperation.current;
    if(!running)return;
    remoteOperation.current=null;
    if(running.timer)clearTimeout(running.timer);
    void finishRemotePbxCommand(running.command,running.token,result).catch(()=>{});
  };
  useEffect(()=>{
    const running=remoteOperation.current;
    if(running&&running.scope!==intentKey){
      if(running.timer)clearTimeout(running.timer);
      remoteOperation.current=null;
    }
    return()=>{const item=remoteOperation.current;if(item?.timer)clearTimeout(item.timer);remoteOperation.current=null;};
  },[intentKey]);
  useEffect(()=>{
    const running=remoteOperation.current;
    if(!running||running.scope!==intentKey||running.command.action!=="connect"||!running.timer)return;
    if(registration==="registered"&&uaRef.current?.isRegistered?.())finishRemote("connected");
    else if(registration==="error")finishRemote("failed");
  },[registration,intentKey]);
  useEffect(()=>{
    if(!intentKey||!managedExtension||manualMode||managedExtension.provisioning_status!=="applied"||remoteOperation.current)return;
    if(otherTab||registration==="connecting"||credentialAbortRef.current)return;
    const ownsRegistration=registration==="registered"&&uaRef.current?.isRegistered?.()&&lockedEndpointRef.current===managedExtension.endpoint_name;
    const command=remoteCommands.rows.find(item=>item.status==="pending"&&Date.parse(item.expires_at)>Date.now()&&
      (item.action==="connect"||ownsRegistration));
    if(!command)return;
    const token=crypto.randomUUID(), scope=intentKey, extension=managedExtension;
    const running:{command:RemotePbxCommand;token:string;scope:string;timer?:ReturnType<typeof setTimeout>}={command,token,scope};
    remoteOperation.current=running;
    void (async()=>{
      try{
        const accepted=await claimRemotePbxCommand(command,extension.endpoint_name,token,Boolean(ownsRegistration));
        if(remoteOperation.current!==running)return;
        if(!accepted){remoteOperation.current=null;return;}
        const current=remoteLatest.current;
        if(current.intentKey!==scope||current.managedExtension?.endpoint_name!==extension.endpoint_name||current.manualMode){finishRemote("failed");return;}
        if(sessionRef.current||current.callState!=="idle"||current.outputPending||answerPendingRef.current||armedDialRef.current){finishRemote("busy");return;}
        if(command.action==="disconnect"){
          // Never terminate a call or another device's SIP registration.
          if(!uaRef.current?.isRegistered?.()||lockedEndpointRef.current!==extension.endpoint_name){finishRemote("failed");return;}
          stop();finishRemote("disconnected");return;
        }
        if(uaRef.current?.isRegistered?.()&&lockedEndpointRef.current===extension.endpoint_name){finishRemote("connected");return;}
        if(!navigator.locks){finishRemote("unsupported");return;}
        if(current.otherTab||credentialAbortRef.current||current.registration==="connecting"){finishRemote("failed");return;}
        if(uaRef.current){stop();}
        running.timer=setTimeout(()=>{
          if(remoteOperation.current===running)finishRemote("failed");
        },145000);
        setMiniClosed(false);
        await connectManaged(extension,true);
      }catch{if(remoteOperation.current===running)finishRemote("failed");}
    })();
  },[remoteCommands.rows,intentKey,managedExtension,manualMode,otherTab,registration,callState,outputPending]);

  // Restore only this tab's managed login intent; never auto-dial a destination.
  useEffect(() => {
    if (!intentKey || !activeOrganizationId || !navigator.locks || !readPbxIntent(intentKey)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void findMyManagedPbxExtension(activeOrganizationId, controller.signal).then(extension => {
        if (controller.signal.aborted || uaRef.current || credentialAbortRef.current) return;
        if (!extension || extension.provisioning_status !== "applied") {
          writePbxIntent(intentKey, false);
          return;
        }
        setManagedExtension(extension);
        void connectManaged(extension, true);
      }).catch(() => {
        if (!controller.signal.aborted && !uaRef.current && !credentialAbortRef.current) {
          setRegistration("error"); setNotice("Não foi possível recuperar o ramal. Abra o PABX para tentar novamente.");
        }
      });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [intentKey, activeOrganizationId]);

  useEffect(() => {
    if (callState === "idle") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [callState]);

  const connectDirectly = () => {
    if(otherTab){if(connectedElsewhere)void useHere();return;}
    if (registration === "connecting" || registration === "registered") { stop(); return; }
    if (uaRef.current) {
      generationRef.current += 1;
      const old = uaRef.current; uaRef.current = null;
      try { old.stop(); } catch { /* falhou antes do registro */ }
      releaseTabLock();
    }
    if (managedExtension && !manualMode && managedExtension.provisioning_status === "applied") {
      void connectManaged(); return;
    }
    if (checkingManaged) {
      setNotice("Consultando seu ramal vinculado..."); return;
    }
    if (isPlatformOperatorOrganization) {
      if (password.trim()) connect();
      else { setManualMode(true); setNotice("Informe sua senha SIP abaixo para conectar o ramal manual."); }
    } else {
      setNotice(managedLookupError || "Nenhum ramal ativo vinculado ao seu usuário.");
    }
  };

  const connectFromHeader=()=>{
    // The global shortcut is only another control of the persistent SIP instance.
    // Opening the phone during a call must not stop the current session.
    if(otherTab){onOpen();return;}
    if(sessionRef.current||callState!=="idle"){onOpen();return;}
    if(checkingManaged&&registration!=="registered"&&registration!=="connecting")return;
    if(registration==="offline"||registration==="error"){
      setMiniClosed(false);
      if(!managedExtension||manualMode||managedExtension.provisioning_status!=="applied"){onOpen();}
    }
    connectDirectly();
  };

  const prepareRingback = () => {
    ringbackRef.current?.dispose();
    setRingbackBlocked(false);
    try {
      ringbackRef.current = createCallRingback({ getOutput: () => remoteAudioRef.current, onBlocked: setRingbackBlocked });
      ringbackRef.current.prepare();
    } catch { ringbackRef.current = null; setRingbackBlocked(true); }
  };

  // Deferring silences an unanswered queue offer, not an established call.
  // Keep the offer until an explicitly requested, authorized outbound call.
  const deferredOffer = () => {
    const offered=sessionRef.current;
    return offered&&offered===queueOfferRef.current&&offered.direction==="incoming"&&
      queueReofferTimer.current!==null&&!answerPendingRef.current&&offered.isInProgress()&&!offered.isEnded()
      ?offered:null;
  };
  const outboundAvailable = () => (!sessionRef.current&&callState==="idle")||Boolean(deferredOffer());
  const releaseDeferredOffer = () => {
    if(!sessionRef.current)return callState==="idle";
    const offered=deferredOffer();
    if(!offered)return false;
    // 486 applies only to this member's unanswered INVITE. Queue() owns
    // the caller and may offer it to another available member.
    try { offered.terminate({status_code:486,reason_phrase:"Busy Here"}); }
    catch { setNotice("Não foi possível liberar a chamada adiada. Tente novamente.");return false; }
    if(sessionRef.current===offered&&offered.isEnded())finishSessionRef.current?.(false);
    if(sessionRef.current){setNotice("Aguarde a liberação da chamada adiada e tente novamente.");return false;}
    return true;
  };

  const callEcho = () => {
    if (!canMakeInternalCalls) { setNotice("Só recebe: este tipo de ligação está bloqueado para o ramal."); return; }
    if (outputPendingRef.current) { setNotice('Aguarde a confirmação da saída de áudio antes de ligar.'); return; }
    if (registration !== "registered" || !uaRef.current?.isRegistered?.() || !releaseDeferredOffer()) return;
    setNotice("Chamando extensao de teste 900...");
    try {
      prepareRingback();
      uaRef.current.call(`sip:900@${SIP_HOST}`, {
        mediaConstraints: microphoneConstraints(microphoneId),
        pcConfig: { iceServers: [] },
      });
    } catch {
      ringbackRef.current?.dispose();
      setNotice("Falha ao iniciar o teste. Confira a permissao de microfone.");
    }
  };

  const callInternal = () => {
    if (dialTarget === "900") { callEcho(); return; }
    if (!canMakeInternalCalls) { setNotice("Só recebe: este tipo de ligação está bloqueado para o ramal."); return; }
    if (outputPendingRef.current) { setNotice('Aguarde a confirmação da saída de áudio antes de ligar.'); return; }
    const destination = Number(dialTarget);
    if (!dialTarget || !Number.isInteger(destination) ||
        !dialableNumbers.has(destination) ||
        registration !== "registered" || !uaRef.current?.isRegistered?.() || !releaseDeferredOffer()) return;
    setNotice("Chamando destino interno " + destination + "...");
    try {
      prepareRingback();
      uaRef.current.call(`sip:${destination}@${SIP_HOST}`, {
        mediaConstraints: microphoneConstraints(microphoneId),
        pcConfig: { iceServers: [] },
      });
    } catch {
      ringbackRef.current?.dispose();
      setNotice("Não foi possível ligar para o ramal. Verifique o microfone e o PABX.");
    }
  };

  const originateExternal = (destination: string, label: string) => {
    if (!canMakeExternalCalls) { setNotice("Só recebe: este tipo de ligação está bloqueado para o ramal."); return; }
    if (!canUseExternal || !uaRef.current?.isRegistered?.() || outputPendingRef.current || uaOrganizationRef.current!==activeOrganizationId || !releaseDeferredOffer()) return;
    setCallResult("");
    setNotice("Chamando " + label + " pela operadora configurada...");
    try {
      prepareRingback();
      uaRef.current.call(`sip:${destination}@${SIP_HOST}`, {
        mediaConstraints: microphoneConstraints(microphoneId),
        pcConfig: { iceServers: [] },
      });
    } catch {
      ringbackRef.current?.dispose();
      setNotice("Não foi possível iniciar a ligação. Confira o ramal e o microfone.");
    }
  };

  const returnMissedCall = (number:string) => {
    const destination=normalizeNationalDestination(number);
    if(!destination||isOwnPbxLine(number,ownLineNumbers)||registration!=="registered"||!outboundAvailable()||
        !canUseExternal||!canMakeExternalCalls||!uaRef.current?.isRegistered?.()||
        outputPendingRef.current||uaOrganizationRef.current!==activeOrganizationId)return;
    setMiniClosed(false);
    setDialMode("external");
    setExternalTarget(number);
    originateExternal(destination,number);
  };

  const callExternal = () => {
    const destination = normalizeNationalDestination(externalTarget);
    if (!canUseExternal || !destination || outputPendingRef.current ||
        registration !== "registered" || !uaRef.current?.isRegistered?.() || !outboundAvailable()) return;
    originateExternal(destination, externalTarget);
  };

  // Click-to-call reutiliza a unica sessao SIP, inclusive fora da rota PABX.
  // Every enabled CRM tenant uses its own persistent phone. A denied grant must
  // never send a CRM click silently to the operating system's dialer.
  useEffect(() => {
    if (!activeOrganizationId) return;

    let integrationDisposed=false;
    const requestCall = (rawPhone: string, requestedOrganizationId?: string | null, orderId?:string) => {
      if (requestedOrganizationId && requestedOrganizationId !== activeOrganizationId) {
        setNotice("Este contato pertence a outra empresa. Confira a empresa ativa antes de ligar.");
        setMiniClosed(false);
        return true;
      }
      if (!outboundAvailable() || outputPendingRef.current) {
        setNotice("Já existe uma chamada em andamento ou o áudio está sendo preparado.");
        setMiniClosed(false);
        return true;
      }
      armedDialRef.current=null;
      const destination = normalizeNationalDestination(rawPhone);
      setExternalTarget(rawPhone);
      setDialMode("external");

      if (!destination) {
        setNotice("Telefone inválido. Informe um número nacional com DDD.");
        setPendingDialRequest({ phone: rawPhone, ...(orderId?{orderId,organizationId:activeOrganizationId}:{}) });
        return true;
      }
      if (registration !== "registered" || !uaRef.current?.isRegistered?.()) {
        setNotice("Conecte seu ramal para ligar.");
        const request={phone:rawPhone,...(orderId?{orderId,organizationId:activeOrganizationId}:{})};
        if(registration==="connecting")armedDialRef.current=request;
        setPendingDialRequest(request);
        return true;
      }
      if (!canUseExternal || !canMakeExternalCalls) {
        setNotice(!canMakeExternalCalls?"Só recebe: este tipo de ligação está bloqueado para o ramal.":"Aguardando autorização de saída do ramal.");
        const request={phone:rawPhone,...(orderId?{orderId,organizationId:activeOrganizationId}:{})};
        if(canMakeExternalCalls&&externalGrant?.allowed!==false)armedDialRef.current=request;
        setPendingDialRequest(request);
        return true;
      }
      setPendingDialRequest(null);
      setMiniClosed(false);
      originateExternal(destination, rawPhone);
      return true;
    };

    const handleIntegrationCall = (event: Event) => {
      const detail = (event as CustomEvent<{phone?: string; organizationId?: string | null; serviceOrderId?:string|null}>).detail;
      if(!detail?.phone)return;
      if(!detail.serviceOrderId){if(requestCall(detail.phone,detail.organizationId))event.preventDefault();return;}
      event.preventDefault();
      const orderId=detail.serviceOrderId, org=detail.organizationId||activeOrganizationId, phone=detail.phone;
      if(org!==activeOrganizationId){setNotice("Este contato pertence a outra empresa.");setMiniClosed(false);return;}
      void checkOrderCallQuoteGate(org,orderId).then(state=>{
        if(integrationDisposed)return;
        if(state!=="allowed"){setNotice(orderCallQuoteFeedback(state));setMiniClosed(false);return;}
        requestCall(phone,org,orderId);
      }).catch(()=>{if(!integrationDisposed){setNotice("Não foi possível verificar o orçamento. Tente novamente.");setMiniClosed(false);}});
    };
    const handlePhoneAnchorClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button!==0 || !(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>('a[href^="tel:"]');
      // A OS ja usa o evento de integracao. Nao originar duas chamadas pelo mesmo clique.
      if (!anchor || anchor.hasAttribute("data-phone-number")) return;
      const rawPhone = anchor.getAttribute("href")?.slice(4) || "";
      if (requestCall(rawPhone, anchor.getAttribute("data-organization-id"))) event.preventDefault();
    };

    window.addEventListener(PHONE_CALL_EVENT, handleIntegrationCall);
    document.addEventListener("click", handlePhoneAnchorClick, true);
    return () => {
      integrationDisposed=true;
      window.removeEventListener(PHONE_CALL_EVENT, handleIntegrationCall);
      document.removeEventListener("click", handlePhoneAnchorClick, true);
    };
  }, [activeOrganizationId, canUseExternal, canMakeExternalCalls, registration, callState, queueDeferred, microphoneId,externalGrant?.allowed]);

  // A click on Connect explicitly authorizes this one destination, not a
  // background queue. Consume the request before originating (including StrictMode).
  const cancelPendingDial=()=>{armedDialRef.current=null;setPendingDialRequest(null);setPassword("");};
  const connectForPendingDial=()=>{
    if(!pendingDialRequest||!normalizeNationalDestination(pendingDialRequest.phone)||registration==="connecting"||registration==="registered")return;
    armedDialRef.current=pendingDialRequest;
    connectDirectly();
  };
  useEffect(()=>{
    if(!pendingDialRequest||armedDialRef.current!==pendingDialRequest)return;
    if(registration==="error"||callState!=="idle"||sessionRef.current){
      armedDialRef.current=null;
      return;
    }
    if(registration !== "registered" || callState !== "idle")return;
    const raw=pendingDialRequest.phone;
    const destination=normalizeNationalDestination(raw);
    if(!canMakeExternalCalls||externalGrant?.allowed===false){
      armedDialRef.current=null;
      return;
    }
    if (!canMakeExternalCalls || !canUseExternal || !destination || !uaRef.current?.isRegistered?.() || sessionRef.current || outputPendingRef.current || uaOrganizationRef.current!==activeOrganizationId || (!isPlatformOperatorOrganization&&!appliedCallMode)) return;
    const finishDial=()=>{
      if(armedDialRef.current!==pendingDialRequest||sessionRef.current||outputPendingRef.current||!uaRef.current?.isRegistered?.()||uaOrganizationRef.current!==activeOrganizationId)return;
      armedDialRef.current=null;
      setPendingDialRequest(null);
      setMiniClosed(false);
      originateExternal(destination, raw);
    };
    if(!pendingDialRequest.orderId){finishDial();return;}
    let disposed=false;
    const refuse=(message:string)=>{if(disposed||armedDialRef.current!==pendingDialRequest)return;armedDialRef.current=null;setPendingDialRequest(null);setNotice(message);setMiniClosed(false);};
    if(pendingDialRequest.organizationId!==activeOrganizationId){refuse("Este contato pertence a outra empresa.");return;}
    void checkOrderCallQuoteGate(activeOrganizationId!,pendingDialRequest.orderId).then(state=>{
      if(disposed||armedDialRef.current!==pendingDialRequest)return;
      if(state!=="allowed"){refuse(orderCallQuoteFeedback(state));return;}
      finishDial();
    }).catch(()=>refuse("Não foi possível verificar o orçamento. Tente novamente."));
    return()=>{disposed=true;};
  },[pendingDialRequest,registration,callState,canMakeExternalCalls,canUseExternal,externalGrant?.allowed,appliedCallMode,outputPending,activeOrganizationId,sipUser,microphoneId,isPlatformOperatorOrganization]);
  useEffect(()=>{
    if(!pendingDialRequest||registration!=="registered"||armedDialRef.current!==pendingDialRequest)return;
    const timer=setTimeout(()=>{
      if(armedDialRef.current===pendingDialRequest){
        armedDialRef.current=null;
        setNotice("Não foi possível confirmar a autorização de saída. Feche e tente novamente.");
      }
    },15000);
    return()=>clearTimeout(timer);
  },[pendingDialRequest,registration]);

  const answer = () => {
    if (outputPendingRef.current) { setNotice('Aguarde a confirmação da saída de áudio antes de atender.'); return; }
    const session=sessionRef.current;
    if (callState !== "incoming" || !session || answerPendingRef.current===session) return;
    if (!uaRef.current?.isConnected?.()) { setNotice("Reconectando ao PABX. Aguarde para atender."); return; }
    if(session.isEnded()||!session.isInProgress()){
      if(session.isEnded())finishSessionRef.current?.(false);
      return;
    }
    phoneSoundsRef.current?.stopIncoming();
    answerPendingRef.current=session;setAnswerPending(true);
    setCallResult("");setNotice("Atendendo chamada...");
    try {
      session.answer({ mediaConstraints: microphoneConstraints(microphoneId) });
      if(sessionRef.current===session&&session.isEnded())finishSessionRef.current?.(false);
    } catch {
      if(sessionRef.current!==session)return;
      answerPendingRef.current=null;setAnswerPending(false);
      if(session.isEnded())finishSessionRef.current?.(false);
      else { if(session.isInProgress())phoneSounds()?.startIncoming();setNotice("Não foi possível atender. Verifique o microfone."); }
    }
  };

  const hangup = () => {
    const offered=sessionRef.current;
    const setting=queueReofferRef.current;
    if(callState==="incoming"&&offered&&offered===queueOfferRef.current&&!answerPendingRef.current&&
      !offered.isEnded()&&offered.isInProgress()&&setting&&setting.organizationId===activeOrganizationId&&setting.endpoint===sipUser&&setting.seconds>0){
      if(queueReofferTimer.current!==null)return;
      phoneSoundsRef.current?.stopIncoming();
      setIncomingSoundBlocked(false);
      setQueueDeferred(true);
      setNotice("Oferta da fila adiada.");
      const generation=generationRef.current;
      queueReofferTimer.current=setTimeout(()=>{
        queueReofferTimer.current=null;
        if(generation!==generationRef.current||sessionRef.current!==offered)return;
        setQueueDeferred(false);
        if(offered.isEnded()){finishSessionRef.current?.(false);return;}
        if(!offered.isInProgress()||answerPendingRef.current===offered)return;
        setMiniClosed(false);setNotice("");
        const sounds=phoneSounds();if(sounds)sounds.startIncoming();else setIncomingSoundBlocked(true);
      },setting.seconds*1000);
      return;
    }
    if (callState === "incoming") locallyRejectedRef.current = sessionRef.current;
    else if(sessionRef.current)locallyRejectedRef.current=sessionRef.current;
    ringbackRef.current?.dispose();
    phoneSoundsRef.current?.stopIncoming();phoneSoundsRef.current?.stopKey();
    const session=sessionRef.current;
    try { session?.terminate(); }
    catch { if(sessionRef.current===session&&!session?.isEnded()){if(callState==="incoming"&&!answerPendingRef.current&&session?.isInProgress())phoneSounds()?.startIncoming();setNotice("Não foi possível encerrar a chamada.");} }
    if(session&&sessionRef.current===session&&session.isEnded())finishSessionRef.current?.(false);
  };

  const toggleMute = () => {
    if (!sessionRef.current || callState !== "active") return;
    try {
      if (muted) sessionRef.current.unmute({ audio: true });
      else sessionRef.current.mute({ audio: true });
      setMuted(!muted);
    } catch {
      setNotice("Nao foi possivel alterar o microfone.");
    }
  };

  const dtmfDisabled = callState !== 'active' || held || holdUncertain || transferUncertain || Boolean(controlBusy)
    || controlLockRef.current || transferUncertainRef.current || !sessionRef.current?.isEstablished();

  const sendDigit = (digit: string) => {
    const session = sessionRef.current;
    if (!session || callState !== 'active' || held || holdUncertain || transferUncertain || controlBusy
      || controlLockRef.current || transferUncertainRef.current) {
      setNotice('O teclado fica disponível durante uma chamada ativa, fora da espera e de negociações.');
      return;
    }
    try {
      if (!session.isEstablished()) {
        setNotice('Não há chamada ativa para enviar a tecla.');
        return;
      }
      sendPbxDigit(session, digit);
      setNotice(`Tecla ${digit} enviada à chamada.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Não foi possível enviar a tecla.');
    }
  };

  const runControl = async (kind: 'hold' | 'transfer') => {
    const session = sessionRef.current;
    const signal = controlAbortRef.current?.signal;
    if (!session || !signal || callState !== 'active' || controlLockRef.current) return;
    if (kind === 'transfer' && transferUncertainRef.current) return;
    const generation = generationRef.current;
    const isCurrent = () => sessionRef.current === session && generationRef.current === generation && !signal.aborted;
    controlLockRef.current = true;
    setControlBusy(kind);
    try {
      if (kind === 'hold') {
        const nextHeld = !held;
        setNotice(nextHeld ? 'Solicitando espera...' : 'Solicitando retomada...');
        await holdCall(session, nextHeld, { signal });
        if (!isCurrent()) return;
        setHeld(nextHeld);
        setHoldUncertain(false);
        setNotice("");
      } else {
        const destination = transferDestination;
        setNotice('Solicitando transferência para o ramal ' + destination + '...');
        await transferCall(session, destination, new Set(transferExtensions.map(item => String(item.number))), {
          signal,
          onProgress: stage => { if (isCurrent()) setNotice(stage === 'ringing'
            ? 'Aguardando atendimento do ramal ' + destination + '...'
            : 'O PABX recebeu a transferência. Aguardando confirmação do destino...'); },
        });
        if (!isCurrent()) return;
        try {
          // Only a successful final NOTIFY permits releasing our original leg.
          session.terminate();
          setNotice('Transferência concluída para o ramal ' + destination + '.');
        } catch {
          setNotice('Transferência confirmada. Use Desligar para encerrar este trecho se ele continuar ativo.');
        }
      }
    } catch (error) {
      if (isCurrent()) {
        if (error instanceof Error && error.name === 'CallControlTimeoutError') {
          if (kind === 'transfer') {
            transferUncertainRef.current = true;
            setTransferUncertain(true);
          } else {
            setHeld(Boolean(session.isOnHold?.().local));
            setHoldUncertain(true);
          }
        }
        setNotice(error instanceof Error ? error.message : 'Não foi possível concluir a operação.');
      }
    } finally {
      if (isCurrent()) { controlLockRef.current = false; setControlBusy(null); }
    }
  };

  const displayingCall = callState !== "idle" && !queueDeferred;
  const showIdleDialer = callState === "idle" || queueDeferred;
  const dialerContent = <div data-pbx-dialer className={isPageOpen?"min-w-0 space-y-2 sm:space-y-3":"space-y-3"}>
    <div data-pbx-dial-controls className={displayingCall ? "mx-auto w-full max-w-[390px] space-y-3" : isPageOpen ? "min-w-0 space-y-2.5 sm:space-y-3" : "space-y-3"}>
    {connectedElsewhere&&<div className="space-y-2"><p role="status" className="text-center text-xs text-muted-foreground">{otherTab?.busy?"Ramal em uso em outra aba":"Ramal conectado em outra aba"}</p>{managedExtension&&!manualMode&&<AdminButton variant="secondary" className="!w-full" disabled={takingOver||otherTab?.busy} onClick={()=>void useHere()}>Usar nesta aba</AdminButton>}</div>}
    {callModeUnavailable && <p role="status" className="text-xs text-muted-foreground">Modo de chamada sem atualização. A central continua verificando as permissões.</p>}
          {displayingCall && <div data-pbx-call-summary role="status" className={`rounded-lg border p-3 ${held && callState === "active"
            ? "border-amber-400/35 bg-amber-500/10" : "border-primary/20 bg-primary/5"}`}>
            <p className={`mb-2 text-center text-sm font-semibold ${held && callState === "active"
              ? "text-amber-700 dark:text-amber-300" : "text-foreground"}`}>
              {callState === "incoming" ? "Chamada recebida" : callState === "dialing" ? "Chamando..." : held ? "Em espera" : "Em ligação"}
            </p>
            <div className="flex min-w-0 items-center justify-center gap-2.5">
              {pbxContactPhoneKey(remoteParty) && <ContactPhotoPreview url={currentCallerCard?.avatarUrl} name={currentCallerCard?.name||formatPbxNumber(remoteParty)} className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-bold text-primary">
                {callerInitials}
                {currentCallerCard?.avatarUrl && <img src={currentCallerCard.avatarUrl} alt="" referrerPolicy="no-referrer"
                  className="absolute inset-0 h-full w-full object-cover"
                  onError={event=>{event.currentTarget.hidden=true;}}/>}
              </ContactPhotoPreview>}
              <div className="min-w-0 text-left">
                {currentCallerCard?.name && <p className="truncate text-sm font-semibold" title={currentCallerCard.name}>
                  {currentCallerCard.name}
                </p>}
                <p className="truncate text-xs text-muted-foreground">{formatPbxNumber(remoteParty)}</p>
              </div>
            </div>
          </div>}
          {showIdleDialer && canUseExternal && <div role="group" aria-label="Tipo de ligação"
            data-pbx-dial-mode="true" className="grid grid-cols-2 gap-1 rounded-xl bg-muted/80 p-1">
            {([["internal","Interna"],["external","Externa"]] as const).map(([value,label])=>
              <button key={value} type="button" aria-pressed={dialMode===value}
                onClick={()=>setDialMode(value)}
                className={`min-h-10 rounded-lg border px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${dialMode===value
                  ? "border-primary bg-card text-primary ring-1 ring-inset ring-primary"
                  : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground"}`}>
                {label}
              </button>)}
          </div>}
          {showIdleDialer && <div data-pbx-dial-target className="space-y-2">
            <AdminFieldLabel label={dialMode === "external" && canUseExternal ? "Número com DDD" : "Ramal, fila ou URA"} />
            <div className="relative">
              <FInput type="tel" inputMode="tel" autoComplete="off" className="pr-10"
                aria-label="Digite nome ou número" placeholder={dialMode === "external" && canUseExternal ? "DDD + telefone" : "Digite um número"}
                value={dialMode === "external" && canUseExternal ? formatPbxNumber(externalTarget) : dialTarget}
                onChange={event => {
                  const external=dialMode==="external"&&canUseExternal;
                  const next=external?event.target.value.replace(/[^\d+()\s-]/g,"").slice(0,32):event.target.value.replace(/\D/g,"").slice(0,6);
                  const digit=insertedDialDigit(external?externalTarget:dialTarget,next);
                  if(digit)phoneSounds()?.digit(digit);
                  if(external)setExternalTarget(next);else setDialTarget(next);
                }} />
              <button type="button" aria-label="Apagar último dígito" title="Apagar último dígito"
                onClick={() => dialMode === "external" && canUseExternal ? setExternalTarget(value => value.slice(0,-1)) : setDialTarget(value => value.slice(0,-1))}
                className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent p-1.5 text-muted-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"><Delete size={18}/></button>
            </div>
            {(dialMode === "internal" || !canUseExternal) && <div>
              <AdminSelect value={dialableNumbers.has(Number(dialTarget)) ? dialTarget : ""}
                onValueChange={setDialTarget} ariaLabel="Selecionar ramal ou fila"
                disabled={directoryLoading}
                options={[{value:"",label:"Selecionar destino interno"},
                  ...dialableExtensions.map(item => ({value:String(item.number),label:`${item.number} · Ramal · ${item.display_name}`})),
                  ...testQueues.map(item => ({value:String(item.number),label:`${item.number} · Fila · ${item.name}`})),
                  ...testFlows.map(item => ({value:String(item.number),label:`${item.number} · URA · ${item.name}`}))]} />
            </div>}
          </div>}
          {callState === "active" && <button type="button"
            aria-label={callKeypadExpanded ? "Recolher teclado de discagem" : "Expandir teclado de discagem"}
            aria-expanded={callKeypadExpanded} onClick={() => setCallKeypadExpanded(value => !value)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-primary">
            Teclado numérico {callKeypadExpanded ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}
          </button>}
          {(showIdleDialer || (callState === "active" && callKeypadExpanded)) && <div data-pbx-keypad className={isPageOpen?"grid grid-cols-3 gap-1.5 sm:gap-2":"grid grid-cols-3 gap-2"} aria-label="Teclado de discagem">
            {([["1",""],["2","ABC"],["3","DEF"],["4","GHI"],["5","JKL"],["6","MNO"],["7","PQRS"],["8","TUV"],["9","WXYZ"],["*",""],["0","+"],["#",""]] as const).map(([digit, letters]) =>
              <button key={digit} type="button" data-pbx-number-key aria-label={`Tecla ${digit}`}
                disabled={showIdleDialer && (digit === "*" || digit === "#") || (!showIdleDialer && callState !== "active") || (callState === "active" && dtmfDisabled)}
                onClick={() => {
                  if (callState === "active") sendDigit(digit);
                  if(callState==="active"&&!dtmfDisabled)phoneSounds()?.digit(digit);
                  else if(showIdleDialer&&/^\d$/.test(digit)){
                    const external=dialMode==="external"&&canUseExternal;
                    if((external?externalTarget.replace(/\D/g,"").length:dialTarget.length)<(external?11:6)){
                      phoneSounds()?.digit(digit);
                      if(external)setExternalTarget(value=>(value.replace(/\D/g,"")+digit).slice(0,11));
                      else setDialTarget(value=>(value+digit).slice(0,6));
                    }
                  }
                }}
                className={`flex ${isPageOpen?"h-12 sm:h-14 xl:h-[60px]":"h-[60px]"} min-w-0 flex-col items-center justify-center rounded-lg border bg-background text-xl font-semibold leading-tight text-foreground transition-colors hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-35`}>
                {digit}<span className="text-[10px] font-normal tracking-wide text-muted-foreground">{letters || "\u00a0"}</span>
              </button>)}
          </div>}
          {showIdleDialer && <>
            <AdminButton variant="primary" className={isPageOpen?"!w-full min-h-11 sm:min-h-12":"!w-full"} disabled={!registeredAndIdle || !canMakeCalls || (dialMode === "external" && canUseExternal ? !normalizeNationalDestination(externalTarget) : !internalDestinationReady)}
              onClick={dialMode === "external" && canUseExternal ? callExternal : callInternal}>
              <Phone size={17}/> Ligar
            </AdminButton>
            
          </>}
          {callState === "incoming" && !queueDeferred && <div className="grid grid-cols-2 gap-2" role="group" aria-label="Responder chamada recebida">
            <AdminButton variant="success" className="!w-full" onClick={answer} disabled={outputPending||answerPending||registration!=="registered"} loading={answerPending} loadingText="Atendendo...">
              <PhoneIncoming size={17}/> Atender
            </AdminButton>
            <AdminButton variant="danger" className="!w-full" onClick={hangup}>
              <PhoneOff size={17}/> {queueOfferRef.current===sessionRef.current&&queueReofferSeconds>0?"Adiar":"Recusar"}
            </AdminButton>
          </div>}
          {callState === "active" && <UnionPbxCallActions idPrefix="pbx-full" held={held} muted={muted}
            holdUncertain={holdUncertain} transferUncertain={transferUncertain} busy={controlBusy}
            destination={transferDestination} extensions={transferExtensions} onDestination={setTransferDestination}
            onMute={toggleMute} onHold={() => void runControl("hold")}
            onHangup={hangup} onTransfer={() => void runControl("transfer")} />}
          {callState === "dialing" && <AdminButton variant="danger" className="!w-full" onClick={hangup}>
            <PhoneOff size={17}/> Cancelar chamada
          </AdminButton>}
          {(audioBlocked || ringbackBlocked || incomingSoundBlocked) && <AdminButton variant="secondary" className="!w-full" onClick={() => {
            phoneSounds()?.prepare();
            ringbackRef.current?.prepare();
            void remoteAudioRef.current?.play().then(() => setAudioBlocked(false)).catch(() => setNotice("Habilite o áudio do site nas configurações do navegador."));
          }}>Habilitar áudio da chamada</AdminButton>}
          {manualMode && isPlatformOperatorOrganization && registration !== "registered" && registration !== "connecting" && (!managedExtension || managedExtension.provisioning_status !== "applied") && <div className="space-y-2 rounded-lg border border-border p-3">
            <label htmlFor="pbx-manual-secret" className="block text-xs font-semibold">Senha SIP do ramal manual 301</label>
            <FInput id="pbx-manual-secret" type="password" autoComplete="off" spellCheck={false}
              value={password} onChange={event => setPassword(event.target.value)}
              placeholder="Senha SIP da VPS"/>
            <AdminButton variant="primary" className="!w-full" type="button" disabled={!password.trim()}
              onClick={connect}><Phone size={15}/> Conectar</AdminButton>
          </div>}
          {queueDeferred&&<p role="status" className="text-center text-xs leading-5 text-muted-foreground">Chamada adiada</p>}
          {callResult&&notice===callResult&&<p role="status" className={`break-words text-xs leading-5 ${/não foi possível|interrompida/i.test(callResult)?"text-destructive":"text-muted-foreground"}`}>{callResult}</p>}
          {(!callResult||notice!==callResult)&&!otherTab&&(registration === "error" || /falha|erro|não foi possível|aguarde|bloquead|sem confirmação|nenhum ramal/i.test(notice)) && <p role="alert" className="break-words text-xs leading-5 text-destructive">{notice}</p>}
          {callState === "idle" && isPageOpen && (directoryError || testQueueError || (dialMode === "internal" && testFlowError)) &&
            <p className="text-xs text-muted-foreground">{directoryError || testQueueError || (dialMode === "internal" ? testFlowError : "")}</p>}
    </div>
    {displayingCall && pbxContactPhoneKey(remoteParty) && <>
      {!isPageOpen && <button type="button" data-pbx-details-link className="hidden w-full items-center justify-center gap-2 rounded-lg border border-border bg-background px-2 py-2 text-xs font-semibold text-primary" onClick={onOpen}>Ver dados e histórico do contato</button>}
      <div data-pbx-contact-details className="min-w-0 text-left">
      <PbxCrmContactPanel organizationId={activeOrganizationId} phone={remoteParty}
        active={true} source={currentCallerCard?.source}/>
      <PbxContactActivity organizationId={activeOrganizationId} number={remoteParty}
        active={true} revision={completedCall.sequence} callBusy={true}/>
    </div></>}
  </div>;

  const headerConnectionLabel=connectedElsewhere?"Abrir PABX conectado em outra aba":callState!=="idle"?"Abrir chamada":registration==="registered"?"Desconectar ramal":registration==="connecting"?"Cancelar conexão":"Conectar ramal";
  return <>
    {headerAnchors.map(anchor=>createPortal(
      <PbxConnectionButton header status={displayRegistration} extension={ownNumber} checking={checkingManaged} aria-label={headerConnectionLabel}
        title={headerConnectionLabel+(ownNumber?" "+ownNumber:"")+(connectedElsewhere?" · Em outra aba":"")+(displayRegistration==="error"&&notice?" · "+notice:"")}
        onClick={connectFromHeader}/>,anchor,anchor.id))}
    {/* Mantido montado mesmo fora da rota: WebSocket, sessao SIP e audio nao sao interrompidos na navegacao. */}
    {/* Audio fica montado durante toda a navegação para não interromper chamadas. */}
    <audio ref={remoteAudioRef} autoPlay playsInline aria-label="Áudio da ligação" className="hidden" />
    <div className={isPageOpen ? "min-w-0" : "hidden"} aria-hidden={!isPageOpen}>
      <UnionPbxOperatorWorkspace
        isActive={isPageOpen}
        ownLineNumbers={ownLineNumbers}
        lineLabel={configuredLineLabel || (isPlatformOperatorOrganization ? "(11) 4290-1575 · Union World" : canUseExternal ? "Telefonia interna e externa" : "Telefonia interna")}
        extensionLabel={ownNumber ? `Ramal ${ownNumber}` : registration === "registered" ? "Ramal conectado" : "Ramal não conectado"}
        connectionStatus={displayRegistration} extensionNumber={ownNumber} checkingConnection={checkingManaged} connectedElsewhere={connectedElsewhere} callState={queueDeferred?"idle":callState} remoteParty={queueDeferred?"":remoteParty} callerCard={queueDeferred?undefined:currentCallerCard} completedCall={completedCall}
        directory={directory} queues={testQueues} directoryLoading={directoryLoading}
        onBack={onBack} onConnectionSettings={connectDirectly}
        onDeviceSettings={() => setDeviceDialogOpen(true)} onDirectoryChange={() => setDirectoryRevision(value => value + 1)}
        onSelectSection={selectSection} canManage={Boolean(onManage || onManageQueues || onManageFlows)}
        canManageInbound={Boolean(isPlatformOperatorOrganization && onManageInbound)}
        canRecordings={Boolean(onRecordings)}
        onReturnCall={rawPhone => {
          if (!outboundAvailable() || outputPendingRef.current) return;
          const digits = rawPhone.replace(/\D/g, "");
          const internal = digits.length <= 4 && dialableNumbers.has(Number(digits));
          if (!(internal ? canMakeInternalCalls : canMakeExternalCalls)) { setNotice("Só recebe: este tipo de ligação está bloqueado para o ramal."); return; }
          if (internal) {
            setDialMode("internal"); setDialTarget(digits);
          } else {
            setDialMode("external"); setExternalTarget(rawPhone);
          }
          if (registration !== "registered" || !uaRef.current?.isRegistered?.()) {
            setNotice("Conecte seu ramal para retornar a chamada.");
            return;
          }
          if (internal) {
            if(!releaseDeferredOffer())return;
            try {
              prepareRingback();
              uaRef.current.call(`sip:${digits}@${SIP_HOST}`, {
                mediaConstraints: microphoneConstraints(microphoneId), pcConfig: {iceServers: []},
              });
            } catch { ringbackRef.current?.dispose(); setNotice("Não foi possível retornar a ligação interna."); }
            return;
          }
          const destination = normalizeNationalDestination(rawPhone);
          if (!canUseExternal || !destination) {
            setNotice("Este número não está autorizado para ligação externa.");
            return;
          }
          originateExternal(destination, rawPhone);
        }}
        dialer={isPageOpen ? dialerContent : null}
      />
    </div>
    <AdminDialog open={isPageOpen && deviceDialogOpen} onClose={() => setDeviceDialogOpen(false)}
      title="Dispositivos e testes de áudio" description="Escolha o microfone, a saída de som e teste a conexão."
      className="w-[min(680px,calc(100vw-1.5rem))] max-w-[680px]" minimizable={false}>
      <div className="space-y-4">
        <UnionPbxAudioDevices locked={callState !== "idle"} microphoneId={microphoneId} onMicrophone={setMicrophoneId}
          onOutputPending={pending => { outputPendingRef.current = pending; setOutputPending(pending); }} getAudio={() => remoteAudioRef.current} />
        {outputPending && <p role="status" className="text-sm text-muted-foreground">Aguardando confirmação da saída de áudio.</p>}

        <AdminButton variant="secondary" disabled={!registeredAndIdle || !canMakeInternalCalls} onClick={callEcho}>
          <Headphones size={16}/> Testar áudio no ramal 900
        </AdminButton>
        {callState === "active" && <UnionPbxAudioDiagnostics connection={sessionRef.current?.connection} />}
        {registration !== "registered" && <p className="text-xs text-muted-foreground">Conecte o ramal para testar o áudio.</p>}
      </div>
    </AdminDialog>
    {!isPageOpen && (displayRegistration !== "offline" || callState !== "idle") && !miniClosed && (
      <UnionPbxFloatingPhone
        registration={displayRegistration} callState={callState} queueDeferred={queueDeferred} callResult={connectedElsewhere?"Conectado em outra aba":callResult}
        extension={ownNumber ?? null}
        caller={displayingCall ? currentCallerCard?.name || formatPbxNumber(remoteParty) : undefined}
        canReturnMissed={registeredAndIdle&&canUseExternal&&canMakeExternalCalls}
        onReturnMissed={returnMissedCall}
        ownLineNumbers={ownLineNumbers}
        onOpenFull={onOpen}
        onClose={()=>setMiniClosed(true)}
      >{dialerContent}</UnionPbxFloatingPhone>
    )}
    <AdminDialog
      open={Boolean(pendingDialRequest)}
      onClose={cancelPendingDial}
      title="Ligar pelo PABX Union"
      description="Conecte seu ramal aqui, sem sair da tela atual."
      className="w-[min(420px,calc(100vw-1.5rem))] max-w-[420px]"
      minimizable={false}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-semibold">Ramal {ownNumber ?? "não vinculado"}</span>
          <span role="status" className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            {displayRegistration==="connecting"?<LoaderCircle size={15} className="animate-spin text-amber-500"/>:
              <span className={`h-2.5 w-2.5 animate-pulse rounded-full ${displayRegistration==="registered"?"bg-emerald-500":"bg-red-500"}`}/>}
            {displayRegistration==="registered"?"Conectado":displayRegistration==="connecting"?"Conectando...":"Desconectado"}
          </span>
        </div>
        {pendingDialRequest && !normalizeNationalDestination(pendingDialRequest.phone) && <p role="alert" className="text-xs text-destructive">Telefone inválido. Confira o número no cadastro.</p>}
        {registration==="registered"&&<p role="status" className="text-xs text-muted-foreground">{!canMakeExternalCalls?"Este ramal está configurado somente para receber chamadas externas.":externalGrant?.allowed===false?"Seu ramal não possui autorização de saída ou a central ainda não confirmou as rotas.":notice||"Verificando autorização de saída..."}</p>}
        {registration==="error"&&!otherTab&&<p role="alert" className="text-xs text-destructive">{notice}</p>}
        {checkingManaged&&registration==="offline"&&<p className="text-xs text-muted-foreground">Consultando seu ramal...</p>}
        {managedLookupError&&<p role="alert" className="text-xs text-destructive">{managedLookupError}</p>}
        {connectedElsewhere&&<p role="status" className="text-xs text-muted-foreground">Ramal conectado em outra aba. Use nesta aba para ligar por aqui.</p>}
        {registration!=="registered"&&managedExtension&&!manualMode&&<AdminButton variant="primary" className="!w-full" disabled={registration==="connecting"||takingOver||otherTab?.busy||otherTab?.status==="connecting"||managedExtension.provisioning_status!=="applied"||!normalizeNationalDestination(pendingDialRequest?.phone||"")} onClick={connectForPendingDial}>
          {registration==="connecting"?<LoaderCircle size={15} className="animate-spin"/>:<Phone size={15}/>} {registration==="connecting"||takingOver?"Conectando...":connectedElsewhere?"Usar nesta aba":"Conectar"}
        </AdminButton>}
        {registration==="offline"&&!isPlatformOperatorOrganization&&!checkingManaged&&!managedExtension&&!managedLookupError&&<p className="text-xs text-muted-foreground">Nenhum ramal ativo vinculado ao seu usuário. Solicite o vínculo ao gestor.</p>}
        {isPlatformOperatorOrganization&&registration!=="registered"&&registration!=="connecting"&&(!managedExtension||manualMode)&&<>
          <FInput label="Senha SIP do ramal 301" type="password" autoComplete="off" spellCheck={false} value={password} onChange={event=>setPassword(event.target.value)} />
          <AdminButton variant="primary" className="!w-full" disabled={!password.trim()||!normalizeNationalDestination(pendingDialRequest?.phone||"")} onClick={()=>{if(pendingDialRequest){armedDialRef.current=pendingDialRequest;connectDirectly();}}}><Phone size={15}/> Conectar</AdminButton>
        </>}
      </div>
    </AdminDialog>
  </>;
}
