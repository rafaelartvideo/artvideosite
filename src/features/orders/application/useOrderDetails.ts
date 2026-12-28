import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "../../../infrastructure/query/query-keys";
import { useAuth } from "@/lib/auth";
import { getServiceOrderWorkspace } from "../infrastructure/orders.repository";
import { orderImageKindFromSortOrder, type OrderImage } from "../domain/order-image";

export async function loadOrderDetailWorkspace(organizationId:string,orderId:string) {
      const started = Date.now();
      let workspace: Awaited<ReturnType<typeof getServiceOrderWorkspace>>;
      try {
        workspace = await getServiceOrderWorkspace(organizationId, orderId);
      } finally {
        const elapsed = Date.now() - started;
        if (elapsed >= 3000) console.warn("[PERF][OS] Detalhes da OS lentos", { duration_ms: elapsed });
      }
      const mediaLinks = workspace.media || [];
      const orderImages = mediaLinks
        .filter((item: any) => Number(item.sort_order ?? 0) < 1000)
        .map((item: any) => ({
          key: item.id,
          mediaId: item.media_id,
          media: item.media,
          name: item.media?.file_name || "Imagem da OS",
          kind: orderImageKindFromSortOrder(item.sort_order),
        }));
      const solutionImages = mediaLinks
        .filter((item: any) => Number(item.sort_order ?? 0) >= 1000)
        .map((item: any) => ({
          key: item.id,
          mediaId: item.media_id,
          media: item.media,
          name: item.media?.file_name || "Imagem da solução",
          kind: "solution" as const,
        }));

      const partRequests = (workspace.part_requests || []).map((request: any) => ({
        ...request,
        requester: request.requested_by_profile || null,
        items: (request.items || []).map((item: any) => ({
          ...item,
          request_status: request.status,
          inventory_item: item.inventory_item ? {
            ...item.inventory_item,
            package_unit: item.inventory_item.unit || "un",
            unit: "un",
            conversion_factor: Math.max(1, Number(item.inventory_item.conversion_factor ?? 1) || 1),
            quantity: Number(item.inventory_item.quantity ?? 0),
          } : null,
        })),
      }));

      return {
        currentOrder: workspace.current_order || {},
        history: workspace.history || [],
        historyNotes: (workspace.history_notes || []).filter(note => note.entry_source === "manual"),
        usedItems: workspace.used_items || [],
        technicalValues: workspace.technical_values || [],
        orderImages,
        solutionImages,
        partRequests,
        situationDocuments: workspace.situation_documents || [],
        situationVisits: workspace.situation_visits || [],
      };
}

export function orderDetailWorkspaceOptions(organizationId:string,orderId:string){
  return {queryKey:[...queryKeys.orders.detail(orderId),organizationId],staleTime:5*60_000,queryFn:()=>loadOrderDetailWorkspace(organizationId,orderId)};
}

