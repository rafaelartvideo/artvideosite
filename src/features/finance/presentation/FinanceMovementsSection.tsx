import { AdminProgressiveTable } from "@/shared/ui/admin/AdminProgressiveTable";
import { initialPageSize, ADMIN_PAGE_SIZE_STORAGE_KEY } from "@/shared/domain/pagination-preferences";
import { AdminWorkspaceSkeleton } from "@/shared/ui/admin/AdminWorkspaceSkeleton";
import { notifyAdmin } from "@/shared/ui/admin/AdminFeedback";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getFinancialSettlementMovementDetails } from "../infrastructure/finance-movements.repository";
import { ArrowDownLeft, ArrowRightLeft, ArrowUpRight, RotateCcw, CircleX, MoreVertical } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { listFinancialAttachments } from "../infrastructure/finance-documents.repository";
import { formatCurrency } from "@/shared/domain/formatters";
import { FInput, FSelect, FTextarea } from "@/shared/ui/admin/AdminFormControls";
import { EmptyState, LoadingState } from "@/shared/ui/admin/AdminFeedback";
import { AdminButton, AdminCard, AdminDialog } from "@/shared/ui/admin/AdminLayout";
import { FinanceTableRow } from "./FinanceTableRow";
import { FinanceTableSurface } from "./FinanceTableSurface";
import { AdminSearchPanel, AdminSearchClearButton, AdminSearchTextField } from "@/shared/ui/admin/AdminSearchPanel";
import { useFinanceFoundation } from "../application/useFinanceFoundation";
import { useFinanceMovements } from "../application/useFinanceMovements";
import type { FinancialMovement, FinancialMovementType, FinancialTransferDraft } from "../domain/finance.types";
import { FinanceTransferDialog } from "./FinanceTransferDialog";
import { formatFinanceOriginLabel } from "../domain/finance-origin-label.mjs";
import { FinanceServiceOrderLink } from "./FinanceServiceOrderLink";
import { FinanceOrderEvidenceGallery } from "./FinanceOrderEvidenceGallery";
import { FinanceCancellationReasonField } from "./FinanceCancellationReasonField";
import { FinancePasswordInput } from "./FinancePasswordInput";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/shared/ui/primitives/dropdown-menu";

const MOVEMENT_LABELS: Record<FinancialMovementType, string> = {
  opening_balance: "Saldo inicial",
  receipt: "Recebimento",
  payment: "Pagamento",
  fee: "Taxa financeira",
  transfer_in: "Transferência recebida",
  transfer_out: "Transferência enviada",
  reversal: "Estorno",
  supply: "Suprimento",
  withdraw: "Sangria",
  cash_adjustment: "Ajuste de caixa",
};

function movementPaymentLabel(item: FinancialMovement) {
  return ["receipt", "payment"].includes(item.movement_type)
    ? item.description_snapshot.replace(/^(Recebimento|Pagamento)\s*[—–-]\s*/i, "")
    : item.description_snapshot;
}

function moneyCents(value: unknown) { return Math.round(Number(value || 0) * 100); }

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("pt-BR");
}

// Registros antigos de recebimento da OS usavam meio-dia quando só havia data.
// Não presumir que este horário seja real, nem substituir pelo da conclusão.
function movementOccurrenceLabel(item: FinancialMovement) {
  const date=new Date(item.occurred_at);
  if(item.origin_order_id && item.source_type==="settlement" && item.movement_type==="receipt" && date.getHours()===12 && date.getMinutes()===0 && date.getSeconds()===0) return date.toLocaleDateString("pt-BR");
  return formatDateTime(item.occurred_at);
}

// O limite final é exclusivo. Converter no fuso local evita perder o último dia pesquisado.
function localDateBoundary(value: string, nextDay = false) {
  if (!value) return "";
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day + (nextDay ? 1 : 0)).toISOString();
}

