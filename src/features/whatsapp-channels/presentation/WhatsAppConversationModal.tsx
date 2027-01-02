import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { ClipboardCopy, ExternalLink, PanelTop, QrCode, X, LockKeyhole } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useCompactWhatsAppLayout } from "./useCompactWhatsAppLayout";
import { WhatsAppDraftConversation } from "./WhatsAppDraftConversation";
import { adminPath } from "@/features/admin-shell/admin-routes";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { useAuth } from "@/lib/auth";
import { AdminButton, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { operateUnionWhatsAppInbox, startUnionWhatsAppWithFirstAttachment, startUnionWhatsAppWithFirstMessage, type WhatsAppOrderAttachment } from "@/features/whatsapp-channels/infrastructure/union-whatsapp-inbox.repository";
import { formatWhatsAppPhone, WhatsAppContactAvatar } from "./WhatsAppInboxVisuals";
import {
  addDetachedReattachListener, detachedWhatsAppOrderUrl, detachedWhatsAppPopupName,
  registerDetachedWhatsAppWindow, reuseDetachedWhatsAppWindow,
} from "./DetachedWhatsAppWindowManager";

// One cached code-only import, shared by OS idle preloading and the modal.
// This does not request conversations, messages or any Supabase data.
const loadInboxModule = () => import("@/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage");
let inboxModulePromise: ReturnType<typeof loadInboxModule> | null = null;
export function preloadEmbeddedWhatsAppConversation() {
  if (!inboxModulePromise) {
    inboxModulePromise = loadInboxModule().catch(error => {
      inboxModulePromise = null;
      throw error;
    });
  }
  return inboxModulePromise;
}
const EmbeddedWhatsAppConversation = lazy(() =>
  preloadEmbeddedWhatsAppConversation()
    .then(({ UnionWhatsAppInboxPage }) => ({ default: UnionWhatsAppInboxPage })),
);
// Compartilha o formulario, as regras e o fluxo de persistencia do modulo OS.
const EmbeddedNewOrder = lazy(() =>
  import("@/features/orders/presentation/TabOrders")
    .then(({ TabOrders }) => ({ default: TabOrders })),
);

type Recipient={kind:"registered"|"linked";name:string;phone:string;field?:"whatsapp"|"phone";
  conversation_id?:string;entity_contact_id?:string;account_phone?:string;chat_jid?:string};
type State =
  | { status: "loading"; message?: string }
  | { status: "choosing"; recipients:Recipient[] }
  | { status: "ready"; conversationId: string; participating?: boolean; responsibleName?: string | null; shortcutToken?:string }
  | { status: "empty"; message: string; canStart: boolean;phone?:string;contactName?:string;shortcutToken?:string }
  | { status: "disconnected" | "unauthorized" | "error"; message: string };

function phoneCandidates(value: string): string[] {
  const digits = String(value || "").replace(/\D/g, "");
  const withCountry = digits.length === 10 || digits.length === 11 ? "55" + digits : digits;
  if (!/^55[1-9]\d{9,10}$/.test(withCountry)) return [];
  // Historic imports sometimes stored the national number without +55.
  // Never add or remove the ninth digit: it may be a different WhatsApp identity.
  return [withCountry, withCountry.slice(2)];
}

export type WhatsAppModalContext = {
  organizationId: string;
  source:
    | {
        kind: "order";
        orderId: string;
        customerId?: string;
        phone: string;
        customerName: string;
        initialMessage?:string;
        signatureLink?:string;
        signatureRecipientPhone?:string;
        onNotificationSent?:(conversationId:string,providerMessageId:string)=>Promise<void>;
        documentOptions?: Array<{id:string;label:string}>;
        loadDocumentOptions?: ()=>Promise<Array<{id:string;label:string}>>;
        prepareDocument?: (templateId:string)=>Promise<File>;
        onOpenQuote?:()=>void;
        preferredConversationId?:string;
        preferredRecipient?: {kind:"registered"|"linked";phone:string;field?:"whatsapp"|"phone";conversation_id?:string;entity_contact_id?:string};
      }
    | {
        kind: "contact";
        phone: string;
        customerName: string;
        entityId?: string;
        entityContactId?: string;
        customerId?: string;
        /** Manager-only phone entry from PABX; the server validates PBX access and uses the shared conversation join. */
        pbxPhone?: boolean;
      }
    | { kind: "conversation"; conversationId: string };
};
type Props = {
  open: boolean;
  onClose: () => void;
  context: WhatsAppModalContext;
  detached?: boolean;
  onDetach?: (popup: Window, draft?:string, options?:Array<{id:string;label:string}>) => void;
  onReintegrate?: (recipient: Recipient | null, draft?:string) => void;
};

export function WhatsAppConversationModal({ open, onClose, context, detached=false, onDetach, onReintegrate }: Props) {
  const { organizationId, source } = context;
  const compactWindow = useCompactWhatsAppLayout();
  const documentLoader=source.kind==="order"?source.loadDocumentOptions:undefined;
  const [loadedDocumentOptions,setLoadedDocumentOptions]=useState<Array<{id:string;label:string}>|null>(null);
  const [documentsLoading,setDocumentsLoading]=useState(Boolean(documentLoader));
  useEffect(()=>{
    if(!open||!documentLoader)return;
    let active=true;
    setDocumentsLoading(true);setLoadedDocumentOptions(null);
    void documentLoader().then(options=>{if(active)setLoadedDocumentOptions(options);}).catch(()=>undefined).finally(()=>{if(active)setDocumentsLoading(false);});
    return()=>{active=false;};
  },[open,documentLoader]);
  const documentOptions=source.kind==="order"?(loadedDocumentOptions??source.documentOptions):undefined;
  const [notificationSent,setNotificationSent]=useState(false);
  const signatureLink=source.kind==="order"?source.signatureLink:undefined;
  const [showSignatureQr,setShowSignatureQr]=useState(Boolean(signatureLink));
  const signatureBodyRef=useRef<HTMLDivElement>(null);
  const currentSignatureDraft=()=>signatureBodyRef.current?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensagem"]')?.value??(notificationSent?"":source.kind==="order"?source.initialMessage:"");
  const notificationGate=useRef(false);
  const confirmNotification=(conversationId:string,providerMessageId:string)=>{
    if(source.kind!=="order"||(!source.onNotificationSent&&!signatureLink)||notificationGate.current)return;
    notificationGate.current=true;setNotificationSent(true);
    void source.onNotificationSent?.(conversationId,providerMessageId).catch(error=>{
      notifyAdmin(systemErrorMessage(error,"Mensagem enviada, mas não foi possível registrar a notificação na OS."),"error");
    });
  };
  const phone = source.kind==="conversation" ? "" : source.phone;
  const customerName = source.kind==="conversation" ? "" : source.customerName;
  // Depender do objeto source reinicializava o modal quando o painel flutuante
  // atualizava sua lista. Identidade da conversa é o que determina o join.
  const sourceKey = source.kind==="conversation"
    ? "conversation:"+source.conversationId
    : source.kind==="order"
      ? "order:"+source.orderId+":"+(source.customerId||"")
      : "contact:"+(source.entityId||"")+":"+(source.entityContactId||"")+":"+(source.customerId||"")+":"+(source.pbxPhone?phone:"");
  const { activeOrganizationId, hasPermission } = useAuth();
  const navigate = useNavigate();
  const canViewInbox = hasPermission("whatsapp.inbox.view");
  const canCreateOrder = hasPermission("orders.create");
  const orderId=source.kind==="order"?source.orderId:"";
  const quoteContact=useQuery({
    queryKey:["orders","quote-contact-gate",organizationId,orderId],
    enabled:Boolean(open&&orderId&&canViewInbox&&organizationId===activeOrganizationId),
    queryFn:async()=>{
      const result=await operateUnionWhatsAppInbox(organizationId,crypto.randomUUID(),"order_quote_contact_gate",{service_order_id:orderId});
      if(!result.quote_contact_state)throw Error("Não foi possível consultar a regra de comunicação.");
      return result.quote_contact_state;
    },staleTime:0,refetchOnWindowFocus:"always",refetchInterval:15000,refetchIntervalInBackground:false,retry:false,
  });
  const quoteContactBlocked=Boolean(orderId&&(quoteContact.isError||quoteContact.data!=="allowed"));
  const quoteContactAction=quoteContactBlocked?<AdminButton type="button" size="sm" className="!h-10 shrink-0" disabled={quoteContact.isPending} onClick={()=>{
    if(quoteContact.isError){void quoteContact.refetch();return;}
    if(source.kind!=="order")return;
    if(source.onOpenQuote){onClose();source.onOpenQuote();}else window.open(adminPath("orders",orderId),"_blank","noopener,noreferrer");
  }}>{quoteContact.isError?"Tentar novamente":quoteContact.isPending?"Verificando…":quoteContact.data==="resend"?"Reencaminhar orçamento":quoteContact.data==="forward"?"Encaminhar orçamento":"Preencher orçamento"}</AdminButton>:null;
  const quoteContactFeedback=quoteContactBlocked?<div className="flex items-center gap-2" role="status"><div className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground"><LockKeyhole size={15}/> Orçamento pendente</div>{quoteContactAction}</div>:null;
  const [state, setState] = useState<State>({ status: "loading" });
  const [orderRecipients,setOrderRecipients] = useState<Recipient[]>([]);
  const [chosenRecipient,setChosenRecipient] = useState<Recipient|null>(null);
  const [starting, setStarting] = useState(false);
  const [embeddedReadiness, setEmbeddedReady] = useState<"loading" | "conversation" | "fallback">("loading");
  const embeddedReady = embeddedReadiness !== "loading";
  const conversationVisible = state.status === "ready" && embeddedReadiness === "conversation";
  const [embeddedSlow, setEmbeddedSlow] = useState(false);
  // Do not hide the entire inbox forever if its readiness callback never fires.
  useEffect(() => {
    if (!open || state.status !== "ready" || embeddedReady) {
      setEmbeddedSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setEmbeddedSlow(true), 12000);
    return () => window.clearTimeout(timer);
  }, [open, state.status, state.status === "ready" ? state.conversationId : "", embeddedReady]);
  const [startError, setStartError] = useState("");
  const startGateRef = useRef(false);
  // Retain the idempotency key across a retry of the same first message.
  const firstSendIdRef = useRef<{ key: string; id: string } | null>(null);
  const [newOrder, setNewOrder] = useState<{ customerId: string | null; customerLookup?: Promise<string | null>; key: string; conversationId?: string } | null>(null);
  const newOrderGateRef = useRef(false);

  const chooseOrderRecipient=useCallback(async(recipient:Recipient)=>{
    if(!open||!orderId||!canViewInbox||organizationId!==activeOrganizationId)return;
    setChosenRecipient(recipient);
    setState({status:"loading",message:"Abrindo a conversa selecionada..."});setEmbeddedReady("loading");
    try{
      const found=await operateUnionWhatsAppInbox(organizationId,crypto.randomUUID(),"os_join",{
        service_order_id:orderId,
        ...(signatureLink?{signature_invite:true}:{}),
        ...(recipient.kind==="linked"
          ?{linked_conversation_id:recipient.conversation_id}
          :{registered_phone_field:recipient.field||"whatsapp",entity_contact_id:recipient.entity_contact_id}),
      });
      if(found.found&&found.conversation_id){
        if(signatureLink&&found.signature_next_action==="assume")await operateUnionWhatsAppInbox(organizationId,found.conversation_id,"assume");
        setState({status:"ready",conversationId:found.conversation_id,
          participating:found.participating===true,responsibleName:found.responsible_name,shortcutToken:found.shortcut_token});
      }else{
        setState({status:"empty",canStart:found.can_start===true,
          message:found.can_start
            ?"Este número ainda não possui conversa no WhatsApp da empresa."
            :"Não foi possível iniciar atendimento com este contato.",
          phone:recipient.phone,contactName:recipient.name,shortcutToken:found.shortcut_token});
      }
    }catch(error){
      setState({status:"error",
        message:systemErrorMessage(error,"Não foi possível abrir a conversa deste contato.")});
    }
  },[open,orderId,canViewInbox,organizationId,activeOrganizationId,signatureLink]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const set = (value: State) => { if (!cancelled) setState(value); };
    set({ status: "loading", message: source.kind==="order" ? "Consultando os números da OS..." : "Carregando atendimento..." });
    setOrderRecipients([]);
    setChosenRecipient(null);
    setEmbeddedReady("loading");
    setStartError("");
    firstSendIdRef.current = null;

    if (organizationId !== activeOrganizationId || !canViewInbox) {
      set({ status: "unauthorized", message: "Você não possui acesso aos atendimentos WhatsApp desta empresa." });
      return () => { cancelled = true; };
    }

    // Download the chat UI while the authorized server lookup is in flight,
    // rather than starting this large import only after the join completes.
    void preloadEmbeddedWhatsAppConversation().catch(() => undefined);

    if (source.kind==="conversation") {
      set({status:"ready",conversationId:source.conversationId});
      return () => { cancelled = true; };
    }
    if(source.kind==="order"){
      // Escolher uma pessoa ANTES de entrar na conversa. O backend valida
      // cada opção contra os números cadastrados ou a tabela de vínculos.
      void operateUnionWhatsAppInbox(organizationId,crypto.randomUUID(),
        "order_recipients",{service_order_id:source.orderId})
        .then(result=>{
          if(cancelled)return;
          const allRecipients=result.recipients||[];
          const signaturePhones=source.signatureRecipientPhone?phoneCandidates(source.signatureRecipientPhone):null;
          const recipients=signaturePhones?allRecipients.filter((item:Recipient)=>phoneCandidates(item.phone).some(phone=>signaturePhones.includes(phone))):allRecipients;
          setOrderRecipients(recipients);
          // Não pedir escolha quando há apenas um número de destino.
          // A API retorna números normalizados e únicos, evitando repetir
          // o telefone do cadastro caso ele também tenha sido vinculado à OS.
          const preferred=source.preferredRecipient;
          const matching=preferred && recipients.find((item:Recipient)=>
            item.kind===preferred.kind && item.phone===preferred.phone &&
            (item.kind==="linked"
              ? item.conversation_id===preferred.conversation_id
              : item.field===preferred.field && item.entity_contact_id===preferred.entity_contact_id));
          const mobileMatching=source.preferredConversationId && recipients.find((item:Recipient)=>item.conversation_id===source.preferredConversationId);
          if(matching||mobileMatching)void chooseOrderRecipient(matching||mobileMatching!);
          else if(recipients.length>1)set({status:"choosing",recipients});
          else if(recipients.length===1)void chooseOrderRecipient(recipients[0]);
          else set({status:"empty",canStart:false,
            message:"Esta OS não possui número WhatsApp cadastrado ou vinculado."});
        }).catch(error=>{
          if(!cancelled)set({status:"error",
            message:systemErrorMessage(error,"Não foi possível consultar os números da OS.")});
        });
      return ()=>{cancelled=true;};
    }
    const candidates = phoneCandidates(phone);
    if (!candidates.length) {
      set({ status: "empty", message: "O cliente não possui um WhatsApp válido para localizar o histórico.", canStart: false });
      return () => { cancelled = true; };
    }

    void (async () => {
      try {
        // Resolve the registered contact on the server before sharing a thread.
        // The browser's phone is never used to authorize access.
        const found = await operateUnionWhatsAppInbox(
          organizationId, crypto.randomUUID(),
          source.kind==="order" ? "os_join" : "contact_join",
          source.kind==="order" ? { service_order_id: source.orderId } : source.pbxPhone ? {pbx_phone:candidates[0]} : {
            entity_id: source.entityId,
            entity_contact_id: source.entityContactId,
            customer_id: source.customerId,
          },
        );
        if (cancelled) return;
        if (found.found && found.conversation_id) {
          set({ status: "ready", conversationId: found.conversation_id,
            participating: found.participating === true, responsibleName: found.responsible_name,shortcutToken:found.shortcut_token });
        } else {
          set({ status: "empty", message: found.can_start === false
            ? "O cliente não possui um WhatsApp válido para iniciar o atendimento."
            : "Este cliente ainda não possui uma conversa no WhatsApp da empresa.",
            canStart: found.can_start === true,phone:candidates[0],contactName:customerName,shortcutToken:found.shortcut_token });
        }
      } catch (error) {
        set({ status: "error", message: systemErrorMessage(error, "Não foi possível abrir o atendimento WhatsApp.") });
      }
    })();

    return () => { cancelled = true; };
  }, [open, organizationId, phone, sourceKey, activeOrganizationId, canViewInbox,chooseOrderRecipient]);

  // Refresh recipients only on an actual CRM contact change, without rejoining
  // the current thread or fetching messages / checking WuzAPI again.
  useEffect(() => {
    if (!open || !orderId || !canViewInbox || organizationId !== activeOrganizationId || signatureLink) return;
    let cancelled = false;
    let revision = 0;
    const refreshRecipients = (event: Event) => {
      if ((event as CustomEvent<{ organizationId?: string }>).detail?.organizationId !== organizationId) return;
      const request = ++revision;
      void operateUnionWhatsAppInbox(organizationId, crypto.randomUUID(), "order_recipients", { service_order_id: orderId })
        .then(result => {
          if (cancelled || request !== revision) return;
          const recipients = result.recipients || [];
          setOrderRecipients(recipients);
          setState(current => current.status === "choosing" ? { status: "choosing", recipients } : current);
        }).catch(() => undefined);
    };
    window.addEventListener("union:registration-contacts-changed", refreshRecipients);
    return () => {
      cancelled = true;
      window.removeEventListener("union:registration-contacts-changed", refreshRecipients);
    };
  }, [open, orderId, canViewInbox, organizationId, activeOrganizationId,signatureLink]);

  const openNewOrder = () => {
    if (!canCreateOrder || !canViewInbox || organizationId !== activeOrganizationId ||
        newOrderGateRef.current || newOrder) return;
    newOrderGateRef.current = true;
    const customerId = source.kind === "conversation" ? null : source.customerId || null;
    const customerLookup = !customerId && state.status === "ready" && hasPermission("customers.view")
      ? operateUnionWhatsAppInbox(organizationId, state.conversationId, "customer_match", {customer_id_only:true})
        .then(found => !found.ambiguous ? found.matched_customer_id || found.customer?.id || null : null).catch(()=>null)
      : undefined;
    setNewOrder({ customerId, customerLookup, key: crypto.randomUUID(), conversationId: state.status==="ready" ? state.conversationId : undefined });
    newOrderGateRef.current = false;
  };

  const sendFirstMessage = async (message: string, attachment?:File|null, orderAttachment?:WhatsAppOrderAttachment|null) => {
    // Opening the draft never writes a conversation. Only an explicit send does.
    // Com o orçamento pendente, só documentos e mídias da própria OS, sem texto ou legenda.
    if ((quoteContactBlocked && (!attachment || !orderAttachment || message.trim())) || source.kind==="conversation" || startGateRef.current || state.status!=="empty" ||
        !state.canStart || (!message.trim() && !attachment) || message.length>3900 ||
        organizationId!==activeOrganizationId || !canViewInbox)return;
    const number=phoneCandidates(state.phone||chosenRecipient?.phone||phone)[0];
    if(!number)return;
    const key=JSON.stringify([number,message,attachment?.name,attachment?.size,attachment?.type,attachment?.lastModified]);
    if(firstSendIdRef.current?.key!==key)
      firstSendIdRef.current={key,id:crypto.randomUUID()};
    startGateRef.current=true;
    setStarting(true);
    setStartError("");
    try {
      // The server's "start" action already checks WuzAPI, and only creates
      // an attendance/protocol after it confirms the first message delivery.
      const name=(state.contactName||chosenRecipient?.name||customerName).trim();
      const conversationId=attachment
        ? await startUnionWhatsAppWithFirstAttachment(organizationId,number,name,message,attachment,firstSendIdRef.current.id,state.shortcutToken,orderId||undefined,orderAttachment)
        : await startUnionWhatsAppWithFirstMessage(organizationId,number,name,message,firstSendIdRef.current.id,confirmNotification,undefined,state.shortcutToken,orderId||undefined);
      firstSendIdRef.current=null;
      if(signatureLink)setNotificationSent(true);
      setEmbeddedReady("loading");
      setState({status:"ready",conversationId,shortcutToken:state.shortcutToken});
    }catch(reason){
      setStartError(systemErrorMessage(reason,"Não foi possível enviar a primeira mensagem."));
    }finally{
      startGateRef.current=false;
      setStarting(false);
    }
  };

  const canDetach=!compactWindow && source.kind==="order" && !source.onNotificationSent && !signatureLink && !detached && Boolean(onDetach)
    && organizationId===activeOrganizationId && canViewInbox;
  const detachOrder=()=>{
    if(!canDetach || source.kind!=="order")return;
    // A stable window name prevents duplicate floating windows for each OS.
    // Browsers can ignore "resizable=no" (an advisory feature, not a lock).
    // The actual window is opened synchronously inside the operator's click.
    const popup=window.open(detachedWhatsAppOrderUrl(context),
      detachedWhatsAppPopupName(),
      "popup=yes,width=1120,height=850,resizable=no,scrollbars=yes");
    if(!popup){
      notifyAdmin("O navegador bloqueou a janela. Permita pop-ups da Union World e tente novamente.","error");
      return;
    }
    onDetach?.(popup,signatureLink?currentSignatureDraft():undefined,documentOptions);
    popup.focus();
    onClose();
  };
  const headerActions=<>
    {signatureLink&&<><AdminButton variant="secondary" size="sm" onClick={()=>setShowSignatureQr(value=>!value)}><QrCode size={15}/> {showSignatureQr?"Ocultar QR":"Mostrar QR"}</AdminButton><AdminButton variant="secondary" size="sm" onClick={()=>void navigator.clipboard.writeText(signatureLink).then(()=>notifyAdmin("Link copiado.","success")).catch(()=>notifyAdmin("Não foi possível copiar o link.","error"))}><ClipboardCopy size={15}/> Copiar link</AdminButton></>}
    {canDetach && <AdminButton variant="secondary" size="sm" className="admin-desktop-window-control hidden md:inline-flex" aria-label="Destacar janela"
      title="Abrir o Atendimento WhatsApp em uma janela independente"
      disabled={documentsLoading}
      onClick={detachOrder}>
      <ExternalLink size={15}/> <span>Destacar janela</span>
    </AdminButton>}
    {detached && onReintegrate && <AdminButton variant="secondary" size="sm"
      title="Reintegrar o atendimento ao modal na OS"
      onClick={()=>onReintegrate(chosenRecipient,signatureLink?currentSignatureDraft():undefined)}>
      <PanelTop size={15}/> Reintegrar ao CRM
    </AdminButton>}

  </>;
  const content=<>
    {state.status === "loading" ? <div className="flex h-full items-center justify-center">
      <LoadingState text={state.message || "Consultando números..."} delayMs={0} />
    </div> : state.status === "choosing" ? <div className="flex min-h-0 h-full flex-col items-center overflow-y-auto px-4 py-6 sm:px-6">
      <div className="w-full max-w-2xl">
        <h3 className="text-base font-bold text-foreground">Escolha com quem falar sobre esta OS</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Selecione o número para abrir o atendimento. Cada contato mantém a própria conversa e seu histórico.
        </p>
        <div className="mt-5 grid gap-3">
          {state.recipients.map((recipient,index)=><button key={recipient.kind+":"+recipient.phone+":"+(recipient.conversation_id||recipient.field||index)}
            type="button" onClick={()=>void chooseOrderRecipient(recipient)}
            className="group flex w-full min-w-0 items-center gap-3 rounded-xl border border-border bg-card px-3 py-3.5 text-left transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:px-4">
            <WhatsAppContactAvatar name={recipient.name} size="list"
              identity={recipient.account_phone&&recipient.chat_jid
                ? {organizationId,accountPhone:recipient.account_phone,chatJid:recipient.chat_jid,
                    conversationId:recipient.conversation_id||null}
                : null} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 truncate text-sm font-bold text-foreground">{recipient.name}</span>
                <span className={recipient.kind==="linked"
                  ?"shrink-0 rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-bold text-primary"
                  :"shrink-0 rounded-md bg-muted px-2 py-0.5 text-[10px] font-bold text-muted-foreground"}>
                  {recipient.kind==="linked" ? "Vinculado" : recipient.entity_contact_id ? "Contato adicional" : "Cadastro"}
                </span>
              </span>
              <span className="mt-1 block text-sm text-muted-foreground">{formatWhatsAppPhone(recipient.phone)}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{recipient.kind==="linked"
                ?"Número vinculado à OS" : recipient.entity_contact_id ? "Contato adicional do cadastro" : recipient.field==="phone" ? "Telefone do cadastro" : "WhatsApp do cadastro"}</span>
            </span>
            <WhatsAppBrandIcon size={21} className="shrink-0 text-[#25D366]" />
          </button>)}
        </div>
      </div>
    </div> : state.status === "ready" ? <div className="flex h-full min-h-0 flex-col">
      {conversationVisible && state.participating && <div role="status" className="flex shrink-0 items-center gap-2 border-b border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-800 dark:border-sky-900 dark:bg-sky-950/45 dark:text-sky-200">
        <span className="h-2 w-2 shrink-0 rounded-full bg-sky-500" />
        <span>{state.responsibleName ? `Atendimento com ${state.responsibleName}.` : "Atendimento com outro operador."} Você entrou como <strong>Participando</strong>, sem alterar o responsável.</span>
      </div>}
      <div className="relative min-h-0 flex-1">
        {!embeddedReady && !embeddedSlow && <div role="status" aria-live="polite" className="absolute inset-0 z-10 flex items-center justify-center bg-card">
          <LoadingState text="Carregando atendimento..." delayMs={0} />
        </div>}
        {embeddedSlow && !embeddedReady && <div role="status" className="absolute inset-x-0 top-0 z-20 border-b border-amber-300 bg-amber-50 px-3 py-2 text-center text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">O atendimento está demorando para carregar. Exibindo o módulo para permitir identificar o problema.</div>}
        <div className={`h-full min-h-0 ${embeddedReady || embeddedSlow ? "" : "invisible"}`}>
        <Suspense fallback={null}>
          <EmbeddedWhatsAppConversation
            key={state.conversationId}
            embedded
            embeddedFullControls
            compactSignatureControls={Boolean(signatureLink)}
            detachedWindow={detached}
            initialConversationId={state.conversationId}
            shortcutToken={state.shortcutToken}
            initialMessage={source.kind==="order"&&!notificationSent?source.initialMessage:undefined}
            onNotificationSent={source.kind==="order"&&(source.onNotificationSent||signatureLink)&&!notificationSent?confirmNotification:undefined}
            onEmbeddedReady={setEmbeddedReady}
            onChangeRecipient={source.kind==="order" && orderRecipients.length>1 && !signatureLink
              ? ()=>{setEmbeddedReady("loading");setChosenRecipient(null);setState({status:"choosing",recipients:orderRecipients});}
              : undefined}
            onEmbeddedNewOrder={!signatureLink && canCreateOrder && organizationId===activeOrganizationId && canViewInbox ? openNewOrder : undefined}
            embeddedNewOrderDisabled={Boolean(newOrder)}
            sourceOrderId={source.kind==="order"?source.orderId:undefined}
            orderContactBlocked={quoteContactBlocked} orderContactFeedback={quoteContactAction}
            orderDocumentOptions={documentOptions}
            orderDocumentsLoading={documentsLoading}
            onPrepareOrderDocument={source.kind==="order" ? source.prepareDocument : undefined}
            onBack={onClose}
            onConfigure={() => {
              onClose();
              navigate(adminPath("tools", "union-whatsapp", "configuracoes"));
            }}
          />
        </Suspense>
        </div>
      </div>
    </div> : source.kind!=="conversation" && !signatureLink && state.status==="empty" && state.canStart ? <Suspense fallback={<div className="flex h-full items-center justify-center"><LoadingState text="Carregando atendimento..." delayMs={0} /></div>}>
      <EmbeddedWhatsAppConversation
        key={state.phone || chosenRecipient?.phone || phone}
        embedded
        embeddedFullControls
        detachedWindow={detached}
        initialMessage={source.kind==="order"&&!notificationSent?source.initialMessage:undefined}
        onEmbeddedNewOrder={!signatureLink && canCreateOrder && organizationId===activeOrganizationId && canViewInbox ? openNewOrder : undefined}
            embeddedNewOrderDisabled={Boolean(newOrder)}
            sourceOrderId={source.kind==="order"?source.orderId:undefined}
            orderContactBlocked={quoteContactBlocked} orderContactFeedback={quoteContactAction}
            orderDocumentOptions={documentOptions}
        orderDocumentsLoading={documentsLoading}
        onPrepareOrderDocument={source.kind==="order"?source.prepareDocument:undefined}
        shortcutToken={state.shortcutToken}
        embeddedDraft={{
          phone:state.phone || chosenRecipient?.phone || phone,
          name:state.contactName || chosenRecipient?.name || customerName,
          avatarIdentity:chosenRecipient?.account_phone && chosenRecipient.chat_jid ? {organizationId,accountPhone:chosenRecipient.account_phone,chatJid:chosenRecipient.chat_jid,conversationId:null} : null,
          starting,error:startError,onSend:sendFirstMessage,onEditMessage:()=>setStartError(""),
        }}
        onChangeRecipient={orderRecipients.length>1
          ? ()=>{firstSendIdRef.current=null;setChosenRecipient(null);setState({status:"choosing",recipients:orderRecipients});}
          : undefined}
        onBack={onClose}
        onConfigure={()=>{onClose();navigate(adminPath("tools","union-whatsapp","configuracoes"));}}
      />
    </Suspense> : state.status === "empty" && state.canStart && quoteContactBlocked ? <div className="mt-auto border-t border-border p-3">{quoteContactFeedback}</div> : state.status === "empty" && state.canStart ? <WhatsAppDraftConversation
      organizationId={organizationId}
      shortcutToken={state.shortcutToken}
      phone={state.phone || chosenRecipient?.phone || phone}
      name={state.contactName || chosenRecipient?.name || customerName}
      starting={starting}
      error={startError}
      onEditMessage={()=>setStartError("")}
      initialMessage={source.kind==="order"&&!notificationSent?source.initialMessage:undefined}
      onSend={sendFirstMessage}
      onChangeRecipient={source.kind==="order" && orderRecipients.length>1 && !signatureLink
        ? ()=>{firstSendIdRef.current=null;setChosenRecipient(null);setState({status:"choosing",recipients:orderRecipients});}
        : undefined}
    /> : <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <p className="max-w-md text-sm text-muted-foreground">{state.message}</p>
      {source.kind==="order" && orderRecipients.length>0 && state.status==="error" && <AdminButton
        variant="secondary" size="sm" onClick={()=>setState({status:"choosing",recipients:orderRecipients})}>
        Voltar aos números
      </AdminButton>}
      {startError && <p role="alert" className="max-w-md text-sm text-destructive">{startError}</p>}
    </div>}
  {newOrder && <Suspense fallback={<AdminDialog open onClose={()=>setNewOrder(null)} title="Nova OS" preparing preparingText="Carregando Nova OS..." floating showOverlay={false} minimizable={false}>{null}</AdminDialog>}>
    <EmbeddedNewOrder
      key={newOrder.key}
      initialOrderId="new"
      initialCustomerId={newOrder.customerId}
      initialCustomerLookup={newOrder.customerLookup}
      organizationIdOverride={organizationId}
      detailOnly
      embeddedCreate
      onEmbeddedClose={() => setNewOrder(null)}
      onEmbeddedCreated={(orderId:string) => {
        const conversationId=newOrder.conversationId;
        setNewOrder(null);
        if(!conversationId){notifyAdmin("OS criada com sucesso.", "success");return;}
        void operateUnionWhatsAppInbox(organizationId,conversationId,"order_created_link",{service_order_id:orderId})
          .then(result=>{
            window.dispatchEvent(new CustomEvent("union:whatsapp-order-linked",{detail:{organizationId,conversationId,orderId,sameRegisteredNumber:result.same_registered_number}}));
            notifyAdmin(result.same_registered_number?"OS criada com sucesso.":"OS criada e vinculada ao atendimento.","success");
          })
          .catch(reason=>notifyAdmin("OS criada, mas o vínculo com a conversa ficou pendente: "+systemErrorMessage(reason,"Tente vincular a OS."),"error"));
      }}
    />
  </Suspense>}
  </>;
  const conversationBody=signatureLink?<div ref={signatureBodyRef} className="flex h-full min-h-0 flex-col overflow-hidden md:flex-row">{showSignatureQr&&<aside className="flex shrink-0 flex-col items-center gap-2 border-b border-border bg-card p-3 md:w-60 md:border-b-0 md:border-r md:justify-center"><p className="text-xs font-semibold">Assinatura do documento</p><div className="rounded-md bg-white p-2"><QRCodeSVG value={signatureLink} size={168} level="M" marginSize={2}/></div></aside>}<div className="min-h-0 min-w-0 flex-1 overflow-hidden">{content}</div></div>:content;
  return detached
    ? <section className="admin-crm flex h-dvh min-h-0 w-full flex-col overflow-hidden bg-card text-foreground"
        data-whatsapp-detached-order={orderId}>
        <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-sm font-bold">Atendimento WhatsApp</span>
            <span className="hidden rounded-md bg-primary/10 px-2 py-1 text-[10px] font-semibold text-primary sm:inline-flex">
              Janela destacada
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            <button type="button" aria-label="Fechar janela destacada"
              title="Fechar somente esta janela; não finalizar atendimento"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
              <X size={17}/>
            </button>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-hidden">{conversationBody}</main>
      </section>
    : <AdminDialog
        open={open} onClose={onClose} title="Atendimento WhatsApp"
        draggable={!compactWindow} floating={!compactWindow} modal={!compactWindow} hideHeader={compactWindow && conversationVisible && !signatureLink} headerActions={headerActions} minimizable={!compactWindow}
        className="!h-[min(80dvh,760px)] !min-h-0 !w-[calc(100vw-1rem)] !max-w-[1080px] sm:!w-[calc(100vw-2rem)] max-md:!left-0 max-md:!right-0 max-md:!top-[var(--admin-shell-header-height,4rem)] max-md:!bottom-0 max-md:!h-[calc(100dvh-var(--admin-shell-header-height,4rem))] max-md:!max-h-none max-md:!w-screen max-md:!max-w-none max-md:!translate-x-0 max-md:!translate-y-0 max-md:!rounded-none max-md:!border-0 max-md:!shadow-none"
        bodyClassName="!flex !min-h-0 !flex-col !overflow-hidden !p-0">
        {conversationBody}
      </AdminDialog>;
}