export function useOrderDetails({
  loadPartRequests,
  clearPartRequests,
  replaceOrderImages,
  organizationIdOverride,
  loadPartRequestsEnabled = true,
  patchOrderList,
}: {
  loadPartRequests: (orderId: string) => Promise<void>;
  clearPartRequests?: () => void;
  replaceOrderImages: (images: OrderImage[]) => void;
  organizationIdOverride?: string | null;
  loadPartRequestsEnabled?: boolean;
  patchOrderList?: (orderId:string,patch:Record<string,unknown>)=>void;
}) {
  const { activeOrganizationId } = useAuth();
  const organizationId = organizationIdOverride || activeOrganizationId;
  const queryClient = useQueryClient();
  const [detail, setDetail] = useState<any>(null);
  const [detailHistory, setDetailHistory] = useState<any[]>([]);
  const [detailUsedItems, setDetailUsedItems] = useState<any[]>([]);
  const [detailSolutionImages, setDetailSolutionImages] = useState<OrderImage[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [hydratedOrderId, setHydratedOrderId] = useState<string | null>(null);
  const [lastHydratedOrderId, setLastHydratedOrderId] = useState<string | null>(null);
  const selectedOrderBelongsToOrganization = Boolean(
    selectedOrder?.id &&
    organizationId &&
    selectedOrder?.organization_id === organizationId,
  );

  const detailQuery = useQuery({
    ...orderDetailWorkspaceOptions(organizationId || "none",selectedOrder?.id || ""),
    enabled: selectedOrderBelongsToOrganization,
  });

  useEffect(() => {
    if (!selectedOrder || selectedOrder.organization_id === organizationId) return;
    setDetail(null);
    setSelectedOrder(null);
    clearPartRequests?.();
    setDetailHistory([]);
    setDetailUsedItems([]);
    setDetailSolutionImages([]);
    replaceOrderImages([]);
  }, [organizationId, replaceOrderImages, selectedOrder, clearPartRequests]);

  const selectionRef=useRef({orderId:selectedOrder?.id,organizationId});
  selectionRef.current={orderId:selectedOrder?.id,organizationId};
  // Hydrate cached data before paint; do not briefly render an empty page.
  useLayoutEffect(() => {
    if (!detailQuery.data || !selectedOrderBelongsToOrganization || !selectedOrder) return;
    const {
      currentOrder,
      history,
      historyNotes,
      usedItems,
      technicalValues,
      orderImages,
      solutionImages,
      partRequests,
      situationDocuments,
      situationVisits,
    } = detailQuery.data;

    queryClient.setQueryData(queryKeys.orders.partRequests(selectedOrder.id), partRequests);
    queryClient.setQueryData(["orders", "history-notes", selectedOrder.id], historyNotes);
    queryClient.setQueryData(
      ["orders", organizationId || "none", selectedOrder.id, "situation-documents"],
      situationDocuments,
    );
    queryClient.setQueryData(["orders", selectedOrder.id, "situation-visits"], situationVisits);

    setDetailHistory(history || []);
    setDetailUsedItems(usedItems || []);
    setDetailSolutionImages(solutionImages);
    replaceOrderImages(orderImages);
    setDetail((current:any)=>({ ...selectedOrder, ...(current?.id===selectedOrder.id&&current.organization_id===organizationId?current:{}), ...(currentOrder || {}), technical_values: technicalValues }));
    setHydratedOrderId(selectedOrder.id);
    setLastHydratedOrderId(selectedOrder.id);
    if (loadPartRequestsEnabled) void loadPartRequests(selectedOrder.id);
  }, [detailQuery.data, selectedOrder?.id, organizationId, selectedOrderBelongsToOrganization, loadPartRequestsEnabled, loadPartRequests]);

  // A alteração já confirmada pelo servidor precisa chegar tanto à tela quanto
  // ao workspace em cache; uma leitura iniciada antes dela não pode sobrescrevê-la.
  const syncConfirmedOrderPatch = async (orderId: string, patch: Record<string, unknown>) => {
    if (!organizationId) return;
    const isSelected=()=>selectionRef.current.orderId===orderId&&selectionRef.current.organizationId===organizationId;
    const key = [...queryKeys.orders.detail(orderId), organizationId];
    const apply = (current: any) => current?.id === orderId && current.organization_id === organizationId
      ? { ...current, ...patch } : current;
    // Update visible details and existing list rows only after server confirmation.
    setDetail(apply);
    setSelectedOrder(apply);
    patchOrderList?.(orderId,patch);
    queryClient.setQueryData<any>(["orders","route-preview",organizationId,orderId],apply);
    await queryClient.cancelQueries({ queryKey: key, exact: true }, { revert: false });
    queryClient.setQueryData<typeof detailQuery.data>(key, current => current
      ? { ...current, currentOrder: { ...current.currentOrder, ...patch } } : current);
    setDetail(apply);
    // Marca os outros consumidores como desatualizados; a consulta abaixo é
    // a única reconciliação imediata do workspace desta OS.
    await queryClient.invalidateQueries({ queryKey: queryKeys.orders.all, refetchType: "none" });
    if(isSelected())void queryClient.refetchQueries({queryKey:key,exact:true,type:"active"});
  };

  const openDetail = (order: any) => {
    if (!organizationId || order?.organization_id !== organizationId) return;
    // A rota pode ser reconciliada várias vezes enquanto o workspace está em cache.
    // Não invalide a hidratação da mesma seleção sem mudar a chave da consulta.
    if (selectionRef.current.orderId === order.id && selectionRef.current.organizationId === organizationId) return;
    selectionRef.current = {orderId:order.id,organizationId};
    setHydratedOrderId(null);
    setSelectedOrder(order);
    // Ao alternar OS original e retorno, mantém a página anterior montada
    // até receber o workspace completo da nova OS (sem preview incompleto).
    setDetail((current: any) => current?.id && current.id !== order.id ? current : order);
  };

  const openFreshDetail = (order: any) => {
    if (!organizationId || order?.organization_id !== organizationId) return;
    selectionRef.current = {orderId:order.id,organizationId};
    queryClient.removeQueries({
      queryKey: [...queryKeys.orders.detail(order.id), organizationId],
      exact: true,
    });
    setHydratedOrderId(null);
    setSelectedOrder(order);
    setDetail(order);
  };

  const closeDetail = () => {
    selectionRef.current = {orderId:null,organizationId};
    setDetail(null);
    setSelectedOrder(null);
    setHydratedOrderId(null);
    setLastHydratedOrderId(null);
    clearPartRequests?.();
  };

  return {
    organizationId,
    detail,
    setDetail,
    syncConfirmedOrderPatch,
    // Usado pelo fluxo Concluir da lista: espera o workspace completo, não só o preview da linha.
    detailReady: selectedOrderBelongsToOrganization && hydratedOrderId === selectedOrder?.id && detailQuery.isSuccess && !detailQuery.isFetching && Boolean(detailQuery.data),
    // Permanece pronto durante refetch em segundo plano; evita remontar a tela e piscar o skeleton.
    detailHydrated: selectedOrderBelongsToOrganization && hydratedOrderId === selectedOrder?.id && Boolean(detailQuery.data),
    // Após a primeira OS completa, novas rotas reutilizam o cabeçalho e
    // mostram skeleton apenas na área de conteúdo enquanto hidratam.
    hadHydratedOrder: Boolean(lastHydratedOrderId),
    detailLoadError: selectedOrderBelongsToOrganization ? detailQuery.error : null,
    retryDetailLoad: () => detailQuery.refetch(),
    detailHistory,
    detailUsedItems,
    setDetailUsedItems,
    detailSolutionImages,
    setDetailSolutionImages,
    openDetail,
    openFreshDetail,
    closeDetail,
  };
}
