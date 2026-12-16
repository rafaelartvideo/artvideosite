import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import type { FinancialApprovalAction, FinancialEntryDraft, FinancialEntryType, FinancialSettlementDraft, FinancialPaymentCorrectionDraft } from "../domain/finance.types";
import {
  decideFinancialEntry,
  getFinancialEntryDetail,
  searchFinancialCounterparties,
  listFinancialEntriesPage,
  listPendingFinancialApprovalsPage,
  saveFinancialEntry,
} from "../infrastructure/finance-entries.repository";
import {
  registerFinancialSettlement,
  adjustFinancialInstallmentForecast,
  reverseFinancialSettlement,
} from "../infrastructure/finance-movements.repository";

export type FinanceEntryListFilters = {
  page: number;
  pageSize: number;
  search: string;
  approvalStatus: string;
  name?: string;
  document?: string;
  os?: string;
  createdBy?: string;
  dateFrom?: string;
  dateTo?: string;
  operationalStatus?: string;
  sort?: "newest" | "oldest";
};

export function useFinanceEntries(
  entryType: FinancialEntryType,
  selectedEntryId?: string | null,
  filters: FinanceEntryListFilters = {
    page: 1,
    pageSize: 10,
    search: "",
    approvalStatus: "all",
  },
  loadCounterparties = false,
  counterpartySearch = "",
  counterpartySelectedId = "",
) {
  const { activeOrganizationId } = useAuth();
  const queryClient = useQueryClient();
  const organizationId = activeOrganizationId || "";
  const organizationKey = activeOrganizationId || "none";

  const entriesQuery = useProgressiveItemsQuery({
    pageSize: filters.pageSize,
    queryKey: [
      ...queryKeys.finance.entries(organizationKey, entryType),
      {
        page: filters.page,
        pageSize: filters.pageSize,
        search: filters.search,
        approvalStatus: filters.approvalStatus,
        name: filters.name,
        document: filters.document,
        os: filters.os,
        createdBy: filters.createdBy,
        dateFrom: filters.dateFrom,
        dateTo: filters.dateTo,
        operationalStatus: filters.operationalStatus,
        sort: filters.sort,
      },
    ] as const,
    // Keep the paginated table mounted behind the receivable details modal.
    enabled: Boolean(activeOrganizationId),
    queryFn: (page) => listFinancialEntriesPage({
      organizationId,
      entryType,
      page,
      pageSize: filters.pageSize,
      search: filters.search,
      approvalStatus: filters.approvalStatus,
      name: filters.name,
      document: filters.document,
      os: filters.os,
      createdBy: filters.createdBy,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      operationalStatus: filters.operationalStatus,
      sort: filters.sort,
    }),
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === organizationKey && previousQuery?.queryKey[3] === entryType ? previous : undefined,
  });

  const counterpartiesQuery = useQuery({
    queryKey: [
      ...queryKeys.finance.counterparties(organizationKey, entryType),
      {
        search: counterpartySearch,
        selectedId: counterpartySelectedId,
      },
    ] as const,
    enabled: Boolean(activeOrganizationId && loadCounterparties),
    staleTime: 5 * 60_000,
    queryFn: () => searchFinancialCounterparties(
      organizationId,
      entryType,
      counterpartySearch,
      counterpartySelectedId,
      25,
    ),
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === organizationKey && previousQuery?.queryKey[3] === entryType ? previous : undefined,
  });

  const detailQuery = useQuery({
    queryKey: queryKeys.finance.entry(organizationKey, selectedEntryId || "none"),
    enabled: Boolean(activeOrganizationId && selectedEntryId),
    queryFn: () => getFinancialEntryDetail(organizationId, String(selectedEntryId)),
  });

  const invalidateEntry = (entryId: string) => {
    // A mutação já foi confirmada: não manter isPending durante reconsultas.
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.entries(organizationKey, entryType) });
    const detailRefresh = queryClient.invalidateQueries({ queryKey: queryKeys.finance.entry(organizationKey, entryId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.settlements(organizationKey, entryId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.approvals(organizationKey, entryId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.pendingApprovals(organizationKey) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.balances(organizationKey) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.movements(organizationKey) });
    return detailRefresh;
  };

  const saveMutation = useMutation({
    mutationFn: (draft: FinancialEntryDraft) => saveFinancialEntry(organizationId, draft),
    onSuccess: id => { void invalidateEntry(id); },
  });

  const decisionMutation = useMutation({
    mutationFn: ({ id, action, note }: { id: string; action: FinancialApprovalAction; note?: string | null }) =>
      decideFinancialEntry(organizationId, id, action, note),
    onSuccess: (_result, variables) => { void invalidateEntry(variables.id); },
  });

  const settlementMutation = useMutation({
    mutationFn: (draft: FinancialSettlementDraft) => registerFinancialSettlement(organizationId, draft),
    onSuccess: async (_result, draft) => {
      // Só liberar a transição para o resumo depois de obter o estado atualizado da baixa.
      await invalidateEntry(draft.entry_id);
    },
  });

  const adjustInstallmentMutation = useMutation({
    mutationFn: ({ entryId: _entryId, installmentId, newAmount, reason }: {
      entryId: string; installmentId: string; newAmount: number; reason: string;
    }) => adjustFinancialInstallmentForecast(organizationId, installmentId, newAmount, reason),
    onSuccess: (_result, variables) => { void invalidateEntry(variables.entryId); },
  });

  const correctPaymentPlanMutation = useMutation({
    mutationFn: async (draft: FinancialPaymentCorrectionDraft) => {
      const {data,error}=await (supabase as any).rpc("correct_financial_payment_plan_v1",{
        p_organization_id:organizationId,p_entry_id:draft.entryId,p_expected_updated_at:draft.expectedUpdatedAt,
        p_locked_count:draft.lockedCount,p_rows:draft.rows,p_reason:draft.reason,
      });
      if(error)throw error;
      if(!data?.success)throw new Error("Não foi possível corrigir o pagamento.");
      return data;
    },
    onSuccess:async(_result,draft)=>{await invalidateEntry(draft.entryId);},
  });
  const reverseSettlementMutation = useMutation({
    gcTime: 0,
    mutationFn: ({ settlementId, reason, password }: { settlementId: string; reason: string; password: string }) => reverseFinancialSettlement(organizationId, settlementId, reason, password),
    onSuccess: async () => {
      void queryClient.invalidateQueries({queryKey:["finance","cancelled-settlements",organizationKey]});
      if (selectedEntryId) await invalidateEntry(selectedEntryId);
      void queryClient.invalidateQueries({queryKey:["sales",organizationKey]});
    },
  });

  const cancelReportedMutation=useMutation({gcTime:0,mutationFn:async({entryId,reason,password,unpaid=false}:{entryId:string;reason:string;password:string;unpaid?:boolean})=>{const {data,error}=await (supabase as any).rpc(unpaid?"cancel_unpaid_financial_entry_v1":"cancel_financial_reported_receipts_v1",{p_organization_id:organizationId,p_entry_id:entryId,p_reason:reason,p_password:password});if(error)throw error;if(!data?.success)throw new Error(data?.error||"Não foi possível cancelar o lançamento.");return data;},onSuccess:async(_result,variables)=>{void queryClient.invalidateQueries({queryKey:["finance","cancelled-settlements",organizationKey]});await invalidateEntry(variables.entryId);}});
  return {
    cancelReportedMutation,
    organizationId,
    entriesQuery,
    counterpartiesQuery,
    detailQuery,
    saveMutation,
    decisionMutation,
    settlementMutation,
    adjustInstallmentMutation,
    correctPaymentPlanMutation,
    reverseSettlementMutation,
  };
}

export function useFinancePendingApprovals(page = 1, pageSize = 10) {
  const { activeOrganizationId } = useAuth();
  const organizationId = activeOrganizationId || "";
  const organizationKey = activeOrganizationId || "none";
  return useProgressiveItemsQuery({
    pageSize,
    queryKey: [
      ...queryKeys.finance.pendingApprovals(organizationKey),
      { page, pageSize },
    ] as const,
    enabled: Boolean(activeOrganizationId),
    queryFn: (page) => listPendingFinancialApprovalsPage(organizationId, page, pageSize),
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === organizationKey ? previous : undefined,
  });
}

export type FinanceEntriesController = ReturnType<typeof useFinanceEntries>;