export function FinanceMovementsSection({ createSignal = 0, onInitialReady }: { createSignal?: number; onInitialReady?: () => void } = {}) {
  const { hasPermission, activeOrganizationId } = useAuth();
  const foundation = useFinanceFoundation();
  const canTransfer = hasPermission("finance.transfers.create");
  const canReverseSettlement=hasPermission("finance.settlements.reverse");
  const originalSettlement=(item:FinancialMovement)=>item.source_type==="settlement"&&["receipt","payment"].includes(item.movement_type)&&!item.reversal_of_movement_id;
  const canCancelMovement=(item:FinancialMovement)=>canReverseSettlement&&item.organization_id===activeOrganizationId&&originalSettlement(item)&&item.settlement_status!=="reversed";
  const [accountFilter, setAccountFilter] = useState("all");
  const [documentSearch,setDocumentSearch]=useState("");
  const [osSearch,setOsSearch]=useState("");
  const [debouncedFilters,setDebouncedFilters]=useState({document:"",os:""});
  useEffect(()=>{
    const timer=window.setTimeout(()=>setDebouncedFilters({document:documentSearch.replace(/\D/g,""),os:osSearch.trim()}),350);
    return ()=>window.clearTimeout(timer);
  },[documentSearch,osSearch]);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => Math.max(30, initialPageSize([20, 50, 100], ADMIN_PAGE_SIZE_STORAGE_KEY, 20)));
  const [transferOpen, setTransferOpen] = useState(false);
  useEffect(() => { if (createSignal > 0) setTransferOpen(true); }, [createSignal]);
  const [selectedMovement, setSelectedMovement] = useState<FinancialMovement | null>(null);
  const [cancelOpen,setCancelOpen]=useState(false);
  const [cancelReason,setCancelReason]=useState("");
  const [cancelPassword,setCancelPassword]=useState("");
  const [cancelError,setCancelError]=useState("");
  useEffect(()=>{setSelectedMovement(null);setCancelOpen(false);setCancelReason("");setCancelPassword("");setCancelError("");},[activeOrganizationId]);
  useEffect(()=>{if(!selectedMovement){setCancelOpen(false);setCancelReason("");setCancelPassword("");setCancelError("");}},[selectedMovement]);
  const settlementId = selectedMovement?.source_type === "settlement" ? selectedMovement.source_id : null;
  const settlementDetails = useQuery({
    queryKey: ["finance", "movement-settlement", activeOrganizationId, settlementId],
    queryFn: () => getFinancialSettlementMovementDetails(activeOrganizationId!, settlementId!),
    enabled: Boolean(activeOrganizationId && settlementId && selectedMovement?.organization_id === activeOrganizationId),
    staleTime: 60_000,
  });

  const settlement=settlementDetails.data;
  const isPaymentMovement=selectedMovement?.movement_type==="receipt"||selectedMovement?.movement_type==="payment";
  const showMovementAmount=!settlement||!isPaymentMovement||(moneyCents(selectedMovement?.amount)!==moneyCents(settlement.gross_amount)&&moneyCents(selectedMovement?.amount)!==moneyCents(settlement.net_amount));
  const adjustments=settlement ? [{label:"Desconto",value:settlement.discount_amount,negative:true},{label:"Juros",value:settlement.interest_amount,negative:false},{label:"Multa",value:settlement.penalty_amount,negative:false},{label:"Outros acréscimos",value:settlement.other_additions,negative:false}].filter(item=>moneyCents(item.value)!==0) : [];
  const evidenceEntryId=selectedMovement?.movement_type==="receipt"&&selectedMovement.origin_order_id?selectedMovement.origin_entry_id:null;
  const canViewEvidence=hasPermission("finance.documents.view")||hasPermission("finance.documents.manage");
  const evidenceQuery=useQuery({queryKey:queryKeys.finance.attachments(activeOrganizationId||"none",evidenceEntryId||""),enabled:Boolean(canViewEvidence&&activeOrganizationId&&evidenceEntryId&&selectedMovement?.organization_id===activeOrganizationId),queryFn:()=>listFinancialAttachments(activeOrganizationId!,evidenceEntryId!),staleTime:60_000});
  const preparingStatement=Boolean(selectedMovement&&(settlementId&&settlementDetails.isPending||canViewEvidence&&evidenceEntryId&&evidenceQuery.isPending));
  const statementError=(settlementId?settlementDetails.error:null)||(canViewEvidence&&evidenceEntryId?evidenceQuery.error:null);
  const totalsQuery=useQuery({queryKey:[...queryKeys.finance.movements(activeOrganizationId||"none"),"totals",accountFilter,dateFrom,dateTo,debouncedFilters.document,debouncedFilters.os],enabled:Boolean(activeOrganizationId),queryFn:async()=>{const {data,error}=await (supabase as any).rpc("get_financial_movement_totals_v1",{p_organization_id:activeOrganizationId,p_account_id:accountFilter==="all"?null:accountFilter,p_start_at:localDateBoundary(dateFrom)||null,p_end_at:localDateBoundary(dateTo,true)||null,p_document:debouncedFilters.document,p_os:debouncedFilters.os});if(error)throw error;return {entries:Number(data?.entries||0),exits:Number(data?.exits||0)};}});
  const [reverseTransferId, setReverseTransferId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseReasonError, setReverseReasonError] = useState("");
  const finance = useFinanceMovements({
    movementPage: page,
    movementPageSize: pageSize,
    movementAccountId: accountFilter === "all" ? "" : accountFilter,
    movementDocument: debouncedFilters.document,
    movementOs: debouncedFilters.os,
    movementStartAt: localDateBoundary(dateFrom),
    movementEndAt: localDateBoundary(dateTo, true),
  });

  useEffect(() => {
    setPage(1);
  }, [accountFilter, dateFrom, dateTo, pageSize, debouncedFilters.document, debouncedFilters.os]);

  const canCancelSelected=Boolean(selectedMovement&&canCancelMovement(selectedMovement)&&settlementDetails.data&&settlementDetails.data.settlement_status!=="reversed");
  const beginCancel=(item:FinancialMovement)=>{if(!canCancelMovement(item))return;setSelectedMovement(item);setCancelReason("");setCancelPassword("");setCancelError("");setCancelOpen(true);};
  const closeCancel=()=>{if(!finance.cancelSettlementMutation.isPending){setCancelOpen(false);setCancelReason("");setCancelPassword("");setCancelError("");}};
  const submitCancel=async()=>{if(!canCancelSelected||!settlementId||!cancelReason.trim()||!cancelPassword||finance.cancelSettlementMutation.isPending)return;setCancelError("");try{await finance.cancelSettlementMutation.mutateAsync({id:settlementId,reason:cancelReason.trim(),password:cancelPassword});/* Unmount the dialog before resetting its cancellation view. */setSelectedMovement(null);notifyAdmin("Baixa cancelada com sucesso.","success");}catch(e){setCancelError(systemErrorMessage(e,"Não foi possível cancelar a baixa."));}finally{finance.cancelSettlementMutation.reset();}};
  const movementActions=(item:FinancialMovement)=>canCancelMovement(item)?<DropdownMenu><DropdownMenuTrigger asChild><button type="button" aria-label="Mais ações" className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><MoreVertical size={17}/></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem className="text-destructive" onSelect={()=>beginCancel(item)}><CircleX size={15}/> Cancelar baixa</DropdownMenuItem></DropdownMenuContent></DropdownMenu>:null;
  const balances = finance.balancesQuery.data || {};
  const accounts = (foundation.accountsQuery.data || []).map(item => ({ ...item, balance: Number(balances[item.id] || 0) }));
  const accountById = new Map(accounts.map(item => [item.id, item]));
  const movements = finance.movementsQuery.data?.items || [];
  const transfers = finance.transfersQuery.data || [];

  const error = finance.movementsQuery.error || finance.balancesQuery.error || finance.transfersQuery.error || finance.transferMutation.error || finance.reverseTransferMutation.error;
  useEffect(() => {
    if (error) notifyAdmin(systemErrorMessage(error), "error");
  }, [error]);

  const saveTransfer = async (draft: FinancialTransferDraft) => {
    await finance.transferMutation.mutateAsync(draft);
  };

  const reverseTransfer = async () => {
    if (!reverseTransferId) return;
    if (!reverseReason.trim()) { setReverseReasonError("Informe o motivo do estorno da transferência."); return; }
    try {
      setReverseReasonError("");
      await finance.reverseTransferMutation.mutateAsync({ id: reverseTransferId, reason: reverseReason.trim() });
      setReverseTransferId(null);
      setReverseReason("");
    } catch (caught) {
      notifyAdmin(systemErrorMessage(caught, "Não foi possível estornar a transferência."), "error");
    }
  };

  const loading = finance.movementsQuery.isLoading || finance.balancesQuery.isLoading || foundation.accountsQuery.isLoading;
  useEffect(() => {
    if (!finance.movementsQuery.isPending && !finance.balancesQuery.isPending && !foundation.accountsQuery.isPending && !finance.transfersQuery.isPending) onInitialReady?.();
  }, [onInitialReady, finance.movementsQuery.isPending, finance.balancesQuery.isPending, foundation.accountsQuery.isPending, finance.transfersQuery.isPending]);


  return <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-2">
      {[{label:"Entradas",amount:totalsQuery.data?.entries,tone:"text-emerald-600 dark:text-emerald-400",Icon:ArrowDownLeft},{label:"Saídas",amount:totalsQuery.data?.exits,tone:"text-red-600 dark:text-red-400",Icon:ArrowUpRight}].map(({label,amount,tone,Icon})=><AdminCard key={label} className="p-4"><div className="flex items-center justify-between gap-2"><p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{label}</p><Icon size={20} className={tone}/></div>{totalsQuery.isPending?<div role="status" aria-label="Calculando totais" className="mt-2 h-7 w-32 animate-pulse rounded bg-muted"/>:totalsQuery.isError?<button type="button" className="mt-2 text-xs text-destructive" onClick={()=>void totalsQuery.refetch()}>Não foi possível calcular. Tentar novamente.</button>:<p className={`mt-1 text-xl font-black tabular-nums ${tone}`}>{formatCurrency(amount||0)}</p>}<p className="mt-1 text-xs text-muted-foreground">Total das movimentações no período e filtros selecionados.</p></AdminCard>)}
    </div>


    <AdminSearchPanel title="Buscar movimentações" fields={[
        { value:"document",label:"CPF / CNPJ",content:<AdminSearchTextField label="CPF / CNPJ" inputMode="numeric" value={documentSearch} onChange={setDocumentSearch} placeholder="CPF ou CNPJ" /> },
        { value:"os",label:"OS",content:<AdminSearchTextField label="OS" value={osSearch} onChange={setOsSearch} placeholder="Número da OS" /> },
        { value: "account", label: "Conta", content: <FSelect label="Conta" value={accountFilter} onChange={(event: any) => setAccountFilter(event.target.value)} options={[{ value: "all", label: "Todas as contas" }, ...accounts.map(item => ({ value: item.id, label: item.name }))]} /> },
        { value: "from", label: "Data inicial", content: <FInput label="Data inicial" type="date" value={dateFrom} onChange={(event: any) => {
          const next = event.target.value;
          setDateFrom(next);
          if (dateTo && next && next > dateTo) setDateTo(next);
        }} /> },
        { value: "to", label: "Data final", content: <FInput label="Data final" type="date" value={dateTo} onChange={(event: any) => {
          const next = event.target.value;
          setDateTo(next);
          if (dateFrom && next && next < dateFrom) setDateFrom(next);
        }} /> }
      ]} fieldColumns={5} headerActions={(accountFilter !== "all" || dateFrom || dateTo || documentSearch || osSearch) ? <AdminSearchClearButton onClick={() => {
      setAccountFilter("all"); setDateFrom(""); setDateTo(""); setDocumentSearch(""); setOsSearch(""); setDebouncedFilters({document:"",os:""}); setPage(1);
    }} /> : null}>
