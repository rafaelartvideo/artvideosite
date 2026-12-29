import { hasPendingEquipment } from "../domain/order-provisional-equipment";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { PortalContainerProvider } from "@/shared/ui/primitives/portal-container";
import { useDetachedOrderEditor } from "./useDetachedOrderEditor";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import type { AdminTab } from "@/features/admin-shell/domain/admin.types";
import { OSSituationsView } from "@/features/order-situations/presentation/OSSituationsView";
import { useOrderCompletion } from "@/features/orders/application/useOrderCompletion";
import { useOrderCustomerPersistence } from "@/features/orders/application/useOrderCustomerPersistence";
import { useOrderCustomerSelection } from "@/features/orders/application/useOrderCustomerSelection";
import { useOrderDetails } from "@/features/orders/application/useOrderDetails";
import { useOrderEditorWorkflow } from "@/features/orders/application/useOrderEditorWorkflow";
import { useMetricSession } from "@/features/operational-metrics/application/useMetricSession";
import { OPENING_STEP_KEYS } from "@/features/operational-metrics/domain/format-duration";
import { useOrderFilters } from "@/features/orders/application/useOrderFilters";
import { useOrderFormState } from "@/features/orders/application/useOrderFormState";
import { useOrderHistory } from "@/features/orders/application/useOrderHistory";
import { useOrderImages } from "@/features/orders/application/useOrderImages";
import { useOrderListMutations } from "@/features/orders/application/useOrderListMutations";
import { useOrderPartRequests } from "@/features/orders/application/useOrderPartRequests";
import { useOrderResolution } from "@/features/orders/application/useOrderResolution";
import { useOrderServiceAddress } from "@/features/orders/application/useOrderServiceAddress";
import { useOrderSituationDocuments } from "@/features/orders/application/useOrderSituationDocuments";
import { useOrdersWorkspace } from "@/features/orders/application/useOrdersWorkspace";
import {
  equipmentSummary,
  formatOrderCurrency,
  formatOrderDate,
  formatSolvedAt,
  slaForOrder,
  stateLabel,
  situationsForType,
  usedItemsTotal,
} from "@/features/orders/application/order-display-rules";
import { getServiceOrderForRoute } from "@/features/orders/infrastructure/orders-list.repository";
import { completeIntakeCustomerDemographics, getOrderCustomerById } from "@/features/orders/infrastructure/orders-customer.repository";
import {
  consumeQueueOsCode,
  releaseQueueOsCode,
  type QueueReservation,
} from "@/features/queue-integration/infrastructure/queue-integration.repository";
import { useQueueIntegrationSettings } from "@/features/queue-integration/application/useQueueIntegrationSettings";
import { QueueOsCodeDialog } from "@/features/queue-integration/presentation/QueueOsCodeDialog";
import { OrderDetailsPage } from "@/features/orders/presentation/OrderDetailsPage";
import { OrderEditorPage } from "@/features/orders/presentation/OrderEditorPage";
import { OrdersListWorkspace } from "@/features/orders/presentation/OrdersListWorkspace";
import { OrderDetailsSkeleton, OrderEditorSkeleton } from "@/features/orders/presentation/OrdersSkeletons";
import { OrderWorkflowModals } from "@/features/orders/presentation/OrderWorkflowModals";
import { Toast } from "@/shared/ui/admin/AdminFeedback";
import { AdminButton, AdminPage } from "@/shared/ui/admin/AdminLayout";
import { supabaseErrorMessage } from "@/shared/infrastructure/media.repository";

import type { IntakePrefill } from "../intake/order-intake.repository";

type SharedAccessMode = "default" | "read";
type OrderDetailSubpage = "history" | "documents" | "part-requests" | "sla-records" | "checklists";

type TabOrdersProps = {
  onNavigate?: (tab: AdminTab) => void;
  initialOrderId?: string | null;
  initialCustomerId?: string | null;
  initialCustomerLookup?: Promise<string | null>;
  initialIntake?: IntakePrefill | null;
  routeSubpage?: string | null;
  onOrderRouteChange?: (id: string | null, subpage?: string | null) => void;
  onOrderRouteClose?: () => void;
  organizationIdOverride?: string | null;
  accessMode?: SharedAccessMode;
  detailOnly?: boolean;
  /** Renderiza somente a Nova OS como janela sobre outro modal, sem segunda camada escura. */
  embeddedCreate?: boolean;
  /** Owner above the keyed draft: keep the same browser window across conversations. */
  embeddedDetachedEditor?: ReturnType<typeof useDetachedOrderEditor>;
  embeddedSwitchGuardRef?: MutableRefObject<(() => boolean) | null>;
  onEmbeddedClose?: () => void;
  onEmbeddedCreated?: (orderId: string) => void;
  monitorView?: boolean;
  monitorContact?: {
    phone?: string | null;
    whatsapp?: string | null;
    email?: string | null;
    owner_name?: string | null;
    owner_user_id?: string | null;
  } | null;
};

const READ_ONLY_PERMISSION_MARKERS = [
  ".create",
  ".edit",
  ".update",
  ".delete",
  ".change",
  ".manage",
  ".request",
  ".resend",
  ".dispatch",
  ".confirm",
  ".register",
  ".record",
  ".receive",
  ".resolve",
  ".solve",
  ".cancel",
  ".approve",
  ".reject",
  ".reopen",
  ".assign",
  ".complete",
  ".upload",
  ".remove",
  ".attach",
  ".email",
  ".send",
  ".export",
];

function isBlockedReadOnlyPermission(permission: string) {
  return permission.startsWith("orders.toolbar.")
    || READ_ONLY_PERMISSION_MARKERS.some(marker => permission.includes(marker));
}

