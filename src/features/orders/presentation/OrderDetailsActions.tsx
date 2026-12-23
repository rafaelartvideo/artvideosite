import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useLayoutEffect, useState } from "react";
import type React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Ban, PackageCheck, PackagePlus, Pencil, Recycle, Timer, Wrench } from "lucide-react";
import { isAwaitingDisposal, isAwaitingUnrepairedReturn, type OrderTerminalOutcome } from "../infrastructure/order-terminal-exit.repository";
import { AdminButton, AdminIconButton, AdminStickyToolbar, BtnPrimary, BtnSecondary } from "@/shared/ui/admin/AdminLayout";
import { AdminSelect } from "@/shared/ui/admin/AdminFormControls";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { cancelServiceOrder } from "../infrastructure/order-cancellation.repository";
import { isOrderSituationLocked } from "../domain/order-situation-lock";
import { OrderCancelDialog } from "./OrderCancelDialog";
import { OrderOpeningMetricsDialog } from "./OrderOpeningMetricsDialog";
import { OrderConclusionButton } from "./OrderConclusionButton";
import { hasPendingEquipment } from "../domain/order-provisional-equipment";

export function OrderDetailsActions({ detail, situations, hasPermission, onClose, onSituationChange, onRequestParts, onResolve, onComplete, onTerminalExit, onEdit, onCancel, cancelling = false, quoteMode = false, quoteExecutionAllowed = true, partsRequestEnabled = false, returnQuoteForwarded = true, quoteFooterHostId }: {
  detail: any;
  statuses?: any[];
  situations: any[];
  hasPermission: (permission: string) => boolean;
  onClose: () => void;
  onStatusChange?: (statusId: string) => void;
  onSituationChange: (situationId: string) => void;
  onRequestParts: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onResolve: () => void;
  onComplete: () => void;
  onTerminalExit: (outcome: OrderTerminalOutcome) => void;
  onEdit: () => void;
  onCancel?: (reason: string) => Promise<boolean>;
  cancelling?: boolean;
  quoteMode?: boolean;
  quoteExecutionAllowed?: boolean;
  partsRequestEnabled?: boolean;
  returnQuoteForwarded?: boolean;
  quoteFooterHostId?: string;
}) {
  const queryClient = useQueryClient();
  const [browserBottomInset, setBrowserBottomInset] = useState(0);
  const [toolbarHeight, setToolbarHeight] = useState(88);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [localCancelling, setLocalCancelling] = useState(false);
  const [cancelledLocally, setCancelledLocally] = useState(false);
  const [openingMetricsOpen, setOpeningMetricsOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport; if (!viewport) return;
    const updateBottomInset = () => { const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop); setBrowserBottomInset(Math.min(110, Math.round(inset))); };
    updateBottomInset(); viewport.addEventListener("resize", updateBottomInset); viewport.addEventListener("scroll", updateBottomInset); window.addEventListener("resize", updateBottomInset);
    return () => { viewport.removeEventListener("resize", updateBottomInset); viewport.removeEventListener("scroll", updateBottomInset); window.removeEventListener("resize", updateBottomInset); };
  }, []);

  useLayoutEffect(() => {
    const el = document.getElementById("order-details-toolbar-" + detail.id);
    if (!el) return;
    const update = () => setToolbarHeight(el.offsetHeight);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [detail.id]);

  const cancelled = cancelledLocally || Boolean(detail.cancelled_at) || String(detail.order_status?.name || "").toLowerCase() === "cancelada";
  const returnAwaitingDiagnosis = Boolean(detail.return_root_id && detail.return_classification === "analysis");
  const isDisposal = detail.service_type?.is_disposal === true;
  const awaitingReturn = isAwaitingUnrepairedReturn(detail);
  const awaitingDisposal = isAwaitingDisposal(detail);
  const awaitingExit = awaitingReturn || awaitingDisposal;
  const pendingEquipment = hasPendingEquipment(detail);
  const canChangeSituation = !cancelled && !awaitingExit && !quoteMode && quoteExecutionAllowed && !returnAwaitingDiagnosis && hasPermission("orders.situation.change") && !isOrderSituationLocked(detail, quoteExecutionAllowed);
  const canEdit = hasPermission("orders.edit");
  const canRequestParts = partsRequestEnabled && !awaitingExit && !isDisposal && !quoteMode && !returnAwaitingDiagnosis && quoteExecutionAllowed && hasPermission("orders.request_parts") && detail.is_solved !== true && !detail.completed_at && !cancelled && !pendingEquipment;
  const canResolve = !awaitingExit && !isDisposal && !quoteMode && quoteExecutionAllowed && !returnAwaitingDiagnosis && hasPermission("orders.solve") && !detail.is_solved && !detail.cannot_be_solved && !cancelled && !pendingEquipment;
  const returnReady = !detail.return_root_id || (detail.return_classification && detail.return_classification !== "analysis");
  const canComplete = !awaitingExit && !quoteMode && hasPermission("orders.complete") && quoteExecutionAllowed && !returnAwaitingDiagnosis && (isDisposal || detail.is_solved) && returnReady && !detail.completed_at && !cancelled && !pendingEquipment;
  const canTerminalExit = hasPermission("orders.complete") && !detail.completed_at && !cancelled && !pendingEquipment;
  const canStartReturn = canTerminalExit && !awaitingExit && !isDisposal && returnQuoteForwarded;
  // A reprovação impede executar o reparo, mas não impede o descarte documentado.
  const canStartDisposal = canTerminalExit && !awaitingExit && !isDisposal && !returnAwaitingDiagnosis && (quoteExecutionAllowed || returnQuoteForwarded);
  const canEditOrder = !awaitingExit && !quoteMode && !detail.return_root_id && !returnAwaitingDiagnosis && canEdit && !detail.is_solved && !detail.completed_at && !cancelled;
  const canCancel = !awaitingExit && !quoteMode && hasPermission("orders.cancel") && !detail.completed_at && !cancelled;
  const busyCancelling = cancelling || localCancelling;
  // Tempo de abertura: só para a OS original (retorno não possui medição) e com permissão própria.
  const canViewOpeningMetrics = !detail.return_root_id && hasPermission("orders.opening_metrics.order_view") && hasPermission("orders.details.view");

  const confirmCancellation = async (reason: string) => {
    if (onCancel) return onCancel(reason);
    setLocalCancelling(true);
    try {
      const { error } = await cancelServiceOrder(detail.id, reason);
      if (error) throw error;
      setCancelledLocally(true);
      void queryClient.invalidateQueries({ queryKey: queryKeys.orders.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all });
      notifyAdmin(`OS ${detail.os_number || ""} cancelada.`, "success");
      setCancelOpen(false);
      onClose();
      return true;
    } catch (error) {
      notifyAdmin(`Não foi possível cancelar a OS: ${systemErrorMessage(error)}`, "error");
      return false;
    } finally {
      setLocalCancelling(false);
    }
  };

  return <>
    <div aria-hidden="true" className="md:hidden" style={{ height: toolbarHeight }} />
    <AdminStickyToolbar id={"order-details-toolbar-" + detail.id} className="fixed inset-x-0 z-[70] block px-3 pt-3 md:sticky md:bottom-0 md:z-auto md:px-5 md:py-4" style={{ bottom: browserBottomInset ? `${browserBottomInset}px` : 0, paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}>
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-1.5 md:justify-between md:gap-3">
        <div className={canChangeSituation ? "flex w-full min-w-0 items-center gap-1.5 md:w-auto md:flex-wrap md:gap-2" : "flex min-w-0 shrink-0 items-center gap-1.5 md:gap-2"}>
          <AdminIconButton onClick={onClose} ariaLabel="Voltar" title="Voltar" className="h-10 w-10 shrink-0 md:hidden"><ArrowLeft size={17} /></AdminIconButton>
          <div className="hidden md:block"><BtnSecondary onClick={onClose}>Voltar</BtnSecondary></div>
          {canChangeSituation && <div className="min-w-0 flex-1 md:min-w-40 md:flex-none"><AdminSelect value={detail.situation_id || ""} onValueChange={value => { if (value) onSituationChange(value); }} options={[...(!detail.situation_id ? [{ value: "", label: "Selecionar situação" }] : []), ...situations.map(situation => ({ value: situation.id, label: situation.name }))]} className="min-h-10 w-full min-w-0 py-1.5 text-xs font-bold" ariaLabel="Alterar situação da OS" /></div>}
        </div>
        {(canRequestParts || canResolve || canComplete || canTerminalExit || canEditOrder || canCancel || canViewOpeningMetrics || (quoteMode && quoteFooterHostId) || returnAwaitingDiagnosis) && <div className={"flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5 md:flex-initial md:gap-2"}>
          {quoteMode && quoteFooterHostId && <div id={quoteFooterHostId} className="flex w-full min-w-0 flex-wrap items-center justify-end gap-1.5 md:w-auto md:flex-wrap md:gap-2" />}
          {canRequestParts && <AdminButton variant="tertiary" onClick={onRequestParts} aria-label="Pedir peças" title="Pedir peças" className="h-10 w-10 min-w-0 !px-0 md:h-10 md:w-auto md:!px-4"><PackagePlus className="h-5 w-5 shrink-0 md:h-4 md:w-4" /><span className="sr-only md:not-sr-only">Pedir peças</span></AdminButton>}
          {canResolve && <BtnPrimary onClick={onResolve} aria-label="Solucionar OS" title="Solucionar OS" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4 md:text-sm"><Wrench className="h-5 w-5 shrink-0 md:h-4 md:w-4" /><span className="sr-only md:not-sr-only">Solucionar</span></BtnPrimary>}
          {canComplete && (isDisposal ? <BtnPrimary onClick={onComplete} aria-label="Iniciar descarte" title="Iniciar descarte" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><Recycle size={16}/><span className="sr-only md:not-sr-only">Iniciar descarte</span></BtnPrimary> : <OrderConclusionButton onClick={() => onComplete()} mobileIconOnly aria-label="Concluir OS" />)}
          {canTerminalExit && awaitingDisposal && <BtnPrimary onClick={()=>onTerminalExit("disposal_confirmed")} aria-label="Confirmar descarte" title="Confirmar descarte" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><Recycle size={16}/><span className="sr-only md:not-sr-only">Confirmar descarte</span></BtnPrimary>}
          {canTerminalExit && awaitingReturn && <BtnPrimary onClick={()=>onTerminalExit("returned_unrepaired")} aria-label="Confirmar devolução" title="Confirmar devolução" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><PackageCheck size={16}/><span className="sr-only md:not-sr-only">Confirmar devolução</span></BtnPrimary>}
          {canStartReturn && <AdminButton variant="secondary" onClick={()=>onTerminalExit("returned_unrepaired")} aria-label="Iniciar devolução" title="Iniciar devolução" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><PackageCheck size={16}/><span className="sr-only md:not-sr-only">Iniciar devolução</span></AdminButton>}
          {canStartDisposal && <AdminButton variant="secondary" onClick={()=>onTerminalExit("disposal_confirmed")} aria-label="Iniciar descarte" title="Iniciar descarte" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><Recycle size={16}/><span className="sr-only md:not-sr-only">Iniciar descarte</span></AdminButton>}
          {canViewOpeningMetrics && <AdminIconButton variant="tertiary" onClick={() => setOpeningMetricsOpen(true)} ariaLabel="Tempo de abertura" title="Tempo de abertura" className="h-10 w-10 min-w-0 shrink-0"><Timer className="h-5 w-5 shrink-0 md:h-4 md:w-4" /></AdminIconButton>}
          {canEditOrder && <AdminButton variant="tertiary" onClick={onEdit} aria-label="Editar OS" title="Editar OS" className="h-10 w-10 min-w-0 shrink-0 !px-0 md:w-auto md:!px-4"><Pencil className="h-5 w-5 shrink-0 md:h-4 md:w-4" /><span className="sr-only md:not-sr-only">Editar OS</span></AdminButton>}
          {canCancel && <AdminButton variant="quaternary" onClick={() => setCancelOpen(true)} className="h-10 w-10 min-w-0 shrink-0 !px-0 md:h-10 md:w-auto md:!px-4" aria-label="Cancelar OS" title="Cancelar OS"><Ban className="h-5 w-5 shrink-0 md:h-4 md:w-4" /><span className="sr-only md:not-sr-only">Cancelar</span></AdminButton>}
          {returnAwaitingDiagnosis && <div id={"os-return-diagnosis-toolbar-" + detail.id}
            className="flex min-w-0 shrink-0 items-center justify-end gap-2" />}
        </div>}
      </div>
    </AdminStickyToolbar>
    {canViewOpeningMetrics && <OrderOpeningMetricsDialog orderId={detail.id} orderNumber={detail.os_number} open={openingMetricsOpen} onClose={() => setOpeningMetricsOpen(false)} />}
    <OrderCancelDialog
      order={detail}
      open={cancelOpen}
      loading={busyCancelling}
      onClose={() => setCancelOpen(false)}
      onConfirm={async reason => { if (await confirmCancellation(reason)) setCancelOpen(false); }}
    />
  </>;
}
