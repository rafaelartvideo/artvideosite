import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { visibleOrderTableColumns, type OrderTableColumn } from "../domain/order-table-columns.mjs";
import {probeLocalPrintStation} from "@/features/print-center/domain/printer-preference";
import {useLabelDestinationDialog} from "@/features/print-center/presentation/useLabelDestinationDialog";
import { hasPendingEquipment } from "../domain/order-provisional-equipment";
import { TopTableScrollbar } from "@/shared/ui/admin/TopTableScrollbar";
import { OrderLogisticsSection, canUseOrderLogistics } from "@/features/field-tracking/presentation/LogisticsJobsWorkspace";
import { OrderConclusionButton } from "./OrderConclusionButton";
import { OrderReturnStartDialog } from "./OrderReturnStartDialog";
import { isOrderSituationLocked } from "../domain/order-situation-lock";
import { getOrderStatusHex, getOrderStatusTone, ORDER_PENDING_EQUIPMENT_GRADIENT } from "../domain/order-status-palette";
import { useState } from "react";
import { Check, ClipboardList, Clock3, Edit2, Printer, RotateCcw, Truck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { EmptyState, LoadingState, StatusBadge, Toast } from "@/shared/ui/admin/AdminFeedback";
import { formatPhone } from "@/shared/domain/formatters";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { AdminLegendFilter, AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { AdminButton, AdminDialog, AdminRowActionsTrigger } from "@/shared/ui/admin/AdminLayout";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/primitives/dropdown-menu";
import { filteredRowNumber } from "../domain/order-list-display.mjs";
import { openPrintWindow } from "@/features/documents/domain/order-print-document";
import { orderLabelHeading } from "../domain/order-label-print";
import { printServiceOrderA4 } from "../application/printServiceOrderA4";
import {
  getServiceOrderSituationHistory,
  type ServiceOrderSituationHistoryEntry,
} from "../infrastructure/order-situation-history.repository";

function SituationDot({ color }: { color?: string | null }) {
  return <span
    aria-hidden="true"
    className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/5"
    style={{ backgroundColor: color || "#94a3b8" }}
  />;
}

export function OrdersTable({ loading, filteredOrders, pagedOrders, totalItems, hasActiveFilters, hasPermission, onOpen, onSituationChange, getSituations, serviceTypes, onEdit, onComplete, formatDate, equipmentSummary, pageSize, hasMore, loadingMore, loadMoreError, onLoadMore, onRetryLoadMore, legendStatuses = [], selectedStatusIds = [], onStatusToggle, visibleColumns }: {
  visibleColumns?: readonly OrderTableColumn[];
  legendStatuses?: Array<{id:string;name:string}>; selectedStatusIds?: string[]; onStatusToggle?: (value:string)=>void;
  loading: boolean; filteredOrders: any[]; pagedOrders: any[]; totalItems: number; hasActiveFilters: boolean;
  hasPermission: (permission: string) => boolean; onOpen: (order: any) => void;
  onSituationChange: (order: any, situationId: string) => void | Promise<unknown>; getSituations: (serviceTypeId: string, situationId?: string, situation?: any) => any[];
  serviceTypes: any[];
  onEdit: (order: any) => void; onComplete: (order: any) => void;
  formatDate: (value?: string | null, time?: boolean) => string; equipmentSummary: (order: any) => string;
  pageSize: number; hasMore: boolean; loadingMore: boolean; loadMoreError: boolean; onLoadMore: () => void; onRetryLoadMore: () => void;
}) {
  const { profile, activeOrganizationId, hasModule, user } = useAuth();
  const labelDestination=useLabelDestinationDialog();
  const [logisticsOrder, setLogisticsOrder] = useState<any | null>(null);
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null);
  const [expandedSituationOrderId, setExpandedSituationOrderId] = useState<string | null>(null);
  const [historyOrder, setHistoryOrder] = useState<any | null>(null);
  const [historyEntries, setHistoryEntries] = useState<ServiceOrderSituationHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [actionToast, setActionToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const [returnTarget, setReturnTarget] = useState<any | null>(null);

  if (!hasPermission("orders.table.view")) return null;
  const canOpenDetails = hasPermission("orders.details.view");
  const canChangeSituation = hasPermission("orders.situation.change");
  const canEditOrder = hasPermission("orders.edit");
  const canCompleteOrder = hasPermission("orders.complete");
  const canPrint = hasPermission("documents.print");
  const shownColumns = visibleOrderTableColumns(visibleColumns, hasPermission);
  const showColumn = (column: OrderTableColumn) => shownColumns.includes(column);
  const canViewSituation = hasPermission("orders.table.situation") && showColumn("situation");
  const tableHeader = <thead><tr>
                {hasActiveFilters && <th data-order-column="index" className="w-14 text-left">#</th>}
                {hasPermission("orders.table.os") && showColumn("os") && <th data-order-column="os" className="w-36 text-left">OS</th>}
                {hasPermission("orders.table.external_os") && showColumn("external_os") && <th data-order-column="external" className="w-32 text-left">OS Externa</th>}
                {hasPermission("orders.table.customer") && showColumn("customer") && <th data-order-column="customer" className="text-left">Cliente</th>}
                {hasPermission("orders.table.service_type") && showColumn("service_type") && <th data-order-column="type" className="w-28 text-left">Tipo de atendimento</th>}
                {hasPermission("orders.table.equipment") && showColumn("equipment") && <th data-order-column="equipment" className="w-40 text-left">Equipamento</th>}
                {showColumn("created_at") && <th data-order-column="created" className="w-32 text-left">Data de abertura</th>}
                {hasPermission("orders.table.scheduled_at") && showColumn("scheduled_at") && <th data-order-column="scheduled" className="w-32 text-left">Agendamento</th>}
                {canViewSituation && <th data-order-column="situation" className="w-60 min-w-[235px] text-left">Situação</th>}
                {hasPermission("orders.table.actions") && showColumn("actions") && <th data-order-column="actions" className="w-[190px] min-w-[190px] text-right">Ações</th>}
              </tr></thead>;
  const filtered = filteredOrders;
  const fmtDate = formatDate;
  const openDetails = (order: any) => { if (canOpenDetails) onOpen(order); };
  const isCancelled = (order: any) => Boolean(order.cancelled_at) || String(order.order_status?.name || "").toLowerCase() === "cancelada";
  // Um orçamento reprovado pode ser seguido da devolução do equipamento.
  // Nesse caso, a situação operacional anterior fica apenas no histórico.
  const isRejectedQuoteReturnClosed = (order: any) =>
    Boolean(order.completed_at && order.closure_outcome === "rejected_quote_return");
  const isOpenPendingEquipment = (order: any) => hasPendingEquipment(order) && !isCancelled(order) && !order.completed_at && !order.return_root_id && getOrderStatusTone(order.order_status?.name) === "success";
  const situationDisplay = (order: any) => isRejectedQuoteReturnClosed(order)
    ? <span
        className="inline-flex max-w-full items-center rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-[10px] font-bold text-foreground"
        title={`OS fechada após devolução. Última situação: ${order.situation?.name || "não informada"}`}
      >DEVOLVIDA SEM REPARO</span>
    : <StatusBadge status={order.situation.name} color={order.situation?.color} />;
  const canChangeOrderSituation = (order: any) => canChangeSituation && !isOrderSituationLocked(order)
    && (!order.return_root_id || order.return_classification !== "analysis");
  const isSolvedPendingCompletion = (order: any) => Boolean(order.is_solved) && !order.completed_at && !isCancelled(order);
  const canComplete = (order: any) => !hasPendingEquipment(order) && canCompleteOrder && isSolvedPendingCompletion(order)
    && (!order.return_root_id || (order.return_classification && order.return_classification !== "analysis"));
  const canEdit = (order: any) => canEditOrder && !order.return_root_id && !order.is_solved && !isCancelled(order);
  const resolveServiceType = (order: any) =>
    serviceTypes.find((type: any) => type.id === order.service_type_id) || order.service_type || null;
  const returnMode = (order: any): "return" | "reopen" => {
    const type = resolveServiceType(order);
    return type?.quote_workflow_enabled === true && type?.generates_warranty === true ? "return" : "reopen";
  };
  const rowNumber = (index: number) => filteredRowNumber({ page: 1, pageSize, index });
  const availableSituations = (order: any) => getSituations(order.service_type_id, order.situation_id, order.situation);

  const printLabelDirect = async (order: any,numberMode:"both"|"external-only"="both") => {
    if(!canPrint||printingOrderId)return;
    setPrintingOrderId(order.id);
    const labelOrder={...order,service_type:resolveServiceType(order)};
    try{
      if(activeOrganizationId&&user?.id&&hasModule("documents")&&(!order.organization_id||order.organization_id===activeOrganizationId)){
        const stationProbe=probeLocalPrintStation();
        const {printOrderLabelDirect}=await import("@/features/print-center/application/print-order-label-direct");
        const result=await printOrderLabelDirect(activeOrganizationId,user.id,labelOrder,labelDestination.choose,numberMode,stationProbe);
        if(result==="cancelled")return;
        if(result){
          setActionToast({msg:"Etiqueta enviada ao servidor de impressão.",type:"success"});return;
        }
      }
      const popup=openPrintWindow();
      if(!popup)throw Error("Selecione uma impressora padrão na Central de impressão ou permita pop-ups.");
      try{const {renderOrderLabelForBrowser}=await import("@/features/print-center/application/print-order-label-direct");renderOrderLabelForBrowser(popup,activeOrganizationId||order.organization_id||"",labelOrder,numberMode);}catch(e){popup.close();throw e;}
    }catch(error){setActionToast({msg:systemErrorMessage(error,"Não foi possível imprimir a etiqueta."),type:"error"});}
    finally{setPrintingOrderId(null);}
  };

  const printA4 = async (order: any) => {
    if (!canPrint || printingOrderId || hasPendingEquipment(order)) return;
    setPrintingOrderId(order.id);
    try {
      await printServiceOrderA4({
        order,
        printedBy: profile?.full_name,
        canPrintChecklists: hasPermission("orders.section.checklists"),
      });
    } catch (error) {
      setActionToast({ msg: systemErrorMessage(error, "Não foi possível imprimir a OS."), type: "error" });
    } finally {
      setPrintingOrderId(null);
    }
  };

  const openSituationHistory = async (order: any) => {
    if (!order?.id || !order?.organization_id) return;
    setHistoryOrder(order);
    setHistoryEntries([]);
    setHistoryError("");
    setHistoryLoading(true);
    try {
      setHistoryEntries(await getServiceOrderSituationHistory(order.organization_id, order.id));
    } catch (error) {
      setHistoryError(systemErrorMessage(error, "Não foi possível carregar o histórico de situações."));
    } finally {
      setHistoryLoading(false);
    }
  };

  const situationHistoryButton = (order: any) => (
    <button
      type="button"
      onClick={event => {
        event.stopPropagation();
        void openSituationHistory(order);
      }}
      aria-label={`Ver alterações da situação da OS ${order.os_number || ""}`}
      title="Histórico da situação"
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center text-foreground transition-opacity hover:opacity-65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
    >
      <Clock3 size={14} />
    </button>
  );

  const quickActions = (order: any) => {
    const situations = availableSituations(order);
    const editable = canEdit(order);
    const pendingEquipment = hasPendingEquipment(order);
    const allowSituationChange = canChangeOrderSituation(order);
    const canReopenOrReturn = hasPermission("orders.create") && Boolean(order.completed_at) && !isCancelled(order);
    const canStartReturn = returnMode(order) === "return";
    const canLogistics = canOpenDetails && resolveServiceType(order)?.is_disposal !== true && canUseOrderLogistics(order,activeOrganizationId,hasModule,hasPermission);
    const hasAnyAction = canPrint || allowSituationChange || editable || canReopenOrReturn || canLogistics;

    return <DropdownMenu onOpenChange={open => { if (!open) setExpandedSituationOrderId(null); }}>
      <DropdownMenuTrigger asChild>
        <AdminRowActionsTrigger label={`Ações rápidas da OS ${order.os_number || ""}`}/>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56" onClick={event => event.stopPropagation()}>
        {!hasAnyAction && <DropdownMenuItem disabled>Nenhuma ação disponível</DropdownMenuItem>}

        {canPrint && hasPendingEquipment(order) && <DropdownMenuItem disabled={!!printingOrderId} onSelect={()=>void printLabelDirect(order)} className="font-semibold"><Printer size={15} /> Etiqueta</DropdownMenuItem>}
        {canPrint && hasPendingEquipment(order) && !orderLabelHeading({...order,service_type:resolveServiceType(order)}) && String(order.external_os_number||"").trim() && <DropdownMenuItem disabled={!!printingOrderId} onSelect={()=>void printLabelDirect(order,"external-only")}><Printer size={15}/> Etiqueta somente OS externa</DropdownMenuItem>}
        {canPrint && !hasPendingEquipment(order) && <DropdownMenuItem
          disabled={printingOrderId === order.id}
          onSelect={() => void printA4(order)}
          className="font-semibold"
        >
          <Printer size={15} />
          {printingOrderId === order.id ? "Preparando A4..." : "Imprimir A4"}
        </DropdownMenuItem>}

        {canLogistics && <DropdownMenuItem onSelect={() => setLogisticsOrder(order)} className="gap-2 font-semibold"><Truck size={15}/> Logística</DropdownMenuItem>}
        {canReopenOrReturn && <DropdownMenuItem onSelect={() => setReturnTarget(order)} className="gap-2 font-semibold">
          <RotateCcw size={15} /> {canStartReturn ? "Iniciar retorno" : "Reabrir OS"}
        </DropdownMenuItem>}
        {canPrint && (allowSituationChange || editable) && <DropdownMenuSeparator />}

        {allowSituationChange && <>
          <DropdownMenuItem
            onSelect={event => {
              event.preventDefault();
              setExpandedSituationOrderId(current => current === order.id ? null : order.id);
            }}
            className="gap-2 font-semibold"
            aria-expanded={expandedSituationOrderId === order.id}
          >
            <SituationDot color={(order.situation as any)?.color} />
            <span className="min-w-0 flex-1">Alterar situação</span>
            <span className="text-xs">{expandedSituationOrderId === order.id ? "▴" : "▾"}</span>
          </DropdownMenuItem>
          {expandedSituationOrderId === order.id && <div className="w-full max-w-full border-t border-border bg-muted/30 p-1">
            {situations.map((situation: any) => (
              <DropdownMenuItem
                key={situation.id}
                onSelect={() => {
                  if (order.situation_id !== situation.id) void onSituationChange(order, situation.id);
                }}
                className="w-full min-w-0 gap-2"
              >
                <SituationDot color={situation.color} />
                <span className="min-w-0 flex-1 truncate">{situation.name}</span>
                {order.situation_id === situation.id && <Check size={14} className="text-primary" />}
              </DropdownMenuItem>
            ))}
          </div>}
        </>}

        {allowSituationChange && editable && <DropdownMenuSeparator />}

        {editable && <DropdownMenuItem
          onSelect={() => onEdit(order)}
          className="font-semibold"
        >
          <Edit2 size={15} />
          Editar OS
        </DropdownMenuItem>}
        {editable && pendingEquipment && <div className="px-2 py-1 text-xs text-muted-foreground">Para editar o equipamento, use Preencher equipamento.</div>}
        {editable && pendingEquipment && canOpenDetails && !order.completed_at && <DropdownMenuItem onSelect={()=>onOpen(order)} className="font-semibold"><ClipboardList size={15}/> Preencher equipamento</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>;
  };

  return <>
    {labelDestination.dialog}
    {logisticsOrder && <OrderLogisticsSection order={logisticsOrder} menuOpen onMenuClose={()=>setLogisticsOrder(null)}/>}
    {actionToast && <Toast message={actionToast.msg} type={actionToast.type} onClose={() => setActionToast(null)} />}

    <AdminDialog
      open={Boolean(historyOrder)}
      onClose={() => {
        setHistoryOrder(null);
        setHistoryEntries([]);
        setHistoryError("");
      }}
      title={`Histórico da situação · OS ${historyOrder?.os_number || "—"}`}
      description="Alterações registradas para a situação desta ordem de serviço."
      className="max-w-xl"
    >
      {historyLoading ? <LoadingState text="Carregando alterações..." delayMs={0} /> : historyError ? <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{historyError}</div> : historyEntries.length === 0 ? <div className="rounded-xl border border-border bg-muted px-4 py-6 text-center text-sm text-muted-foreground">
        Nenhuma alteração de situação foi registrada para esta OS.
      </div> : <div className="space-y-0">
        {historyEntries.map((entry, index) => <div key={entry.audit_log_id} className="relative flex gap-3 pb-5 last:pb-0">
          {index < historyEntries.length - 1 && <span className="absolute left-[7px] top-5 h-[calc(100%-12px)] w-px bg-[#d9e1ec]" aria-hidden="true" />}
          <span className="relative z-10 mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 border-white bg-[#0057e7] shadow-[0_0_0_1px_#cfd8e6]" aria-hidden="true" />
          <div className="min-w-0 flex-1 rounded-xl border border-border bg-muted p-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-bold text-foreground">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <SituationDot color={entry.previous_situation_color} />
                <span className="truncate">{entry.previous_situation_name || "Sem situação"}</span>
              </span>
              <span className="text-muted-foreground">→</span>
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <SituationDot color={entry.next_situation_color} />
                <span className="truncate">{entry.next_situation_name || "Sem situação"}</span>
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-[#6b788a]">
              <span>{entry.actor_name || "Sistema"}</span>
              <span aria-hidden="true">•</span>
              <span>{fmtDate(entry.changed_at, true)}</span>
            </div>
          </div>
        </div>)}
      </div>}
    </AdminDialog>

    <OrderReturnStartDialog order={returnTarget} open={Boolean(returnTarget)}
      mode={returnTarget ? returnMode(returnTarget) : "reopen"}
      onClose={() => setReturnTarget(null)} />
    <AdminProgressiveTable square pending={loading} pendingText="Consultando OS..." className="orders-list-surface [&_th]:md:py-2 [&_td]:md:py-2.5"
      legend={<div className={`flex flex-wrap items-center gap-x-1 gap-y-1 px-4 py-2 text-[11px] font-semibold text-muted-foreground ${loading ? "border-b border-transparent" : "border-b border-border"}`} aria-label="Legenda dos indicadores da ordem de serviço">
            <span className="font-bold text-foreground">Legenda:</span>
            {(["Aberta", "Fechada", "Cancelada", "Retorno"] as const).map(status => {
              const id=status==="Retorno"?"f0000000-0000-4000-8000-000000000001":legendStatuses.find(item=>getOrderStatusTone(item.name)===getOrderStatusTone(status))?.id;
              return <AdminLegendFilter key={status} label={status} color={getOrderStatusHex(status)} selected={Boolean(id&&selectedStatusIds.includes(id))} onToggle={id&&onStatusToggle?()=>onStatusToggle(id):undefined}/>;
            })}
            <AdminLegendFilter label="Aberta · Equipamento pendente" gradient={ORDER_PENDING_EQUIPMENT_GRADIENT} selected={selectedStatusIds.includes("f0000000-0000-4000-8000-000000000002")} onToggle={onStatusToggle?()=>onStatusToggle("f0000000-0000-4000-8000-000000000002"):undefined}/>
            {hasActiveFilters && <span className={`inline-flex min-h-4 min-w-[24ch] items-center whitespace-nowrap border-l border-border pl-4 font-normal tabular-nums text-[#0057e7] ${loading ? "invisible" : ""}`} aria-hidden={loading || undefined}>Total do filtro: {totalItems} OS</span>}
            <span className="ml-auto min-h-4 min-w-[20ch] whitespace-nowrap text-right tabular-nums font-normal" aria-live="polite">{loading ? null : `${pagedOrders.length} de ${totalItems} OS`}</span>
          </div>}
      loadedCount={pagedOrders.length} totalCount={totalItems}
      hasMore={!loading && hasMore} loadingMore={!loading && loadingMore}
      loadMoreError={!loading && loadMoreError} onLoadMore={onLoadMore} onRetry={onRetryLoadMore}>
      {loading ? null : filtered.length === 0 ? (
        <EmptyState fillViewport icon={ClipboardList} title="Nenhuma OS encontrada" message={hasActiveFilters ? "Tente ajustar os filtros." : "Crie a primeira OS com o botão Nova OS."} />
      ) : (
        <>
          <div className="divide-y divide-[#0d1b2e]/8 md:hidden">
            {pagedOrders.map((o, index) => (
              <article key={o.id} role={canOpenDetails ? "button" : undefined} tabIndex={canOpenDetails ? 0 : undefined} onClick={() => openDetails(o)} onKeyDown={event => { if (canOpenDetails && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openDetails(o); } }} className="min-w-0 cursor-default space-y-3 overflow-hidden p-4 transition-colors active:bg-[#f5f7fa]">
                {(hasActiveFilters || showColumn("os") || showColumn("external_os") || showColumn("customer") || showColumn("actions")) && <div className="flex min-w-0 items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      {hasActiveFilters && <span className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg bg-[#eef5ff] px-1.5 font-mono text-[11px] font-black text-[#0057e7]">{rowNumber(index)}</span>}
                      {showColumn("os") && <span title={isOpenPendingEquipment(o) ? "Aberta · Equipamento pendente" : undefined} aria-label={isOpenPendingEquipment(o) ? "Aberta, equipamento pendente" : o.return_root_id ? "Cor de retorno" : `Cor do status ${(o.order_status as any)?.name || "Sem status"}`} className="h-8 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: getOrderStatusHex((o.order_status as any)?.name, (o.order_status as any)?.color, Boolean(o.return_root_id)), backgroundImage: isOpenPendingEquipment(o) ? ORDER_PENDING_EQUIPMENT_GRADIENT : undefined }} />}
                      <div className="min-w-0">
                        {hasPermission("orders.table.os") && showColumn("os") && <p className="font-mono text-lg font-black text-foreground">OS {o.os_number || "—"}</p>}
                        {hasPermission("orders.table.external_os") && showColumn("external_os") && o.external_os_number && <p className="truncate text-sm font-black text-muted-foreground">OS Externa {o.external_os_number}</p>}
                        {hasPermission("orders.table.customer") && showColumn("customer") && <p className="truncate text-sm font-bold text-foreground">{(o.customer as any)?.full_name || "—"}</p>}
                      </div>
                    </div>
                  </div>
                  {hasPermission("orders.table.actions") && showColumn("actions") && <div onClick={event => event.stopPropagation()}>{quickActions(o)}</div>}
                </div>}
                {(canViewSituation || showColumn("os") && o.cannot_be_solved && !isCancelled(o)) && <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {canViewSituation && ((o.situation as any)?.name || isRejectedQuoteReturnClosed(o)
                    ? <div className="inline-flex min-w-0 items-center gap-1">
                        {situationDisplay(o)}
                        {situationHistoryButton(o)}
                      </div>
                    : <span className="text-xs text-muted-foreground">—</span>)}
                  {canViewSituation && isOpenPendingEquipment(o) && <StatusBadge status="Equipamento pendente" />}{showColumn("os") && o.cannot_be_solved && !isCancelled(o) && <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">⚠ Não solucionável</span>}
                </div>}
                {shownColumns.some(column => ["created_at","customer","scheduled_at","service_type","equipment"].includes(column)) && <div className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  {showColumn("created_at") && <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Data de abertura</p><p className="truncate font-medium text-muted-foreground">{o.created_at ? fmtDate(o.created_at, true) : "—"}</p></div>}
                  {hasPermission("orders.table.customer") && showColumn("customer") && <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Contato</p><p className="truncate font-medium text-muted-foreground">{formatPhone((o.customer as any)?.whatsapp || (o.customer as any)?.phone) || "—"}</p></div>}
                  {hasPermission("orders.table.scheduled_at") && showColumn("scheduled_at") && <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Agendamento</p><p className="truncate font-medium text-muted-foreground">{o.scheduled_at ? fmtDate(o.scheduled_at, true) : "—"}</p></div>}
                  {hasPermission("orders.table.service_type") && showColumn("service_type") && <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Atendimento</p><p className="truncate font-medium text-muted-foreground">{(o.service_type as any)?.title || (o.general_service as any)?.name || (o.service as any)?.title || "—"}</p></div>}
                  {hasPermission("orders.table.equipment") && showColumn("equipment") && <div className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Equipamento</p><p className="truncate font-medium text-muted-foreground">{equipmentSummary(o) || "—"}</p></div>}
                </div>}
                {hasPermission("orders.table.actions") && showColumn("actions") && canComplete(o) && <div onClick={event => event.stopPropagation()} className="flex justify-end border-t border-border pt-3">
                  <OrderConclusionButton compact label="Concluir" onClick={event => { event.stopPropagation(); onComplete(o); }} aria-label={`Concluir OS ${o.os_number || ""}`} />
                </div>}
              </article>
            ))}
          </div>

          <div className="hidden overflow-x-auto md:block"><TopTableScrollbar />
            <table className="orders-responsive-table w-full">
              {tableHeader}
              <tbody>{pagedOrders.map((o, index) => <tr key={o.id} onClick={() => openDetails(o)} className="cursor-default">
                {hasActiveFilters && <td className="font-mono text-xs font-black text-muted-foreground">{rowNumber(index)}</td>}
                {hasPermission("orders.table.os") && showColumn("os") && <td><div className="flex items-center gap-2"><span title={isOpenPendingEquipment(o) ? "Aberta · Equipamento pendente" : undefined} aria-label={isOpenPendingEquipment(o) ? "Aberta, equipamento pendente" : o.return_root_id ? "Cor de retorno" : `Cor do status ${(o.order_status as any)?.name || "Sem status"}`} className="h-8 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: getOrderStatusHex((o.order_status as any)?.name, (o.order_status as any)?.color, Boolean(o.return_root_id)), backgroundImage: isOpenPendingEquipment(o) ? ORDER_PENDING_EQUIPMENT_GRADIENT : undefined }} /><div className="flex min-w-0 flex-wrap items-center gap-1.5"><span className="font-mono text-base font-black text-foreground">{o.os_number || "—"}</span>{o.cannot_be_solved && !isCancelled(o) && <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-700">⚠ Não solucionável</span>}</div></div></td>}
                {hasPermission("orders.table.external_os") && showColumn("external_os") && <td className="font-mono text-base font-black text-muted-foreground">{o.external_os_number || "—"}</td>}
                {hasPermission("orders.table.customer") && showColumn("customer") && <td><p className="text-sm font-semibold text-foreground">{(o.customer as any)?.full_name || "—"}</p><p className="text-[11px] text-muted-foreground">{formatPhone((o.customer as any)?.whatsapp || (o.customer as any)?.phone)}</p></td>}
                {hasPermission("orders.table.service_type") && showColumn("service_type") && <td className="max-w-[130px] text-xs text-muted-foreground"><span className="block truncate" title={(o.service_type as any)?.title || (o.general_service as any)?.name || (o.service as any)?.title || "—"}>{(o.service_type as any)?.title || (o.general_service as any)?.name || (o.service as any)?.title || "—"}</span></td>}
                {hasPermission("orders.table.equipment") && showColumn("equipment") && <td className="text-xs text-muted-foreground">{equipmentSummary(o)}</td>}
                {showColumn("created_at") && <td className="text-xs text-muted-foreground"><TableDateTime value={o.created_at ? fmtDate(o.created_at, true) : "—"} /></td>}
                {hasPermission("orders.table.scheduled_at") && showColumn("scheduled_at") && <td className="text-xs text-muted-foreground"><TableDateTime value={o.scheduled_at ? fmtDate(o.scheduled_at, true) : "—"} /></td>}
                {canViewSituation && <td data-order-column="situation" className="w-60 min-w-[235px]"><div className="flex flex-col items-start gap-1">{(o.situation as any)?.name || isRejectedQuoteReturnClosed(o)
                  ? <div className="flex min-w-0 items-center gap-1.5">
                      <div className="orders-situation-clamp min-w-0 flex-1" title={isRejectedQuoteReturnClosed(o) ? "Devolvida sem reparo" : (o.situation as any).name}>
                        {situationDisplay(o)}
                      </div>
                      {situationHistoryButton(o)}
                    </div>
                  : <span className="text-xs text-muted-foreground">—</span>}{isOpenPendingEquipment(o) && <StatusBadge status="Equipamento pendente" />}</div></td>}
                {hasPermission("orders.table.actions") && showColumn("actions") && <td data-order-column="actions" className="whitespace-nowrap"><div onClick={event => event.stopPropagation()} className="orders-row-actions flex items-center justify-end gap-2">
                  {canComplete(o) && <OrderConclusionButton compact label="Concluir" onClick={event => { event.stopPropagation(); onComplete(o); }} aria-label={`Concluir OS ${o.os_number || ""}`} />}
                  {quickActions(o)}
                </div></td>}
              </tr>)}</tbody>
            </table>
          </div>


        </>
      )}
    </AdminProgressiveTable>
  </>;
}