/** Reusable WhatsApp launcher for verified OS, registration, customer and thread contexts. */
export function useWhatsAppConversationModal() {
  const [context,setContext]=useState<WhatsAppModalContext|null>(null);
  const openWhatsAppConversation=useCallback((next:WhatsAppModalContext)=>{
    // If the detached popup is alive, the OS toolbar always routes its
    // WhatsApp button to that same popup, even across OS route unmounts.
    if(next.source.kind==="order" && !next.source.onNotificationSent && !next.source.signatureLink && reuseDetachedWhatsAppWindow(next)){
      setContext(null);
      return;
    }
    setContext(next);
  },[]);
  const closeWhatsAppConversation=useCallback(()=>setContext(null),[]);
  const detachWhatsAppConversation=useCallback((popup:Window,draft?:string,options?:Array<{id:string;label:string}>)=>{
    if(!context || context.source.kind!=="order")return;
    registerDetachedWhatsAppWindow(popup,{...context,source:{...context.source,documentOptions:options??context.source.documentOptions,initialMessage:context.source.signatureLink?draft??context.source.initialMessage:context.source.initialMessage}});
    setContext(null);
  },[context]);

  // Registered at the module-level window manager so its state survives
  // navigation to another OS. This hook only handles restoring the UI.
  useEffect(()=>addDetachedReattachListener(next=>setContext(next)),[]);

  return {
    isWhatsAppModalOpen:Boolean(context),
    openWhatsAppConversation,
    closeWhatsAppConversation,
    whatsAppModal:context ? <WhatsAppConversationModal
      key={context.source.kind==="conversation" ? context.source.conversationId
        : context.source.kind==="order" ? context.source.orderId+(context.source.signatureLink?":signature:"+context.source.signatureLink:"")
        : context.source.entityContactId || context.source.entityId || context.source.customerId || context.source.phone}
      open context={context} onClose={closeWhatsAppConversation}
      onDetach={context.source.kind==="order" ? detachWhatsAppConversation : undefined}/> : null,
  };
}