</AdminSearchPanel>
      <AdminProgressiveTable {...finance.movementsQuery.progressive} square countLabel="movimentações" hasActiveFilters={Boolean(accountFilter !== "all" || dateFrom || dateTo || documentSearch || osSearch)}>
      {loading ? <AdminWorkspaceSkeleton columns={7} rows={pageSize} /> : movements.length === 0 ? <div className="p-10"><EmptyState icon={ArrowRightLeft} title="Nenhuma movimentação encontrada" /></div> : <>
        <div className="grid gap-2 p-3 md:hidden">{movements.map(item => <div role="button" tabIndex={0} key={item.id} aria-label={`Abrir movimentação ${item.description_snapshot}`} onClick={event => { if (!(event.target instanceof Element && event.target.closest("a, button"))) setSelectedMovement(item); }} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setSelectedMovement(item); } }} className="w-full cursor-pointer rounded-xl border border-border bg-card p-3 text-left transition-colors hover:bg-muted/60"><div className="flex items-start justify-between gap-3"><div className="flex min-w-0 gap-2">{item.direction === "credit" ? <ArrowDownLeft size={17} className="mt-0.5 shrink-0 text-emerald-600" /> : <ArrowUpRight size={17} className="mt-0.5 shrink-0 text-red-600" />}<div className="min-w-0"><p className="truncate text-sm font-bold text-[#0d1b2e]">{movementPaymentLabel(item)}</p><p className="text-xs text-[#5a6a82]">{item.origin_order_id ? <FinanceServiceOrderLink orderId={item.origin_order_id} label={formatFinanceOriginLabel(item.origin_label || "Ordem de Serviço") + (item.is_warranty ? " · Garantia" : "")} /> : formatFinanceOriginLabel(item.origin_label || "Movimentação financeira")} · {accountById.get(item.financial_account_id)?.name || "Conta"}</p><p className="text-[11px] text-[#8a98aa]">{movementOccurrenceLabel(item)}</p></div></div><div className="flex shrink-0 items-center gap-1"><p className={`text-sm font-black ${item.direction === "credit" ? "text-emerald-700" : "text-red-700"}`}>{item.direction === "credit" ? "+" : "-"}{formatCurrency(item.amount)}</p>{movementActions(item)}</div></div></div>)}</div>
        <FinanceTableSurface className="hidden md:block" embedded><table className="min-w-[1100px]"><thead><tr><th className="text-left">Data da movimentação</th><th className="text-left">Origem</th><th className="text-left">Forma de pagamento / descrição</th><th className="text-left">Conta</th><th className="text-left">Tipo</th><th className="text-right">Entrada</th><th className="text-right">Saída</th>{canReverseSettlement&&<th className="text-right">Ações</th>}</tr></thead><tbody>{movements.map(item => <FinanceTableRow key={item.id} label={`Abrir movimentação ${item.description_snapshot}`} onOpen={() => setSelectedMovement(item)}><td className="text-xs">{movementOccurrenceLabel(item)}</td><td className="text-xs font-semibold">{item.origin_order_id ? <FinanceServiceOrderLink orderId={item.origin_order_id} label={formatFinanceOriginLabel(item.origin_label || "Ordem de Serviço") + (item.is_warranty ? " · Garantia" : "")} /> : formatFinanceOriginLabel(item.origin_label || "Movimentação financeira")}</td><td className="text-xs text-muted-foreground">{movementPaymentLabel(item)}</td><td className="text-xs">{accountById.get(item.financial_account_id)?.name || "—"}</td><td className="text-xs text-muted-foreground">{MOVEMENT_LABELS[item.movement_type]}</td><td className="text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{item.direction === "credit" ? formatCurrency(item.amount) : "—"}</td><td className="text-right font-bold tabular-nums text-red-600 dark:text-red-400">{item.direction === "debit" ? formatCurrency(item.amount) : "—"}</td>{canReverseSettlement&&<td className="text-right">{movementActions(item)}</td>}</FinanceTableRow>)}</tbody></table></FinanceTableSurface>
      </>}
      </AdminProgressiveTable>

    {canTransfer && transfers.length > 0 && <section className="space-y-2 border-t border-border pt-5"><h3 className="text-sm font-bold text-foreground">Transferências</h3>{transfers.slice(0, 20).map(transfer => <div key={transfer.id} className="flex flex-col gap-3 rounded-xl border border-[#0d1b2e]/8 p-3 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="text-sm font-bold text-[#0d1b2e]">{accountById.get(transfer.from_account_id)?.name || "Conta"} → {accountById.get(transfer.to_account_id)?.name || "Conta"}</p><p className="mt-1 text-xs text-[#5a6a82]">{formatDateTime(transfer.occurred_at)} · {formatCurrency(transfer.amount)}{transfer.note ? ` · ${transfer.note}` : ""}</p>{transfer.reversal_reason && <p className="mt-1 text-xs font-semibold text-red-700">Estornada: {transfer.reversal_reason}</p>}</div>{transfer.transfer_status === "posted" && <AdminButton size="sm" variant="danger" onClick={() => { setReverseTransferId(transfer.id); setReverseReason(""); setReverseReasonError(""); }}><RotateCcw size={14} /> Estornar</AdminButton>}</div>)}</section>}

    {selectedMovement && <AdminDialog key={selectedMovement.id} open onClose={() => {if(!finance.cancelSettlementMutation.isPending){setSelectedMovement(null);}}} title={cancelOpen?"Cancelar baixa":"Detalhes da movimentação"} className={cancelOpen?"max-w-lg":"max-w-5xl"}
      preparing={cancelOpen?settlementDetails.isPending:preparingStatement} preparingKey={selectedMovement?.id} preparingText="Preparando extrato..." preparingError={!cancelOpen&&statementError?systemErrorMessage(statementError,"Não foi possível preparar o extrato."):null} onRetryPreparing={()=>{if(settlementId)void settlementDetails.refetch();if(canViewEvidence&&evidenceEntryId)void evidenceQuery.refetch();}}
      footer={cancelOpen ? <div className="flex justify-end gap-2"><AdminButton variant="secondary" disabled={finance.cancelSettlementMutation.isPending} onClick={closeCancel}>Voltar</AdminButton><AdminButton variant="primary" loading={finance.cancelSettlementMutation.isPending} loadingText="Confirmando..." disabled={!canCancelSelected||!cancelReason.trim()||!cancelPassword} onClick={()=>void submitCancel()}>Confirmar</AdminButton></div> : <div className="flex items-center justify-end gap-2">{canCancelSelected&&<div className="mr-auto"><AdminButton variant="quaternary" disabled={finance.cancelSettlementMutation.isPending} onClick={()=>beginCancel(selectedMovement)}><CircleX size={16}/> Cancelar baixa</AdminButton></div>}<AdminButton variant="secondary" disabled={finance.cancelSettlementMutation.isPending} onClick={() => {setSelectedMovement(null);}}>Fechar</AdminButton></div>}>
      {cancelOpen ? <div className="space-y-3">{settlementDetails.isPending?<LoadingState text="Preparando baixa"/>:settlementDetails.isError?<p role="alert" className="text-sm text-destructive">{systemErrorMessage(settlementDetails.error)}</p>:!canCancelSelected?<p className="text-sm text-muted-foreground">Esta baixa não está disponível para cancelamento.</p>:<><p className="text-sm text-muted-foreground">A baixa de {formatCurrency(settlementDetails.data!.gross_amount)} ficará no histórico. A cobrança será encerrada, sem gerar saldo pendente.</p><FinanceCancellationReasonField value={cancelReason} disabled={finance.cancelSettlementMutation.isPending} onChange={value=>{setCancelReason(value);setCancelError("");}}/><FinancePasswordInput label="Senha de cancelamento" autoComplete="off" value={cancelPassword} disabled={finance.cancelSettlementMutation.isPending} onChange={v=>{setCancelPassword(v);setCancelError("");}} error={cancelError}/></>}</div> : selectedMovement && <div className="space-y-4"><dl className="grid gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">{selectedMovement.movement_type==="receipt"?"Data do recebimento":selectedMovement.movement_type==="payment"?"Data do pagamento":"Data da movimentação"}</dt><dd className="text-sm font-semibold text-foreground">{movementOccurrenceLabel(selectedMovement)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Conta</dt><dd className="text-sm font-semibold text-foreground">{accountById.get(selectedMovement.financial_account_id)?.name || "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Tipo</dt><dd className="text-sm font-semibold text-foreground">{MOVEMENT_LABELS[selectedMovement.movement_type]}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Origem</dt><dd className="text-sm font-semibold text-foreground">{selectedMovement.origin_order_id ? <FinanceServiceOrderLink orderId={selectedMovement.origin_order_id} label={formatFinanceOriginLabel(selectedMovement.origin_label || "Ordem de Serviço") + (selectedMovement.is_warranty ? " · Garantia" : "")} /> : formatFinanceOriginLabel(selectedMovement.origin_label || "Movimentação financeira")}</dd></div>
        {showMovementAmount&&<div><dt className="text-xs text-muted-foreground">Valor da movimentação</dt><dd className={`text-sm font-semibold ${selectedMovement.direction === "credit" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>{selectedMovement.direction === "credit" ? "+" : "-"}{formatCurrency(selectedMovement.amount)}</dd></div>}
        <div><dt className="text-xs text-muted-foreground">{["receipt","payment"].includes(selectedMovement.movement_type)?"Forma de pagamento":"Descrição"}</dt><dd className="break-words text-sm font-semibold text-foreground">{settlementDetails.data?.payment_method_name_snapshot || movementPaymentLabel(selectedMovement)}</dd></div>
        {settlementId && settlementDetails.data && <>
          {settlementDetails.data.settlement_status==="reversed"&&<div><dt className="text-xs text-muted-foreground">Situação</dt><dd className="text-sm font-semibold text-destructive">Baixa cancelada</dd></div>}
          
          {(adjustments.length>0||moneyCents(settlementDetails.data.principal_amount)!==moneyCents(settlementDetails.data.gross_amount))&&<div><dt className="text-xs text-muted-foreground">Valor original da baixa</dt><dd className="text-sm font-semibold tabular-nums text-foreground">{formatCurrency(settlementDetails.data.principal_amount)}</dd></div>}
          {adjustments.map(item=><div key={item.label}><dt className="text-xs text-muted-foreground">{item.label}</dt><dd className={`text-sm font-semibold tabular-nums ${item.negative?"text-red-600 dark:text-red-400":"text-foreground"}`}>{item.negative?"−":"+"}{formatCurrency(item.value)}</dd></div>)}
          <div><dt className="text-xs text-muted-foreground">{selectedMovement.movement_type==="receipt"?"Valor recebido":selectedMovement.movement_type==="payment"?"Valor pago":"Valor da baixa"}</dt><dd className={`text-sm font-bold tabular-nums ${selectedMovement.movement_type==="payment"?"text-red-600 dark:text-red-400":selectedMovement.movement_type==="receipt"?"text-emerald-600 dark:text-emerald-400":"text-foreground"}`}>{formatCurrency(settlementDetails.data.gross_amount)}</dd></div>
          {moneyCents(settlementDetails.data.fee_amount)!==0&&<div><dt className="text-xs text-muted-foreground">Taxa financeira</dt><dd className="text-sm font-semibold tabular-nums text-red-600 dark:text-red-400">−{formatCurrency(settlementDetails.data.fee_amount)}</dd></div>}
          {moneyCents(settlementDetails.data.net_amount)!==moneyCents(settlementDetails.data.gross_amount)&&<div><dt className="text-xs text-muted-foreground">Valor líquido</dt><dd className="text-sm font-semibold tabular-nums text-foreground">{formatCurrency(settlementDetails.data.net_amount)}</dd></div>}
          <div className="sm:col-span-2 lg:col-span-3"><dt className="text-xs text-muted-foreground">Parcelas vinculadas à baixa</dt><dd className="mt-1 space-y-1 text-sm">{settlementDetails.data.allocations.map((allocation, index) => <div key={index} className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><span>{allocation.installment ? `Parcela ${allocation.installment.installment_number}/${allocation.installment.total_installments}` : "Parcela não identificada"}</span>{(settlementDetails.data!.allocations.length>1||moneyCents(allocation.principal_amount)!==moneyCents(settlementDetails.data!.principal_amount))&&<><span aria-hidden="true" className="text-muted-foreground">·</span><span className="whitespace-nowrap font-semibold tabular-nums">{formatCurrency(allocation.principal_amount)}</span></>}</div>)}</dd></div>
        </>}
        {selectedMovement.origin_order_id && <div>
          <dt className="text-xs text-muted-foreground">OS concluída por</dt>
          <dd className="text-sm font-semibold text-foreground">{selectedMovement.completed_by_name || "Não identificado"}</dd>
          <dt className="mt-2 text-xs text-muted-foreground">Data da conclusão</dt><dd className="text-xs font-medium text-foreground">{selectedMovement.completed_at?formatDateTime(selectedMovement.completed_at):"—"}</dd>
        </div>}
        {["receipt", "payment"].includes(selectedMovement.movement_type) && selectedMovement.source_type === "settlement" && <div>
          <dt className="text-xs text-muted-foreground">Baixa registrada por</dt>
          <dd className="text-sm font-semibold text-foreground">{selectedMovement.settlement_by_name || "Não identificado"}</dd>
          <dt className="mt-2 text-xs text-muted-foreground">Data do registro da baixa</dt><dd className="text-xs font-medium text-foreground">{settlementDetails.data?.created_at?formatDateTime(settlementDetails.data.created_at):"—"}</dd>
        </div>}
      </dl>
        {selectedMovement.movement_type === "receipt" && selectedMovement.origin_order_id && selectedMovement.origin_entry_id &&
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <FinanceOrderEvidenceGallery entryId={selectedMovement.origin_entry_id} kind="payment_proof" statement />
            <FinanceOrderEvidenceGallery entryId={selectedMovement.origin_entry_id} kind="delivery_evidence" statement />
          </div>}
      </div>}
    </AdminDialog>}

    <FinanceTransferDialog open={transferOpen} accounts={accounts} saving={finance.transferMutation.isPending} onClose={() => { if (!finance.transferMutation.isPending) setTransferOpen(false); }} onSave={saveTransfer} />

    {reverseTransferId && <AdminDialog open onClose={() => { if (!finance.reverseTransferMutation.isPending) { setReverseTransferId(null); setReverseReason(""); } }} title="Estornar transferência" description="Serão criados movimentos inversos nas duas contas." className="max-w-lg" footer={<div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><AdminButton variant="secondary" onClick={() => { if (!finance.reverseTransferMutation.isPending) { setReverseTransferId(null); setReverseReason(""); } }}>Cancelar</AdminButton><AdminButton variant="danger" onClick={reverseTransfer} loading={finance.reverseTransferMutation.isPending} loadingText="Estornando...">Confirmar estorno</AdminButton></div>}><FTextarea label="Motivo do estorno" required error={reverseReasonError} value={reverseReason} onChange={(event: any) => { setReverseReasonError(""); setReverseReason(event.target.value); }} /></AdminDialog>}
  </div>;
}