export function TabOrders({
  onNavigate,
  initialOrderId,
  initialCustomerId,
  initialCustomerLookup,
  initialIntake,
  routeSubpage,
  onOrderRouteChange,
  onOrderRouteClose,
  organizationIdOverride,
  accessMode = "default",
  detailOnly = false,
  embeddedCreate = false,
  embeddedDetachedEditor,
  embeddedSwitchGuardRef,
  onEmbeddedClose,
  onEmbeddedCreated,
  monitorView = false,
  monitorContact = null,
}: TabOrdersProps) {
  const { user, profile, hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const scopedReadOnly = accessMode === "read";
  const effectiveHasPermission = (permission: string) => {
    if (!hasPermission(permission)) return false;
    if (!scopedReadOnly) return true;
    if (permission.startsWith("customers.") || permission.startsWith("equipment.")) return false;
    return !isBlockedReadOnlyPermission(permission);
  };

  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [queueGateOpen, setQueueGateOpen] = useState(false);
  const [subView, setSubView] = useState<"list" | "situations">("list");
  const [displayMode, setDisplayMode] = useState<"list" | "kanban">(() => {
    if (typeof window === "undefined") return "list";
    return window.localStorage.getItem("os_view_mode") === "kanban" ? "kanban" : "list";
  });
  const [saving, setSaving] = useState(false);
  // Cobre toda a criação, inclusive a atualização do cache e a navegação após o save.
  const [creationNoticeSuppressed, setCreationNoticeSuppressed] = useState(false);
  const localDetachedEditor = useDetachedOrderEditor();
  const detachedEditor = embeddedDetachedEditor ?? localDetachedEditor;
  const routedSaveInFlight = useRef(false);
  const editorTouched = useRef(false);
  const [detailInitialSection, setDetailInitialSection] = useState<"details" | "products-services">("details");
  // Concluir a partir da lista não altera a rota nem abre os detalhes da OS.
  const [completionFromListId, setCompletionFromListId] = useState<string | null>(null);
  const [completionFromListStarted, setCompletionFromListStarted] = useState(false);
  const [completionFromListReady, setCompletionFromListReady] = useState(false);
  const completionFromListRequestRef = useRef(0);
  const editOriginRef = useRef<"details" | "list">("details");
  const cancellingEditRef = useRef(false);
  const closingRouteRef = useRef<string | null>(null);
  const openingEditRouteRef = useRef<string | null>(null);
  const creatingDetailRouteRef = useRef<string | null>(null);

  const workspaceBase = useOrdersWorkspace({ showToast: setToast, organizationIdOverride });
  const {
    statuses,
    situations,
    serviceTypeSituations,
    profiles,
    serviceTypes,
    generalServices,
    loading: workspaceLoading,
    reloadWorkspace,
  } = workspaceBase;

  const formState = useOrderFormState();
  const { formOpen, editingOS, form, setForm, closeOrderForm } = formState;
  const [receivingOrderId,setReceivingOrderId]=useState<string|null>(null);
  const receivingRequestRef=useRef<string|null>(null);
  // Medição de abertura de OS: roda só enquanto o formulário de Nova OS está aberto (nunca na edição, recebimento ou retorno).
  const openingMetrics = useMetricSession({
    processKey: "os_opening", organizationId: workspaceBase.organizationId, userId: user?.id,
    active: Boolean(formOpen && !editingOS && !receivingOrderId && !scopedReadOnly && hasPermission("orders.create")),
    steps: { initial: "customer", known: OPENING_STEP_KEYS }, source: initialIntake ? "intake" : "manual",
  });
  const saveReachedServerRef = useRef(false);

  const queueSettingsQuery = useQueueIntegrationSettings(workspaceBase.organizationId);
  const queueSettings = workspaceBase.organizationId ? queueSettingsQuery.data || null : null;
  const queueSettingsLoading = queueSettingsQuery.isLoading;
  const queueCodeRequired = Boolean(queueSettings?.enabled && queueSettings.require_code_for_orders);

  const imagesController = useOrderImages();
  const { solutionImages, replaceOrderImages, replaceSolutionImages } = imagesController;

  const customerSelection = useOrderCustomerSelection(organizationIdOverride);
  const { selectedCustomer, setSelectedCustomer, setEditingCustomer, customerDraft, customerAddressDraft, setAddressExpanded } = customerSelection;

  const serviceAddress = useOrderServiceAddress({
    form,
    setForm,
    selectedCustomer,
  });
  const { ibgeStates } = serviceAddress;

  const filters = useOrderFilters({
    organizationId: workspaceBase.organizationId,
    stateOptions: ibgeStates,
    // Busca combinada apenas no acesso compartilhado legado. No CRM, campos separados.
    matchOrderNumberOrExternal: Boolean(scopedReadOnly || workspaceBase.isOrganizationOverride),
    kanbanMode: displayMode === "kanban" && !scopedReadOnly,
    // Não buscar páginas/contadores da lista em detalhes, documentos ou editor.
    // Os dados já vistos continuam no cache para o retorno.
    enabled: !detailOnly && !initialOrderId && subView === "list",
  });
  const {
    orders,
    setOrders,
    loading: ordersLoading,
    error: ordersError,
  } = filters;
  // Não usar a consulta ampla de referências para segurar a lista paginada.
  // Detalhes/edição continuam respeitando workspaceLoading separadamente.
  const workspace = { ...workspaceBase, orders, setOrders, loading: ordersLoading };

  useEffect(() => {
    if (!ordersError) return;
    setToast({
      msg: `Erro ao carregar OS: ${systemErrorMessage(ordersError)}`,
      type: "error",
    });
  }, [ordersError]);

  const customerPersistence = useOrderCustomerPersistence({
    selectedCustomer,
    setSelectedCustomer,
    setEditingCustomer,
    customerDraft,
    customerAddressDraft,
    setAddressExpanded,
    setSaving,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    organizationIdOverride,
  });

  const partRequests = useOrderPartRequests({
    reloadOrders: reloadWorkspace,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    formatError: supabaseErrorMessage,
  });
  const {
    detailPartRequests,
    loadPartRequests,
    getTestPendingQuantity,
  } = partRequests;

  const detailsController = useOrderDetails({
    loadPartRequests,
    clearPartRequests: partRequests.clearActiveOrder,
    replaceOrderImages,
    organizationIdOverride,
    loadPartRequestsEnabled: !scopedReadOnly,
    patchOrderList:(id,patch)=>setOrders(current=>current.map(order=>order.id===id&&order.organization_id===workspaceBase.organizationId?{...order,...patch}:order)),
  });
  const {
    detail,
    setDetail,
    detailUsedItems,
    setDetailUsedItems,
    setDetailSolutionImages,
    openDetail,
    openFreshDetail,
    closeDetail,
  } = detailsController;

  const orderHistory = useOrderHistory({
    orderId: detail?.id,
    userId: user?.id,
    profiles,
    showToast: setToast,
  });
  const orderDocuments = useOrderSituationDocuments({
    orderId: detail?.id,
    organizationId: detail?.organization_id,
    serviceTypeId: detail?.service_type_id,
    situations,
    serviceTypeSituations,
    hasPermission: effectiveHasPermission,
  });

  const resolutionController = useOrderResolution({
    detail,
    setDetail,
    syncConfirmedOrderPatch:detailsController.syncConfirmedOrderPatch,
    setOrders,
    detailPartRequests,
    getTestPendingQuantity,
    solutionImages,
    replaceOrderImages,
    replaceSolutionImages,
    setDetailUsedItems,
    setDetailSolutionImages,
    reloadOrders: reloadWorkspace,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    formatError: supabaseErrorMessage,
    setSaving,
  });
  const { solveOpen } = resolutionController;

  const completionController = useOrderCompletion({
    detail,
    usedItems: detailUsedItems,
    setDetail,
    syncConfirmedOrderPatch:detailsController.syncConfirmedOrderPatch,
    setOrders,
    reloadOrders: reloadWorkspace,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    formatError: supabaseErrorMessage,
    setSaving,
  });

  // Uma conclusão iniciada nos detalhes não pode continuar aberta
  // invisivelmente depois que a rota e a OS foram encerradas.
  useEffect(() => {
    if (completionFromListId || initialOrderId || detail || !completionController.open) return;
    completionController.closeCompletion();
  }, [completionFromListId, initialOrderId, detail?.id, completionController.open]);

  useEffect(() => {
    if (!completionFromListId || completionFromListStarted || !detailsController.detailReady
      || detail?.id !== completionFromListId) return;
    // A primeira abertura usa os dados realmente hidratados, não um preview da linha.
    setCompletionFromListStarted(true);
    // A abertura faz uma consulta assíncrona de cobrança. Não desmontar a
    // preparação enquanto a primeira resposta ainda não chegou.
    const attempt = completionFromListRequestRef.current;
    void completionController.openCompletion(detail).then(started => {
      if (completionFromListRequestRef.current !== attempt || started) return;
      // Requisitos inválidos: o hook já informou o motivo em uma notificação.
      setCompletionFromListId(null);
      setCompletionFromListStarted(false);
      setCompletionFromListReady(false);
      closeDetail();
    });
  }, [completionFromListId, completionFromListStarted, detailsController.detailReady, detail]);

  // Um único estado de preparação cobre a carga do detalhe E das dependências
  // financeiras/comerciais. Só revela o conteúdo depois que todas concluíram.
  useEffect(() => {
    if (!completionFromListId || !completionFromListStarted || completionFromListReady || !completionController.open) return;
    if (completionController.billingPreparing || completionController.billingError) return;
    if (completionController.commercialItemsLoading || completionController.financeOptionsLoading
      || completionController.paymentProofRequirementLoading) return;
    setCompletionFromListReady(true);
  }, [
    completionFromListId, completionFromListStarted, completionFromListReady, completionController.open,
    completionController.billingPreparing, completionController.billingError,
    completionController.commercialItemsLoading, completionController.financeOptionsLoading,
    completionController.paymentProofRequirementLoading,
  ]);

  useEffect(() => {
    if (!completionFromListId || !completionFromListReady || completionController.open) return;
    // Só limpar após o modal ter realmente aberto e concluído sua preparação.
    // Antes, open=false durante a consulta fazia o modal piscar e desaparecer.
    // Fechar a conclusão devolve diretamente à lista, preservando filtros e paginação.
    setCompletionFromListId(null);
    setCompletionFromListStarted(false);
    setCompletionFromListReady(false);
    closeDetail();
  }, [completionFromListId, completionFromListReady, completionController.open]);

  const orderEditor = useOrderEditorWorkflow({
    userId: user?.id,
    workspace,
    formState,
    images: imagesController,
    customers: customerSelection,
    address: serviceAddress,
    customerPersistence,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    setSaving: ((value: Parameters<typeof setSaving>[0]) => { if (value === true) saveReachedServerRef.current = true; setSaving(value); }) as typeof setSaving,
    formatError: supabaseErrorMessage,
    organizationIdOverride,
  });
  const { selectCustomer, openNew: openBlankOrder, openEdit, save: saveOS } = orderEditor;
  const openNew = (queueContext?:{reservationId?:string|null;ticketNumber?:string|null;overrideReason?:string|null}) => {
    setCreationNoticeSuppressed(false);
    const intake=initialIntake;
    openBlankOrder(intake ? {...queueContext,creationRequestId:intake.id} : queueContext);
    if(!intake)return;
    const p=intake.payload;
    const model=workspace.equipmentModels.find((m:any)=>m.equipment_brand_id===p.brand_id && (m.id===p.model_id||String(m.name||"").trim().toLowerCase()===p.model.trim().toLowerCase()));
    const brandValid=workspace.equipmentBrands.some((b:any)=>b.id===p.brand_id&&b.equipment_type_id===p.type_id);
    const typeValid=workspace.equipmentTypes.some((t:any)=>t.id===p.type_id);
    setForm(current=>({...current,equipment_type_id:typeValid?p.type_id:"",equipment_brand_id:typeValid&&brandValid?p.brand_id||"":"",equipment_model_id:typeValid&&brandValid?model?.id||"":"",model:p.model,serial_number:p.serial,customer_notes:p.problem,service_type_id:workspace.serviceTypes.some((t:any)=>t.id===p.service_type_id&&!t.is_disposal)?p.service_type_id||"":"",technicalValues:typeValid?Object.fromEntries(workspace.technicalFieldLinks.filter((l:any)=>l.equipment_type_id===p.type_id&&(l.technical_field||workspace.technicalFields.find((f:any)=>f.id===l.technical_field_id))?.is_active!==false).map((l:any)=>[l.technical_field_id,p.technical_values?.[l.technical_field_id]||((l.technical_field||workspace.technicalFields.find((f:any)=>f.id===l.technical_field_id))?.field_key==="numero_serie"?p.serial:"")])):{}}));
    replaceOrderImages(intake.images.map(im=>({...im,url:im.url}))); // existing media IDs; no second upload
  };

  // One customer lookup per editor opening. A late response must not overwrite manual input.
  const initialCustomerRequest = useRef(0);
  const customerLookupScope = useRef({org:workspaceBase.organizationId, customerId:form.customer_id, search:customerSelection.customerSearch, quick:formState.quickCustomer, open:formOpen});
  customerLookupScope.current={org:workspaceBase.organizationId,customerId:form.customer_id,search:customerSelection.customerSearch,quick:formState.quickCustomer,open:formOpen};
  useEffect(()=>()=>{initialCustomerRequest.current++;},[]);
  const loadInitialCustomerForNewOrder = async () => {
    const org=workspaceBase.organizationId;
    if ((!initialCustomerId && !initialCustomerLookup) || !org) return;
    const request=++initialCustomerRequest.current;
    const stillCurrent=()=>initialCustomerRequest.current===request && customerLookupScope.current.org===org
      && customerLookupScope.current.open && !customerLookupScope.current.customerId && !customerLookupScope.current.search && !customerLookupScope.current.quick;
    try {
      const customerId=initialCustomerId || await initialCustomerLookup;
      if (!customerId || initialCustomerRequest.current!==request) return;
      const { data, error } = await getOrderCustomerById(org, customerId);
      if (!stillCurrent()) return;
      if (error) throw error;
      if (!data) {
        setToast({ msg: "O cliente informado não foi encontrado nesta empresa.", type: "error" });
        return;
      }
      selectCustomer(data);
    } catch (error) {
      if(stillCurrent())setToast({
        msg: `Não foi possível carregar o cliente na Nova OS: ${systemErrorMessage(error)}`,
        type: "error",
      });
    }
  };

  const listMutations = useOrderListMutations({
    orders,
    setOrders,
    statuses,
    situations,
    detail,
    setDetail,
    syncConfirmedOrderPatch:detailsController.syncConfirmedOrderPatch,
    userId: user?.id,
    hasPermission: effectiveHasPermission,
    showToast: setToast,
    formatError: supabaseErrorMessage,
    syncRelatedCaches: reloadWorkspace,
    organizationIdOverride,
  });

  useEffect(() => {
    let cancelled = false;

    if (cancellingEditRef.current) {
      if (routeSubpage === "edit") return;
      cancellingEditRef.current = false;
    }

    if (closingRouteRef.current) {
      if (initialOrderId === closingRouteRef.current) {
        return () => { cancelled = true; };
      }
      closingRouteRef.current = null;
    }

    if (routeSubpage !== "edit") openingEditRouteRef.current = null;
    if (receivingOrderId && (!onOrderRouteChange || initialOrderId===receivingOrderId) && !routeSubpage && detail?.id===receivingOrderId) return () => { cancelled=true; };
    if (receivingOrderId) {
      receivingRequestRef.current=null;
      setReceivingOrderId(null);
      closeOrderForm();
      // Never re-use the hydrated receipt form as a general editor.
      if (routeSubpage==="edit" && initialOrderId===receivingOrderId) {
        setToast({msg:"Edição bloqueada. Use Preencher equipamento nos detalhes da OS.",type:"error"});
        onOrderRouteChange?.(receivingOrderId,null);
      }
      return () => { cancelled=true; };
    }

    // Exibir uma OS existente não depende da carga de marcas, modelos,
    // produtos e permissões de edição. Busca direta da OS pode começar antes
    // do RPC de referências, evitando URL alterada com tela parada.
    if (workspaceLoading && (initialOrderId === "new" || routeSubpage === "edit")) {
      return () => { cancelled = true; };
    }

    if (!initialOrderId) {
      if (detail && !completionFromListId) closeDetail();
      if (formOpen) closeOrderForm();
      return () => { cancelled = true; };
    }

    if (initialOrderId === "new" || routeSubpage === "edit") {
      if (scopedReadOnly) {
        if (detail) closeDetail();
        if (formOpen) closeOrderForm();
        onOrderRouteChange?.(null, null);
        return () => { cancelled = true; };
      }
      if (initialOrderId === "new") {
        if (creatingDetailRouteRef.current) {
          return () => { cancelled = true; };
        }
        if (detail) closeDetail();
        if (!formOpen || editingOS) {
          if (queueSettingsLoading) return () => { cancelled = true; };
          if (queueCodeRequired) {
            setQueueGateOpen(true);
          } else {
            openNew();
            void loadInitialCustomerForNewOrder();
          }
        }
        return () => { cancelled = true; };
      }
    }

    if (routeSubpage !== "edit" && detail?.id === initialOrderId) {
      if (formOpen && (
        editingOS?.id === initialOrderId
        || creatingDetailRouteRef.current === initialOrderId
      )) {
        closeOrderForm();
      }
      if (creatingDetailRouteRef.current === initialOrderId) {
        creatingDetailRouteRef.current = null;
      }
      return () => { cancelled = true; };
    }
    if (routeSubpage === "edit" && formOpen && editingOS?.id === initialOrderId) {
      openingEditRouteRef.current = null;
      if (detail?.id === initialOrderId) closeDetail();
      return () => { cancelled = true; };
    }

    const openRoutedOrder = (order: any) => {
      if (cancelled) return;
      if (routeSubpage === "edit") {
        if (formOpen && editingOS?.id === order.id) {
          openingEditRouteRef.current = null;
          if (detail?.id === order.id) closeDetail();
          return;
        }
        if (openingEditRouteRef.current === order.id) return;
        openingEditRouteRef.current = order.id;
        if (detail?.id === order.id) closeDetail();
        void openEdit(order)
          .then(opened => {
            if (!opened && openingEditRouteRef.current === order.id) {
              onOrderRouteChange?.(order.id, null);
            }
          })
          .finally(() => {
            if (openingEditRouteRef.current === order.id) openingEditRouteRef.current = null;
          });
        return;
      }
      if (formOpen) closeOrderForm();
      setDetailInitialSection("details");
      if (detail?.id !== order.id) openDetail(order);
    };

    const orderOnPage = orders.find(item => item.id === initialOrderId);
    if (orderOnPage) {
      openRoutedOrder(orderOnPage);
      return () => { cancelled = true; };
    }

    if (!workspaceBase.organizationId) return () => { cancelled = true; };
    // fetchQuery compartilha a requisição entre efeitos disparados por troca
    // de rota/lista e reutiliza o resultado por um curto período. Antes,
    // cada re-render podia iniciar outro GET idêntico durante a navegação.
    const routeOrganizationId = workspaceBase.organizationId;
    void queryClient.fetchQuery({
      queryKey: ["orders", "route-preview", routeOrganizationId, initialOrderId],
      staleTime: 5 * 60_000,
      queryFn: () => getServiceOrderForRoute(routeOrganizationId, initialOrderId),
    }).then(order => {
        if (!order) {
          if (!cancelled) {
            setToast({ msg: "A OS solicitada não foi encontrada.", type: "error" });
            // Numa troca entre OS, desfaz a rota inválida mantendo a OS anterior.
            if (detail?.id && detail.id !== initialOrderId) onOrderRouteChange?.(detail.id, null);
          }
          return;
        }
        openRoutedOrder(order);
      })
      .catch(error => {
        if (!cancelled) {
          setToast({ msg: `Erro ao carregar OS: ${systemErrorMessage(error)}`, type: "error" });
          if (detail?.id && detail.id !== initialOrderId) onOrderRouteChange?.(detail.id, null);
        }
      });

    return () => { cancelled = true; };
  }, [initialOrderId, initialCustomerId, routeSubpage, workspaceLoading, workspaceBase.organizationId, orders, detail?.id, formOpen, editingOS?.id, scopedReadOnly, completionFromListId, queueSettingsLoading, queueCodeRequired, queryClient, receivingOrderId, onOrderRouteChange]);

  const openRoutedDetail = (order: any) => {
    closingRouteRef.current = null;
    openingEditRouteRef.current = null;
    setDetailInitialSection("details");
    openDetail(order);
    if (onOrderRouteChange) onOrderRouteChange(order.id, null);
  };

  const openCompletionFromList = (order: any) => {
    if (!effectiveHasPermission("orders.complete") || hasPendingEquipment(order)) return;
    if (completionController.open || completionFromListId) {
      setToast({ msg: "Já existe uma conclusão aberta ou sendo preparada. Conclua ou cancele a anterior antes de iniciar outra.", type: "error" });
      return;
    }
    completionFromListRequestRef.current += 1;
    setCompletionFromListStarted(false);
    setCompletionFromListReady(false);
    setCompletionFromListId(order.id);
    // Carrega a versão completa, mas mantém a lista e a rota onde estavam.
    openFreshDetail(order);
  };

  const openRoutedNew = () => {
    if (!effectiveHasPermission("orders.create")) return;
    closingRouteRef.current = null;
    openingEditRouteRef.current = null;
    if (onOrderRouteChange) {
      onOrderRouteChange("new", null);
      return;
    }
    if (queueSettingsLoading) {
      setToast({ msg: "Carregando a configuração da Fila Eletrônica.", type: "error" });
      return;
    }
    if (queueCodeRequired) {
      setQueueGateOpen(true);
      return;
    }
    openNew();
  };

  const cancelQueueGate = () => {
    setQueueGateOpen(false);
    if (embeddedCreate) {
      onEmbeddedClose?.();
      return;
    }
    if (initialOrderId === "new") onOrderRouteChange?.(null, null);
  };

  const openNewWithQueueReservation = (reservation: QueueReservation) => {
    setQueueGateOpen(false);
    openNew({
      reservationId: reservation.id,
      ticketNumber: reservation.ticket_number,
    });
    void loadInitialCustomerForNewOrder();
  };

  const openNewWithQueueOverride = (reason: string) => {
    setQueueGateOpen(false);
    openNew({ overrideReason: reason });
    void loadInitialCustomerForNewOrder();
  };

  const openInlineReceipt = async (order:any) => {
    if(!effectiveHasPermission("orders.edit") || !hasPendingEquipment(order) || receivingOrderId || receivingRequestRef.current || order.completed_at || order.cancelled_at)return;
    receivingRequestRef.current=order.id;setReceivingOrderId(order.id);
    const opened=await openEdit(order, "receipt");
    if(receivingRequestRef.current!==order.id)return;
    receivingRequestRef.current=null;
    if(!opened)setReceivingOrderId(null);
  };
  const cancelInlineReceipt=()=>{receivingRequestRef.current=null;setReceivingOrderId(null);closeOrderForm();if(detail?.id)void detailsController.retryDetailLoad();};
  const openRoutedEdit = async (order: any) => {
    if (!effectiveHasPermission("orders.edit") || receivingOrderId) return;
    editOriginRef.current = detail?.id === order.id ? "details" : "list";
    closingRouteRef.current = null;

    if (onOrderRouteChange) {
      openingEditRouteRef.current = order.id;
      onOrderRouteChange(order.id, "edit");
      const opened = await openEdit(order);
      if (openingEditRouteRef.current === order.id) openingEditRouteRef.current = null;
      if (opened) {
        closeDetail();
      } else {
        onOrderRouteChange(order.id, null);
      }
      return;
    }

    const opened = await openEdit(order);
    if (opened) closeDetail();
  };

  const openRoutedSubpage = (subpage: OrderDetailSubpage) => {
    const orderId = detail?.id || initialOrderId;
    if (!orderId || orderId === "new") return;
    onOrderRouteChange?.(orderId, subpage);
  };

  const closeRoutedSubpage = () => {
    orderHistory.resetPageState();
    const orderId = detail?.id || initialOrderId;
    if (!orderId || orderId === "new") return;
    onOrderRouteChange?.(orderId, null);
  };

  const closeRoutedPage = () => {
    if (completionController.open && !completionFromListId) completionController.closeCompletion();
    if (embeddedCreate) {
      onEmbeddedClose?.();
      return;
    }
    const routedId = initialOrderId || detail?.id || null;
    if (routedId) closingRouteRef.current = routedId;
    openingEditRouteRef.current = null;

    if (initialOrderId && onOrderRouteClose) {
      onOrderRouteClose();
    } else if (onOrderRouteChange) {
      onOrderRouteChange(null, null);
    }

    // Em rotas de detalhes, preserve a OS até a navegação concluir.
    // O efeito que observa initialOrderId faz a limpeza ao sair da rota;
    // limpar agora exibia "Carregando OS" por um frame no fechamento.
    if (!initialOrderId || (!onOrderRouteClose && !onOrderRouteChange)) closeDetail();
    closeOrderForm();
    orderHistory.resetPageState();
  };

  const cancelOrderEditor = () => {
    if (!editingOS) {
      openingMetrics.cancel();
      const reservationId = String(form.queue_reservation_id || "");
      if (workspaceBase.organizationId && reservationId) {
        void releaseQueueOsCode(workspaceBase.organizationId, reservationId).catch(() => undefined);
      }
      closeRoutedPage();
      return;
    }
    const order = editingOS;
    openingEditRouteRef.current = null;
    closeOrderForm();
    if (editOriginRef.current === "list") {
      closeRoutedPage();
      return;
    }
    closingRouteRef.current = null;
    if (onOrderRouteChange) {
      cancellingEditRef.current = true;
      onOrderRouteChange(order.id, null);
    } else {
      setDetailInitialSection("details");
      openDetail(order);
    }
  };

  const saveRoutedOrder = async () => {
    if (routedSaveInFlight.current) return;
    routedSaveInFlight.current = true;
    const wasCreating = !editingOS;
    let creationConfirmed = false;
    if (wasCreating) setCreationNoticeSuppressed(true);
    try {
    if(wasCreating&&initialIntake&&(!form.equipment_type_id||!form.equipment_brand_id||!form.equipment_model_id||!form.serial_number.trim()||!form.service_type_id)){setToast({msg:"Confira equipamento, marca, modelo, número de série e tipo de atendimento antes de criar a OS. Cadastre o modelo informado, se necessário.",type:"error"});openingMetrics.noteValidationError();return;}
    if(wasCreating&&initialIntake){
      if(!workspace.serviceTypes.some((t:any)=>t.id===form.service_type_id&&!t.is_disposal)){setToast({msg:"Selecione um tipo de atendimento válido.",type:"error"});openingMetrics.noteValidationError();return;}
      const fields=workspace.technicalFieldLinks.filter((l:any)=>l.equipment_type_id===form.equipment_type_id).map((l:any)=>({...l,technical_field:l.technical_field||workspace.technicalFields.find((f:any)=>f.id===l.technical_field_id)})).filter((l:any)=>l.technical_field&&l.technical_field.is_active!==false);
      for(const l of fields){const field=l.technical_field;const value=String(field.field_key==="numero_serie"?form.serial_number:form.technicalValues[l.technical_field_id]||"").trim();if(!value||(field.field_type==="number"&&!/^-?\d+(?:[.,]\d+)?$/.test(value))){setToast({msg:"Confira o campo "+field.label+".",type:"error"});openingMetrics.noteValidationError();return;}}
      if(form.customer_notes.trim().length<5||!imagesController.orderImages.some(im=>im.kind==="label")||!imagesController.orderImages.some(im=>im.kind==="equipment")){setToast({msg:"Confira a descrição do problema e as fotos da etiqueta e do defeito.",type:"error"});openingMetrics.noteValidationError();return;}
    }
    const queueReservationId = wasCreating ? String(form.queue_reservation_id || "") : "";
    saveReachedServerRef.current = false;
    const savedOrderId = await saveOS();
    if (!savedOrderId) {
      if (wasCreating) { if (saveReachedServerRef.current) openingMetrics.noteSaveError(); else openingMetrics.noteValidationError(); }
      return;
    }
    creationConfirmed = wasCreating;
    // Encerra a medição só depois que o servidor confirmou a criação (falhas aqui nunca afetam a OS).
    if (wasCreating) void openingMetrics.complete(savedOrderId);
    if (wasCreating) setToast({ msg: "OS criada com sucesso!", type: "success" });
    const demographics=initialIntake?.verifiedDemographics;
    if(wasCreating && demographics && workspaceBase.organizationId && effectiveHasPermission("customers.edit") && form.customer_id===demographics.customerId){
      try { await completeIntakeCustomerDemographics(workspaceBase.organizationId,demographics.customerId,demographics); }
      catch(error){ setToast({msg:systemErrorMessage(error,"OS criada, mas não foi possível completar os dados do CPF."),type:"error"}); }
    }

    openingEditRouteRef.current = null;

    if (wasCreating && queueReservationId && workspaceBase.organizationId) {
      try {
        await consumeQueueOsCode(workspaceBase.organizationId, queueReservationId, savedOrderId);
      } catch (error) {
        setToast({
          msg: systemErrorMessage(error, "A OS foi criada, mas a confirmação no sistema de filas ficou pendente."),
          type: "error",
        });
      }
    }

    if (wasCreating && embeddedCreate) {
      closeOrderForm();
      onEmbeddedCreated?.(savedOrderId);
      return;
    }

    if (wasCreating) {
      if (!workspaceBase.organizationId) {
        creationConfirmed = false;
        setToast({ msg: "A OS foi criada, mas não foi possível carregar os detalhes.", type: "error" });
        return;
      }

      creatingDetailRouteRef.current = savedOrderId;
      setSaving(true);
      try {
        const createdOrder = await getServiceOrderForRoute(workspaceBase.organizationId, savedOrderId);
        if (!createdOrder) throw new Error("OS não encontrada após a criação.");
        queryClient.setQueryData(["orders", "route-preview", workspaceBase.organizationId, savedOrderId], createdOrder);

        closingRouteRef.current = null;
        setDetailInitialSection("details");
        openFreshDetail(createdOrder);

        if (onOrderRouteChange) {
          onOrderRouteChange(savedOrderId, null);
        } else {
          creatingDetailRouteRef.current = null;
          closeOrderForm();
        }
      } catch (error) {
        creatingDetailRouteRef.current = null;
        creationConfirmed = false;
        setToast({
          msg: `A OS foi criada, mas não foi possível abrir os detalhes: ${systemErrorMessage(error)}`,
          type: "error",
        });
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!workspaceBase.organizationId) {
      setToast({ msg: "A OS foi atualizada, mas não foi possível recarregar os detalhes.", type: "error" });
      return;
    }

    try {
      const updatedOrder = await getServiceOrderForRoute(workspaceBase.organizationId, savedOrderId);
      if (!updatedOrder) throw new Error("OS não encontrada após a atualização.");
      queryClient.setQueryData(["orders", "route-preview", workspaceBase.organizationId, savedOrderId], updatedOrder);

      closingRouteRef.current = null;
      setDetailInitialSection("details");
      if(receivingOrderId===savedOrderId){
        // Recebimento confirmado: atualize a mesma OS e o cache sem desmontar
        // a página nem exibir o skeleton de carregamento novamente.
        await detailsController.syncConfirmedOrderPatch(savedOrderId,updatedOrder);
        receivingRequestRef.current=null;setReceivingOrderId(null);closeOrderForm();return;
      }
      openFreshDetail(updatedOrder);

      if (onOrderRouteChange) {
        onOrderRouteChange(savedOrderId, null);
      } else {
        closeOrderForm();
      }
    } catch (error) {
      setToast({
        msg: `A OS foi atualizada, mas não foi possível abrir os detalhes atualizados: ${systemErrorMessage(error)}`,
        type: "error",
      });
    }
    } finally {
      routedSaveInFlight.current = false;
      // Em erro, volta a permitir consultas; no sucesso, só a próxima Nova OS reativa o aviso.
      if (wasCreating && !creationConfirmed) setCreationNoticeSuppressed(false);
    }
  };

  const setViewMode = (mode: "list" | "kanban") => {
    setDisplayMode(mode);
    window.localStorage.setItem("os_view_mode", mode);
  };

  const fmtDate = formatOrderDate;
  const getStateLabel = (value: unknown) => stateLabel(value, ibgeStates);
  const getSituationsForType = (serviceTypeId: string, currentSituationId?: string, currentSituation?: any) =>
    situationsForType(serviceTypeId, serviceTypeSituations, situations, currentSituationId, currentSituation);
  const getSlaForOrder = (serviceTypeId?: string, situationId?: string, relatedSituation?: any) =>
    slaForOrder(serviceTypeId, situationId, relatedSituation, serviceTypeSituations, situations, serviceTypes.find((t:any)=>t.id===serviceTypeId));

  useLayoutEffect(() => {
    if (!embeddedSwitchGuardRef) return;
    const guard = () => {
      if (saving || routedSaveInFlight.current || formState.pendingCreatedOrderId) {
        setToast({msg:"Conclua o salvamento da OS atual antes de trocar de atendimento.",type:"error"});
        return false;
      }
      if (queueGateOpen || form.queue_reservation_id || formState.quickCustomer || formState.quickEquipment || customerSelection.editingCustomer) {
        setToast({msg:"Conclua ou cancele a etapa aberta da Nova OS antes de trocar de atendimento.",type:"error"});
        return false;
      }
      const hasDraft = editorTouched.current || imagesController.orderImages.length>0
        || Boolean(form.customer_notes || form.internal_notes || form.serial_number || form.equipment_type_id
          || form.external_os_number || form.model || form.accessories || form.equipment_condition || form.unlock_dirty
          || Object.keys(form.custom_field_values).length || Object.keys(form.technicalValues).length);
      return !hasDraft || window.confirm("Há dados não salvos na Nova OS atual. Descartar este preenchimento e abrir a OS do outro atendimento?");
    };
    embeddedSwitchGuardRef.current = guard;
    return () => { if (embeddedSwitchGuardRef.current === guard) embeddedSwitchGuardRef.current = null; };
  });
  if (subView === "situations" && !scopedReadOnly) return <OSSituationsView onBack={() => setSubView("list")} />;

  const formatCurrency = formatOrderCurrency;
  const detailUsedItemsTotal = usedItemsTotal(detailUsedItems);
  const editingRouteActive = routeSubpage === "edit" && Boolean(initialOrderId && initialOrderId !== "new");
  const editingContentReady = formOpen && (!editingRouteActive || editingOS?.id === initialOrderId);
  const routedDetailLoading = Boolean(
    initialOrderId
    && initialOrderId !== "new"
    && !detail
    && !formOpen
    && !solveOpen
    && !editingRouteActive
    && closingRouteRef.current !== initialOrderId
  );

  const detailPageVisible = Boolean(detail && !completionFromListId && !solveOpen && !editingRouteActive && (!onOrderRouteChange || initialOrderId));
  // A troca entre OS original e retorno usa a mesma página já montada.
  // Durante a primeira consulta, apresentar a estrutura imediatamente.
  const switchingRoutedOrder = Boolean(detailPageVisible && initialOrderId
    && (detail?.id !== initialOrderId
      || (detailsController.hadHydratedOrder && !detailsController.detailHydrated)));
  const detailHasError = detailPageVisible && !detailsController.detailHydrated && Boolean(detailsController.detailLoadError);
  const detailIsLoading = routedDetailLoading || (detailPageVisible && !detailsController.detailHydrated && !detailHasError && !switchingRoutedOrder);

  const content = (
    <div className="orders-list-workspace space-y-5">
      {toast && <Toast message={toast.msg} type={toast.type} persistent={toast.type === "error"} onRetry={toast.msg.startsWith("Erro ao carregar dados da OS") ? workspaceBase.retryLoadWorkspace : undefined} onClose={() => setToast(null)} />}

      {queueSettings && workspaceBase.organizationId && <QueueOsCodeDialog
        open={queueGateOpen}
        organizationId={workspaceBase.organizationId}
        settings={queueSettings}
        canManagerOverride={effectiveHasPermission("settings.update")}
        onValidated={openNewWithQueueReservation}
        onOverride={openNewWithQueueOverride}
        onCancel={cancelQueueGate}
      />}

      {detailIsLoading && <OrderDetailsSkeleton onClose={closeRoutedPage} orderNumber={detail?.os_number}/>}
      {detailHasError && <AdminPage open onClose={closeRoutedPage} breadcrumb="Ordens de Serviço" title="Não foi possível carregar a OS" maxW="max-w-2xl" smoothMotion={false}>
        <div role="alert" className="space-y-4 p-5">
          <p className="text-sm text-muted-foreground">{systemErrorMessage(detailsController.detailLoadError, "Não foi possível consultar os dados desta OS.")}</p>
          <AdminButton variant="tertiary" onClick={() => { void detailsController.retryDetailLoad(); }}>Tentar novamente</AdminButton>
        </div>
      </AdminPage>}
      {!scopedReadOnly && editingRouteActive && !editingContentReady && (
        <AdminPage open fullPage smoothMotion={false}
          onClose={() => onOrderRouteChange?.(initialOrderId || null, null)}
          breadcrumb="Ordens de Serviço" title="Editar OS"
          subtitle="Carregando os dados para edição">
          <div className="p-5"><OrderEditorSkeleton /></div>
        </AdminPage>
      )}

      <OrdersListWorkspace
        // A rota, não a limpeza assíncrona de detail, determina quando a lista volta.
        // Assim, lista e detalhe trocam juntos, sem um frame vazio/intermediário.
        visible={!detailOnly && !initialOrderId && !editingRouteActive && !formOpen && !solveOpen && (!detail || Boolean(onOrderRouteChange) || Boolean(completionFromListId))}
        displayMode={displayMode}
        workspace={workspace}
        filters={filters}
        mutations={listMutations}
        serviceAddress={serviceAddress}
        canCreate={effectiveHasPermission("orders.create")}
        hasPermission={effectiveHasPermission}
        onDisplayModeChange={setViewMode}
        onCreate={openRoutedNew}
        onOpenDetail={openRoutedDetail}
        onOpenEdit={openRoutedEdit}
        onComplete={openCompletionFromList}
        getSituations={getSituationsForType}
        formatDate={fmtDate}
        equipmentSummary={equipmentSummary}
      />

      {!detailIsLoading && !detailHasError && <OrderDetailsPage
        // Não mantenha a OS anterior renderizada enquanto a rota já aponta para a lista.
        visible={detailPageVisible}
        transitionPending={switchingRoutedOrder}
        initialSection={detailInitialSection}
        userId={user?.id}
        profileName={profile?.full_name}
        workspace={workspace}
        details={detailsController}
        history={orderHistory}
        documents={orderDocuments}
        routeSubpage={routeSubpage}
        onOpenSubpage={openRoutedSubpage}
        onCloseSubpage={closeRoutedSubpage}
        images={imagesController}
        partRequests={partRequests}
        resolution={resolutionController}
        completion={completionController}
        mutations={listMutations}
        hasPermission={effectiveHasPermission}
        usedItemsTotal={detailUsedItemsTotal}
        formatDate={fmtDate}
        formatState={getStateLabel}
        formatSolvedAt={formatSolvedAt}
        formatCurrency={formatCurrency}
        getSituations={getSituationsForType}
        getSla={getSlaForOrder}
        onEdit={openRoutedEdit}
        onReceiveEquipment={openInlineReceipt}
        receivingLoading={receivingOrderId===detail?.id && !formOpen}
        equipmentEditor={receivingOrderId===detail?.id && formOpen && editingOS?.id===detail?.id && !scopedReadOnly ? <OrderEditorPage
        visible={true}
        inlineReceipt
        initialIntake={initialIntake}
        saving={saving}
        workspace={workspace}
        formState={formState}
        images={imagesController}
        customers={customerSelection}
        address={serviceAddress}
        customerPersistence={customerPersistence}
        hasPermission={effectiveHasPermission}
        getSituations={getSituationsForType}
        getSla={getSlaForOrder}
        onSelectCustomer={selectCustomer}
        onSave={saveRoutedOrder}
        onClose={cancelInlineReceipt}
        embeddedDialog={false}
        detached={false}
        onDetach={embeddedCreate ? detachedEditor.detach : undefined}
        onReintegrate={detachedEditor.reintegrate}
        onDraftInteraction={()=>{editorTouched.current=true;}}
      /> : undefined}
        onClose={closeRoutedPage}
        monitorView={monitorView}
        monitorContact={monitorContact}
      />}

      {!scopedReadOnly && !receivingOrderId && <OrderEditorPage
        visible={editingContentReady || embeddedCreate}
        preparingEmbedded={embeddedCreate && !editingContentReady}
        suppressEquipmentNotice={creationNoticeSuppressed}
        initialIntake={initialIntake}
        saving={saving}
        workspace={workspace}
        formState={formState}
        images={imagesController}
        customers={customerSelection}
        address={serviceAddress}
        customerPersistence={customerPersistence}
        hasPermission={effectiveHasPermission}
        getSituations={getSituationsForType}
        getSla={getSlaForOrder}
        onSelectCustomer={selectCustomer}
        onSave={saveRoutedOrder}
        onClose={cancelOrderEditor}
        embeddedDialog={embeddedCreate}
        detached={Boolean(detachedEditor.detached)}
        onDetach={embeddedCreate ? detachedEditor.detach : undefined}
        onReintegrate={detachedEditor.reintegrate}
        onDraftInteraction={()=>{editorTouched.current=true;}}
        openingMetrics={openingMetrics}
      />}

      {!scopedReadOnly && <OrderWorkflowModals
        canRotateOrderImages={Boolean((editingContentReady || embeddedCreate || (receivingOrderId===detail?.id && formOpen && editingOS?.id===detail?.id)) && effectiveHasPermission(formState.editingOS ? "orders.edit" : "orders.create"))}
        initialIntake={initialIntake}
        detail={detail}
        saving={saving}
        workspace={workspace}
        formState={formState}
        customers={customerSelection}
        images={imagesController}
        resolution={resolutionController}
        completion={completionController}
        completionPreparing={Boolean(completionFromListId && !completionFromListReady)}
        completionPrepareError={completionFromListId && !completionFromListStarted && detailsController.detailLoadError
          ? systemErrorMessage(detailsController.detailLoadError) : ""}
        onRetryCompletionPreparation={() => {
          if (detailsController.detailLoadError || !detailsController.detailReady) {
            void detailsController.retryDetailLoad();
          } else if (detail) {
            void completionController.openCompletion(detail);
          }
        }}
        onCancelCompletionPreparation={() => {
          completionFromListRequestRef.current += 1;
          completionController.closeCompletion();
          setCompletionFromListId(null);
          setCompletionFromListStarted(false);
          setCompletionFromListReady(false);
          closeDetail();
        }}
        partRequests={partRequests}
        onSelectCustomer={selectCustomer}
        setToast={setToast}
        formatCurrency={formatCurrency}
      />}
    </div>
  );
  return embeddedCreate && detachedEditor.detached
    ? createPortal(<PortalContainerProvider container={detachedEditor.detached.host.ownerDocument.body}>{content}</PortalContainerProvider>, detachedEditor.detached.host)
    : content;
}
