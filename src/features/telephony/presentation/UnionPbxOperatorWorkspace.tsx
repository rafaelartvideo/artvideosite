import { ContactCardOrderLinkDialog, type OrderContactOwner } from "@/features/whatsapp-channels/presentation/ContactCardOrderLinkDialog";
import { CrmAdditionalContactDialog } from "@/features/whatsapp-channels/presentation/CrmAdditionalContactDialog";
import { isValidBrazilianMobile } from "@/shared/domain/formatters";
import { LoadingSpinner } from "@/shared/ui/admin/AdminFeedback";
import { preferredPbxContactIdentity } from "../domain/pbx-contact-identity";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { useWhatsAppActivity } from "@/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider";
import { useWhatsAppConversationModal } from "@/features/whatsapp-channels/presentation/WhatsAppConversationModal";
import { ContactPhotoPreview } from "@/shared/ui/admin/ContactPhotoPreview";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeft, ChevronLeft, ArrowUpRight, Clock, CalendarDays, Network, PhoneOff, CircleHelp, ContactRound, Headphones, Link2, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Reply, Search, Settings2, X } from "lucide-react";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminProgressiveViewport } from "@/shared/ui/admin/AdminProgressiveViewport";
import { RecordingsList } from "@/features/customers/presentation/CustomerRecordings";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { AdminSubsectionTabs } from "@/shared/ui/admin/AdminSubsectionTabs";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { pbxRequest } from "../application/pbx-request";
import { callDuration, callOutcome, outcomeLabels, directionLabels, queryCallHistory, historyFilterValues, localHistoryDate, type CallHistoryRow, type HistoryFilters } from "../application/call-history";
import { formatPbxNumber, isOwnPbxLine } from "../domain/pbx-display";
export { formatPbxNumber } from "../domain/pbx-display";
import { pbxContactPhoneKey, usePbxSavedContactCards, type PbxSavedContactCard } from "../application/pbx-saved-contact-cards";
import { PbxCrmContactPanel } from "./PbxCrmContactPanel";
import { PbxContactActivity } from "./PbxContactActivity";
import { PbxConnectionButton, type PbxConnectionStatus } from "./PbxConnectionButton";
import { usePbxCardHeight } from "./usePbxCardHeight";
import { usePbxVisibleContactNumbers } from "./usePbxVisibleContactNumbers";
import { PbxContactDirectory, type PbxDirectoryContact } from "./PbxContactDirectory";
import { UnionPbxAgentPanel, PBX_OPEN_SETUP_EVENT } from "./UnionPbxAgentPanel";
import type { UnionPbxSection } from "./UnionPbxSectionTabs";

type Extension = { number: number; display_name: string; endpoint_name: string };
type Queue = { number: number; name: string };
type WorkspaceMode = "chamadas" | "contatos";
type RecentFilter = "realizadas" | "todas" | "atendidas" | "perdidas" | "fora" | "feriado" | "ura" | "sem_cadastro" | "nao_retornadas";
const EMPTY_CALL_ROWS: CallHistoryRow[] = [];
type Props = {
  isActive: boolean;
  dialer: ReactNode;
  connectionStatus: PbxConnectionStatus;
  extensionNumber?: number | null;
  checkingConnection?: boolean;
  connectedElsewhere?: boolean;
  callState: "idle" | "dialing" | "incoming" | "active";
  remoteParty: string;
  callerCard?: PbxSavedContactCard;
  completedCall: { sequence:number; number:string; startedAt:number; at:number };
  lineLabel: string;
  ownLineNumbers: readonly string[];
  extensionLabel: string;
  directory: Extension[];
  queues: Queue[];
  directoryLoading: boolean;
  onBack: () => void;
  onConnectionSettings: () => void;
  onDeviceSettings: () => void;
  onDirectoryChange: () => void;
  onSelectSection: (section: UnionPbxSection) => void;
  onReturnCall: (number: string) => void;
  canManage: boolean;
  canManageInbound: boolean;
  canRecordings: boolean;
};

function initialHistoryFilters(): HistoryFilters {
  const from = new Date();
  from.setDate(from.getDate() - 29);
  return { from: localHistoryDate(from), to: localHistoryDate(new Date()), direction: "", disposition: "", number: "" };
}
function displayTime(value: string) {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}
function callNumber(row: CallHistoryRow) {
  return row.direction === "inbound" ? row.source : row.destination;
}
export function CallOutcomeIcon({row,size=19,showLabel=false}:{row:CallHistoryRow;size?:number;showLabel?:boolean}){
 const status=callOutcome(row);
 const Icon=status==='answered'?(row.direction==='outbound'?PhoneOutgoing:PhoneIncoming):status==='after_hours'?Clock:status==='holiday'?CalendarDays:status==='ivr'?Network:status==='queue_unanswered'?PhoneOff:status==='unconfirmed'?CircleHelp:PhoneMissed;
 const color=status==='answered'?'text-emerald-600 dark:text-emerald-400':status==='after_hours'?'text-amber-600 dark:text-amber-400':status==='holiday'?'text-purple-600 dark:text-purple-400':status==='ivr'?'text-blue-600 dark:text-blue-400':status==='unconfirmed'?'text-muted-foreground':'text-red-600 dark:text-red-400';
 return <span role="img" title={outcomeLabels[status]} aria-label={outcomeLabels[status]} className={`inline-flex items-center gap-1.5 ${color}`}><Icon size={size} className="shrink-0"/>{showLabel&&<span className="text-[11px] font-medium">{outcomeLabels[status]}</span>}</span>;
}
function PendingAttempts({count,pending=false}:{count?:number;pending?:boolean}){const label=`${count||1} chamadas ${pending?"não retornadas":"agrupadas"}`;return <span title={label} aria-label={label} className={`inline-flex min-w-6 shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-xs font-bold ${pending?"bg-red-500/10 text-red-600 dark:text-red-400":"bg-muted text-muted-foreground"}`}>{count||1}</span>;}
function initials(value: string) {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean);
  const first = words[0] || "";
  if (/[a-zÀ-ÿ]/i.test(first)) {
    return ((first[0] || "") + (words.length > 1 ? words[words.length - 1][0] : first[1] || "")).toUpperCase();
  }
  return value.replace(/\D/g, "").slice(-2) || "PB";
}


