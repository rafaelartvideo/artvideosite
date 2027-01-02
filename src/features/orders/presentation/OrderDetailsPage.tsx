import { loadOrderPrintEquipmentPhotos } from "../application/loadOrderPrintEquipmentPhotos";
import { isFlowSituation } from "@/features/service-types/domain/situation-flow.mjs";
import {probeLocalPrintStation} from "@/features/print-center/domain/printer-preference";
import {useLabelDestinationDialog} from "@/features/print-center/presentation/useLabelDestinationDialog";
import { readSignatureEmployeeCpf } from "@/features/documents/infrastructure/signature-employee-cpf.repository";
import type { ReactNode } from "react";
import { useCompanySettingsQuery } from "@/features/settings/presentation/useCompanySettingsQuery";
import { hasPendingEquipment } from "../domain/order-provisional-equipment";

import { fiscalSourcePdfFilename } from "@/features/fiscal/domain/fiscal-source-filename.mjs";
import { WhatsAppBrandIcon } from "@/shared/ui/icons/WhatsAppBrandIcon";
import { getOrderStatusBadgeClass } from "../domain/order-status-palette";
import { STATUS_TONE_CLASSES } from "@/shared/domain/status-tone";
import { resolveMediaStorageUrl } from "@/shared/infrastructure/media.repository";
import { supabase } from "@/lib/supabase";
import { listOrderCommercialItems } from "../infrastructure/order-commercial-items.repository";
import { listOrderServiceTasks } from "../infrastructure/order-service-tasks.repository";
import { readOrderQuote } from "../infrastructure/order-quote.repository";
import { isPrintableQuoteStatus } from "../domain/order-quote-document-availability";
import { readCrmMediaRotations } from "@/shared/application/useCrmImageRotation";
import { rotatePhotoFile } from "@/shared/application/upload-file-optimizer";
import { listOrderQuotePhotos } from "../infrastructure/order-quote-photos.repository";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { generatedFileName } from "@/shared/domain/generated-file-name";
import { getOrderChecklist } from "@/features/checklists/infrastructure/checklists.repository";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router";
import { ChevronDown, Download, FileText, Link2, Mail, PackagePlus, Phone, Printer, Tag, Timer } from "lucide-react";
import { AdminButton, AdminDialog, AdminIconButton, AdminPage, AdminStickyToolbar, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { StatusBadge } from "@/shared/ui/admin/AdminFeedback";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { OrderChecklistsPage } from "@/features/checklists/presentation/OrderChecklistsPage";
import { OrderChecklistToolbarButton } from "@/features/checklists/presentation/OrderChecklistToolbarButton";
import { OrderDetailsActions } from "./OrderDetailsActions";
import { OrderOpeningMetricsDialog } from "./OrderOpeningMetricsDialog";
import { OrderCustomerDetailsSection, OrderDetailsContent, OrderEquipmentDetailsSection } from "./OrderDetailsContent";
import { OrderDetailSectionTabs } from "./OrderDetailSectionTabs";
import { UniOrderEntry } from "@/features/union-ai/presentation/UniToolPage";
import { OrderHistoryPage } from "./OrderHistoryPage";
import { OrderDocumentsPage } from "./OrderDocumentsPage";
import { OrderSignatureRequestDialog } from "./OrderSignatureRequestDialog";
import { OrderTerminalExitDialog } from "./OrderTerminalExitDialog";
import { isAwaitingDisposal, isAwaitingUnrepairedReturn, type OrderTerminalOutcome, type UnrepairedReturnAttempt } from "../infrastructure/order-terminal-exit.repository";
import { isLegacyRejectedQuoteReturn, isOrderTerminalDocumentVisible } from "../domain/order-terminal-document-visibility";
import { getSignedSignatureDocument, listOrderSignatureRequests } from "@/features/documents/infrastructure/document-signatures.repository";
import { signatureRequestCreationFeedback } from "@/features/documents/domain/document-signature-feedback.mjs";
import { SignatureQrDialog } from "./SignatureQrDialog";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { OrderSituationRecordsPage } from "./OrderSituationRecordsPage";
import { OrderPartRequestsSection } from "./OrderPartRequestsSection";
import { OrderSolutionSummary } from "./OrderSolutionSummary";
import { OrderLifecycleTag } from "./OrderLifecycleTag";
import { OrderSolutionRecordsPage } from "./OrderSolutionRecordsPage";
import { OrderUndoSolutionDialog } from "./OrderUndoSolutionDialog";
import { OrderFinancialSummary } from "./OrderFinancialSummary";
import { OrderReturnFinancialSummary } from "./OrderReturnFinancialSummary";
import { OrderFiscalPreviewButton } from "@/features/fiscal/presentation/OrderFiscalPreviewButton";
import { fiscalWorkspaceCall } from "@/features/fiscal/infrastructure/fiscal-workspace.repository";
type OrderFiscalFile = {id:string;model:"55"|"NFSE";number:string};
import { useAuth } from "@/lib/auth";
import { OrderLogisticsSection } from "@/features/field-tracking/presentation/LogisticsJobsWorkspace";
import { ServiceOrderSlaCards } from "./ServiceOrderSlaCards";
import { OrderProductsServicesSection } from "./OrderProductsServicesSection";
import { OrderReturnSwitcher } from "./OrderReturnsPanel";
import { OrderReturnDiagnosisGate } from "./OrderReturnDiagnosisGate";
import { OrderQuoteWorkspace } from "./OrderQuoteWorkspace";
import { OrderQuoteStatusBadge, situationMatchesQuoteStatus, type OrderQuoteStatus } from "./OrderQuoteStatusBadge";
import { preloadEmbeddedWhatsAppConversation, useWhatsAppConversationModal } from "@/features/whatsapp-channels/presentation/WhatsAppConversationModal";
import { notifyPhoneCallIntegration, phoneContactLinks } from "../domain/order-contact-actions";
import { PRINT_TEMPLATE_TYPE_LABELS, type PrintTemplate } from "@/features/documents/domain/print-template";
import { buildOrderPrintDocumentHtml, openPrintWindow } from "@/features/documents/domain/order-print-document";
import { freezeOrderPrintPdf } from "@/features/documents/domain/order-print-pdf-freeze";
import { printPdfDirect } from "@/features/print-center/application/document-print-direct";
import { loadPublicTrackingPrint } from "@/features/service-tracking/application/public-tracking-print";
import { buildServiceTrackingUrl } from "@/features/service-tracking/domain/service-tracking-link.mjs";
import { orderLabelHeading } from "../domain/order-label-print";
import { createWarrantyCertificatePdfFile, issueWarrantyCertificate, loadWarrantyCertificate } from "../application/order-warranty";
import { loadPrintTemplateEditorValue } from "@/features/documents/infrastructure/documents.repository";
import { sendOrderDocumentEmail } from "@/features/documents/infrastructure/order-document-email.repository";
import { getCompanyPrintContext } from "@/features/settings/infrastructure/company-settings.repository";
import { useOrderPrintTemplates } from "../application/useOrderPrintTemplates";
import { useOrderSituationVisits } from "../application/useOrderSituationVisits";
import { useEffectiveOrderRules } from "../application/useOrganizationOrderRules";
import type { useOrderDetails } from "../application/useOrderDetails";
import type { useOrderImages } from "../application/useOrderImages";
import type { useOrderHistory } from "../application/useOrderHistory";
import type { useOrderSituationDocuments } from "../application/useOrderSituationDocuments";
import type { useOrderListMutations } from "../application/useOrderListMutations";
import type { useOrderPartRequests } from "../application/useOrderPartRequests";
import type { useOrderResolution } from "../application/useOrderResolution";
import type { useOrderCompletion } from "../application/useOrderCompletion";
import type { useOrdersWorkspace } from "../application/useOrdersWorkspace";

const ORDER_EMAIL_ACTION_VISIBLE = false;

type PermissionCheck = (permission: string) => boolean;
type OrderDetailSubpage = "history" | "documents" | "part-requests" | "sla-records" | "checklists";

type Props = {
  visible: boolean;
  transitionPending?: boolean;
  initialSection?: "details" | "products-services";
  userId?: string;
  profileName?: string | null;
  workspace: ReturnType<typeof useOrdersWorkspace>;
  details: ReturnType<typeof useOrderDetails>;
  history: ReturnType<typeof useOrderHistory>;
  documents: ReturnType<typeof useOrderSituationDocuments>;
  routeSubpage?: string | null;
  onOpenSubpage: (subpage: OrderDetailSubpage) => void;
  onCloseSubpage: () => void;
  images: ReturnType<typeof useOrderImages>;
  partRequests: ReturnType<typeof useOrderPartRequests>;
  resolution: ReturnType<typeof useOrderResolution>;
  completion: ReturnType<typeof useOrderCompletion>;
  mutations: ReturnType<typeof useOrderListMutations>;
  hasPermission: PermissionCheck;
  usedItemsTotal: number;
  formatDate: (value?: string | null, time?: boolean) => string;
  formatState: (state: unknown) => string;
  formatSolvedAt: (value: string) => string;
  formatCurrency: (value: number) => string;
  getSituations: (serviceTypeId: string, currentSituationId?: string, currentSituation?: any) => any[];
  getSla: (serviceTypeId?: string, situationId?: string, relatedSituation?: any) => any;
  onEdit: (order: any) => void;
  equipmentEditor?: ReactNode;
  onReceiveEquipment?: (order: any) => void;
  receivingLoading?: boolean;
  onClose?: () => void;
  monitorView?: boolean;
  monitorContact?: {
    phone?: string | null;
    whatsapp?: string | null;
    email?: string | null;
    owner_name?: string | null;
    owner_user_id?: string | null;
  } | null;
};

export function OrderDetailsPage(props: Props) {
  const navigate = useNavigate();
  const {
    visible, transitionPending = false, initialSection = "details", userId, profileName, workspace, details, history, documents, routeSubpage, onOpenSubpage, onCloseSubpage, images, partRequests,
    resolution, completion, mutations, hasPermission, usedItemsTotal: detailUsedItemsTotal,
    formatDate: fmtDate, formatState: stateLabel, formatSolvedAt,
    formatCurrency, getSituations: getSituationsForType, getSla: getSlaForOrder,
    onEdit: openEdit, onClose, monitorView = false, monitorContact = null,
  } = props;
  const queryClient = useQueryClient();
  const { activeOrganization, activeOrganizationId, hasModule, user } = useAuth();
  const labelDestination=useLabelDestinationDialog();
  const [labelPrinting,setLabelPrinting]=useState(false);
  const [printMenuOpen,setPrintMenuOpen]=useState(false);
  const [printingFiscalId,setPrintingFiscalId]=useState<string|null>(null);
  const [downloadingFiscalId,setDownloadingFiscalId]=useState<string|null>(null);
  const [printingTemplateId, setPrintingTemplateId] = useState<string | null>(null);
  const [downloadingTemplateId, setDownloadingTemplateId] = useState<string | null>(null);
  const [printingWarranty, setPrintingWarranty] = useState(false);
  const [emailingTemplateId, setEmailingTemplateId] = useState<string | null>(null);
  const [emailMessage, setEmailMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const [solutionRecordsOpen, setSolutionRecordsOpen] = useState(false);
  const [openingMetricsOrderId, setOpeningMetricsOrderId] = useState<string | null>(null);
  const { detail, detailUsedItems, detailSolutionImages, closeDetail } = details;
  const pendingEquipment = Boolean(detail && hasPendingEquipment(detail));
  const automaticFlowSettings = useCompanySettingsQuery(detail?.organization_id || activeOrganizationId);
  const [terminalOutcome,setTerminalOutcome] = useState<OrderTerminalOutcome|null>(null);
  const [terminalInitialReason,setTerminalInitialReason] = useState("");
  const [terminalInitialAttempt,setTerminalInitialAttempt] = useState<UnrepairedReturnAttempt|null>(null);
  const terminalOrderIdRef=useRef<string|null>(detail?.id||null);
  useEffect(()=>{
    const orderId=detail?.id||null;
    // Uma saída especial jamais deve ressurgir automaticamente ao abrir outra OS.
    if(!visible || terminalOrderIdRef.current!==orderId){setTerminalOutcome(null);setTerminalInitialAttempt(null);}
    terminalOrderIdRef.current=orderId;
  },[visible,detail?.id]);
  const [signaturePreferredDocType,setSignaturePreferredDocType] = useState<string|null>(null);
  const [detailSection, setDetailSection] = useState<"products-services" | "details">(initialSection);
  const [itemsOverview, setItemsOverview] = useState<{ total: number; pending: number; inProgress: number; completed: number } | null>(null);
  // Identidade estável: ao atualizar o badge, a aba Produtos e Serviços não
  // deve interpretar o callback como uma nova solicitação de carregamento.
  const handleItemsOverviewChange = useCallback((overview: { total: number; pending: number; inProgress: number; completed: number }) => {
    if (!detail?.id) return;
    const same = (previous: typeof overview | null | undefined) => Boolean(previous
      && previous.total === overview.total
      && previous.pending === overview.pending
      && previous.inProgress === overview.inProgress
      && previous.completed === overview.completed);
    queryClient.setQueryData<typeof overview>(
      ["orders", "items-overview", detail.organization_id || "none", detail.id],
      current => same(current) ? current : overview,
    );
    setItemsOverview(current => same(current) ? current : overview);
  }, [detail?.id, detail?.organization_id, queryClient]);
  // Apenas uma assinatura por OS: na aba de itens, a própria seção atualiza
  // o resumo. Na aba de detalhes, mantemos o badge sincronizado.
  useEffect(() => {
    if (!visible || !detail?.id || pendingEquipment || detailSection !== "details") return;
    let cancelled = false;
    const key = ["orders", "items-overview", detail.organization_id || "none", detail.id] as const;
    const refresh = async () => {
      try {
        const overview = await queryClient.fetchQuery({
          queryKey: key,
          staleTime: 90_000,
          queryFn: async () => {
            const [commercial, tasks] = await Promise.all([
              listOrderCommercialItems(detail.id), listOrderServiceTasks(detail.id),
            ]);
            const statuses = new Map(tasks.map(task => [task.item_id, task.status]));
            const services = commercial.filter(item => item.item_type !== "product");
            return {
              total: commercial.length,
              pending: services.filter(item => !statuses.has(item.id) || statuses.get(item.id) === "pending" || statuses.get(item.id) === "cancelled").length,
              inProgress: services.filter(item => statuses.get(item.id) === "in_progress").length,
              completed: services.filter(item => statuses.get(item.id) === "completed").length,
            };
          },
        });
        if (!cancelled) setItemsOverview(overview);
      } catch { if (!cancelled) setItemsOverview(null); }
    };
    const cached = queryClient.getQueryData<typeof itemsOverview>(key);
    if (cached) setItemsOverview(cached);
    void refresh();
    const channel = supabase.channel("os-items-badge:" + detail.id)
      .on("postgres_changes", { event: "*", schema: "public", table: "service_order_item_tasks", filter: "service_order_id=eq." + detail.id },
        () => {
          void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" }).then(refresh);
        })
      .subscribe();
    return () => { cancelled = true; void supabase.removeChannel(channel); };
  }, [visible, detail?.id, detailSection, pendingEquipment, queryClient]);

  const itemBadge = itemsOverview
    ? itemsOverview.pending > 0
      ? { label: itemsOverview.pending + " pendente" + (itemsOverview.pending > 1 ? "s" : ""), style: STATUS_TONE_CLASSES.pending.badge }
      : itemsOverview.inProgress > 0
        ? { label: itemsOverview.inProgress + " em andamento", style: STATUS_TONE_CLASSES.progress.badge }
        : itemsOverview.completed > 0
          ? { label: itemsOverview.completed + " concluído" + (itemsOverview.completed > 1 ? "s" : ""), style: STATUS_TONE_CLASSES.success.badge }
          : itemsOverview.total > 0
            ? { label: itemsOverview.total + " itens", style: "border-slate-500/30 bg-slate-500/10 text-muted-foreground" }
            : null
    : null;

  const { openWhatsAppConversation, closeWhatsAppConversation, whatsAppModal, isWhatsAppModalOpen } = useWhatsAppConversationModal();
  // Mantém compatibilidade com a permissão legada do atalho externo.
  const canOpenExternalWhatsApp = hasPermission("sac_digital.messages.send");
  const canUseWhatsAppModal = !monitorView && Boolean(detail?.organization_id) && hasPermission("whatsapp.inbox.view");
  // Code-only warm-up after the OS settles. No RPC, media download or conversation
  // prefetch; skip constrained connections and keep the initial OS load fast.
  useEffect(() => {
    if (!visible || !detail?.id || !canUseWhatsAppModal) return;
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (connection?.saveData || /^(slow-2g|2g|3g)$/.test(connection?.effectiveType || "")) return;
    let idleId: number | undefined;
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      if ("requestIdleCallback" in window) {
        idleId = window.requestIdleCallback(
          () => { void preloadEmbeddedWhatsAppConversation().catch(() => undefined); },
          { timeout: 2500 },
        );
      } else {
        void preloadEmbeddedWhatsAppConversation().catch(() => undefined);
      }
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined && "cancelIdleCallback" in window) window.cancelIdleCallback(idleId);
    };
  }, [visible, detail?.id, canUseWhatsAppModal]);
  const { statuses, situations } = workspace;
  // A rota já conhece o tipo da OS: não aguarde a carga ampla das
  // referências para reconhecer o orçamento e iniciar a consulta da proposta.
  // Retorno em outra peca usa o mesmo fluxo de orcamento e aprovacao,
  // independentemente de a OS original ter tipo de atendimento com orcamento.
  const returnDiagnosisActive = Boolean(detail?.return_root_id && detail.return_classification === "analysis");
  const generatesWarranty = Boolean(
    !["rejected_quote_return","returned_unrepaired","disposal_confirmed"].includes(String(detail?.closure_outcome||"")) &&
    (((detail?.service_type as any)?.quote_workflow_enabled === true
     && (detail?.service_type as any)?.generates_warranty === true)
    || workspace.serviceTypes.some((type: any) =>
      type.id === detail?.service_type_id && type.quote_workflow_enabled === true && type.generates_warranty === true))
  );
  const isDisposal = Boolean((detail?.service_type as any)?.is_disposal === true || workspace.serviceTypes.some((type: any) => type.id === detail?.service_type_id && type.is_disposal === true));
  // Expose the existing wizard on concluded orders; issuance eligibility is
  // still enforced by the fiscal workspace and server.
  const canOpenFiscal = Boolean(!pendingEquipment && !monitorView && detail?.completed_at && !detail.cancelled_at && !detail.return_root_id && !returnDiagnosisActive && !isDisposal);
  const returnRequiresQuote = Boolean(detail?.return_root_id &&
    ["unrelated", "not_covered"].includes(String(detail?.return_classification || "")));
  const quoteWorkflowEnabled = Boolean(!pendingEquipment && !monitorView && detail?.service_type_id &&
    (returnRequiresQuote || (!detail?.return_root_id &&
      ((detail.service_type as any)?.quote_workflow_enabled === true ||
        workspace.serviceTypes.some((type: any) =>
          type.id === detail.service_type_id && type.quote_workflow_enabled === true)))));
  // A OS comum mantém suas ações. No fluxo de orçamento, só há execução
  // (solicitar peças / solucionar) quando a proposta vinculada for aprovada.
  const [quoteState, setQuoteState] = useState<{ orderId: string; status: OrderQuoteStatus } | null>(null);
  useEffect(() => {
    let active = true;
    setQuoteState(null);
    if (!quoteWorkflowEnabled || !detail?.id || !detail?.organization_id || !visible) return;
    const orderId = detail.id;
    void queryClient.fetchQuery({
      queryKey: ["orders", "quote", detail.organization_id, orderId],
      staleTime: 2 * 60_000,
      queryFn: () => readOrderQuote(detail.organization_id, orderId),
    }).then(quote => {
        if (active) setQuoteState(current => current?.orderId === orderId ? current : {
          orderId,
          status: quote?.status || null,
        });
      })
      .catch(error => {
        if (active) notifyAdmin("Não foi possível verificar a situação do orçamento: " + systemErrorMessage(error), "error");
      });
    return () => { active = false; };
  }, [quoteWorkflowEnabled, detail?.id, detail?.organization_id, visible, queryClient]);
  const awaitingUnrepairedReturn = isAwaitingUnrepairedReturn(detail);
  const awaitingDisposal = isAwaitingDisposal(detail);
  const awaitingTerminalExit = awaitingUnrepairedReturn || awaitingDisposal;
  // A devolução em OS com orçamento começa pela rejeição da versão atual.
  const returnQuoteForwarded = !quoteWorkflowEnabled || Boolean(quoteState?.orderId === detail?.id && quoteState.status === "rejected");
  const quoteExecutionAllowed = !quoteWorkflowEnabled ||
    (quoteState?.orderId === detail?.id && quoteState.status === "approved");
  // Solucionar e concluir já pressupõem a aprovação: a tag fica redundante.
  // Mantemos o estado da proposta intacto para permissões, auditoria e execução.
  const showQuoteStatusBadge = quoteWorkflowEnabled && quoteState?.orderId === detail?.id &&
    !(quoteState.status === "approved" && (detail?.is_solved || detail?.completed_at)) &&
    !(!returnDiagnosisActive && !(detail?.completed_at && detail?.closure_outcome === "rejected_quote_return") && (detail?.situation as any)?.name && situationMatchesQuoteStatus(detail?.situation as any, quoteState.status));


  const partsRule = useEffectiveOrderRules(detail?.organization_id, detail?.service_type_id, detail?.equipment_type_id);
  const partsRuleReady = partsRule.isSuccess;
  // Consult the current scoped rules, just as the server does for stock execution.
  // Fail closed while loading; historical requests remain accessible for custody.
  const partsRequestEnabled = partsRuleReady && partsRule.rules.parts_request_required !== false;
  const hasExistingPartRequests = partRequests.detailPartRequests.some(request => request.service_order_id === detail?.id);
  const canShowPartRequests = !pendingEquipment && (partsRequestEnabled || hasExistingPartRequests);
  const effectiveRouteSubpage = routeSubpage;
  useEffect(() => { if (pendingEquipment) { setDetailSection("details"); setSolutionRecordsOpen(false); setTerminalOutcome(null); } }, [pendingEquipment, detail?.id]);
  const canOpenDocumentsPage = hasPermission("orders.section.images") || hasPermission("documents.signatures.view");
  const historyPageOpen = Boolean(detail) && effectiveRouteSubpage === "history" && hasPermission("orders.section.history");
  const documentsPageOpen = Boolean(detail) && effectiveRouteSubpage === "documents" && canOpenDocumentsPage;
  const partRequestsPageOpen = Boolean(detail) && effectiveRouteSubpage === "part-requests" && hasPermission("orders.section.parts") && quoteExecutionAllowed && canShowPartRequests;
  const slaRecordsPageOpen = Boolean(detail) && effectiveRouteSubpage === "sla-records" && hasPermission("orders.section.sla_cards");
  const checklistsPageOpen = Boolean(detail) && effectiveRouteSubpage === "checklists" && hasPermission("orders.section.checklists") && !pendingEquipment;
  const routedSubpageOpen = historyPageOpen || documentsPageOpen || partRequestsPageOpen || slaRecordsPageOpen || checklistsPageOpen;
  const routedSubpageDenied = Boolean(detail && (
    (effectiveRouteSubpage === "history" && !hasPermission("orders.section.history"))
    || (effectiveRouteSubpage === "documents" && !canOpenDocumentsPage)
    || (effectiveRouteSubpage === "part-requests" && (pendingEquipment || !hasPermission("orders.section.parts") || !quoteExecutionAllowed || (partsRuleReady && !canShowPartRequests)))
    || (effectiveRouteSubpage === "sla-records" && !hasPermission("orders.section.sla_cards"))
    || (effectiveRouteSubpage === "checklists" && (!hasPermission("orders.section.checklists") || pendingEquipment))
  ));
  const slaVisits = useOrderSituationVisits(detail?.id, detail?.situation_id, detail?.situation_started_at);
  const { setViewImage, orderImages } = images;
  const solutionMediaIds = new Set(detailSolutionImages.map(image => image.mediaId).filter(Boolean));
  // A contagem leve chega sem aguardar os JOINs completos de anexos.
  // Quando os dados completos estão disponíveis, evita contar fotos duas vezes.
  const loadedDocumentCount = documents.documents.filter(document => !solutionMediaIds.has(document.media_id)).length + detailSolutionImages.length;
  const visibleDocumentCount = Math.max(loadedDocumentCount, documents.documentsCount ?? 0);
  const { detailPartRequests, getTestCommittedQuantity, getTestPendingQuantity, openPartApproval, openPartRejection, openDeliveryRequest, openTestResult, openPartRequestModal } = partRequests;
  const {
    openSolveOrder,
    solutionAttempts,
    solutionCount,
    activeSolutionAttempt,
    solutionHistoryLoading,
    solutionHistoryError,
    loadSolutionAttempts,
    undoOpen,
    setUndoOpen,
    undoSubmitting,
    openUndoSolution,
    undoOrderSolution,
  } = resolution;
  const { openCompletion } = completion;
  const pendingPartRequests = detailPartRequests.filter(request => String(request.status || "").toUpperCase() === "PENDING").length;
  const completedPartRequests = detailPartRequests.length - pendingPartRequests;
  const { updateOrderStatus, updateOrderSituation } = mutations;
  const canPrintDocuments = hasPermission("documents.print");
  const fiscalOrderAccess = Boolean(detail?.completed_at && !pendingEquipment && !monitorView && detail?.organization_id && activeOrganizationId===detail.organization_id && hasModule("fiscal")
    && hasPermission("orders.view")&&hasPermission("orders.details.view"));
  const canPrintFiscalFiles=fiscalOrderAccess&&hasPermission("fiscal.order_documents.print");
  const canSendFiscalFiles=fiscalOrderAccess&&canUseWhatsAppModal&&hasPermission("whatsapp.inbox.send")&&hasPermission("fiscal.order_documents.send");
  const fiscalFilesKey=["fiscal-workspace",detail?.organization_id,"order-documents",detail?.id,"print"];
  const listFiscalFiles=(organizationId:string,orderId:string,purpose:"print"|"send")=>
    fiscalWorkspaceCall<OrderFiscalFile[]>("order_fiscal_"+purpose,organizationId,{orderId});
  const fiscalFilesQuery=useQuery({
    queryKey:fiscalFilesKey,enabled:Boolean(visible&&printMenuOpen&&canPrintFiscalFiles&&detail?.id),
    queryFn:()=>listFiscalFiles(String(detail?.organization_id),String(detail?.id),"print"),
    staleTime:60_000,retry:false,refetchOnWindowFocus:false,
  });
  const fiscalLabel=(d:OrderFiscalFile)=>"Nota fiscal · "+(d.model==="NFSE"?"Serviço":"Produto")+" · Nº "+d.number;
  const getFiscalFile=async (draftId:string,purpose:"print"|"send")=>{
    if(!(purpose==="print"?canPrintFiscalFiles:canSendFiscalFiles)||!detail?.id||!detail.organization_id)throw new Error("Sem permissão para consultar a nota fiscal.");
    const file=await fiscalWorkspaceCall<{contentBase64:string;mime:string;filename:string}>("order_fiscal_"+purpose,detail.organization_id,{orderId:detail.id,draftId});
    const bytes=Uint8Array.from(atob(file.contentBase64),c=>c.charCodeAt(0));
    if(String.fromCharCode(...bytes.subarray(0,5))!=="%PDF-")throw new Error("PDF fiscal indisponível.");
    return new File([bytes],fiscalSourcePdfFilename(detail.os_number,file.filename||"Nota fiscal.pdf"),{type:"application/pdf"});
  };
  const printFiscalFile=async (draftId:string)=>{
    if(printingFiscalId||downloadingFiscalId)return;
    setPrintingFiscalId(draftId);
    try{
      const file=await getFiscalFile(draftId,"print");
      await printPdfDirect({org:String(detail?.organization_id||""),name:file.name,blob:file});
      notifyAdmin("Nota fiscal enviada à fila de impressão.","success");
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível enviar a nota fiscal à impressora."),"error");}
    finally{setPrintingFiscalId(null);}
  };
  const downloadFiscalFile=async (draftId:string)=>{
    if(printingFiscalId||downloadingFiscalId)return;
    setDownloadingFiscalId(draftId);
    try{
      const file=await getFiscalFile(draftId,"print");
      const url=URL.createObjectURL(file);
      try{
        const anchor=document.createElement("a");
        anchor.href=url;
        anchor.download=file.name;
        anchor.style.display="none";
        document.body.appendChild(anchor);
        try{anchor.click();}finally{anchor.remove();}
      }finally{window.setTimeout(()=>URL.revokeObjectURL(url),2000);}
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível baixar a nota fiscal."),"error");}
    finally{setDownloadingFiscalId(null);}
  };
  const canUseSignatureDocuments = !pendingEquipment && (hasPermission("documents.signatures.view") || hasPermission("documents.signatures.send"));
  const [signatureRequestOpen, setSignatureRequestOpen] = useState(false);
  const [signatureQrLink, setSignatureQrLink] = useState<string | null>(null);
  const printTemplates = useOrderPrintTemplates(!pendingEquipment && (canPrintDocuments || canUseSignatureDocuments));
  // Modelos de termo só entram nas opções comuns depois da saída confirmada.
  // O fluxo específico de encerramento continua recebendo TODOS os modelos
  // para poder preparar e assinar o termo antes de fechar a OS.
  // Um termo de devolução formal só é imprimível pelo PDF final assinado.
  // Nunca oferecer uma cópia genérica sem assinaturas como comprovante da entrega.
  const quoteDocumentAvailable = quoteWorkflowEnabled && quoteState?.orderId === detail?.id &&
    isPrintableQuoteStatus(quoteState?.status);
  const documentTemplates = printTemplates.templates.filter(template =>
    template.is_active !== false && !pendingEquipment && template.document_type !== "TERMO_DEVOLUCAO_SEM_REPARO"
      && isOrderTerminalDocumentVisible(template.document_type, detail));
  const templatesForQuoteAvailability = (available: boolean) => documentTemplates.filter(template => template.document_type !== "ORCAMENTO" || available);
  const visiblePrintTemplates = templatesForQuoteAvailability(Boolean(quoteDocumentAvailable));
  const signatureTemplates = printTemplates.templates.filter(template => template.document_type !== "ORCAMENTO" || quoteDocumentAvailable);
  const legacyReturn = isLegacyRejectedQuoteReturn(detail);
  const hasReturnOutcome = Boolean(detail?.completed_at
    && (detail.closure_outcome === "returned_unrepaired" || legacyReturn));
  const signedReturnQuery = useQuery({
    queryKey: ["orders","return-signed-terms",detail?.organization_id,detail?.id],
    enabled: Boolean(visible && hasReturnOutcome && canPrintDocuments && detail?.organization_id && detail?.id),
    queryFn: () => listOrderSignatureRequests(String(detail!.organization_id),String(detail!.id)),
    staleTime: 15_000,
    refetchOnWindowFocus: "always",
  });
  const returnTermTemplateIds = new Set(printTemplates.templates
    .filter(template=>template.document_type==="TERMO_DEVOLUCAO_SEM_REPARO").map(template=>template.id));
  const signedReturnTerm = (signedReturnQuery.data||[]).find(request=>
    returnTermTemplateIds.has(request.print_template_id) && request.status==="signed" && Boolean(request.final_pdf_hash));
  const printSignedReturnTerm = async () => {
    if(!signedReturnTerm || !detail?.organization_id)return;
    const popup=openPrintWindow();
    if(!popup){notifyAdmin("Permita a abertura de uma nova aba para visualizar o termo assinado.","error");return;}
    try{
      const document=await getSignedSignatureDocument(String(detail.organization_id),signedReturnTerm.id);
      popup.location.replace(document.download_url);
    }catch(error){
      popup.close();
      notifyAdmin(systemErrorMessage(error,"Não foi possível abrir o termo assinado."),"error");
    }
  };
  const regularizeLegacyReturn = () => {
    setSignaturePreferredDocType("TERMO_DEVOLUCAO_SEM_REPARO");
    setSignatureRequestOpen(true);
  };
  // O status da garantia vem do certificado registrado, não de uma suposição
  // baseada no tipo de atendimento ou na possibilidade de imprimir.
  const warrantyCertificateKey = ["orders", "warranty-certificate", detail?.organization_id, detail?.id];
  const warrantyCertificateQuery = useQuery({
    queryKey: warrantyCertificateKey,
    enabled: Boolean(visible && canPrintDocuments && generatesWarranty && detail?.completed_at && detail?.id && detail?.organization_id),
    queryFn: () => loadWarrantyCertificate(String(detail?.organization_id), String(detail?.id)),
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const labelUrl = detail?.id && detail?.organization_id
    ? `${window.location.origin}/admin/orders/${encodeURIComponent(detail.id)}?org=${encodeURIComponent(detail.organization_id)}`
    : "";
  const contactPhone = String(monitorContact?.phone || "").replace(/\D/g, "");
  const contactWhatsappRaw = String(monitorContact?.whatsapp || monitorContact?.phone || "").replace(/\D/g, "");
  const contactWhatsapp = contactWhatsappRaw && !contactWhatsappRaw.startsWith("55") && contactWhatsappRaw.length <= 11
    ? `55${contactWhatsappRaw}`
    : contactWhatsappRaw;

  useEffect(() => {
    setSolutionRecordsOpen(false);
    closeWhatsAppConversation();
    setDetailSection(initialSection);
  }, [detail?.id, initialSection, closeWhatsAppConversation]);

  const openCustomerWhatsApp = () => {
    if (!detail) return;
    const customer = detail.customer as any;
    const external = phoneContactLinks(customer?.whatsapp || customer?.phone);
    if (external.whatsapp) window.open(external.whatsapp, "_blank", "noopener,noreferrer");
  };

  const getWhatsAppDocumentOptions = (available = Boolean(quoteDocumentAvailable)) => {
    if(!detail || pendingEquipment || !canPrintDocuments)return [];
    return [
      ...(detail.completed_at && generatesWarranty
        ? [{id:"warranty-certificate",label:"Certificado de garantia · PDF"}]:[]),
      ...templatesForQuoteAvailability(available).map(template=>({id:template.id,label:template.name+" · "+(PRINT_TEMPLATE_TYPE_LABELS[template.document_type]||template.document_type)})),
    ];
  };
  const loadWhatsAppDocumentOptions = async () => {
    let available = Boolean(quoteDocumentAvailable);
    if (quoteWorkflowEnabled && detail?.id && detail?.organization_id && canPrintDocuments) {
      try {
        const quote = await queryClient.fetchQuery({
          queryKey: ["orders", "quote", detail.organization_id, detail.id],
          staleTime: 2 * 60_000,
          queryFn: () => readOrderQuote(detail.organization_id, detail.id),
        });
        available = isPrintableQuoteStatus(quote?.status);
      } catch { available = false; }
    }
    const localOptions=getWhatsAppDocumentOptions(available);
    if(!detail || pendingEquipment || !canSendFiscalFiles)return localOptions;
    try{
      const fiscalFiles:OrderFiscalFile[]=await listFiscalFiles(detail.organization_id,detail.id,"send");
      return [...fiscalFiles.map(d=>({id:"fiscal:"+d.id,label:fiscalLabel(d)+" · PDF"})),...localOptions];
    }catch{
      notifyAdmin("Não foi possível consultar as notas fiscais desta OS. Os demais documentos continuam disponíveis.","error");
      return localOptions;
    }
  };
  const openSignatureWhatsApp=(draft:{phone:string;name:string;message:string},link:string)=>{
    if(!detail||!canUseWhatsAppModal||!hasPermission("whatsapp.inbox.send")){setSignatureQrLink(link);return;}
    if(terminalOrderIdRef.current!==detail.id)return;
    openWhatsAppConversation({organizationId:detail.organization_id,source:{kind:"order",orderId:detail.id,customerId:detail.customer_id||undefined,phone:draft.phone,customerName:draft.name,initialMessage:draft.message,signatureLink:link,signatureRecipientPhone:draft.phone,documentOptions:getWhatsAppDocumentOptions(),loadDocumentOptions:loadWhatsAppDocumentOptions,prepareDocument:!pendingEquipment&&(canPrintDocuments||canSendFiscalFiles)?buildWhatsAppTemplateDocument:undefined}});
  };
  const mobileWhatsAppLocation=useLocation();
  const mobileWhatsAppOpened=useRef("");
  const openOrderWhatsApp = (preferredConversationId?:string) => {
    if (!canUseWhatsAppModal || !detail) {
      void openCustomerWhatsApp();
      return;
    }
    openWhatsAppConversation({
      organizationId: detail.organization_id,
      source: {
        kind: "order",
        orderId: detail.id,
        preferredConversationId,
        customerId: detail.customer_id || undefined,
        phone: String((detail.customer as any)?.whatsapp || (detail.customer as any)?.phone || ""),
        customerName: String((detail.customer as any)?.full_name || (detail.customer as any)?.trade_name || (detail.customer as any)?.legal_name || ""),
        onOpenQuote:()=>setDetailSection("products-services"),
        documentOptions:getWhatsAppDocumentOptions(),
        loadDocumentOptions:loadWhatsAppDocumentOptions,
        prepareDocument: !pendingEquipment && (canPrintDocuments || canSendFiscalFiles) ? buildWhatsAppTemplateDocument : undefined,
      },
    });
  };

  useEffect(()=>{
    const requested=new URLSearchParams(mobileWhatsAppLocation.search).get("mobileWhatsApp");
    if(!visible||!detail?.id||!canUseWhatsAppModal||!requested||!/^([0-9a-f-]{36})$/i.test(requested))return;
    const key=detail.id+":"+requested;
    if(mobileWhatsAppOpened.current===key)return;
    mobileWhatsAppOpened.current=key;
    openOrderWhatsApp(requested);
  },[mobileWhatsAppLocation.search,visible,detail?.id,canUseWhatsAppModal]);
  const openSolutionRecords = () => {
    if (detail?.id) void loadSolutionAttempts(detail.id, detail.organization_id);
    setSolutionRecordsOpen(true);
  };

  const prepareTemplateDocument = async (template: PrintTemplate) => {
    if (pendingEquipment) throw new Error("Registre o recebimento do equipamento antes de gerar documentos da OS.");
    if (!detail?.organization_id) throw new Error("A OS não possui empresa definida.");
    if (!isOrderTerminalDocumentVisible(template.document_type,detail))
      throw new Error("O termo só fica disponível nesta OS após a confirmação do encerramento correspondente.");

    const [configuredTemplate, company] = await Promise.all([
      loadPrintTemplateEditorValue(template),
      getCompanyPrintContext(detail.organization_id),
    ]);
    const needsChecklist = [...configuredTemplate.selectedFields].some(key => key.startsWith("checklists."));
    if (needsChecklist && !hasPermission("orders.section.checklists")) {
      throw new Error("Você não possui permissão para imprimir os checklists desta OS.");
    }
    const quote = template.document_type==="ORCAMENTO" || [...configuredTemplate.selectedFields].some(key=>key.startsWith("quote."))
      ? await readOrderQuote(detail.organization_id,detail.id) : null;
    if (template.document_type==="ORCAMENTO" && (!quoteWorkflowEnabled || !isPrintableQuoteStatus(quote?.status)))
      throw new Error("Envie a proposta para aprovação antes de imprimir o orçamento.");

    const originalQuotePhotos = template.document_type === "ORCAMENTO"
      ? await queryClient.fetchQuery({
          queryKey: ["orders", "quote-photos", detail.organization_id, detail.id],
          queryFn: () => listOrderQuotePhotos(detail.organization_id, detail.id),
          staleTime: 120_000,
        }).then(photos => photos.filter(photo => !photo.isVideo)) : []; // vídeos não entram no documento impresso

    const quoteRotations=await readCrmMediaRotations(detail.organization_id,originalQuotePhotos.map(photo=>photo.mediaId));
    const quotePhotos=await Promise.all(originalQuotePhotos.map(async photo=>{
      const degrees=quoteRotations[photo.mediaId]||0;
      if(!degrees)return photo;
      const response=await fetch(photo.url);
      if(!response.ok)throw Error("Foto do orçamento indisponível.");
      const blob=await response.blob();
      const file=await rotatePhotoFile(new File([blob],photo.fileName,{type:blob.type}),degrees);
      const url=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
      return {...photo,url};
    }));

    const employeeCpf = await readSignatureEmployeeCpf(configuredTemplate, detail);
    const checklist = needsChecklist ? await getOrderChecklist(detail.id) : null;
    const checklistMedia = (checklist?.stages || [])
      .filter(stage => configuredTemplate.selectedFields.has("checklists." + stage.stage_type_snapshot))
      .flatMap(stage => stage.items.flatMap(item => item.media.flatMap(link => link.media ? [link] : [])));
    const checklistPhotoUrls = Object.fromEntries(await Promise.all(
      checklistMedia.map(async link => [
        link.media_id,
        await resolveMediaStorageUrl(link.media!.bucket_id, link.media!.storage_path, 3600, queryClient),
      ] as const),
    ));

    const publicTracking = await loadPublicTrackingPrint(detail, configuredTemplate.selectedFields);
    return {
      configuredTemplate,
      context: {
        order: detail,
        publicTracking,
        quote,
        quotePhotos,
        equipmentPhotos: await loadOrderPrintEquipmentPhotos(detail, configuredTemplate.selectedFields, queryClient),
        checklist,
        checklistPhotoUrls,
        usedItems: detailUsedItems,
        partRequests: detailPartRequests,
        history: details.detailHistory,
        printedBy: profileName,
        employeeCpf,
        company,
      },
    };
  };

  const buildWhatsAppTemplateDocument = async (templateId: string) => {
    if (pendingEquipment) throw new Error("Registre o recebimento do equipamento antes de gerar documentos da OS.");
    if(templateId.startsWith("fiscal:"))return getFiscalFile(templateId.slice("fiscal:".length),"send");
    if(!canPrintDocuments)throw new Error("Sem permissão para preparar este documento.");
    if(templateId==="warranty-certificate") {
      if(!generatesWarranty) throw new Error("Este tipo de atendimento não emite certificado de garantia.");
      if(!detail?.completed_at || !canPrintDocuments) throw new Error("O certificado só pode ser enviado para OS concluída, com permissão para imprimir.");
      const certificate=await loadWarrantyCertificate(detail.organization_id,detail.id);
      if(!certificate) throw new Error("Certificado ainda não emitido. Emita-o explicitamente nos detalhes da OS.");
      return createWarrantyCertificatePdfFile(certificate,String(detail.os_number||"OS"));
    }
    const template = documentTemplates.find(item => item.id === templateId);
    if (!template) throw new Error("Documento não encontrado ou não está mais ativo.");
    const prepared = await prepareTemplateDocument(template);
    const frozen = await freezeOrderPrintPdf(prepared.configuredTemplate, { ...prepared.context, hidePrintedBy: true });
    return new File([frozen.blob], generatedFileName(template.name || "Documento", detail?.os_number || "OS"), { type: "application/pdf" });
  };

  const printTemplate = async (template: PrintTemplate) => {
    if (printingTemplateId) return;
    setPrintingTemplateId(template.id);
    try {
      const prepared = await prepareTemplateDocument(template);
      const frozen=await freezeOrderPrintPdf(prepared.configuredTemplate,prepared.context);
      await printPdfDirect({org:String(detail?.organization_id||""),name:generatedFileName(template.name||"Documento",detail?.os_number||"OS"),blob:frozen.blob,kind:"a4"});
      notifyAdmin("Documento enviado à fila de impressão.","success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível imprimir o documento."), "error");
    } finally {
      setPrintingTemplateId(null);
    }
  };

  const downloadTemplate = async (template: PrintTemplate) => {
    if (downloadingTemplateId) return;
    setDownloadingTemplateId(template.id);

    try {
      const prepared = await prepareTemplateDocument(template);
      const frozen = await freezeOrderPrintPdf(prepared.configuredTemplate, prepared.context);
      const downloadName = generatedFileName(template.name || "Documento", detail?.os_number || "OS");
      const objectUrl = URL.createObjectURL(frozen.blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = downloadName;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2_000);
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível baixar o documento."), "error");
    } finally {
      setDownloadingTemplateId(null);
    }
  };

  const issueWarranty = async () => {
    if (!generatesWarranty || !detail?.completed_at || printingWarranty || !hasPermission("orders.complete")) return;
    setPrintingWarranty(true);
    try {
      // Revalida no banco para não emitir duas vezes ao usar outra sessão.
      const existing = await loadWarrantyCertificate(detail.organization_id, detail.id);
      const certificate = existing || await issueWarrantyCertificate(detail.organization_id, detail.id, null);
      queryClient.setQueryData(["orders", "warranty-certificate", detail.organization_id, detail.id], certificate);
      notifyAdmin(existing ? "Certificado já registrado para esta OS." : "Certificado de garantia emitido com sucesso.", "success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível emitir o certificado de garantia."), "error");
    } finally { setPrintingWarranty(false); }
  };

  const printWarranty = async () => {
    if (!generatesWarranty || !detail?.completed_at || printingWarranty || !canPrintDocuments) return;
    // A impressão nunca gera um certificado. Emissão é uma ação explícita.
    setPrintingWarranty(true);
    try {
      const certificate = await loadWarrantyCertificate(detail.organization_id, detail.id);
      if (!certificate) {
        queryClient.setQueryData(["orders", "warranty-certificate", detail.organization_id, detail.id], null);
        throw new Error("Certificado não emitido. Use a ação Emitir certificado antes de imprimir.");
      }
      queryClient.setQueryData(["orders", "warranty-certificate", detail.organization_id, detail.id], certificate);
      const file=await createWarrantyCertificatePdfFile(certificate,String(detail.os_number||"OS"));
      await printPdfDirect({org:detail.organization_id,name:file.name,blob:file,kind:"a4"});
      notifyAdmin("Certificado enviado à fila de impressão.","success");
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível imprimir o certificado de garantia."), "error");
    } finally { setPrintingWarranty(false); }
  };

  // Link privado do site (token aleatório): só OS da Artvideo, aberta na própria empresa.
  const publicTrackingUrl = activeOrganization?.is_artvideo_tenant === true && detail?.organization_id === activeOrganizationId
    ? buildServiceTrackingUrl(detail?.tracking_token || "") : "";
  const copyPublicTrackingUrl = async () => {
    if (!publicTrackingUrl) return;
    try { await navigator.clipboard.writeText(publicTrackingUrl); notifyAdmin("Link de acompanhamento copiado. Envie ao cliente pelo WhatsApp.", "success"); }
    catch (error) { notifyAdmin(systemErrorMessage(error, "Não foi possível copiar o link de acompanhamento."), "error"); }
  };

  const printLabel = async (numberMode:"both"|"external-only"="both") => {
    if(labelPrinting||!detail?.os_number||!canPrintDocuments)return;
    setLabelPrinting(true);
    const labelOrder={...detail,service_type:{is_disposal:isDisposal}};
    try{
      if(activeOrganizationId&&user?.id&&hasModule("documents")&&detail.organization_id===activeOrganizationId){
        const stationProbe=probeLocalPrintStation();
        const {printOrderLabelDirect}=await import("@/features/print-center/application/print-order-label-direct");
        const result=await printOrderLabelDirect(activeOrganizationId,user.id,labelOrder,labelDestination.choose,numberMode,stationProbe);
        if(result==="cancelled")return;
        if(result){
          notifyAdmin("Etiqueta enviada ao servidor de impressão.","success");return;
        }
      }
      throw Error("Não foi possível enviar a etiqueta pelo agente de impressão. Confira a empresa e a impressora configurada.");
    }catch(error){notifyAdmin(systemErrorMessage(error,"Não foi possível imprimir a etiqueta."),"error");}
    finally{setLabelPrinting(false);}
  };

  const emailTemplate = async (template: PrintTemplate) => {
    if (pendingEquipment) return;
    if (!isOrderTerminalDocumentVisible(template.document_type,detail)) {
      notifyAdmin("O termo só pode ser enviado após a confirmação da saída correspondente.","error");
      return;
    }
    const customerEmail = String((detail.customer as any)?.email || "").trim();
    if (!customerEmail) { setEmailMessage({ text: "O cliente não possui e-mail cadastrado.", type: "error" }); return; }
    setEmailMessage(null);
    setEmailingTemplateId(template.id);
    try {
      if (!detail?.organization_id) throw new Error("A OS não possui empresa definida.");
      const [configuredTemplate, company] = await Promise.all([loadPrintTemplateEditorValue(template), getCompanyPrintContext(detail.organization_id)]);
      const needsChecklist = [...configuredTemplate.selectedFields].some(key => key.startsWith("checklists."));
      if (needsChecklist && !hasPermission("orders.section.checklists")) throw new Error("Você não possui permissão para imprimir os checklists desta OS.");
      const checklist = needsChecklist ? await getOrderChecklist(detail.id) : null;
      const checklistMedia = (checklist?.stages || [])
        .filter(stage => configuredTemplate.selectedFields.has("checklists." + stage.stage_type_snapshot))
        .flatMap(stage => stage.items.flatMap(item => item.media.flatMap(link => link.media ? [link] : [])));
      const checklistPhotoUrls = Object.fromEntries(await Promise.all(
        checklistMedia.map(async link => [
          link.media_id,
          await resolveMediaStorageUrl(link.media!.bucket_id, link.media!.storage_path, 3600, queryClient),
        ] as const),
      ));
      const html = buildOrderPrintDocumentHtml(configuredTemplate, { order: detail, publicTracking: await loadPublicTrackingPrint(detail, configuredTemplate.selectedFields), equipmentPhotos: await loadOrderPrintEquipmentPhotos(detail, configuredTemplate.selectedFields, queryClient, false), checklist, checklistPhotoUrls, usedItems: detailUsedItems, partRequests: detailPartRequests, history: details.detailHistory, employeeCpf: await readSignatureEmployeeCpf(configuredTemplate, detail), hidePrintedBy: true, company });
      const result = await sendOrderDocumentEmail({ orderId: detail.id, documentName: template.name, documentHtml: html });
      setEmailMessage({ text: `Documento enviado para ${result.recipient}.`, type: "success" });
    } catch (error) { setEmailMessage({ text: systemErrorMessage(error, "Não foi possível enviar o documento."), type: "error" }); }
    finally { setEmailingTemplateId(null); }
  };

  const closePage = () => {
    setSolutionRecordsOpen(false);
    // A rota controla o encerramento; não limpe a OS antes da navegação,
    // pois isso monta um carregamento intermediário durante o fechamento.
    if (onClose) onClose();
    else closeDetail();
  };

  // Durante a troca mantém a mesma página, sem expor ações ou dados da OS anterior.

  if (routedSubpageDenied && detail) {
    return <AdminPage open onClose={onCloseSubpage} breadcrumb={`Ordens de Serviço > ${detail.os_number || "OS"}`} title="Acesso restrito" subtitle="Você não possui permissão para acessar esta seção da OS." maxW="max-w-2xl"><div className="p-5"><BtnSecondary onClick={onCloseSubpage}>Voltar</BtnSecondary></div></AdminPage>;
  }


  return <>
    {labelDestination.dialog}
    {!transitionPending && <>
    {detail && !pendingEquipment && !monitorView && terminalOutcome && <OrderTerminalExitDialog
      key={detail.id+"-"+terminalOutcome}
      order={detail}
      outcome={terminalOutcome}
      initialReason={terminalInitialReason}
      initialAttempt={terminalInitialAttempt}
      templates={printTemplates.templates}
      templatesLoading={printTemplates.loading}
      usedItems={detailUsedItems}
      partRequests={detailPartRequests}
      history={details.detailHistory}
      printedBy={profileName}
      notificationConversationOpen={isWhatsAppModalOpen}
      onSignatureDraft={canUseWhatsAppModal&&hasPermission("whatsapp.inbox.send")?(draft,link)=>void openSignatureWhatsApp(draft,link):undefined}
      onNotifyCustomer={canUseWhatsAppModal && hasPermission("whatsapp.inbox.send") ? (message,onSent)=>{
        openWhatsAppConversation({organizationId:detail.organization_id,source:{
          kind:"order",orderId:detail.id,customerId:detail.customer_id||undefined,
          phone:String((detail.customer as any)?.whatsapp||(detail.customer as any)?.phone||""),
          customerName:String((detail.customer as any)?.full_name||(detail.customer as any)?.trade_name||(detail.customer as any)?.legal_name||""),
          initialMessage:message,onNotificationSent:onSent,
        }});
      }:undefined}
      onClose={()=>{setTerminalOutcome(null);setTerminalInitialAttempt(null);}}
      onReturnChanged={async(attempt,previousSituationId)=>{
        const situationId=attempt?.waiting_situation_id||previousSituationId;
        if(!situationId){void details.retryDetailLoad();return;}
        const situation=situations.find((item:any)=>item.id===situationId)||getSituationsForType(detail.service_type_id,situationId,undefined).find((item:any)=>item.id===situationId);
        await details.syncConfirmedOrderPatch(detail.id,{
          situation_id:situationId,
          terminal_pending_kind:attempt?(terminalOutcome==="disposal_confirmed"?"disposal":"unrepaired"):null,
          situation:situation||null,
          situation_started_at:attempt?.started_at||new Date().toISOString(),
        });
      }}
      onDone={result=>{
        setTerminalOutcome(null);setTerminalInitialAttempt(null);
        const closedStatus=statuses.find((item:any)=>String(item.name||"").toLowerCase()==="fechada");
        const closedSituation=situations.find((item:any)=>result.situation_id?item.id===result.situation_id:item.slug===(result.outcome==="disposal_confirmed"?"descarte":"equipamento-devolvido-sem-reparo"));
        void details.syncConfirmedOrderPatch(detail.id,{
          is_solved:result.outcome==="disposal_confirmed",completed_at:result.completed_at,terminal_pending_kind:null,
          completed_by:userId,closure_outcome:result.outcome,service_price:0,parts_total:0,subtotal:0,final_total:0,
          discount_type:"amount",discount_percentage:0,discount_amount:0,
          ...(closedStatus?{status_id:closedStatus.id,order_status:closedStatus}:{order_status:{name:"Fechada"}}),
          ...(result.situation_id||closedSituation?{situation_id:result.situation_id||closedSituation.id,situation:closedSituation||null,situation_started_at:result.completed_at}:{}),
        });
        notifyAdmin(result.outcome==="disposal_confirmed"
          ? "Descarte confirmado. OS fechada com evidência."
          : "Devolução sem reparo confirmada. OS fechada com evidência.","success");
        void queryClient.invalidateQueries({queryKey:["finance","losses",detail.organization_id]});
        void queryClient.invalidateQueries({queryKey:["inventory"]});
      }}
    />}
    {whatsAppModal}
    {detail && !monitorView && !pendingEquipment && signatureRequestOpen && <OrderSignatureRequestDialog
      open={signatureRequestOpen}
      order={detail}
      templates={signatureTemplates}
      preferredDocumentType={signaturePreferredDocType}
      prepareWhatsAppDraft
      usedItems={detailUsedItems}
      partRequests={detailPartRequests}
      history={details.detailHistory}
      printedBy={profileName}
      onClose={() => {setSignatureRequestOpen(false);setSignaturePreferredDocType(null);}}
      onCreated={result => {
        if(result.link&&result.whatsapp_draft&&canUseWhatsAppModal&&hasPermission("whatsapp.inbox.send")){
          void openSignatureWhatsApp(result.whatsapp_draft,result.link);
        }else if (result.link) setSignatureQrLink(result.link);
        const feedback = signatureRequestCreationFeedback(result);
        notifyAdmin(feedback.message, feedback.type);
      }}
    />}
    <SignatureQrDialog link={signatureQrLink} onClose={() => setSignatureQrLink(null)} />
    <OrderDocumentsPage
      open={documentsPageOpen}
      order={detail}
      currentSituationId={detail?.situation_id}
      controller={documents}
      solutionImages={detailSolutionImages}
      signatureTemplates={pendingEquipment ? [] : signatureTemplates}
      onSignatureDraft={canUseWhatsAppModal&&hasPermission("whatsapp.inbox.send")?(draft,link)=>void openSignatureWhatsApp(draft,link):undefined}
      signatureContext={{ usedItems: detailUsedItems, partRequests: detailPartRequests, history: details.detailHistory, printedBy: profileName }}
      hasPermission={hasPermission}
      onClose={onCloseSubpage}
      onView={setViewImage}
      readOnly={monitorView}
    />
    <OrderSituationRecordsPage open={slaRecordsPageOpen} order={detail} visits={slaVisits.visits} loading={slaVisits.loading} error={slaVisits.error} onClose={onCloseSubpage} />
    <OrderSolutionRecordsPage open={!pendingEquipment && solutionRecordsOpen && Boolean(detail)} order={detail} attempts={solutionAttempts} loading={solutionHistoryLoading} error={solutionHistoryError} onClose={() => setSolutionRecordsOpen(false)} onViewImage={setViewImage} />
    <OrderUndoSolutionDialog order={detail} open={!pendingEquipment && Boolean(detail) && undoOpen} loading={undoSubmitting} onClose={() => setUndoOpen(false)} onConfirm={undoOrderSolution} />
    <OrderHistoryPage open={historyPageOpen} order={detail} history={history} canCreate={hasPermission("orders.history.create")} formatDate={fmtDate} onClose={onCloseSubpage} />
    {detail && <OrderChecklistsPage open={checklistsPageOpen} order={detail} canManage={hasPermission("orders.checklists.manage")} canReopen={hasPermission("orders.checklists.reopen")} onClose={onCloseSubpage} />}
    {partRequestsPageOpen && detail && <AdminPage open onClose={onCloseSubpage} breadcrumb={`Ordens de Serviço > ${detail.os_number || "OS"} > Solicitações de peças`} title="Solicitações de peças" subtitle="Acompanhe os pedidos e o fluxo das peças desta OS" maxW="max-w-2xl"><div className="p-5"><OrderPartRequestsSection requests={detailPartRequests} assignedTo={detail.assigned_to} currentUserId={userId} hasPermission={hasPermission} formatDate={fmtDate} getCommittedQuantity={getTestCommittedQuantity} getPendingQuantity={getTestPendingQuantity} onApprove={openPartApproval} onReject={openPartRejection} onDelivery={openDeliveryRequest} onTestResult={openTestResult} /></div><AdminStickyToolbar><BtnSecondary onClick={onCloseSubpage}>Voltar</BtnSecondary></AdminStickyToolbar></AdminPage>}
    </>}
    {visible && !routedSubpageOpen && !solutionRecordsOpen && !monitorView && !detail.return_root_id && hasPermission("orders.opening_metrics.order_view") && hasPermission("orders.details.view") && <OrderOpeningMetricsDialog orderId={detail.id} orderNumber={detail.os_number} open={openingMetricsOrderId === detail.id} onClose={() => setOpeningMetricsOrderId(null)} />}
    {visible && !routedSubpageOpen && !solutionRecordsOpen && <AdminPage open onClose={closePage} smoothMotion={false} breadcrumb="Ordens de Serviço" title={detail.os_number || "OS"} titleVariant="order-number" maxW="max-w-[1440px]">
      {transitionPending ? <div className="space-y-5 p-5" aria-busy="true">
        <OrderReturnSwitcher order={detail}/>
        <div className="flex min-h-[45vh] items-center justify-center text-sm text-muted-foreground" role="status">Preparando OS...</div>
      </div> : <>
      <div className="space-y-5 p-5">
        <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-x-3 md:gap-y-2" data-order-details-header>
          <div className="flex min-w-0 max-w-full flex-col gap-1.5 md:flex-1" data-order-header-identity><div className="flex flex-wrap items-center gap-2" data-order-header-tools><OrderReturnSwitcher order={detail} />{!monitorView && !detail.return_root_id && hasPermission("orders.opening_metrics.order_view") && hasPermission("orders.details.view") && <AdminIconButton variant="secondary" onClick={() => setOpeningMetricsOrderId(detail.id)} ariaLabel="Tempo de abertura" title="Tempo de abertura" className="h-8 w-8 min-w-0 shrink-0"><Timer size={16} /></AdminIconButton>}</div><div className="flex flex-wrap items-center gap-1.5" data-order-header-tags><span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${getOrderStatusBadgeClass((detail.order_status as any)?.name)}`}>{(detail.order_status as any)?.name || "—"}</span>{detail.return_root_id && <span className="inline-flex items-center rounded-full border border-orange-500/30 bg-orange-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-orange-700 dark:text-orange-300">Retorno</span>}{!returnDiagnosisActive && !(detail.completed_at && detail.closure_outcome === "rejected_quote_return") && (detail.situation as any)?.name && <StatusBadge status={(detail.situation as any).name} color={(detail.situation as any)?.color} />}{pendingEquipment && <StatusBadge status="Equipamento pendente" />}{showQuoteStatusBadge && <OrderQuoteStatusBadge status={quoteState!.status} />}{detail.completed_at ? <OrderLifecycleTag status="completed" /> : detail.is_solved ? <OrderLifecycleTag status="solved" situation={detail.situation} /> : null}{detail.closure_outcome === "rejected_quote_return" && <span className="inline-flex items-center rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[10px] font-bold text-foreground">DEVOLVIDA SEM REPARO</span>}</div></div>
          <div data-order-header-actions className="grid w-full min-w-0 grid-cols-2 auto-rows-fr gap-2 border-t border-border pt-3 max-md:[&>div>button]:h-full max-md:[&>div>button]:min-h-11 max-md:[&>div>button]:w-full max-md:[&>div>button]:flex-wrap max-md:[&>div>button]:whitespace-normal max-md:[&>div>button]:px-2 max-md:[&>div>button]:text-center max-md:[&>div>button]:text-xs sm:grid-cols-3 md:ml-auto md:flex md:w-auto md:max-w-[65%] md:flex-none md:flex-wrap md:items-center md:justify-end md:gap-1.5 md:border-l md:border-t-0 md:pl-3 md:pt-0 md:[&>div]:flex-none md:[&>div>button]:w-auto md:[&>div>button]:whitespace-nowrap md:[&>div>button]:px-2.5">
              {pendingEquipment && canPrintDocuments && <div className="min-w-0 flex-1 md:flex-none"><button type="button" disabled={labelPrinting} onClick={()=>void printLabel()} aria-label="Imprimir etiqueta" className="admin-action-neutral-outline inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold transition-colors"><Tag size={14} /> Etiqueta</button></div>}
              {!pendingEquipment && (canPrintDocuments||canPrintFiscalFiles) && <div className="min-w-0 flex-1 md:flex-none"><DropdownMenu open={printMenuOpen} onOpenChange={setPrintMenuOpen}><DropdownMenuTrigger asChild><button type="button" className="admin-action-neutral-outline inline-flex min-h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-xs font-bold transition-colors"><Printer size={14} /> Imprimir <ChevronDown size={13} /></button></DropdownMenuTrigger><DropdownMenuContent align="start" collisionPadding={12} className="w-[calc(100vw-2rem)] max-w-[23rem] min-w-0 overflow-x-hidden">{canPrintDocuments&&<DropdownMenuItem disabled={labelPrinting} onSelect={()=>void printLabel()} className="flex min-w-0 cursor-pointer items-center gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#eef5ff] text-[#0057e7]"><Tag size={15} /></span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">Etiqueta</span><span className="block truncate text-[10px] text-[#5a6a82]">Elgin L-42 • 3 colunas • medidas ajustáveis</span></span></DropdownMenuItem>}{canPrintDocuments&&publicTrackingUrl&&<DropdownMenuItem onSelect={()=>void copyPublicTrackingUrl()} className="flex min-w-0 cursor-pointer items-center gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#eef5ff] text-[#0057e7]"><Link2 size={15} /></span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">Copiar link de acompanhamento</span><span className="block truncate text-[10px] text-[#5a6a82]">Link privado do site para enviar ao cliente</span></span></DropdownMenuItem>}{canPrintDocuments&&!orderLabelHeading({...detail,service_type:{is_disposal:isDisposal}})&&String(detail.external_os_number||"").trim()&&<DropdownMenuItem disabled={labelPrinting} onSelect={()=>void printLabel("external-only")} className="flex min-w-0 items-center gap-3"><Tag size={15}/><span className="font-semibold">Etiqueta somente OS externa</span></DropdownMenuItem>}{canPrintFiscalFiles&&fiscalFilesQuery.isFetching&&!fiscalFilesQuery.data&&<DropdownMenuItem disabled>Consultando notas fiscais...</DropdownMenuItem>}{canPrintFiscalFiles&&fiscalFilesQuery.isError&&<DropdownMenuItem onSelect={e=>{e.preventDefault();void fiscalFilesQuery.refetch();}}>Tentar consultar notas fiscais novamente</DropdownMenuItem>}{canPrintFiscalFiles&&!fiscalFilesQuery.isError&&fiscalFilesQuery.data?.map(d=><div key={"fiscal:"+d.id} className="flex w-full min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-1.5 text-sm text-popover-foreground outline-none transition-colors hover:bg-muted/75 focus-within:bg-muted/60 dark:hover:bg-accent dark:focus-within:bg-accent">
                <div className="min-w-0 flex-1 overflow-hidden px-1">
                  <span className="block break-words text-xs font-semibold leading-5">Nota fiscal · {d.model==="NFSE"?"Serviço":"Produto"}</span>
                  <span className="block break-all text-[10px] text-muted-foreground">Nº {d.number}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1 border-l border-border pl-1.5">
                  <button type="button" disabled={Boolean(printingFiscalId||downloadingFiscalId)} onClick={()=>void printFiscalFile(d.id)} aria-label={"Imprimir "+fiscalLabel(d)} title="Imprimir" className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:opacity-45"><Printer size={15}/></button>
                  <button type="button" disabled={Boolean(printingFiscalId||downloadingFiscalId)} onClick={()=>void downloadFiscalFile(d.id)} aria-label={"Baixar "+fiscalLabel(d)+" em PDF"} title="Baixar PDF" className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:opacity-45"><Download size={15}/></button>
                </div>
                {(printingFiscalId===d.id||downloadingFiscalId===d.id)&&<span className="sr-only" aria-live="polite">{printingFiscalId===d.id?"Preparando impressão":"Preparando download"}</span>}
              </div>)}{canPrintDocuments&&detail.completed_at && generatesWarranty && <DropdownMenuItem
              onSelect={event => { event.preventDefault(); if (warrantyCertificateQuery.data) void printWarranty(); else if (!warrantyCertificateQuery.isPending && !warrantyCertificateQuery.isError) void issueWarranty(); }}
              disabled={printingWarranty || warrantyCertificateQuery.isPending || warrantyCertificateQuery.isError || (!warrantyCertificateQuery.data && !hasPermission("orders.complete"))} className="flex min-w-0 cursor-pointer items-center gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#eef5ff] text-[#0057e7]"><FileText size={15}/></span>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{printingWarranty ? "Preparando certificado..." : warrantyCertificateQuery.isPending ? "Consultando certificado..." : warrantyCertificateQuery.isError ? "Falha ao consultar certificado" : warrantyCertificateQuery.data ? "Imprimir certificado de garantia" : "Emitir certificado de garantia"}</span><span className="block truncate text-[10px] text-[#5a6a82]">{warrantyCertificateQuery.data ? "Emitido · válido até " + new Date(warrantyCertificateQuery.data.expires_at + "T12:00:00").toLocaleDateString("pt-BR") : warrantyCertificateQuery.isPending ? "Consultando registro no banco..." : warrantyCertificateQuery.isError ? "Feche e reabra a OS para consultar novamente" : "Ainda não emitido · exige permissão para concluir OS"}</span></span>
            </DropdownMenuItem>}{canPrintDocuments&&hasReturnOutcome && (signedReturnTerm
                ? <DropdownMenuItem onSelect={event=>{event.preventDefault();void printSignedReturnTerm();}} className="flex cursor-pointer items-center gap-3">
                    <FileText size={16} className="shrink-0 text-primary"/>
                    <span className="min-w-0 flex-1"><span className="block truncate font-semibold">Termo de devolução assinado</span><span className="block truncate text-[10px] text-muted-foreground">PDF original com assinaturas e data de formalização</span></span>
                  </DropdownMenuItem>
                : legacyReturn && hasPermission("documents.signatures.send") && !monitorView
                  ? <DropdownMenuItem onSelect={event=>{event.preventDefault();regularizeLegacyReturn();}} className="flex cursor-pointer items-center gap-3">
                      <FileText size={16} className="shrink-0 text-primary"/>
                      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">Emitir termo complementar</span><span className="block truncate text-[10px] text-muted-foreground">Assinatura necessária antes da impressão</span></span>
                    </DropdownMenuItem>
                  : <DropdownMenuItem disabled>Termo assinado ainda não disponível</DropdownMenuItem>)}{canPrintDocuments&&<>{printTemplates.loading && <DropdownMenuItem disabled>Carregando modelos...</DropdownMenuItem>}{Boolean(printTemplates.error) && <DropdownMenuItem disabled className="text-red-600">Não foi possível carregar os modelos.</DropdownMenuItem>}{!printTemplates.loading && !printTemplates.error && visiblePrintTemplates.map(template => {
              const printingThis = printingTemplateId === template.id;
              const downloadingThis = downloadingTemplateId === template.id;
              const busy = Boolean(printingTemplateId || downloadingTemplateId);
              return <div key={template.id} className="flex w-full min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-1.5 text-sm text-popover-foreground outline-none transition-colors hover:bg-muted/75 focus-within:bg-muted/60 dark:hover:bg-accent dark:focus-within:bg-accent">
                <div className="min-w-0 flex-1 overflow-hidden px-1">
                  <span className="line-clamp-2 break-words text-xs font-semibold leading-5" title={template.name}>{template.name}</span>
                  <span className="block truncate text-[10px] text-[#5a6a82]">{PRINT_TEMPLATE_TYPE_LABELS[template.document_type] || template.document_type}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1 border-l border-border pl-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void printTemplate(template)}
                  aria-label={`Imprimir ${template.name}`}
                  title="Imprimir"
                  className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:opacity-45"
                >
                  <Printer size={15} />
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void downloadTemplate(template)}
                  aria-label={`Baixar ${template.name} em PDF`}
                  title="Baixar PDF"
                  className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary disabled:opacity-45"
                >
                  <Download size={15} />
                </button>
                </div>
                {(printingThis || downloadingThis) && <span className="sr-only" aria-live="polite">{printingThis ? "Preparando impressão" : "Preparando download"}</span>}
              </div>;
            })}{!printTemplates.loading && !printTemplates.error && visiblePrintTemplates.length === 0 && <DropdownMenuItem disabled>Nenhum outro modelo disponível.</DropdownMenuItem>}</>}{!canPrintDocuments&&canPrintFiscalFiles&&fiscalFilesQuery.isSuccess&&!fiscalFilesQuery.data.length&&<DropdownMenuItem disabled>Nenhuma nota fiscal autorizada.</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu></div>}
              {canOpenFiscal && <OrderFiscalPreviewButton key={detail.organization_id+":"+detail.id} organizationId={detail.organization_id} orderId={detail.id} orderNumber={detail.os_number} />}
              {!monitorView && !isDisposal && <OrderLogisticsSection order={detail} />}
              {!isDisposal && !returnDiagnosisActive && canShowPartRequests && hasPermission("orders.section.parts") && quoteExecutionAllowed && <div className="min-w-0 flex-1 md:flex-none"><button type="button" onClick={() => onOpenSubpage("part-requests")} className="admin-action-blue-outline inline-flex w-full min-w-0 items-center justify-center gap-1.5 rounded-lg border px-1.5 py-2 text-[10px] sm:px-3 sm:text-xs font-bold transition-colors"><PackagePlus size={14} /> Solicitações de peças{pendingPartRequests > 0 && <span title="Solicitações em aberto" className="inline-flex min-w-5 items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-black text-amber-950">{pendingPartRequests}</span>}{completedPartRequests > 0 && <span title="Solicitações concluídas" className="inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black text-white">{completedPartRequests}</span>}</button></div>}

              {!pendingEquipment && !isDisposal && hasPermission("orders.section.checklists") && <div className="min-w-0 [&_button]:w-full md:[&_button]:w-auto"><OrderChecklistToolbarButton orderId={detail.id} onClick={() => onOpenSubpage("checklists")} /></div>}
              {(!isDisposal || Boolean(detail.completed_at)) && !returnDiagnosisActive && canOpenDocumentsPage && <div className="min-w-0 [&_button]:w-full md:[&_button]:w-auto"><button type="button" onClick={() => onOpenSubpage("documents")} className="admin-action-neutral-outline inline-flex min-h-10 w-full min-w-0 items-center justify-center gap-2 rounded-lg border px-2 py-2 text-xs font-bold transition-colors md:px-3"><FileText size={17} className="shrink-0" /> Documentos{visibleDocumentCount > 0 && <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-[#0057e7] px-1.5 py-0.5 text-[10px] text-white">{visibleDocumentCount}</span>}</button></div>}
              {hasPermission("orders.section.history") && <div className="min-w-0 [&_button]:w-full md:[&_button]:w-auto"><button type="button" onClick={() => onOpenSubpage("history")} className="admin-action-neutral-outline inline-flex min-h-10 w-full min-w-0 items-center justify-center gap-2 rounded-lg border px-2 py-2 text-xs font-bold transition-colors md:px-3"><FileText size={17} className="shrink-0" /> Histórico{history.total > 0 && <span className="inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-[#0d1b2e] px-1.5 py-0.5 text-[10px] text-white">{history.total}</span>}</button></div>}
              {!monitorView && !isDisposal && !pendingEquipment && detail.organization_id && <UniOrderEntry key={detail.id} organizationId={detail.organization_id} orderId={detail.id} orderNumber={detail.os_number || undefined} className="min-w-0 [&_button]:w-full md:[&_button]:w-auto" canRecordRepair={Boolean(detail.is_solved && detail.completed_at && !detail.cancelled_at && !detail.closure_outcome && !detail.cannot_be_solved)} />}
            {ORDER_EMAIL_ACTION_VISIBLE && canPrintDocuments && !pendingEquipment && <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="inline-flex items-center gap-2 rounded-lg border border-[#0d1b2e]/15 bg-white px-3 py-2 text-xs font-bold text-[#0d1b2e] transition-colors hover:bg-[#f5f7fa]"><Mail size={14} /> Enviar e-mail <ChevronDown size={13} /></button></DropdownMenuTrigger><DropdownMenuContent align="end" className="min-w-72">{printTemplates.loading && <DropdownMenuItem disabled>Carregando modelos...</DropdownMenuItem>}{Boolean(printTemplates.error) && <DropdownMenuItem disabled className="text-red-600">Não foi possível carregar os modelos.</DropdownMenuItem>}{!printTemplates.loading && !printTemplates.error && visiblePrintTemplates.map(template => <DropdownMenuItem key={template.id} disabled={Boolean(emailingTemplateId)} onSelect={event => { event.preventDefault(); void emailTemplate(template); }} className="flex cursor-pointer items-center justify-between gap-4"><span className="min-w-0"><span className="block truncate font-semibold">{template.name}</span><span className="block text-[10px] text-[#5a6a82]">{PRINT_TEMPLATE_TYPE_LABELS[template.document_type] || template.document_type}</span></span>{emailingTemplateId === template.id && <span className="shrink-0 text-[10px] font-bold text-[#0057e7]">Enviando...</span>}</DropdownMenuItem>)}{!printTemplates.loading && !printTemplates.error && visiblePrintTemplates.length === 0 && <DropdownMenuItem disabled>Nenhum modelo disponível.</DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}
          </div>
        </div>
        {ORDER_EMAIL_ACTION_VISIBLE && emailMessage && <div className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs font-semibold ${emailMessage.type === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700"}`}><span>{emailMessage.text}</span><button type="button" onClick={() => setEmailMessage(null)} aria-label="Fechar aviso">×</button></div>}
        {!pendingEquipment && !returnDiagnosisActive && !isDisposal && <OrderDetailSectionTabs
          value={detailSection}
          onChange={setDetailSection}
          itemBadge={quoteWorkflowEnabled ? null : itemBadge}
          commercialLabel={quoteWorkflowEnabled ? "Orçamento" : "Produtos e Serviços"}
          commercialActionsHostId={quoteWorkflowEnabled && detailSection === "products-services" ? "os-quote-actions-" + detail.id : undefined}
        />}
        {returnDiagnosisActive
          ? <>
              <OrderCustomerDetailsSection
                detail={detail}
                hasPermission={hasPermission}
                onSendSignature={!pendingEquipment && !monitorView && hasPermission("documents.signatures.send") ? () => {setSignaturePreferredDocType(null);setSignatureRequestOpen(true);} : undefined}
                onOpenQuote={()=>setDetailSection("products-services")}
                 onWhatsApp={!monitorView && (canUseWhatsAppModal || canOpenExternalWhatsApp) ? ()=>openOrderWhatsApp() : undefined}
              />
              <OrderEquipmentDetailsSection detail={detail} hasPermission={hasPermission}
                orderImages={orderImages} onViewImage={setViewImage} />
              <OrderReturnDiagnosisGate
              order={detail}
              footerHostId={"os-return-diagnosis-toolbar-" + detail.id}
              canClassify={!monitorView && (hasPermission("orders.edit") || hasPermission("orders.update"))}
              onClassified={(kind, diagnosis, solution) => {
                void details.syncConfirmedOrderPatch(detail.id,{diagnosis,solution,return_classification:kind==="same_part"?"covered":"unrelated"});
                setDetailSection(kind === "different_part" ? "products-services" : "details");
                // Persiste a nova etapa imediatamente e reconcilia com os dados
                // completos do banco sem exigir recarregar a OS manualmente.
              }}
              />
            </>
          : <>

        {!pendingEquipment && detailSection === "products-services" && !isDisposal && quoteWorkflowEnabled ? <OrderQuoteWorkspace
          order={detail}
          canEdit={!monitorView && !awaitingTerminalExit && (hasPermission("orders.edit") || hasPermission("orders.update"))}
          canManagePhotos={!monitorView && hasPermission("orders.section.images")}
          canRemovePhotos={!monitorView && hasPermission("orders.documents.remove")}
          onPricingChange={pricing => details.setDetail((current: any) => current ? { ...current, ...pricing } : current)}
          onOverviewChange={handleItemsOverviewChange}
          footerHostId={"os-quote-toolbar-" + detail.id}
          actionsHostId={"os-quote-actions-" + detail.id}
          onStatusChange={status => setQuoteState({ orderId: detail.id, status })}
           canStartReturn={!monitorView && !awaitingTerminalExit && hasPermission("orders.complete") && !detail.completed_at && !detail.cancelled_at}
           onDisposalStarted={attempt=>{
              if(terminalOrderIdRef.current!==detail.id || !hasPermission("orders.complete") || detail.completed_at || detail.cancelled_at)return;
              setTerminalInitialAttempt(attempt);
              setTerminalInitialReason(attempt.reason);
              setTerminalOutcome("disposal_confirmed");
              void details.syncConfirmedOrderPatch(detail.id,{
                situation_id:attempt.waiting_situation_id,
                terminal_pending_kind:"disposal",
                situation:situations.find((item:any)=>item.id===attempt.waiting_situation_id)||null,
                situation_started_at:attempt.started_at,
              });
            }}
            onReturnStarted={attempt=>{
             if(terminalOrderIdRef.current!==detail.id)return;
             setTerminalInitialReason(attempt.observations);
              setTerminalInitialAttempt(attempt);
             setTerminalOutcome("returned_unrepaired");
             void details.syncConfirmedOrderPatch(detail.id,{
               situation_id:attempt.waiting_situation_id,
               terminal_pending_kind:"unrepaired",
               situation:situations.find((item:any)=>item.id===attempt.waiting_situation_id)||null,
               situation_started_at:attempt.started_at,
             });
           }}

        /> : !pendingEquipment && detailSection === "products-services" && !isDisposal ? <OrderProductsServicesSection
          order={detail}
          canEdit={!monitorView && !awaitingTerminalExit && !detail.completed_at && !detail.cancelled_at && (hasPermission("orders.edit") || hasPermission("orders.update"))}
          formatCurrency={formatCurrency}
          onPricingChange={pricing => details.setDetail((current: any) => current ? { ...current, ...pricing } : current)}
          onOverviewChange={handleItemsOverviewChange}
        /> : <>
          {!isDisposal && hasPermission("orders.section.sla_cards") && <ServiceOrderSlaCards order={detail} slaHours={getSlaForOrder(detail.service_type_id, detail.situation_id, detail.situation)?.hours ?? null} visits={slaVisits.visits} onOpenRecords={() => onOpenSubpage("sla-records")} />}
          <OrderDetailsContent
            detail={detail}
            equipmentEditor={pendingEquipment ? props.equipmentEditor : undefined}
            onReceiveEquipment={pendingEquipment && !monitorView && !detail.cancelled_at && !detail.completed_at && hasPermission("orders.edit") && props.onReceiveEquipment ? () => props.onReceiveEquipment?.(detail) : undefined}
            receivingLoading={props.receivingLoading}
            formatDate={fmtDate}
            formatState={stateLabel}
            getSla={getSlaForOrder}
            hasPermission={hasPermission}
            orderImages={orderImages}
            onViewImage={setViewImage}
            onSendSignature={!pendingEquipment && !monitorView && hasPermission("documents.signatures.send") ? () => {setSignaturePreferredDocType(null);setSignatureRequestOpen(true);} : undefined}
            onOpenQuote={()=>setDetailSection("products-services")}
                 onWhatsApp={!monitorView && (canUseWhatsAppModal || canOpenExternalWhatsApp)
              ? ()=>openOrderWhatsApp()
              : undefined}
          />
          {!pendingEquipment && !isDisposal && <OrderFinancialSummary detail={detail} formatCurrency={formatCurrency} />}
          {!pendingEquipment && !isDisposal && !monitorView && <OrderReturnFinancialSummary order={detail} hasPermission={hasPermission} />}
          {!pendingEquipment && !isDisposal && <OrderSolutionSummary detail={detail} usedItems={detailUsedItems} solutionImages={detailSolutionImages} usedItemsTotal={detailUsedItemsTotal} solutionCount={solutionCount} activeAttempt={activeSolutionAttempt} canUndo={!monitorView && hasPermission("orders.solve") && !detail.completed_at} formatSolvedAt={formatSolvedAt} formatCurrency={formatCurrency} onViewImage={setViewImage} onOpenRecords={openSolutionRecords} onUndo={openUndoSolution} />}
        </>}
        </>}
      </div>
      {monitorView ? <AdminStickyToolbar className="justify-between">
        <BtnSecondary onClick={closePage}>Voltar</BtnSecondary>
        <div className="flex items-center gap-2">
          {contactPhone && <AdminButton
            variant="secondary"
            title={monitorContact?.owner_name ? `Ligar para a empresa · proprietário: ${monitorContact.owner_name}` : "Ligar para a empresa"}
            aria-label="Ligar para a empresa parceira"
            onClick={() => { if (!notifyPhoneCallIntegration(phoneContactLinks(contactPhone).phone)) window.location.href = `tel:${contactPhone}`; }}
          >
            <Phone size={15} /> Ligar
          </AdminButton>}
          {contactWhatsapp && <BtnPrimary
            title={monitorContact?.owner_name ? `WhatsApp da empresa · proprietário: ${monitorContact.owner_name}` : "WhatsApp da empresa"}
            aria-label="Abrir WhatsApp da empresa parceira"
            onClick={() => { window.open(`https://wa.me/${contactWhatsapp}`, "_blank", "noopener,noreferrer"); }}
          >
            <WhatsAppBrandIcon size={15} /> WhatsApp
          </BtnPrimary>}
        </div>
      </AdminStickyToolbar> : <OrderDetailsActions
        detail={detail}
        statuses={statuses}
        situations={getSituationsForType(detail.service_type_id, detail.situation_id, detail.situation).filter(s=>!detail.order_intake_mode || !isFlowSituation(workspace.serviceTypes.find((t:any)=>t.id===detail.service_type_id),s,automaticFlowSettings.data?.automatic_order_situations) || s.id===detail.situation_id)}
        hasPermission={hasPermission}
        onClose={closePage}
        onStatusChange={statusId => updateOrderStatus(detail, statusId)}
        onSituationChange={situationId => { if(quoteExecutionAllowed) void updateOrderSituation({...detail,quote_proposal:quoteWorkflowEnabled?{status:quoteState?.status}:null}, situationId); }}
        onRequestParts={openPartRequestModal}
        partsRequestEnabled={partsRequestEnabled}
        onResolve={() => openSolveOrder(detail)}
        onComplete={isDisposal ? () => setTerminalOutcome("disposal_confirmed") : openCompletion}
        onTerminalExit={outcome => {
           if(awaitingDisposal && outcome!=="disposal_confirmed")return;
           if(awaitingUnrepairedReturn && outcome!=="returned_unrepaired")return;
           if(outcome==="returned_unrepaired" && !awaitingUnrepairedReturn && !returnQuoteForwarded)return;
           const rejected=outcome==="returned_unrepaired" && quoteState?.orderId===detail.id && quoteState.status==="rejected";
           const quote=queryClient.getQueryData<{rejection_reason?:string}>(["orders","quote",detail.organization_id,detail.id]);
           setTerminalInitialAttempt(null);
            setTerminalInitialReason(rejected?(quote?.rejection_reason||"Devolução após reprovação do orçamento."):outcome==="disposal_confirmed"&&quoteState?.status==="rejected"?"Descarte após reprovação do orçamento: "+(quote?.rejection_reason||""):"");
           setTerminalOutcome(outcome);
         }}
        onEdit={() => { void openEdit(detail); }}
        quoteMode={quoteWorkflowEnabled && detailSection === "products-services" && !quoteExecutionAllowed}
        quoteExecutionAllowed={quoteExecutionAllowed}
        returnQuoteForwarded={returnQuoteForwarded}
        quoteFooterHostId={quoteWorkflowEnabled && detailSection === "products-services" && !quoteExecutionAllowed ? "os-quote-toolbar-" + detail.id : undefined}
      />}
      </>}
    </AdminPage>}
  </>;
}
