import { TableDateTime } from "@/shared/ui/primitives/table-date-time";
import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, Pencil, BanknoteArrowDown, BanknoteArrowUp, CheckCircle2, CircleHelp, CircleX, FileCheck2, LoaderCircle, MoreVertical, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { formatCurrency } from "@/shared/domain/formatters";
import { AdminFieldLabel, FInput, FSelect, FTextarea, INPUT } from "@/shared/ui/admin/AdminFormControls";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchSortMenu, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { AdminMobileSearchSwitch } from "@/shared/ui/admin/AdminMobileSearchSwitch";
import { EmptyState, LoadingState, notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { AdminButton, AdminDialog, AdminIconButton } from "@/shared/ui/admin/AdminLayout";
import { FinanceTableRow } from "./FinanceTableRow";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { useFinanceEntries } from "../application/useFinanceEntries";
import { listFinancialReceivableCreators } from "../infrastructure/finance-entries.repository";
import { getFinancialEntryProofAttachment, uploadFinancialAttachment } from "../infrastructure/finance-documents.repository";
import type { ExpenseSource } from "../infrastructure/expense-scan.repository";
import { useFinanceFoundation } from "../application/useFinanceFoundation";
import type { FinancialAttachment, FinancialEntry, FinancialEntryDetail, FinancialEntryType, FinancialSettlementDraft } from "../domain/finance.types";
import { FinanceEvidenceViewer } from "./FinanceOrderEvidenceGallery";
import { FinanceEntryDetail } from "./FinanceEntryDetail";
import { FinanceCancellationReasonField } from "./FinanceCancellationReasonField";
import { FinancePasswordInput } from "./FinancePasswordInput";
import { FinancePaymentCorrection } from "./FinancePaymentCorrection";
import { FinanceSettlementDialog } from "./FinanceSettlementDialog";
import { FinanceWarrantyReceivableSetup } from "./FinanceWarrantyReceivableSetup";
import { FinanceEntryEditorDialog } from "./FinanceEntryEditorDialog";
import { useFinanceRecurring } from "../application/useFinanceRecurring";
import { formatFinancialDocument } from "./financeDisplay";
import { formatFinanceOriginLabel } from "../domain/finance-origin-label.mjs";
import { FinanceServiceOrderLink } from "./FinanceServiceOrderLink";
import { getEntryReceiptDisplay, getDisplayReportedReceipts, getInstallmentReceiptDisplay, getOrderPaymentMethodNames, getCancelledReceiptInstallments } from "../domain/finance-reported-receipts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/shared/ui/primitives/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/primitives/popover";

function formatCreationDate(entry: FinancialEntry) {
  return entry.created_at ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Maceio", dateStyle: "short", timeStyle: "short" }).format(new Date(entry.created_at)) : formatDate(entry.issue_date);
}

function formatDate(value?: string | null) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

const operationLabels: Record<string, string> = { open: "Pendente", overdue: "Vencida", partial: "Parcialmente baixada", settled: "Baixada", cancelled: "Cancelada" };

function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "warning" | "danger" | "success" | "blue" | "orange" }) {
  const tones = {
    neutral: "bg-muted text-muted-foreground ring-border",
    warning: "bg-[#fefce8] text-[#854d0e] ring-[#fde68a] dark:bg-[#332b14] dark:text-[#fde047] dark:ring-[#66521f]",
    danger: "bg-[#fef2f2] text-[#b91c1c] ring-[#fecaca] dark:bg-[#351b20] dark:text-[#fca5a5] dark:ring-[#713038]",
    success: "bg-[#ecfdf5] text-[#047857] ring-[#a7f3d0] dark:bg-[#12362e] dark:text-[#6ee7b7] dark:ring-[#245a49]",
    blue: "bg-[#eff6ff] text-[#1d4ed8] ring-[#bfdbfe] dark:bg-[#192d4b] dark:text-[#93c5fd] dark:ring-[#345584]",
    orange: "bg-[#fff7ed] text-[#c2410c] ring-[#fed7aa] dark:bg-[#39291b] dark:text-[#fdba74] dark:ring-[#754b2c]",
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-1 text-[10px] font-semibold leading-none uppercase tracking-wide ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

function operationalTone(status?: string) { return ["overdue","cancelled"].includes(status || "") ? "danger" as const : status === "settled" ? "success" as const : status === "partial" ? "orange" as const : status === "open" ? "warning" as const : "neutral" as const; }


function sourceValue(entry: FinancialEntry, key: string) {
  const value = entry.source_details?.[key];
  return value == null ? "" : String(value).trim();
}

function warrantyNeedsDetails(entry: Pick<FinancialEntry,"source_details">) {
  return entry.source_details?.billing_model === "partner_warranty"
    && entry.source_details?.receivable_status === "pending_details";
}

function originText(entry: FinancialEntry) {
  // Lançamentos criados pelo assistente continuam sendo "manual" na contabilidade; o canal fica em source_details.
  if (entry.origin_type === "manual") return sourceValue(entry, "created_via") === "uni" ? "Uni" : "Manual";
  if (entry.origin_type === "service_order") {
    const osNumber = sourceValue(entry, "os_number");
    if (sourceValue(entry,"billing_model")==="partner_warranty")
      return osNumber ? `Garantia · OS ${osNumber}` : "Garantia de fabricante";
    return osNumber ? formatFinanceOriginLabel(`OS ${osNumber}`) : "Ordem de Serviço";
  }
  if (entry.origin_type === "inventory_purchase") return "Compra de estoque";
  if (entry.origin_type === "recurring") return "Recorrência";
  if (entry.origin_type === "pdv_sale") return "PDV";
  if (entry.origin_type === "sales_order") return "Vendas";
  if (entry.origin_reference === "Remuneração de motorista") return entry.description;
  return "Outra origem";
}

function useDebouncedValue<T>(value: T, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [value, delay]);
  return debounced;
}

export function FinanceEntriesSection({ entryType, selectedEntryId, onSelectEntry, newEntrySignal = 0, onInitialReady }: { entryType: FinancialEntryType; selectedEntryId?: string | null; onSelectEntry: (id: string | null) => void; newEntrySignal?: number; onInitialReady?: () => void }) {
  const { user, hasPermission, activeOrganizationId } = useAuth();
  const foundation = useFinanceFoundation();
  const [operationalFilter, setOperationalFilter] = useState("pending");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [name, setName] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [os, setOs] = useState("");
  const [originSearch, setOriginSearch] = useState("");
  const [mobileCriterion, setMobileCriterion] = useState<"os" | "name" | "document" | "origin" | "status" | "creator" | "dueFrom" | "dueTo">("name");
  const [creatorId, setCreatorId] = useState("");
  const [creatorSearch, setCreatorSearch] = useState("");
  const [creatorOpen, setCreatorOpen] = useState(false);
  const creatorContainerRef = useRef<HTMLDivElement>(null);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [settlementDialogOpen, setSettlementDialogOpen] = useState(false);
  const [correctingPayment,setCorrectingPayment]=useState(false);
  const [correctionValid,setCorrectionValid]=useState(false);
  const [settlementFormBusy,setSettlementFormBusy]=useState(false);
  const [lastSettledEntryId, setLastSettledEntryId] = useState<string | null>(null);
  const [reportedCancel,setReportedCancel]=useState<{entryId:string;org:string;unpaid:boolean}|null>(null);
  const [reportedReason,setReportedReason]=useState("");
  const [reportedPassword,setReportedPassword]=useState("");
  const [reportedError,setReportedError]=useState("");
  const openReportedCancellation=(entryId:string,unpaid=false)=>{if(!activeOrganizationId)return;setSettlementDialogOpen(false);setReportedReason("");setReportedPassword("");setReportedError("");setCancelRequest(null);setReportedCancel({entryId,org:activeOrganizationId,unpaid});onSelectEntry(entryId);};
  const [cancelRequest, setCancelRequest] = useState<{ entryId: string; revision: number; settlementId?: string } | null>(null);
  const [reverseReason,setReverseReason]=useState("");
  const [reversePassword,setReversePassword]=useState("");
  const [reverseError,setReverseError]=useState("");
  const openCancellation = (entryId: string, settlementId?: string) => {
    setSettlementDialogOpen(false);
    setReportedCancel(null);setReverseReason("");setReversePassword("");setReverseError("");
    setCancelRequest(previous => ({ entryId, settlementId, revision: (previous?.revision ?? 0) + 1 }));
    onSelectEntry(entryId);
  };
  const openSettlement = (entryId?: string) => {
    if (entryId) onSelectEntry(entryId);
    setCorrectingPayment(false);
    setCorrectionValid(false);
    setSettlementDialogOpen(true);
  };
  const [page, setPage] = useState(1);
  const receivableScrollRef = useRef<HTMLDivElement>(null);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize([10, 20, 50, 100], ADMIN_PAGE_SIZE_STORAGE_KEY, 10)));
  const [editorOpen, setEditorOpen] = useState(false);
  const [cancelRecurringEntry, setCancelRecurringEntry] = useState<{ ruleId: string; title: string } | null>(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const [editing, setEditing] = useState<FinancialEntryDetail | null>(null);
  const [counterpartySearch, setCounterpartySearch] = useState("");
  const previousSelectedEntryIdRef = useRef(selectedEntryId);

  useEffect(() => {
    const previousEntryId = previousSelectedEntryIdRef.current;
    previousSelectedEntryIdRef.current = selectedEntryId;
    if (!previousEntryId || selectedEntryId) return;
    // A rota já desmontou o modal; só agora limpamos os estados internos.
    // Não renderizar o Resumo antes do X concluir o fechamento evita o flash
    // de expansão entre Dar baixa/Editar e o modo de detalhes.
    setEditorOpen(false);
    setEditing(null);
    setCounterpartySearch("");
    setReportedCancel(null);setReportedPassword("");setReportedReason("");setReportedError("");
    setSettlementDialogOpen(false);
    setLastSettledEntryId(null);
    setCorrectingPayment(false);setCorrectionValid(false);
    setCancelRequest(null);setReversePassword("");setReverseReason("");setReverseError("");
  }, [selectedEntryId]);

  useEffect(() => {
    if (newEntrySignal <= 0) return;
    setEditing(null);
    setCounterpartySearch("");
    setEditorOpen(true);
  }, [newEntrySignal]);
  const debouncedName = useDebouncedValue(name);
  const debouncedDocument = useDebouncedValue(documentSearch);
  const debouncedOs = useDebouncedValue(os);
  const debouncedOrigin = useDebouncedValue(originSearch);
  const debouncedCounterpartySearch = useDebouncedValue(counterpartySearch);
  const creatorsQuery = useQuery({
    queryKey: ["finance", activeOrganizationId || "none", "receivable-creators"],
    enabled: Boolean(activeOrganizationId && entryType === "receivable"),
    staleTime: 60_000,
    queryFn: () => listFinancialReceivableCreators(String(activeOrganizationId)),
  });
  // Lista local pesquisável: evita o auto-dismiss do Popover ao focar o input.
  useEffect(() => {
    if (!creatorOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (creatorContainerRef.current && !creatorContainerRef.current.contains(event.target as Node)) setCreatorOpen(false);
    };
    window.document.addEventListener("pointerdown", closeOnOutside);
    return () => window.document.removeEventListener("pointerdown", closeOnOutside);
  }, [creatorOpen]);
  const filteredCreators = useMemo(() => {
    const search = creatorSearch.trim().toLocaleLowerCase("pt-BR");
    const choices = creatorsQuery.data || [];
    return (search && !creatorId
      ? choices.filter(item => item.name.toLocaleLowerCase("pt-BR").includes(search))
      : choices);
  }, [creatorsQuery.data, creatorSearch, creatorId]);
  const finance = useFinanceEntries(
    entryType,
    selectedEntryId,
    {
      page,
      pageSize,
      search: debouncedOrigin,
      sort,
      approvalStatus: "all",
      name: debouncedName,
      document: debouncedDocument,
      os: debouncedOs,
      createdBy: entryType === "receivable" ? creatorId : "",
      dateFrom,
      dateTo,
      operationalStatus: operationalFilter,
    },
    editorOpen,
    debouncedCounterpartySearch,
    editing?.counterpart_entity_id || "",
  );

  useEffect(() => {
    setPage(1);
  }, [name, documentSearch, os, originSearch, creatorId, dateFrom, dateTo, operationalFilter, sort, pageSize, entryType]);

  const isReceivable = entryType === "receivable";
  const canViewFinancialDocuments = hasPermission("finance.documents.view") || hasPermission("finance.documents.manage");
  const [proofViewer, setProofViewer] = useState<FinancialAttachment | null>(null);
  const openFinancialProof = async (entry: FinancialEntry) => {
    if (!activeOrganizationId || !canViewFinancialDocuments) return;
    try {
      const attachment = await getFinancialEntryProofAttachment(activeOrganizationId, entry.id);
      if (!attachment) { notifyAdmin("Nenhum comprovante disponível para este lançamento.", "error"); return; }
      setProofViewer(attachment);
    } catch (error) {
      notifyAdmin(systemErrorMessage(error, "Não foi possível abrir o comprovante financeiro."), "error");
    }
  };
  const canManageRecurring = !isReceivable && hasPermission("finance.recurring.manage");
  const recurring = useFinanceRecurring(!isReceivable && (hasPermission("finance.recurring.view") || canManageRecurring));
  const recurringById = useMemo(() => new Map((recurring.rulesQuery.data || []).map(rule => [rule.id, rule])), [recurring.rulesQuery.data]);
  const recurringRuleFor = (entry: FinancialEntry) => recurringById.get(sourceValue(entry, "recurring_rule_id"));
  const isRecurringCancelled = (entry: FinancialEntry) => Boolean(sourceValue(entry, "recurring_cancelled_at")) || Boolean(recurringRuleFor(entry)?.cancelled_at);
  const receiptValue = (entry: FinancialEntry) => {
    const receipt = getEntryReceiptDisplay(entry);
    if (receipt.ambiguous) return <><span className="block">{formatCurrency(receipt.confirmed)}</span><span className="block text-[11px] font-medium text-muted-foreground">OS: {formatCurrency(receipt.reported)}</span></>;
    return <>{formatCurrency(receipt.received)}{receipt.awaiting > 0 && <span className="block text-[11px] font-medium text-muted-foreground">Baixado: {formatCurrency(receipt.confirmed)}</span>}</>;
  };
  const entryStatusBadge = (entry: FinancialEntry) => {
    const receipt = getEntryReceiptDisplay(entry);
    const status = entry.operational_status || "open";
    if (isReceivable && !["cancelled", "reversed", "rejected"].includes(entry.approval_status) && status !== "cancelled") {
      if (status === "settled") return <Badge tone="success">Recebido</Badge>;
      if (receipt.fullyReported && receipt.awaiting > 0) return <Badge tone="blue">Aguardando baixa</Badge>;
      if (receipt.reported > 0 && receipt.received > 0) return <><Badge tone="orange">Parcialmente recebido</Badge>{receipt.awaiting > 0 ? <Badge tone="blue">Aguardando baixa</Badge> : receipt.ambiguous ? <Badge tone="blue">Informado na OS</Badge> : null}</>;
      if (status === "partial") return <Badge tone="orange">Parcialmente recebido</Badge>;
    }
    return <Badge tone={operationalTone(status)}>{operationLabels[status] || status}</Badge>;
  };
  const recurringBadge = (entry: FinancialEntry) => {
    if (entry.origin_type !== "recurring") return null;
    if (isRecurringCancelled(entry)) return <Badge tone="danger">Assinatura cancelada</Badge>;
    if (recurringRuleFor(entry)?.is_active === false) return <Badge>Recorrência encerrada</Badge>;
    return <Badge tone="blue">Recorrente</Badge>;
  };
  const canCancelRecurring = (entry: FinancialEntry) =>
    canManageRecurring && entry.origin_type === "recurring"
    && Boolean(sourceValue(entry, "recurring_rule_id"))
    && !isRecurringCancelled(entry)
    && recurringRuleFor(entry)?.is_active !== false;
  const askCancelRecurring = (entry: FinancialEntry) => {
    const ruleId = sourceValue(entry, "recurring_rule_id");
    if (!ruleId) return;
    setCancellationReason("");
    setCancelRecurringEntry({ ruleId, title: entry.description });
  };
  const cancelRecurring = async () => {
    if (!cancelRecurringEntry || recurring.cancelMutation.isPending) return;
    try {
      await recurring.cancelMutation.mutateAsync({ id: cancelRecurringEntry.ruleId, reason: cancellationReason.trim() || null });
      notifyAdmin("Recorrência cancelada. Novos lançamentos interrompidos; pagamentos anteriores preservados.", "success");
      setCancelRecurringEntry(null);
      setCancellationReason("");
    } catch (error) {
      notifyAdmin(error instanceof Error ? error.message : "Não foi possível cancelar a recorrência.", "error");
    }
  };
  const canEdit = hasPermission(isReceivable ? "finance.receivables.edit" : "finance.payables.edit");
  const canApprove = false;
  const canSettle = hasPermission("finance.settlements.create");
  const canCorrectSelectedPayment=Boolean(settlementDialogOpen&&canEdit&&canSettle&&finance.detailQuery.data?.id===selectedEntryId&&finance.detailQuery.data&&!warrantyNeedsDetails(finance.detailQuery.data)&&["approved","pending"].includes(finance.detailQuery.data.approval_status)&&finance.detailQuery.data.installments.some(item=>Number(item.original_amount)>Number(item.settled_amount)));
  const correctionOpen=correctingPayment&&canCorrectSelectedPayment;
  const closePaymentCorrection=()=>{if(!finance.correctPaymentPlanMutation.isPending){setCorrectingPayment(false);setCorrectionValid(false);}};
  const canReverseSettlement = hasPermission("finance.settlements.reverse");
  const canCancelEntrySettlement = (entry: FinancialEntry) => canReverseSettlement && (Number(entry.settled_amount ?? 0) > 0 || ["partial", "settled"].includes(entry.operational_status || ""));
  const canCancelReported=(entry:FinancialEntry)=>canReverseSettlement&&(getEntryReceiptDisplay(entry).awaiting>0||getEntryReceiptDisplay(entry).ambiguous);
  const canCancelUnpaid=(entry:FinancialEntry)=>canReverseSettlement&&["draft","pending","approved"].includes(entry.approval_status)&&!canCancelEntrySettlement(entry)&&!canCancelReported(entry)&&!(Array.isArray(entry.source_details?.reported_receipts)&&entry.source_details.reported_receipts.length>0);
  const reportedDetail=finance.detailQuery.data;
  const reportedPending=reportedDetail?reportedDetail.installments.reduce((sum,item)=>sum+getInstallmentReceiptDisplay(item,getDisplayReportedReceipts(reportedDetail)).awaiting,0):0;
  const reportedOpen=Boolean(reportedCancel&&reportedCancel.org===activeOrganizationId&&reportedCancel.entryId===selectedEntryId&&reportedDetail?.id===selectedEntryId);
  const unpaidCancellation=Boolean(reportedCancel?.unpaid);
  const canSubmitReported=Boolean(reportedDetail&&reportedDetail.id===selectedEntryId&&(unpaidCancellation?canCancelUnpaid(reportedDetail)&&!reportedDetail.settlements.some(item=>item.settlement_status!=="reversed")&&!reportedDetail.installments.some(item=>Number(item.settled_amount)>0):reportedPending>0));
  const closeReported=()=>{if(!finance.cancelReportedMutation.isPending){setReportedCancel(null);setReportedPassword("");setReportedReason("");setReportedError("");}};
  const submitReported=async()=>{if(!reportedOpen||!reportedCancel||!canSubmitReported||!reportedReason.trim()||!reportedPassword||finance.cancelReportedMutation.isPending)return;setReportedError("");try{await finance.cancelReportedMutation.mutateAsync({entryId:reportedCancel.entryId,reason:reportedReason.trim(),password:reportedPassword,unpaid:unpaidCancellation});/* Keep the cancellation view until the selected route closes. */notifyAdmin(unpaidCancellation?"Lançamento cancelado.":"Recebimento informado cancelado.","success");onSelectEntry(null);}catch(e){setReportedError(systemErrorMessage(e));}finally{finance.cancelReportedMutation.reset();}};
  const reversingOpen=Boolean(cancelRequest&&cancelRequest.entryId===selectedEntryId&&canReverseSettlement);
  const cancellable=finance.detailQuery.data?.id===selectedEntryId ? finance.detailQuery.data?.settlements.filter(item=>item.settlement_status!=="reversed")||[] : [];
  const reverseId=cancelRequest?.settlementId || (cancellable.length === 1 ? cancellable[0].id : "");
  const selectedReverse=cancellable.find(item=>item.id===reverseId);
  const closeCancellation=()=>{if(finance.reverseSettlementMutation.isPending)return;setLastSettledEntryId(selectedEntryId);setCancelRequest(null);setReversePassword("");setReverseReason("");setReverseError("");};
  const submitCancellation=async()=>{if(!reversingOpen||!selectedReverse||!reverseReason.trim()||!reversePassword||finance.reverseSettlementMutation.isPending)return;setReverseError("");try{await finance.reverseSettlementMutation.mutateAsync({settlementId:selectedReverse.id,reason:reverseReason.trim(),password:reversePassword});/* Close the route before clearing cancellation mode; the effect below owns cleanup. */notifyAdmin("Baixa cancelada com sucesso.","success");onSelectEntry(null);}catch(error){setReversePassword("");setReverseError(systemErrorMessage(error,"Não foi possível cancelar a baixa."));}finally{finance.reverseSettlementMutation.reset();}};
  const entries = finance.entriesQuery.data?.items || [];
  const totalItems = finance.entriesQuery.data?.total || 0;
  const counterparties = finance.counterpartiesQuery.data || [];
  const categories = foundation.categoriesQuery.data || [];
  const accounts = foundation.accountsQuery.data || [];
  const paymentMethods = foundation.paymentMethodsQuery.data || [];
  const editingSelectedEntry = Boolean(editorOpen && editing && selectedEntryId && editing.id === selectedEntryId);
  const displayPaymentMethods = (entry: FinancialEntry) => {
    const names = getOrderPaymentMethodNames(entry.source_details, paymentMethods);
    if (entry.origin_type === "service_order" && names.length) return names.join(", ");
    if (entry.origin_type === "service_order" && getCancelledReceiptInstallments(entry.source_details).size > 0 && Number(entry.settled_amount || 0) <= 0) return names.join(", ") || "A definir";
    return entry.payment_method_summary || names.join(", ") || "A definir";
  };

  const closeSelectedEntry = () => {
    if (finance.settlementMutation.isPending
      || finance.reverseSettlementMutation.isPending
      || finance.cancelReportedMutation.isPending
      || finance.correctPaymentPlanMutation.isPending
      || finance.adjustInstallmentMutation.isPending
      || finance.saveMutation.isPending) return;
    // O X fecha diretamente a rota: não alternamos antes para o Resumo.
    onSelectEntry(null);
  };

  const closeEditor = () => {
    if (finance.saveMutation.isPending) return;
    setEditorOpen(false);
    setEditing(null);
    setCounterpartySearch("");
  };

  const save = async (draft: any, source?: ExpenseSource) => {
    const wasEditingCurrentEntry = editingSelectedEntry;
    // Retorna assim que o banco confirma o salvamento. A atualização do extrato é
    // revalidada sem prender o operador na tela de edição.
    const id = await finance.saveMutation.mutateAsync(draft);
    // A falha do anexo não pode provocar a criação de uma segunda conta.
    if(source&&hasPermission("finance.documents.manage")){
      try{await uploadFinancialAttachment(finance.organizationId,id,source.file,source.attachmentType);}
      catch{notifyAdmin("Conta salva, mas o documento não foi anexado. Adicione-o pelo extrato.","error");}
    }
    setEditorOpen(false);
    setEditing(null);
    setCounterpartySearch("");
    if(source?.openSettlement&&canSettle)openSettlement(id);else onSelectEntry(id);
    notifyAdmin(wasEditingCurrentEntry ? "Lançamento atualizado com sucesso." : "Lançamento salvo com sucesso.", "success");
    if (wasEditingCurrentEntry) void finance.detailQuery.refetch();
  };

  const adjustSelectedInstallment = async (installmentId: string, newAmount: number, reason: string) => {
    const entryId = finance.detailQuery.data?.id;
    if (!entryId) throw new Error("O lançamento precisa estar carregado para ajustar a parcela.");
    await finance.adjustInstallmentMutation.mutateAsync({ entryId, installmentId, newAmount, reason });
    await finance.detailQuery.refetch();
  };

  useEffect(() => {
    if (!finance.entriesQuery.isPending && !foundation.accountsQuery.isPending && (entryType === "receivable" || !recurring.rulesQuery.isFetching)) onInitialReady?.();
  }, [onInitialReady, finance.entriesQuery.isPending, foundation.accountsQuery.isPending, recurring.rulesQuery.isFetching, entryType]);



  const hasFilters = Boolean(operationalFilter !== "pending" || name || documentSearch || os || originSearch || creatorId || creatorSearch || dateFrom || dateTo || sort !== "newest");
  const resetFilters = () => {
    setOperationalFilter("pending");
    setName(""); setDocumentSearch(""); setOs(""); setOriginSearch(""); setCreatorId(""); setCreatorSearch(""); setCreatorOpen(false); setDateFrom(""); setDateTo("");
    setSort("newest"); setPage(1);
  };

  const Icon = isReceivable ? BanknoteArrowUp : BanknoteArrowDown;
  return <div className="space-y-4">

    <AdminSearchPanel
      title={isReceivable ? "Buscar contas a receber" : "Buscar contas a pagar"}
      allowOverflow={isReceivable}
      headerActions={<>
        {hasFilters && <AdminSearchClearButton onClick={resetFilters} />}
        <AdminSearchSortMenu value={sort} onChange={setSort} label="Ordenação das contas"
          options={[{ value: "newest", label: "Mais recentes" }, { value: "oldest", label: "Mais antigas" }]} />
      </>}
    >
      <AdminMobileSearchSwitch
        value={mobileCriterion}
        options={[
          { value: "name", label: isReceivable ? "Nome do cliente" : "Nome do favorecido" },
          { value: "document", label: isReceivable ? "CPF / CNPJ" : "CPF / CNPJ do fornecedor" },
          ...(isReceivable ? [{ value: "os" as const, label: "Número da OS" }] : []),
          { value: "origin" as const, label: "Origem" },
          { value: "status", label: "Situação" },
          ...(isReceivable ? [{ value: "creator" as const, label: "Responsável" }] : []),
          { value: "dueFrom", label: isReceivable ? "Criação de" : "Vencimento de" },
          { value: "dueTo", label: isReceivable ? "Criação até" : "Vencimento até" },
        ]}
        onChange={value => { setMobileCriterion(value); setCreatorOpen(false); }}
      >
        {mobileCriterion === "status"
          ? <FSelect value={operationalFilter}
              options={[{ value: "pending", label: "Pendentes / parciais" }, { value: "all", label: "Todas" }, { value: "settled", label: "Baixadas" }]}
              onChange={(event: any) => { setOperationalFilter(event.target.value); setPage(1); }} />
          : mobileCriterion === "creator" && isReceivable
            ? <FSelect value={creatorId} loading={creatorsQuery.isFetching}
                options={[{ value: "", label: "Todos os responsáveis" }, ...(creatorsQuery.data || []).map(person => ({ value: person.id, label: person.name }))]}
                onChange={(event: any) => {
                  const id = event.target.value;
                  setCreatorId(id);
                  setCreatorSearch((creatorsQuery.data || []).find(person => person.id === id)?.name || "");
                  setPage(1);
                }} />
            : mobileCriterion === "dueFrom" || mobileCriterion === "dueTo"
              ? <input type="date" className={INPUT + " h-[42px] w-full min-w-0 text-sm"}
                  aria-label={mobileCriterion === "dueFrom" ? (isReceivable ? "Criação de" : "Vencimento de") : (isReceivable ? "Criação até" : "Vencimento até")}
                  value={mobileCriterion === "dueFrom" ? dateFrom : dateTo}
                  onChange={event => {
                    if (mobileCriterion === "dueFrom") setDateFrom(event.target.value);
                    else setDateTo(event.target.value);
                    setPage(1);
                  }} />
              : <div className="relative min-w-0">
                  <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <input type="search" className={INPUT + " h-[42px] w-full min-w-0 pl-9 text-sm"}
                    value={mobileCriterion === "name" ? name : mobileCriterion === "document" ? documentSearch : mobileCriterion === "origin" ? originSearch : os}
                    onChange={event => {
                      const value = event.target.value;
                      if (mobileCriterion === "name") setName(value);
                      else if (mobileCriterion === "document") setDocumentSearch(value);
                      else if (mobileCriterion === "origin") setOriginSearch(value);
                      else setOs(value);
                      setPage(1);
                    }}
                    inputMode={mobileCriterion === "document" ? "numeric" : "text"}
                    aria-label={mobileCriterion === "name" ? "Buscar por nome" : mobileCriterion === "document" ? "Buscar por CPF ou CNPJ" : mobileCriterion === "origin" ? "Buscar por origem" : "Buscar por número da OS"}
                    placeholder={mobileCriterion === "name" ? "Digite o nome" : mobileCriterion === "document" ? "Digite o CPF ou CNPJ" : mobileCriterion === "origin" ? "Descrição, OS, compra ou recorrência" : "Digite o número da OS"} />
                </div>}
      </AdminMobileSearchSwitch>
      <div className={`hidden min-w-0 grid-cols-1 items-end gap-3 md:grid ${isReceivable ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
        {isReceivable && <AdminSearchTextField label="Número da OS" value={os} onChange={setOs} placeholder="Número da OS" />}
        <AdminSearchTextField label={isReceivable ? "Cliente / parceiro" : "Nome do favorecido"} value={name} onChange={setName} placeholder="Nome" />
        <AdminSearchTextField label={isReceivable ? "CPF / CNPJ" : "CPF / CNPJ do fornecedor"} inputMode="numeric"
          value={documentSearch} onChange={setDocumentSearch} placeholder="CPF ou CNPJ" />
        <AdminSearchTextField label="Origem" value={originSearch} onChange={setOriginSearch} placeholder="Descrição ou origem (ex.: pelo Uni)" />
        <FSelect label="Situação" value={operationalFilter} options={[
          { value: "pending", label: "Pendentes / parciais" },
          { value: "all", label: "Todas" },
          { value: "settled", label: "Baixadas" },
        ]} onChange={(event: any) => setOperationalFilter(event.target.value)} />
        {isReceivable && <div ref={creatorContainerRef} className="relative z-20 min-w-0 space-y-1">
          <AdminFieldLabel label="Responsável" />
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input className={INPUT + " w-full pl-9 pr-9"} value={creatorSearch} aria-busy={creatorsQuery.isFetching || undefined}
              role="combobox" aria-expanded={creatorOpen} aria-controls="finance-creator-options"
              aria-autocomplete="list"
              placeholder="Buscar ou selecionar responsável"
              onFocus={() => setCreatorOpen(true)}
              onClick={() => setCreatorOpen(true)}
              onKeyDown={event => { if (event.key === "Escape") setCreatorOpen(false); }}
              onChange={event => { setCreatorSearch(event.target.value); setCreatorId(""); setCreatorOpen(true); }}
              aria-label="Filtrar pelo responsável que cadastrou o lançamento" />
            {creatorsQuery.isFetching ? <span role="status" aria-label="Consultando" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-primary"><LoaderCircle size={16} className="animate-spin" aria-hidden="true"/></span> : creatorSearch && <button type="button" aria-label="Limpar responsável" title="Limpar responsável"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              onClick={() => { setCreatorSearch(""); setCreatorId(""); setCreatorOpen(false); }}>
              <X size={15} />
            </button>}
          </div>
          {creatorOpen && <div id="finance-creator-options" role="listbox"
            className="absolute left-0 right-0 top-full z-[90] mt-1 max-h-[176px] overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl animate-in fade-in-0 slide-in-from-top-1 duration-150">
            <button type="button" role="option" aria-selected={!creatorId}
              className="flex h-[42px] w-full items-center rounded-md px-3 text-left text-xs font-semibold hover:bg-muted"
              onClick={() => { setCreatorSearch(""); setCreatorId(""); setCreatorOpen(false); }}>
              Todos os responsáveis
            </button>
            {!creatorsQuery.isFetching && filteredCreators.map(person => <button type="button" role="option" aria-selected={creatorId === person.id} key={person.id}
              className="flex h-[42px] w-full items-center rounded-md px-3 text-left text-xs font-semibold hover:bg-muted"
              onClick={() => { setCreatorId(person.id); setCreatorSearch(person.name); setCreatorOpen(false); }}>
              {person.name}
            </button>)}
            {creatorsQuery.isError && <p className="px-3 py-2 text-xs text-red-600">Não foi possível carregar os responsáveis.</p>}
            {!creatorsQuery.isFetching && !creatorsQuery.isError && filteredCreators.length === 0 &&
              <p className="px-3 py-2 text-xs text-muted-foreground">Nenhum responsável encontrado.</p>}
          </div>}
        </div>}
        <FInput label={isReceivable ? "Criação de" : "Vencimento de"} type="date" value={dateFrom} onChange={(event: any) => setDateFrom(event.target.value)} />
        <FInput label={isReceivable ? "Criação até" : "Vencimento até"} type="date" value={dateTo} onChange={(event: any) => setDateTo(event.target.value)} />
      </div>
    </AdminSearchPanel>
      <AdminProgressiveTable {...finance.entriesQuery.progressive} square countLabel="lançamentos" hasActiveFilters={hasFilters} className="[&_th]:md:py-2 [&_td]:md:py-2.5">
      {finance.entriesQuery.isLoading ? <AdminWorkspaceSkeleton columns={9} rows={pageSize} /> : finance.entriesQuery.error ? <div className="m-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{finance.entriesQuery.error instanceof Error ? finance.entriesQuery.error.message : "Não foi possível carregar os lançamentos."}</div> : entries.length === 0 ? <div className="p-10"><EmptyState icon={Icon} title={`Nenhum lançamento ${isReceivable ? "a receber" : "a pagar"}`} /></div> : <>
        <div className="md:hidden">
          <div className="divide-y divide-border">
            {entries.map(entry => <div key={entry.id}><div role="button" tabIndex={0}
              aria-label={`Abrir ${entry.description}`}
              onClick={event => { if (!(event.target instanceof Element && event.target.closest("a, button"))) onSelectEntry(entry.id); }}
              onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onSelectEntry(entry.id); } }}
              className="block w-full cursor-pointer p-4 text-left transition-colors hover:bg-muted/50">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0"><p className="truncate text-xs font-semibold text-foreground">{entry.origin_type === "manual" || entry.origin_type === "recurring" ? entry.description : entry.origin_type === "service_order" ? <FinanceServiceOrderLink orderId={entry.origin_reference} number={sourceValue(entry, "os_number")} label={originText(entry)} /> : originText(entry)}</p>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{entry.counterpart_name_snapshot || "Sem contraparte"} · {formatFinancialDocument(entry.counterpart_document_snapshot)}</p></div>
                <p className="shrink-0 text-xs font-semibold tabular-nums text-foreground">{warrantyNeedsDetails(entry) ? "A definir" : formatCurrency(entry.original_amount)}</p>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                <span>{isReceivable ? "Criação" : "Vencimento"}: <strong className="text-foreground">{isReceivable ? formatCreationDate(entry) : formatDate(entry.next_due_date)}</strong></span>
                <span>Pagamento: <strong className="text-foreground">{displayPaymentMethods(entry)}</strong></span>
                <span>{isReceivable ? "Recebido" : "Pago"}: <strong className="text-emerald-600 dark:text-emerald-400">{receiptValue(entry)}</strong></span>
                <span>Saldo: <strong className={["cancelled", "reversed"].includes(entry.approval_status) ? "text-muted-foreground" : isReceivable ? "text-foreground" : "text-amber-600 dark:text-amber-400"}>{["cancelled", "reversed"].includes(entry.approval_status) ? "—" : formatCurrency(isReceivable && !getEntryReceiptDisplay(entry).ambiguous ? getEntryReceiptDisplay(entry).open : entry.remaining_amount ?? entry.original_amount)}</strong></span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {entryStatusBadge(entry)}{warrantyNeedsDetails(entry) && <Badge tone="warning">Dados pendentes</Badge>}{recurringBadge(entry)}
              </div>
            </div>
            <div className="flex justify-end border-t border-border/60 px-4 pb-2 pt-2">
              <DropdownMenu><DropdownMenuTrigger asChild>
                <button type="button" aria-label={`Ações de ${entry.description}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"><MoreVertical size={18}/></button>
              </DropdownMenuTrigger><DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => { setSettlementDialogOpen(false); setCancelRequest(null); onSelectEntry(entry.id); }}>Abrir extrato</DropdownMenuItem>
                {canCancelEntrySettlement(entry) && <DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={() => openCancellation(entry.id)}><CircleX size={15}/> Cancelar baixa</DropdownMenuItem>}
                {canCancelReported(entry)&&<DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={()=>openReportedCancellation(entry.id)}><CircleX size={15}/> Cancelar recebimento informado</DropdownMenuItem>}
                {canCancelUnpaid(entry)&&<DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={()=>openReportedCancellation(entry.id,true)}><CircleX size={15}/> Cancelar lançamento</DropdownMenuItem>}
                {canViewFinancialDocuments && <DropdownMenuItem onSelect={() => void openFinancialProof(entry)}><FileCheck2 size={15} /> Comprovante</DropdownMenuItem>}
                {canSettle && (Number(entry.remaining_amount ?? entry.original_amount)>0.005 || warrantyNeedsDetails(entry)) && !["cancelled","reversed"].includes(entry.approval_status) && <DropdownMenuItem onSelect={() => { openSettlement(entry.id); }}><CheckCircle2 size={15}/> Dar baixa</DropdownMenuItem>}
                 {canCancelRecurring(entry) && <DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={() => askCancelRecurring(entry)}><CircleX size={15} /> Cancelar recorrência</DropdownMenuItem>}
              </DropdownMenuContent></DropdownMenu>
            </div>
          </div>)}
          </div>
        </div>
        <FinanceTableSurface className="hidden md:block" embedded>
          <table className="w-full min-w-[1160px]">
            <thead><tr>
              <th className="text-left">Origem</th>
              <th className="text-left">Cliente / Parceiro / Fornecedor</th>
              <th className="text-left">Formas de pagamento</th>
              <th className="text-left">{isReceivable ? "Criação" : "Vencimento"}</th>
              <th className="text-right">Valor</th>
              <th className="text-right">{isReceivable ? "Recebido" : "Pago"}</th>
               {!isReceivable && <th className="text-right">Pendente</th>}
              <th className="text-left">Situação</th>
              <th className="text-right">Ações</th>
            </tr></thead>
            <tbody>{entries.map((entry: FinancialEntry) =>
              <FinanceTableRow key={entry.id} label={`Abrir ${entry.description}`} onOpen={() => onSelectEntry(entry.id)}>
                <td><p className="text-xs font-semibold text-foreground">{entry.origin_type === "manual" || entry.origin_type === "recurring" ? entry.description : entry.origin_type === "service_order" ? <FinanceServiceOrderLink orderId={entry.origin_reference} number={sourceValue(entry, "os_number")} label={originText(entry)} /> : originText(entry)}</p>{entry.origin_type === "recurring" && <p className="mt-1 text-[11px] text-muted-foreground">Assinatura / recorrência</p>}</td>
                <td><p className="text-xs font-semibold text-foreground">{entry.counterpart_name_snapshot || "—"}</p><p className="mt-1 text-[11px] text-muted-foreground">{formatFinancialDocument(entry.counterpart_document_snapshot)}</p></td>
                <td className="text-xs text-muted-foreground">{displayPaymentMethods(entry)}</td>
                <td className="text-xs font-semibold"><TableDateTime value={isReceivable ? formatCreationDate(entry) : formatDate(entry.next_due_date)} /></td>
                <td className="text-right text-xs font-semibold tabular-nums text-foreground">{warrantyNeedsDetails(entry) ? "A definir" : formatCurrency(entry.original_amount)}</td>
                <td className="text-right text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">{receiptValue(entry)}</td>
                 {!isReceivable && <td className={`text-right text-xs font-semibold tabular-nums ${["cancelled", "reversed"].includes(entry.approval_status) ? "text-muted-foreground" : "text-amber-600 dark:text-amber-400"}`}>{["cancelled", "reversed"].includes(entry.approval_status) ? "—" : formatCurrency(entry.remaining_amount ?? entry.original_amount)}</td>}
                <td><div className="flex flex-wrap gap-1">{entryStatusBadge(entry)}{warrantyNeedsDetails(entry) && <Badge tone="warning">Dados pendentes</Badge>}{recurringBadge(entry)}</div></td>
                <td><div className="flex justify-end"><DropdownMenu>
                     <DropdownMenuTrigger asChild><button type="button" aria-label={`Ações de ${entry.description}`} className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" onClick={event => event.stopPropagation()}><MoreVertical size={18} /></button></DropdownMenuTrigger>
                     <DropdownMenuContent align="end">
                       <DropdownMenuItem onSelect={() => { setSettlementDialogOpen(false); setCancelRequest(null); onSelectEntry(entry.id); }}>Abrir extrato</DropdownMenuItem>
                {canCancelEntrySettlement(entry) && <DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={() => openCancellation(entry.id)}><CircleX size={15}/> Cancelar baixa</DropdownMenuItem>}
                {canCancelReported(entry)&&<DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={()=>openReportedCancellation(entry.id)}><CircleX size={15}/> Cancelar recebimento informado</DropdownMenuItem>}
                {canCancelUnpaid(entry)&&<DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={()=>openReportedCancellation(entry.id,true)}><CircleX size={15}/> Cancelar lançamento</DropdownMenuItem>}
                {canViewFinancialDocuments && <DropdownMenuItem onSelect={() => void openFinancialProof(entry)}><FileCheck2 size={15} /> Comprovante</DropdownMenuItem>}
                       {canSettle && Number(entry.remaining_amount ?? entry.original_amount) > 0.005 && !["cancelled", "reversed"].includes(entry.approval_status) && <DropdownMenuItem onSelect={() => { openSettlement(entry.id); }}><CheckCircle2 size={15} /> Dar baixa</DropdownMenuItem>}
                        {canCancelRecurring(entry) && <DropdownMenuItem className="text-red-600 focus:text-red-600" onSelect={() => askCancelRecurring(entry)}><CircleX size={15} /> Cancelar recorrência</DropdownMenuItem>}
                     </DropdownMenuContent>
                   </DropdownMenu></div></td>
              </FinanceTableRow>)}
            </tbody>
          </table>
        </FinanceTableSurface>
      </>}
      </AdminProgressiveTable>


    {cancelRecurringEntry && <AdminDialog open
      onClose={() => { if (!recurring.cancelMutation.isPending) { setCancelRecurringEntry(null); setCancellationReason(""); } }}
      title="Cancelar recorrência" description={cancelRecurringEntry.title} className="max-w-lg"
      footer={<div className="flex flex-wrap justify-end gap-2">
        <AdminButton variant="secondary" disabled={recurring.cancelMutation.isPending} onClick={() => { setCancelRecurringEntry(null); setCancellationReason(""); }}>Fechar</AdminButton>
        <AdminButton variant="danger" loading={recurring.cancelMutation.isPending} onClick={() => void cancelRecurring()}><CircleX size={16} /> Confirmar cancelamento</AdminButton>
      </div>}>
      <div className="space-y-4">
        <p className="text-sm text-foreground">Novas contas desta assinatura deixarão de ser geradas. Contas futuras ainda não pagas serão canceladas. Contas anteriores e pagamentos registrados permanecerão no histórico.</p>
        <FTextarea label="Motivo do cancelamento (opcional)" rows={3} value={cancellationReason} onChange={(event: any) => setCancellationReason(event.target.value)} />
      </div>
    </AdminDialog>}

    {selectedEntryId && <AdminDialog
      open
      disableAnimation
      preparing={finance.detailQuery.isPending}
      preparingKey={selectedEntryId}
      preparingText="Preparando lançamento financeiro..."
      preparingError={finance.detailQuery.isError ? systemErrorMessage(finance.detailQuery.error, "Não foi possível carregar o lançamento.") : null}
      onRetryPreparing={() => { void finance.detailQuery.refetch(); }}
      onClose={closeSelectedEntry}
      title={reversingOpen ? "Cancelar baixa" : reportedOpen ? (unpaidCancellation?"Cancelar lançamento":"Cancelar recebimento informado") : correctionOpen ? <span className="flex items-center gap-2"><AdminIconButton variant="secondary" ariaLabel="Voltar" title="Voltar" disabled={finance.correctPaymentPlanMutation.isPending} onClick={closePaymentCorrection}><ChevronLeft size={18}/></AdminIconButton><span>Corrigir lançamento{finance.detailQuery.data?.origin_type==="service_order"&&finance.detailQuery.data?.source_details?.os_number?` · OS #${finance.detailQuery.data.source_details.os_number}`:""}</span></span> : finance.detailQuery.data?.id===selectedEntryId && ["cancelled","reversed"].includes(finance.detailQuery.data.approval_status) ? "Conta cancelada" : editingSelectedEntry ? "Editar lançamento" : settlementDialogOpen ? (finance.detailQuery.data && warrantyNeedsDetails(finance.detailQuery.data) ? "Preencher conta a receber da garantia" : isReceivable ? "Receber lançamento" : "Pagar lançamento") : isReceivable ? "Conta a receber" : "Conta a pagar"}
      headerActions={!correctionOpen&&canCorrectSelectedPayment&&!reversingOpen&&!reportedOpen&&<AdminButton variant="tertiary" size="sm" disabled={finance.settlementMutation.isPending||finance.adjustInstallmentMutation.isPending||finance.correctPaymentPlanMutation.isPending} onClick={()=>{setCorrectionValid(false);setCorrectingPayment(true);}}><Pencil size={15}/><span className="hidden sm:inline">Corrigir pagamento</span><span className="sr-only sm:hidden">Corrigir pagamento</span></AdminButton>}
      titleAccessory={!editingSelectedEntry && settlementDialogOpen && finance.detailQuery.data?.id === selectedEntryId && warrantyNeedsDetails(finance.detailQuery.data) ? <Popover>
        <PopoverTrigger asChild><button type="button" aria-label="Informações sobre a garantia" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"><CircleHelp size={16} aria-hidden="true"/></button></PopoverTrigger>
        <PopoverContent align="start" side="bottom" className="z-[310] w-80 max-w-[85vw] text-xs leading-relaxed">
          Esta OS já foi concluída sem cobrança ao cliente. Preencha os dados do fabricante para definir o título em Contas a Receber. Na próxima etapa, confirme o pagamento para efetuar a baixa.
        </PopoverContent>
      </Popover> : null}
      description={correctionOpen&&finance.detailQuery.data?.origin_type==="service_order" ? undefined : editingSelectedEntry ? (editing?.description || "Atualizar dados financeiros") : settlementDialogOpen ? (finance.detailQuery.data?.description || "Preencher baixa financeira") : (finance.detailQuery.data?.description || "Extrato e movimentações da conta")}
      minimizedDescription={[finance.detailQuery.data?.counterpart_name_snapshot, finance.detailQuery.data ? formatCurrency(finance.detailQuery.data.original_amount) : null].filter(Boolean).join(" · ")}
      className={reversingOpen || reportedOpen ? "max-w-lg" : settlementDialogOpen || editingSelectedEntry
        ? "h-[calc(100dvh-1.5rem)] max-h-[calc(100dvh-1.5rem)] max-w-3xl sm:h-auto"
        : "h-[calc(100dvh-1.5rem)] max-w-5xl sm:h-[min(820px,calc(100dvh-2rem))]"}
      bodyClassName={settlementDialogOpen || editingSelectedEntry ? "min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-6 sm:px-5 sm:py-5" : "overscroll-contain"}
      bodyRef={receivableScrollRef}
      footer={reversingOpen ? <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={finance.reverseSettlementMutation.isPending} onClick={closeCancellation}>Voltar</AdminButton><AdminButton variant="primary" loading={finance.reverseSettlementMutation.isPending} loadingText="Confirmando..." disabled={!selectedReverse||!reverseReason.trim()||!reversePassword} onClick={()=>void submitCancellation()}>Confirmar</AdminButton></div> : reportedOpen ? <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={finance.cancelReportedMutation.isPending} onClick={closeReported}>Voltar</AdminButton><AdminButton variant="primary" loading={finance.cancelReportedMutation.isPending} loadingText="Confirmando..." disabled={!reportedReason.trim()||!reportedPassword||!canSubmitReported} onClick={()=>void submitReported()}>Confirmar</AdminButton></div> : correctionOpen ? <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={finance.correctPaymentPlanMutation.isPending} onClick={closePaymentCorrection}>Voltar</AdminButton><AdminButton type="submit" form="finance-payment-correction" loading={finance.correctPaymentPlanMutation.isPending} loadingText="Salvando..." disabled={!correctionValid||finance.correctPaymentPlanMutation.isPending}><CheckCircle2 size={16}/> Salvar correção</AdminButton></div> : settlementDialogOpen && finance.detailQuery.data?.id===selectedEntryId && !warrantyNeedsDetails(finance.detailQuery.data) ? <div className="flex flex-wrap justify-end gap-2"><AdminButton variant="secondary" disabled={settlementFormBusy||finance.settlementMutation.isPending||finance.adjustInstallmentMutation.isPending} onClick={() => { if (!finance.settlementMutation.isPending && !finance.adjustInstallmentMutation.isPending && !finance.correctPaymentPlanMutation.isPending) setSettlementDialogOpen(false); }}>Voltar</AdminButton><AdminButton type="submit" form="finance-settlement-form" loading={finance.settlementMutation.isPending} loadingText="Registrando..." disabled={settlementFormBusy||finance.settlementMutation.isPending||finance.adjustInstallmentMutation.isPending}><CheckCircle2 size={16}/> Confirmar baixa</AdminButton></div> : settlementDialogOpen || editingSelectedEntry ? null : <div className="flex w-full flex-wrap items-center justify-end gap-2">
        <AdminButton variant="secondary" className="mr-auto" onClick={closeSelectedEntry}>Fechar</AdminButton>
        <div><div className="flex flex-wrap gap-2">{canReverseSettlement && finance.detailQuery.data?.id === selectedEntryId && finance.detailQuery.data.settlements.some(item => item.settlement_status !== "reversed") && <div><AdminButton variant="danger" disabled={finance.reverseSettlementMutation.isPending} onClick={() => openCancellation(selectedEntryId!)}><CircleX size={16}/> Cancelar baixa</AdminButton></div>}{canReverseSettlement&&reportedDetail?.id===selectedEntryId&&reportedPending>0&&<AdminButton variant="quaternary" disabled={finance.cancelReportedMutation.isPending} onClick={()=>openReportedCancellation(selectedEntryId!)}><CircleX size={16}/> Cancelar recebimento</AdminButton>}{reportedDetail?.id===selectedEntryId&&canCancelUnpaid(reportedDetail)&&!reportedDetail.settlements.some(item=>item.settlement_status!=="reversed")&&!reportedDetail.installments.some(item=>Number(item.settled_amount)>0)&&<AdminButton variant="quaternary" disabled={finance.cancelReportedMutation.isPending} onClick={()=>openReportedCancellation(selectedEntryId!,true)}><CircleX size={16}/> Cancelar lançamento</AdminButton>}</div></div>
        {finance.detailQuery.data?.id === selectedEntryId && canCancelRecurring(finance.detailQuery.data)
          && <AdminButton variant="danger" onClick={() => askCancelRecurring(finance.detailQuery.data!)}><CircleX size={16} /> Cancelar recorrência</AdminButton>}
        {finance.detailQuery.data?.id === selectedEntryId && canSettle
          && !["cancelled", "reversed"].includes(finance.detailQuery.data.approval_status)
          && (warrantyNeedsDetails(finance.detailQuery.data) || finance.detailQuery.data.installments.some(item => Number(item.original_amount) - Number(item.settled_amount) > 0.0001))
          && <AdminButton onClick={() => openSettlement()}><CheckCircle2 size={16} /> Dar baixa</AdminButton>}
      </div>}
    >
      {reversingOpen ? <div className="space-y-3">
        {cancellable.length===0?<p className="text-sm text-muted-foreground">Nenhuma baixa disponível para cancelamento.</p>:<>
          {cancellable.length>1&&<FSelect label="Baixa" required value={reverseId} disabled={finance.reverseSettlementMutation.isPending} options={[{value:"",label:"Selecione a baixa..."},...cancellable.map(item=>({value:item.id,label:formatCurrency(item.gross_amount)+" · "+new Date(item.occurred_at).toLocaleString("pt-BR")+" · "+(item.payment_method_name_snapshot||"Pagamento")}))]} onChange={(event:any)=>{setCancelRequest(current=>current?{...current,settlementId:event.target.value}:null);setReversePassword("");setReverseError("");}}/>}
          {selectedReverse&&<><p className="text-sm text-muted-foreground">A baixa de {formatCurrency(selectedReverse.gross_amount)} ficará no histórico. A cobrança será encerrada, sem gerar saldo pendente.</p>
          <FinanceCancellationReasonField value={reverseReason} disabled={finance.reverseSettlementMutation.isPending} onChange={value=>{setReverseReason(value);setReverseError("");}}/>
          <FinancePasswordInput label="Senha de cancelamento" autoComplete="off" value={reversePassword} disabled={finance.reverseSettlementMutation.isPending} onChange={value=>{setReversePassword(value);setReverseError("");}} error={reverseError}/></>}
        </>}
      </div> : reportedOpen ? <div className="space-y-3">{!unpaidCancellation && <p className="text-sm text-muted-foreground">Cancela {formatCurrency(reportedPending)} informado na OS e ainda não baixado.</p>}<FinanceCancellationReasonField allowReversal={!unpaidCancellation} value={reportedReason} disabled={finance.cancelReportedMutation.isPending} onChange={value=>{setReportedReason(value);setReportedError("");}}/><FinancePasswordInput label="Senha de cancelamento" autoComplete="off" value={reportedPassword} disabled={finance.cancelReportedMutation.isPending} onChange={v=>{setReportedPassword(v);setReportedError("");}} error={reportedError}/></div> : editingSelectedEntry
        ? <FinanceEntryEditorDialog
            open embedded
            entryType={entryType}
            initial={editing}
            counterparties={counterparties}
            counterpartySearch={counterpartySearch}
            counterpartyLoading={finance.counterpartiesQuery.isFetching}
            onCounterpartySearchChange={setCounterpartySearch}
            categories={categories}
            defaultCategoryId={isReceivable ? foundation.settingsQuery.data?.default_receivable_category_id : foundation.settingsQuery.data?.default_payable_category_id}
            paymentMethods={paymentMethods}
            saving={finance.saveMutation.isPending}
            onClose={closeEditor}
            onSave={save}
          />
        : settlementDialogOpen && finance.detailQuery.data?.id === selectedEntryId
        ? warrantyNeedsDetails(finance.detailQuery.data)
          ? <FinanceWarrantyReceivableSetup
              key={selectedEntryId}
              organizationId={finance.organizationId}
              entryId={selectedEntryId}
              completionDate={finance.detailQuery.data.issue_date}
              defaultPartnerId={String(finance.detailQuery.data.source_details?.default_partner_id || "")}
              onClose={()=>setSettlementDialogOpen(false)}
              onPrepared={async()=>{
                await foundation.accountsQuery.refetch();
                await Promise.all([finance.detailQuery.refetch(),finance.entriesQuery.refetch()]);
                notifyAdmin("Dados da garantia salvos. Confira e confirme a baixa financeira.", "success");
              }}/>
          : correctionOpen ? <FinancePaymentCorrection key={selectedEntryId} detail={finance.detailQuery.data} accounts={accounts} paymentMethods={paymentMethods} saving={finance.correctPaymentPlanMutation.isPending} onValidityChange={setCorrectionValid} onSave={async draft=>{await finance.correctPaymentPlanMutation.mutateAsync(draft);setCorrectingPayment(false);setCorrectionValid(false);notifyAdmin("Pagamento corrigido. Confira os dados antes de dar baixa.","success");}}/>
          : <FinanceSettlementDialog
          open={settlementDialogOpen}
          detail={finance.detailQuery.data}
          accounts={accounts}
          paymentMethods={paymentMethods}
          saving={finance.settlementMutation.isPending}
          forecastPending={finance.adjustInstallmentMutation.isPending}
          canAdjustInstallment={!isReceivable && canEdit}

          onAdjustInstallment={adjustSelectedInstallment}
          onBusyChange={setSettlementFormBusy}
          onSave={async (draft: FinancialSettlementDraft) => {
            const openCents = finance.detailQuery.data!.installments.reduce((sum,item) => sum + Math.max(0,Math.round(Number(item.original_amount)*100)-Math.round(Number(item.settled_amount)*100)),0);
            const fullySettled = Boolean(draft.settle_all || Math.round(Number(draft.principal_amount)*100) >= openCents);
            await finance.settlementMutation.mutateAsync(draft);
            notifyAdmin("Baixa de " + formatCurrency(draft.principal_amount) + " registrada com sucesso.", "success");
            if (fullySettled) {
              // Fechar diretamente, antes de limpar o modo de baixa ou expandir o resumo.
              onSelectEntry(null);
              return;
            }
            setLastSettledEntryId(selectedEntryId);
            setSettlementDialogOpen(false);
          }}
        />
        : finance.detailQuery.isLoading
        ? <LoadingState text="Carregando extrato" />
        : finance.detailQuery.error
          ? <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{finance.detailQuery.error instanceof Error ? finance.detailQuery.error.message : "Não foi possível carregar a conta."}</div>
          : finance.detailQuery.data
            ? <FinanceEntryDetail
              key={selectedEntryId + (cancelRequest?.entryId === selectedEntryId ? `-cancelar-${cancelRequest.revision}` : lastSettledEntryId === selectedEntryId ? "-baixas" : "-resumo")}
              scrollContainerRef={receivableScrollRef}
              initialSettlementOpen={lastSettledEntryId === selectedEntryId || cancelRequest?.entryId === selectedEntryId}
              detail={finance.detailQuery.data}
              accounts={accounts}
              paymentMethods={paymentMethods}
              canEdit={canEdit}
              canApprove={canApprove}
              canSettle={canSettle}
              canReverseSettlement={canReverseSettlement}
              currentUserId={user?.id || null}
              decisionPending={finance.decisionMutation.isPending}
              decisionError={finance.decisionMutation.error}
              settlementPending={finance.settlementMutation.isPending}
              reverseSettlementPending={finance.reverseSettlementMutation.isPending}
              settlementError={finance.settlementMutation.error || finance.reverseSettlementMutation.error}
              onBack={() => onSelectEntry(null)}
              onEdit={() => {
                setSettlementDialogOpen(false);
                setCounterpartySearch("");
                setEditing(finance.detailQuery.data || null);
                setEditorOpen(true);
              }}
              onApprove={async () => { await finance.decisionMutation.mutateAsync({ id: finance.detailQuery.data!.id, action: "approve" }); }}
              onReject={async note => { await finance.decisionMutation.mutateAsync({ id: finance.detailQuery.data!.id, action: "reject", note }); }}
              onRegisterSettlement={async (draft: FinancialSettlementDraft) => { await finance.settlementMutation.mutateAsync(draft); }}
              onRequestReverse={settlementId=>openCancellation(selectedEntryId!,settlementId)}
              onReverseSettlement={async (settlementId, reason, password) => { try { await finance.reverseSettlementMutation.mutateAsync({ settlementId, reason, password }); } finally { finance.reverseSettlementMutation.reset(); } }}
              forecastPending={finance.adjustInstallmentMutation.isPending}
              onAdjustInstallment={adjustSelectedInstallment}
            />
            : <p className="text-sm text-muted-foreground">Conta não encontrada.</p>}
    </AdminDialog>}


    <FinanceEntryEditorDialog
      open={editorOpen && !editingSelectedEntry}
      entryType={entryType}
      initial={editing}
      counterparties={counterparties}
      counterpartySearch={counterpartySearch}
      counterpartyLoading={finance.counterpartiesQuery.isFetching}
      onCounterpartySearchChange={setCounterpartySearch}
      categories={categories}
      defaultCategoryId={isReceivable ? foundation.settingsQuery.data?.default_receivable_category_id : foundation.settingsQuery.data?.default_payable_category_id}
      paymentMethods={paymentMethods}
      saving={finance.saveMutation.isPending}
      onClose={closeEditor}
      onSave={save}
    />
    {proofViewer && proofViewer.organization_id === activeOrganizationId && canViewFinancialDocuments && <FinanceEvidenceViewer document={proofViewer} organizationId={activeOrganizationId} onClose={() => setProofViewer(null)} />}
  </div>;
}