/** Apenas apresentação do operador: o WebRTC e o áudio continuam na instância persistente do telefone. */
export function UnionPbxOperatorWorkspace({
  isActive, dialer, connectionStatus, extensionNumber, checkingConnection=false, connectedElsewhere=false, callState, remoteParty, callerCard, completedCall, lineLabel, ownLineNumbers, extensionLabel,
  directory, directoryLoading, onBack, onConnectionSettings, onDeviceSettings, onDirectoryChange,
  onSelectSection, onReturnCall, canManage, canManageInbound, canRecordings,
}: Props) {
  const { activeOrganizationId, user, hasPermission } = useAuth();
  const activity=useWhatsAppActivity();
  const {openWhatsAppConversation,closeWhatsAppConversation,whatsAppModal}=useWhatsAppConversationModal();
  const canWhatsApp=hasPermission("whatsapp.inbox.view")&&hasPermission("whatsapp.inbox.send")&&Boolean(activity?.staffRole)&&activity?.capabilities.send===true;
  const validWhatsApp=(number:string)=>Boolean(canWhatsApp&&activeOrganizationId&&pbxContactPhoneKey(number)&&!isOwnPbxLine(number,ownLineNumbers));
  const openWhatsApp=(number:string,name:string)=>{if(!activeOrganizationId||!validWhatsApp(number))return;openWhatsAppConversation({organizationId:activeOrganizationId,source:{kind:"contact",phone:pbxContactPhoneKey(number),customerName:name,pbxPhone:true}});};
  useEffect(()=>{closeWhatsAppConversation();},[activeOrganizationId,user?.id,canWhatsApp,closeWhatsAppConversation]);
  const whatsappAction=(number:string,name:string)=>validWhatsApp(number)?<button type="button" title="Abrir WhatsApp" aria-label={"Abrir WhatsApp de "+name} onClick={event=>{event.stopPropagation();openWhatsApp(number,name);}} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400"><WhatsAppBrandIcon size={16}/></button>:null;
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<WorkspaceMode>("chamadas");
  const [contactsVisited, setContactsVisited] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [centralOpen,setCentralOpen]=useState(false);
  useEffect(()=>{setCentralOpen(false);},[activeOrganizationId,isActive]);
  useEffect(()=>{const close=()=>setCentralOpen(false);window.addEventListener(PBX_OPEN_SETUP_EVENT,close);return()=>window.removeEventListener(PBX_OPEN_SETUP_EVENT,close);},[]);
  const [recentFilter, setRecentFilter] = useState<RecentFilter>("todas");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const pageSize = 25;
  const [recordingsOpen,setRecordingsOpen]=useState(false);
  const [revision, setRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedExtension, setSelectedExtension] = useState<Extension | null>(null);
  const [selectedExternal, setSelectedExternal] = useState<PbxDirectoryContact | null>(null);
  const [contactRevision, setContactRevision] = useState(0);
  const [orderLink,setOrderLink]=useState<{organizationId:string;phone:string;name:string;owner?:OrderContactOwner;orderNumber?:string}|null>(null);
  useEffect(()=>setOrderLink(null),[activeOrganizationId,user?.id,isActive]);
  const [contactDialogOpen, setContactDialogOpen] = useState(false);
  const [contactPhone, setContactPhone] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactNotes, setContactNotes] = useState("");
  const [contactSaving, setContactSaving] = useState(false);
  const [contactError, setContactError] = useState("");

  const [brokenAvatar, setBrokenAvatar] = useState<Record<string,true>>({});
  const settingsRef = useRef<HTMLDivElement>(null);
  const completedHandledRef = useRef(0);
  const directoryCallback = useRef(onDirectoryChange);
  directoryCallback.current = onDirectoryChange;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(timer);
  }, [search]);
  const numberSearch = debouncedSearch.replace(/[^+0-9#]/g, "").slice(0, 32);
  useEffect(() => {
    if (!settingsOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSettingsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [settingsOpen]);

  useEffect(() => { setSelectedId(null); setSelectedExtension(null); setSelectedExternal(null); setDetailsOpen(false); completedHandledRef.current=completedCall.sequence; setBrokenAvatar({}); }, [activeOrganizationId, user?.id]);

  // Cache central do CRM: a navegação entre seções reaproveita o recorte mais recente.
  const historyToday = localHistoryDate(new Date());
  const historyQueryKey = ["pbx", "recent-calls", activeOrganizationId, user?.id || "", historyToday] as const;
  const recentQueryKey=[...historyQueryKey,recentFilter,numberSearch] as const;
  const activeRecentQueryKey=useRef(recentQueryKey);
  activeRecentQueryKey.current=recentQueryKey;
  const recentHistoryQuery = useInfiniteQuery({
    queryKey: recentQueryKey,
    initialPageParam:1,
    getNextPageParam:(last,pages)=>last.rows.length&&pages.length*pageSize<last.total?pages.length+1:undefined,
    enabled: Boolean(activeOrganizationId && isActive),
    staleTime: 5 * 60_000,
    queryFn: async ({signal,pageParam}) => {
      const outcomes=(recentFilter==="todas"||recentFilter==="realizadas")?[]:recentFilter==="atendidas"?["answered"]:recentFilter==="perdidas"?["unanswered","queue_unanswered","busy","failed"]:recentFilter==="fora"?["after_hours"]:recentFilter==="feriado"?["holiday"]:["ivr"];
      const filters={...initialHistoryFilters(),number:numberSearch,direction:recentFilter==="realizadas"?"outbound":""};
      const bounds=historyFilterValues(activeOrganizationId,filters);
      if(recentFilter==="sem_cadastro"||recentFilter==="nao_retornadas"){
        const {data,error}=await pbxRequest<{data:{rows:CallHistoryRow[];total:number}|null;error:unknown}>(requestSignal=>(supabase as any).rpc("pbx_operator_filtered_calls_v1",{p_org:activeOrganizationId,p_from:bounds.from,p_to:bounds.to,p_filter:recentFilter==="sem_cadastro"?"unregistered":"unreturned",p_number:bounds.number,p_page:pageParam}).abortSignal(requestSignal),"Chamadas filtradas",{signal});
        if(error||!data||!Array.isArray(data.rows)||!Number.isSafeInteger(data.total))throw error||new Error("Não foi possível consultar as chamadas filtradas.");
        return {rows:data.rows as CallHistoryRow[],total:data.total as number};
      }
      const grouped=await pbxRequest<{data:{rows:CallHistoryRow[];total:number}|null;error:{code?:string}|null}>(requestSignal=>(supabase as any).rpc("pbx_operator_grouped_calls_v1",{p_org:activeOrganizationId,p_from:bounds.from,p_to:bounds.to,p_direction:filters.direction||null,p_outcomes:outcomes,p_number:bounds.number,p_page:pageParam}).abortSignal(requestSignal),"Chamadas agrupadas",{signal});
      if(!grouped.error&&grouped.data&&Array.isArray(grouped.data.rows))return grouped.data;
      if(!["PGRST202","42883"].includes(grouped.error?.code||""))throw grouped.error||new Error("Não foi possível consultar as chamadas agrupadas.");
      // Compatibility during the database rollout; the outgoing filter is preserved.
      if(recentFilter==="realizadas"){
        const fallback=await pbxRequest(requestSignal=>queryCallHistory(supabase,activeOrganizationId!,filters,pageParam,pageSize,requestSignal,[],true,outcomes),"Chamadas realizadas",{signal});
        if(fallback.error)throw fallback.error;
        return {rows:(fallback.data||[]) as CallHistoryRow[],total:fallback.count||0};
      }
      const {data,error}=await pbxRequest(requestSignal=>supabase.functions.invoke<{success:boolean;rows:CallHistoryRow[];total:number}>("union-pbx-contact-cards",{
        body:{action:"recent",organization_id:activeOrganizationId,...bounds,page:pageParam,page_size:pageSize,outcomes},signal:requestSignal,
      }),"Chamadas recentes",{signal});
      if(!error&&data?.success&&Array.isArray(data.rows))return {rows:data.rows,total:data.total};
      // Keep history available during rolling edge deployments or transient identity failures.
      if(signal.aborted)throw new DOMException("Aborted","AbortError");
      const fallback=await pbxRequest(requestSignal=>queryCallHistory(supabase,activeOrganizationId!,filters,pageParam,pageSize,requestSignal,[],true,outcomes),"Chamadas recentes",{signal});
      if(fallback.error)throw fallback.error;
      return {rows:(fallback.data||[]) as CallHistoryRow[],total:fallback.count||0};
    },
  });
  // Keep raw CDRs available in the technical report. In the operator list an
  // echoed own DID must never resolve to a customer or become a callback.
  const lineKey=ownLineNumbers.join("|");
  const loadedRows = useMemo(() => Array.from(new Map((recentHistoryQuery.data?.pages.flatMap(p=>p.rows) || EMPTY_CALL_ROWS).map(row=>[row.id,row] as const)).values()).map(row =>
    row.direction==="inbound"&&isOwnPbxLine(row.source,lineKey.split("|"))
      ? {...row,source:"",contact_name:null,contact_source:null} : row
  ),[recentHistoryQuery.data,lineKey]);
  const total = recentHistoryQuery.data?.pages[0]?.total || 0;
  const loading = recentHistoryQuery.isPending && !recentHistoryQuery.data;
  const error = recentHistoryQuery.isError && !recentHistoryQuery.data ? "Não foi possível consultar as chamadas." : "";
  useEffect(() => {
    setSelectedId(previous => previous && loadedRows.some(row => row.id === previous) ? previous : null);
  },[loadedRows]);
  useEffect(() => {
    if (revision > 0 && activeOrganizationId) void queryClient.invalidateQueries({queryKey:historyQueryKey});
  },[revision, activeOrganizationId, user?.id, historyToday, queryClient]);

  const visibleRows=loadedRows;
  const filteredTotal=total;

  // Uma assinatura filtrada por empresa e atualização em lote para evitar consultas repetidas.
  useEffect(() => {
    if (!activeOrganizationId || !isActive) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let callsChanged = false, directoryChanged = false;
    const flush = () => {
      timer = undefined;
      if (callsChanged) {setRevision(value => value + 1);void queryClient.invalidateQueries({queryKey:["pbx","directory",activeOrganizationId,user?.id || ""]});}
      if (directoryChanged) directoryCallback.current();
      callsChanged = false; directoryChanged = false;
    };
    const schedule = (kind: "calls" | "directory") => {
      if (kind === "calls") callsChanged = true;
      else directoryChanged = true;
      if (!timer) timer = setTimeout(flush, 500);
    };
    const filter = `organization_id=eq.${activeOrganizationId}`;
    const channel = supabase.channel(`pbx-operator:${activeOrganizationId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "pbx_call_logs", filter }, () => schedule("calls"))
      .subscribe();
    const resume = () => {
      if (document.visibilityState === "hidden") return;
      // Foco/restabelecimento de assinatura não significa que há chamadas novas.
      // Consulte somente se o recorte salvo já passou da validade do cache.
      const lastUpdated = queryClient.getQueryState(activeRecentQueryKey.current)?.dataUpdatedAt || 0;
      if (Date.now() - lastUpdated >= 5 * 60_000) schedule("calls");
      schedule("directory");
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [activeOrganizationId, isActive, user?.id, historyToday, queryClient]);

  // Seleciona apenas a ligação que realmente acabou, nunca o primeiro item do histórico.
  useEffect(() => {
    if (!isActive || !completedCall.sequence || completedHandledRef.current >= completedCall.sequence) return;
    if(recentFilter==="sem_cadastro"||recentFilter==="nao_retornadas"){completedHandledRef.current=completedCall.sequence;return;}
    if (Date.now() - completedCall.at > 120_000) {
      completedHandledRef.current = completedCall.sequence;
      return;
    }
    const phone = completedCall.number.replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,"");
    if (!phone) return;
    const matching = loadedRows.find(row => {
      const recordPhone = callNumber(row).replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,"");
      if (phone !== recordPhone) return false;
      const started = new Date(row.started_at).getTime();
      const ended = new Date(row.ended_at).getTime();
      return Number.isFinite(started) && Number.isFinite(ended)
        && started >= completedCall.startedAt - 30_000
        && ended >= completedCall.startedAt
        && Math.abs(ended - completedCall.at) <= 90_000;
    });
    if (!matching) return;
    completedHandledRef.current = completedCall.sequence;
    setSelectedExternal(null);
    setSelectedExtension(null);
    setMode("chamadas");
    setRecentFilter("todas");
    setSearch("");
    setDebouncedSearch("");
    
    setSelectedId(matching.id);
  }, [isActive, completedCall, loadedRows,recentFilter]);

  useEffect(() => {
    if (!isActive || !completedCall.sequence) return;
    if(recentFilter!=="sem_cadastro"&&recentFilter!=="nao_retornadas"){setRecentFilter("todas");setSearch("");setDebouncedSearch("");}
    setRevision(value => value + 1);
    // O CDR pode chegar após o evento SIP de encerramento; uma segunda leitura limitada resolve o atraso.
    const timer = setTimeout(() => setRevision(value => value + 1), 1800);
    return () => clearTimeout(timer);
  }, [isActive, completedCall.sequence]);

  const selected = loadedRows.find(row => row.id === selectedId) || null;
  const inCallNumber = callState !== "idle" && remoteParty && remoteParty !== "Chamada" ? remoteParty : "";
  // Show the current caller even before its CDR exists in the recent-call history.
  const selectedNumber = selectedExternal?.number || selectedExtension?.number.toString() || (selected ? callNumber(selected) : "");
  const currentCallerCard = selectedNumber && selectedNumber === inCallNumber ? callerCard : undefined;
  const hasDetails = Boolean(selected || selectedExtension || selectedExternal);
  const cardGridRef=usePbxCardHeight(isActive);
  const photoWindow=usePbxVisibleContactNumbers(isActive,`${activeOrganizationId}:${user?.id}:${mode}:${recentFilter}:${numberSearch}`);
  const savedCards = usePbxSavedContactCards(activeOrganizationId, isActive,
    [...(detailsOpen&&selectedNumber ? [selectedNumber] : []), ...photoWindow.numbers],contactRevision);
  const contactCard = savedCards[pbxContactPhoneKey(selectedNumber)];
  // A seleção no modal prevalece sobre a chamada ativa: não misturar nomes de contatos distintos.
  const selectedIdentity=preferredPbxContactIdentity(selectedNumber,selectedExternal,{name:selected?.contact_name,source:selected?.contact_source},contactCard,currentCallerCard);
  const selectedName = selectedExtension?.display_name || selectedIdentity?.name
    || directory.find(item => String(item.number) === selectedNumber)?.display_name
    || (selectedNumber ? formatPbxNumber(selectedNumber) : selected ? "Número não identificado" : "");
  const selectedAvatarKey = pbxContactPhoneKey(selectedNumber);
  const avatarUrl = currentCallerCard?.avatarUrl || contactCard?.avatarUrl || null;
  const selectedAvatar = avatarUrl && !brokenAvatar[selectedAvatarKey + ":" + avatarUrl]
    ? avatarUrl : null;
  const identitySource = selectedIdentity?.source || (selectedExternal?.source === "crm" || selected?.contact_source==="crm" ? "crm" : null) || contactCard?.source || currentCallerCard?.source || selectedExternal?.source || selected?.contact_source || null;
  useEffect(()=>setRecordingsOpen(false),[selectedNumber,activeOrganizationId,detailsOpen]);
  const canLinkContactToOrder=Boolean(activeOrganizationId&&hasPermission("registrations.contacts.manage")&&hasPermission("customers.view")&&hasPermission("orders.details.view")&&activity?.capabilities.create_contacts===true&&isValidBrazilianMobile(formatPbxNumber(selectedNumber))&&!isOwnPbxLine(selectedNumber,ownLineNumbers));
  useEffect(()=>setOrderLink(null),[selectedNumber,detailsOpen]);
  const canOpenContactRecordings=Boolean(canRecordings&&activeOrganizationId&&pbxContactPhoneKey(selectedNumber)&&!isOwnPbxLine(selectedNumber,ownLineNumbers));


  const openContactEditor=(number="",name="")=>{
    setDetailsOpen(false);
    setContactPhone(number);setContactName(name && name!==formatPbxNumber(number) ? name : "");
    setContactNotes("");setContactError("");setContactDialogOpen(true);
  };
  const saveContact=async()=>{
    if(!activeOrganizationId || !pbxContactPhoneKey(contactPhone)||contactName.trim().length<2)return;
    setContactSaving(true);setContactError("");
    try{
      const {data,error:saveError}=await supabase.functions.invoke<{success?:boolean;error?:string}>("union-pbx-contact-cards",{
        body:{action:"save",organization_id:activeOrganizationId,phone:contactPhone,
          name:contactName.trim(),notes:contactNotes.trim()},
      });
      if(saveError||!data?.success)throw Error(data?.error||"Não foi possível salvar este contato.");
      setContactDialogOpen(false);
      setContactRevision(value=>value+1);
      void queryClient.invalidateQueries({queryKey:historyQueryKey});
      setSelectedExternal({number:pbxContactPhoneKey(contactPhone),name:contactName.trim(),source:"pbx"});
      setSelectedId(null);setSelectedExtension(null);
    }catch(reason){setContactError(reason instanceof Error?reason.message:"Não foi possível salvar o contato.");}
    finally{setContactSaving(false);}
  };

  const nav = [
    { id: "chamadas" as const, label: "Chamadas", Icon: Phone },
    { id: "contatos" as const, label: "Contatos", Icon: ContactRound },
  ];
  const settingItems: { label: string; section: UnionPbxSection }[] = [
    { label: "Histórico de chamadas", section: "historico" },
    ...(canRecordings ? [{ label: "Gravações", section: "gravacoes" as const }] : []),
    ...(canManage ? [
      { label: "Gerenciar ramais", section: "ramais" as const },
      { label: "Configurar filas", section: "filas" as const },
      { label: "URA e horários", section: "fluxos" as const },
      { label: "Áudios próprios", section: "audios" as const },
      { label: "Troncos SIP", section: "troncos" as const },
    ] : []),
    ...(canManageInbound ? [{ label: "Entrada de chamadas", section: "entrada" as const }] : []),
  ];

  return <div className="min-w-0 space-y-3 text-foreground">
    <div className="flex min-w-0 flex-col items-center gap-2 xl:flex-row xl:justify-between xl:gap-x-4">
      <div className="w-full min-w-0 max-w-[760px] max-xl:[&_[role=tablist]]:justify-center max-xl:[&_[role=tablist]]:gap-7 max-xl:[&_[role=tab]]:px-3 xl:max-w-none xl:flex-1">
        <AdminSubsectionTabs<WorkspaceMode>
      ariaLabel="Subseções da central de chamadas"
      value={mode}
      items={nav}
      onChange={next=>{
        setMode(next);
        if(next==="contatos")setContactsVisited(true);
        setSettingsOpen(false);setDetailsOpen(false);setSelectedExternal(null);setSelectedExtension(null);setSelectedId(null);
      }}
    />
      </div>
      <div role="group" aria-label="Ações do PABX" className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5 max-xl:[&>button]:min-h-10 max-xl:[&>div>button]:min-h-10 max-sm:[&>button]:px-2 max-sm:[&>div>button]:px-2 sm:gap-2 xl:w-auto xl:justify-end">
        <AdminButton variant="secondary" size="sm" aria-label="Dispositivos e testes de áudio"
          title="Dispositivos e testes de áudio" onClick={onDeviceSettings}>
          <Headphones size={16}/> Áudio
        </AdminButton>
        <div ref={settingsRef} className="relative">
          <AdminButton variant="secondary" size="sm" title="Configurações gerais do módulo"
            aria-label="Configurações gerais do PABX" aria-expanded={settingsOpen} aria-controls="pbx-module-settings"
            onClick={()=>setSettingsOpen(value=>!value)}>
            <Settings2 size={16}/> Configurações
          </AdminButton>
          {settingsOpen && <div id="pbx-module-settings"
            className="absolute left-1/2 top-full z-40 mt-2 w-[min(270px,calc(100vw-2rem))] -translate-x-1/2 xl:left-auto xl:right-0 xl:translate-x-0 rounded-xl border border-border bg-card p-2 text-sm shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-border px-2 pb-2">
              <span className="text-xs font-semibold">Configurações gerais</span>
              <button type="button" aria-label="Fechar menu" onClick={()=>setSettingsOpen(false)}><X size={15}/></button>
            </div>
            {canManage&&activeOrganizationId&&<button type="button" className="block w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted" onClick={()=>{setSettingsOpen(false);setCentralOpen(true);}}>Central telefônica</button>}
            {settingItems.map(item=><button key={item.section} type="button"
              className="block w-full rounded-lg px-3 py-2.5 text-left text-sm font-medium hover:bg-muted"
              onClick={()=>{setSettingsOpen(false);onSelectSection(item.section);}}>{item.label}</button>)}
          </div>}
        </div>
        <AdminButton variant="secondary" size="sm" onClick={onBack}><ArrowLeft size={16}/> Voltar</AdminButton>
      </div>
    </div>
    <div ref={cardGridRef} className="grid min-w-0 items-stretch gap-2 xl:h-[var(--pbx-card-height,65dvh)] xl:min-h-0 xl:grid-rows-[minmax(0,1fr)] xl:grid-cols-[minmax(320px,390px)_minmax(0,1fr)]">
        <section aria-label="Discador" className="mx-auto w-full min-w-0 max-w-[760px] rounded-xl border border-border bg-card p-3 shadow-sm sm:p-5 xl:min-h-0 xl:max-w-none xl:overflow-y-auto xl:p-4">

          <div className="mb-3 flex min-w-0 items-center justify-between gap-2 border-b border-border pb-3 sm:mb-4">
            <div className="min-w-0 flex-1"><h2 className="text-sm font-bold">Telefone</h2><p className="truncate text-xs text-muted-foreground" title={lineLabel}>{lineLabel}</p></div>
            <PbxConnectionButton status={connectionStatus} extension={extensionNumber} checking={checkingConnection} onClick={onConnectionSettings}
              aria-label={connectedElsewhere?"Usar ramal nesta aba":connectionStatus==="registered"?"Desconectar ramal":connectionStatus==="connecting"?"Cancelar conexão":"Conectar ramal"} title={extensionLabel+(connectedElsewhere?" · Conectado em outra aba":"")}/>
          </div>
          {dialer}
        </section>
        <section ref={photoWindow.container} aria-label="Painel de chamadas" className="mx-auto flex h-[max(420px,var(--pbx-card-height,65dvh))] w-full min-h-0 min-w-0 max-w-[760px] flex-col overflow-hidden rounded-xl border border-border bg-card p-3 shadow-sm sm:p-4 xl:h-full xl:max-w-none xl:p-5">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">{mode === "chamadas" ? "Recentes" : "Contatos"}</h2>
              <p className="text-xs text-muted-foreground">{mode === "chamadas" ? "Últimos 30 dias" : "Diretório da empresa"}</p>
            </div>
          </div>
          {mode === "chamadas" ? <>
            <div className="mt-4 flex w-full min-w-0 shrink-0 flex-wrap items-center gap-2">
              <div className="flex min-w-0 max-w-full flex-wrap gap-2" role="group" aria-label="Filtrar chamadas">
                {([["todas","Todas"],["atendidas","Atendidas"],["realizadas","Realizadas"],["perdidas","Não atendidas"],["nao_retornadas","Não retornadas"],["sem_cadastro","Sem cadastro"],["fora","Fora do horário"],["feriado","Feriados"],["ura","URA"]] as const).map(([value,label])=>
                  <button type="button" key={value} aria-pressed={recentFilter===value} onClick={()=>{setRecentFilter(value);}}
                    className="admin-filter-control">
                    {value==="realizadas"&&<PhoneOutgoing size={15} className="text-primary"/>}
                    {value==="atendidas"&&<PhoneIncoming size={15} className="text-emerald-600 dark:text-emerald-400"/>}
                    {value==="nao_retornadas"&&<Reply size={15} className="text-red-600 dark:text-red-400"/>}{value==="sem_cadastro"&&<ContactRound size={15}/>} {value==="perdidas"&&<PhoneMissed size={15} className="text-red-600 dark:text-red-400"/>}{value==="fora"&&<Clock size={15} className="text-amber-500"/>}{value==="feriado"&&<CalendarDays size={15} className="text-purple-500"/>}{value==="ura"&&<Network size={15} className="text-blue-500"/>}
                    {label}
                  </button>)}
              </div>
              <label className="relative min-w-[min(100%,220px)] flex-1">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"/>
                <input type="tel" value={search} onChange={event => {setSearch(event.target.value);}}
                  placeholder="Buscar por número" aria-label="Buscar chamadas por número"
                  className="admin-input h-10 w-full rounded-lg border border-border bg-input-background pl-9 pr-3 text-sm outline-none focus:border-primary"/>
              </label>
            </div>
            <div className="mt-3 flex min-h-0 min-w-0 flex-1 flex-col"><div className="mb-2 min-h-4 shrink-0 text-xs tabular-nums text-muted-foreground" aria-live="polite">{loading?null:`${visibleRows.length} de ${filteredTotal} ${recentFilter==="nao_retornadas"?"números":"registros"}`}</div>
              <AdminProgressiveViewport fill resetKey={activeOrganizationId+":"+recentFilter+":"+numberSearch} pending={loading}>
              <AdminProgressiveTable square fill pending={loading} pendingText="Consultando chamadas..." pendingDelayMs={0} loadedCount={visibleRows.length} totalCount={filteredTotal} hasMore={!!recentHistoryQuery.hasNextPage} loadingMore={recentHistoryQuery.isFetchingNextPage} loadMoreError={recentHistoryQuery.isFetchNextPageError} onLoadMore={()=>{if(recentHistoryQuery.hasNextPage&&!recentHistoryQuery.isFetchingNextPage)void recentHistoryQuery.fetchNextPage();}} onRetry={()=>void recentHistoryQuery.fetchNextPage()}>
              <table className="hidden w-full table-fixed xl:table border-separate border-spacing-0 text-left text-xs">
                <thead><tr className="text-muted-foreground">
                  <th className="w-[32%] border-b border-border px-1.5 py-2 font-medium">Contato / número</th>
                  <th className="w-[11%] border-b border-border px-1.5 py-2 font-medium">Tipo</th>
                  <th className="w-[23%] border-b border-border px-1.5 py-2 font-medium">Horário</th>
                  <th className="w-[13%] border-b border-border px-1.5 py-2 font-medium">Duração</th>
                  <th className="w-[8%] border-b border-border px-1.5 py-2 text-center font-medium">Estado</th>
                  <th className="w-[100px] border-b border-border px-1.5 py-2 text-center font-medium">Ações</th>
                </tr></thead>
                <tbody>{visibleRows.map(row => {
                  const number = callNumber(row);
                  const extension = directory.find(item => String(item.number) === number);
                  const saved = savedCards[pbxContactPhoneKey(number)];
                  const identity=preferredPbxContactIdentity(number,{name:row.contact_name,source:row.contact_source},saved);
                  const name = extension?.display_name || identity?.name || formatPbxNumber(number) || "Número não identificado";
                  const avatarKey = pbxContactPhoneKey(number);
                  const avatar = saved?.avatarUrl && !brokenAvatar[avatarKey + ":" + saved.avatarUrl] ? saved.avatarUrl : null;
                  const active = row.id === selectedId && !selectedExtension && !selectedExternal;
                  return <tr key={row.id} data-pbx-contact-phone={pbxContactPhoneKey(number)} onClick={() => { setSelectedId(row.id); setSelectedExtension(null); setSelectedExternal(null); setDetailsOpen(true); }}
                    className={`cursor-pointer hover:bg-muted/50 ${active ? "bg-primary/5" : ""}`}>
                    <td className="border-b border-border/60 px-1.5 py-2"><div className="flex items-center gap-2">
                      <ContactPhotoPreview url={avatar} name={name} className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
                        {avatar
                          ? <img src={avatar} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover"
                              onError={() => setBrokenAvatar(old => ({...old, [avatarKey + ":" + avatar]: true}))}/>
                          : initials(name)}
                      </ContactPhotoPreview>
                      <div className="min-w-0"><div className="flex min-w-0 items-center gap-1.5"><p className="max-w-[205px] truncate font-semibold" title={name}>{name}</p>{(recentFilter==="nao_retornadas"||(row.attempts||0)>1)&&<PendingAttempts count={row.attempts} pending={recentFilter==="nao_retornadas"}/>}</div><p className="max-w-[205px] truncate text-[11px] text-muted-foreground">{extension ? formatPbxNumber(number) : recentFilter==="nao_retornadas"?formatPbxNumber(number):(formatPbxNumber(row.source) || "Não identificado") + " → " + formatPbxNumber(row.destination)}</p></div>
                    </div></td>
                    <td className="border-b border-border/60 px-1.5 py-2"><span className="inline-flex items-center gap-1">{row.direction === "inbound" ? <ArrowDownLeft size={14} className="text-emerald-600 dark:text-emerald-400"/> : <ArrowUpRight size={14} className="text-primary"/>}{directionLabels[row.direction] || row.direction}</span></td>
                    <td className="whitespace-nowrap border-b border-border/60 px-1.5 py-2" title={new Date(row.started_at).toLocaleString("pt-BR")}>{displayTime(row.started_at)}</td>
                    <td className="whitespace-nowrap border-b border-border/60 px-1.5 py-2 tabular-nums">{callDuration(row.duration_seconds || 0)}</td>
                    <td className="border-b border-border/60 px-1.5 py-2 text-center align-middle">
                      <CallOutcomeIcon row={row}/>
                    </td>
                    <td className="border-b border-border/60 px-1.5 py-2 text-center align-middle"><div className="flex items-center justify-center gap-1.5">
                      {['unanswered','queue_unanswered','busy','failed'].includes(callOutcome(row)) && number
                        ? <button type="button" title="Retornar chamada" aria-label={`Retornar chamada para ${formatPbxNumber(number)}`}
                            disabled={callState !== "idle"} onClick={event => {event.stopPropagation();onReturnCall(number);}}
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-primary hover:bg-primary/10 disabled:opacity-40">
                            <Phone size={16}/>
                          </button>
                        : <button type="button" title="Ver detalhes" aria-label="Ver detalhes da chamada"
                            onClick={event => {event.stopPropagation();setSelectedId(row.id);setSelectedExtension(null);setSelectedExternal(null);setDetailsOpen(true);}}
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-primary">
                            <ContactRound size={16}/>
                          </button>}
                      {whatsappAction(number,name)}
                    </div></td>
                  </tr>;
                })}</tbody>
              </table>
              <div className="grid min-w-0 grid-cols-1 gap-2 md:grid-cols-2 xl:hidden" aria-label="Chamadas recentes em cartões">
                {visibleRows.map(row => {
                  const number = callNumber(row);
                  const extension = directory.find(item => String(item.number) === number);
                  const saved = savedCards[pbxContactPhoneKey(number)];
                  const identity=preferredPbxContactIdentity(number,{name:row.contact_name,source:row.contact_source},saved);
                  const name = extension?.display_name || identity?.name || formatPbxNumber(number) || "Número não identificado";
                  const avatarKey=pbxContactPhoneKey(number);
                  const avatar=saved?.avatarUrl&&!brokenAvatar[avatarKey+":"+saved.avatarUrl]?saved.avatarUrl:null;
                  return <div key={row.id} data-pbx-contact-phone={pbxContactPhoneKey(number)} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-border p-2.5 sm:p-3">
                     <div className="flex min-w-0 items-start gap-2">
                       <ContactPhotoPreview url={avatar} name={name} className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-xs font-semibold text-primary">
                         {avatar?<img src={avatar} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover"
                           onError={()=>setBrokenAvatar(old=>({...old,[avatarKey+":"+avatar]:true}))}/>:initials(name)}
                       </ContactPhotoPreview>
                       <button type="button" className="min-w-0 flex-1 text-left"
                         onClick={() => {setSelectedId(row.id);setSelectedExtension(null);setSelectedExternal(null);setDetailsOpen(true);}}>
                         <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold leading-tight"><span className="min-w-0 break-words">{name}</span>{(recentFilter==="nao_retornadas"||(row.attempts||0)>1)&&<PendingAttempts count={row.attempts} pending={recentFilter==="nao_retornadas"}/>}</span>
                         <p className="mt-1.5 break-words text-xs text-muted-foreground">{recentFilter==="nao_retornadas"?formatPbxNumber(number):(formatPbxNumber(row.source)||"Não identificado")+" → "+formatPbxNumber(row.destination)}</p>
                         <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{directionLabels[row.direction] || row.direction} · {displayTime(row.started_at)} · {callDuration(row.duration_seconds || 0)}</p>
                       </button>
                     </div>
                     <div className="flex shrink-0 flex-col items-center gap-1.5" aria-label="Estado e ação da chamada">
                       <span className="flex h-8 w-9 items-center justify-center"><CallOutcomeIcon row={row} size={17}/></span>
                       <button type="button" title="Ligar" aria-label={`Ligar para ${formatPbxNumber(number)}`} disabled={callState !== "idle" || !number} onClick={() => onReturnCall(number)}
                         className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border text-primary hover:bg-primary/10 disabled:opacity-40">
                         <Phone size={16}/>
                       </button>
                       {whatsappAction(number,name)}
                     </div>
                   </div>;
                })}
              </div>
              {!loading && !error && visibleRows.length === 0 && <p className="flex min-h-24 flex-1 items-center justify-center px-3 py-4 text-center text-sm text-muted-foreground">Nenhuma chamada encontrada para esse filtro.</p>}
              {error && <p role="alert" className="flex min-h-24 flex-1 items-center justify-center px-3 py-4 text-center text-sm text-destructive">{error}</p>}
              </AdminProgressiveTable></AdminProgressiveViewport>
            </div>

          </> : null}
          <div className={mode==="contatos" ? "contents" : "hidden"}>
            <PbxContactDirectory organizationId={activeOrganizationId} active={isActive && contactsVisited}
              revision={contactRevision} cards={savedCards} extensions={directory} onNew={()=>openContactEditor()} onDial={onReturnCall} callBusy={callState!=="idle"} renderWhatsApp={item=>whatsappAction(item.number,item.name)}
              onSelect={item=>{setSelectedExternal(item);setSelectedExtension(null);setSelectedId(null);setDetailsOpen(true);}}/>
          </div>
        </section>
      </div>
    <AdminDialog open={detailsOpen && isActive} onClose={() => setDetailsOpen(false)}
      title={recordingsOpen?<span className="flex min-w-0 items-center gap-2"><button type="button" aria-label="Voltar aos detalhes do contato" title="Voltar" onClick={()=>setRecordingsOpen(false)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-muted"><ChevronLeft size={18}/></button>Gravações do contato</span>:"Detalhes do contato"}
      headerActions={!recordingsOpen?<div className="flex flex-wrap items-center justify-end gap-2">{canLinkContactToOrder&&activeOrganizationId&&<AdminButton variant="secondary" size="sm" onClick={()=>setOrderLink({organizationId:activeOrganizationId,phone:pbxContactPhoneKey(selectedNumber),name:selectedName===formatPbxNumber(selectedNumber)?"":selectedName})}><Link2 size={16}/> Vincular OS</AdminButton>}{canOpenContactRecordings&&<AdminButton variant="secondary" size="sm" onClick={()=>setRecordingsOpen(true)}><Headphones size={16}/> Gravações</AdminButton>}</div>:undefined}
      className="w-[min(760px,calc(100vw-1.5rem))] max-w-[760px] h-[min(680px,calc(100dvh_-_1.5rem))]"
      bodyClassName={recordingsOpen?"flex min-h-0 flex-col !overflow-hidden":undefined} minimizable={false}>
      {recordingsOpen&&canOpenContactRecordings&&activeOrganizationId&&detailsOpen&&isActive?<RecordingsList key={activeOrganizationId+":"+pbxContactPhoneKey(selectedNumber)} organizationId={activeOrganizationId} phone={pbxContactPhoneKey(selectedNumber)} inModal/>:
      <div className="min-w-0 space-y-3 p-1">
          {hasDetails ? <>
            <div className="flex flex-col items-stretch gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <ContactPhotoPreview url={selectedAvatar} name={selectedName||selectedNumber} className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 text-lg font-bold text-primary">
                  {selectedAvatar
                    ? <img src={selectedAvatar} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer"
                        onError={() => setBrokenAvatar(old => ({...old,[selectedAvatarKey + ":" + selectedAvatar]:true}))}/>
                    : initials(selectedName || selectedNumber)}
                </ContactPhotoPreview>
                <div className="min-w-0 flex-1 text-left">
                  <h3 className="break-words text-sm font-semibold leading-5">{selectedName}</h3>
                  <p className="mt-0.5 break-all text-xs text-muted-foreground">{formatPbxNumber(selectedNumber)}</p>
                </div>
              </div>
              <div className="flex w-full min-w-0 items-center gap-2">
                <AdminButton className="min-w-0 flex-1" variant="primary" disabled={callState !== "idle" || !selectedNumber}
                  onClick={() => onReturnCall(selectedNumber)}><Phone size={16}/> Ligar</AdminButton>
                {validWhatsApp(selectedNumber)&&<AdminButton variant="secondary" className="min-w-0 flex-1 text-emerald-600 dark:text-emerald-400" onClick={()=>openWhatsApp(selectedNumber,selectedName)}><WhatsAppBrandIcon size={16}/> WhatsApp</AdminButton>}
                {pbxContactPhoneKey(selectedNumber) && identitySource !== "crm" &&
                  <AdminButton variant="secondary" className="min-w-0 flex-1" onClick={() => openContactEditor(selectedNumber,selectedName)}>
                    <ContactRound size={16}/>
                    Editar contato
                  </AdminButton>}
              </div>

            </div>
            <PbxCrmContactPanel organizationId={activeOrganizationId} phone={selectedNumber}
              active={isActive && detailsOpen && Boolean(selectedNumber)} source={identitySource}/>
            <PbxContactActivity organizationId={activeOrganizationId} number={selectedNumber}
              active={isActive && detailsOpen} revision={revision} callBusy={callState !== "idle"} onDialNumber={onReturnCall}/>
          </> : <div className="flex min-h-56 flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
            <ContactRound size={32}/><p>Selecione uma chamada ou ramal para ver os detalhes.</p>
          </div>}

      </div>}
    </AdminDialog>
    {orderLink&&isActive&&detailsOpen&&canLinkContactToOrder&&orderLink.organizationId===activeOrganizationId&&(!orderLink.owner?<ContactCardOrderLinkDialog organizationId={orderLink.organizationId} contactName={orderLink.name||formatPbxNumber(orderLink.phone)} onClose={()=>setOrderLink(null)} onFound={(owner,orderNumber)=>setOrderLink(current=>current&&current.organizationId===orderLink.organizationId&&current.phone===orderLink.phone?{...current,owner,orderNumber}:current)}/>:<CrmAdditionalContactDialog organizationId={orderLink.organizationId} owner={orderLink.owner} orderNumber={orderLink.orderNumber} ownerLoading={false} ownerError="" initialName={orderLink.name} initialPhone={formatPbxNumber(orderLink.phone)} onRetryOwner={()=>setOrderLink(null)} onClose={()=>setOrderLink(null)} onSaved={()=>{setOrderLink(null);setContactRevision(v=>v+1);void queryClient.invalidateQueries({queryKey:["pbx","crm-contact",activeOrganizationId]});void queryClient.invalidateQueries({queryKey:historyQueryKey});}}/>)}
    {canManage&&activeOrganizationId&&centralOpen&&isActive&&<AdminDialog open onClose={()=>setCentralOpen(false)} title="Central telefônica" minimizable={false} className="!w-[calc(100vw-1.5rem)] !max-w-[600px]">
      <UnionPbxAgentPanel key={activeOrganizationId} organizationId={activeOrganizationId} canConfigure/>
    </AdminDialog>}
    {canWhatsApp&&isActive&&whatsAppModal}
    <AdminDialog open={contactDialogOpen} onClose={()=>{if(!contactSaving)setContactDialogOpen(false);}}
      title="Contato telefônico" description="Salvo somente na agenda PABX. WhatsApp não é obrigatório."
      className="w-[min(500px,calc(100vw-1.5rem))]" minimizable={false}>
      <form className="space-y-4 p-1" onSubmit={event=>{event.preventDefault();void saveContact();}}>
        <label className="block text-sm font-semibold">Nome
          <input autoComplete="off" value={contactName} onChange={event=>setContactName(event.target.value)}
            maxLength={160} required className="mt-1.5 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary"/>
        </label>
        <label className="block text-sm font-semibold">Telefone com DDD
          <input autoComplete="off" type="tel" value={contactPhone} onChange={event=>setContactPhone(event.target.value)}
            maxLength={32} required placeholder="(11) 99999-9999"
            className="mt-1.5 h-11 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary"/>
        </label>
        <label className="block text-sm font-semibold">Observações (opcional)
          <textarea value={contactNotes} onChange={event=>setContactNotes(event.target.value)}
            maxLength={500} rows={2} className="mt-1.5 w-full rounded-lg border border-border bg-background p-3 text-sm outline-none focus:border-primary"/>
        </label>
        {contactError&&<p role="alert" className="text-xs text-destructive">{contactError}</p>}
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <AdminButton variant="secondary" type="button" disabled={contactSaving} onClick={()=>setContactDialogOpen(false)}>Cancelar</AdminButton>
          <AdminButton variant="primary" type="submit" disabled={contactSaving||contactName.trim().length<2||!pbxContactPhoneKey(contactPhone)}>
            {contactSaving?<LoadingSpinner size="sm" />:<ContactRound size={15}/>} Salvar contato
          </AdminButton>
        </div>
      </form>
    </AdminDialog>
  </div>;
}
