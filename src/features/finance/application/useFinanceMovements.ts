import { useProgressiveItemsQuery } from "@/shared/application/useProgressivePageQuery";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { useAuth } from "@/lib/auth";
import type { FinancialTransferDraft } from "../domain/finance.types";
import {
  configureFinancialOpeningBalance,
  getFinancialAccountBalances,
  listFinancialMovementsPage,
  listFinancialTransfers,
  reverseFinancialTransfer,
  reverseFinancialSettlement,
  transferFinancialFunds,
} from "../infrastructure/finance-movements.repository";

export type UseFinanceMovementsOptions = {
  loadMovements?: boolean;
  loadTransfers?: boolean;
  movementPage?: number;
  movementPageSize?: number;
  movementSearch?: string;
  movementDocument?: string;
  movementOs?: string;
  movementAccountId?: string;
  movementStartAt?: string;
  movementEndAt?: string;
};

export function useFinanceMovements(options: UseFinanceMovementsOptions = {}) {
  const { activeOrganizationId } = useAuth();
  const queryClient = useQueryClient();
  const organizationId = activeOrganizationId || "";
  const organizationKey = activeOrganizationId || "none";
  const enabled = Boolean(activeOrganizationId);
  const loadMovements = options.loadMovements !== false;
  const loadTransfers = options.loadTransfers !== false;
  const movementPage = Math.max(1, options.movementPage || 1);
  const movementPageSize = Math.max(1, options.movementPageSize || 20);
  const movementSearch = options.movementSearch || "";
  const movementDocument = options.movementDocument || "";
  const movementOs = options.movementOs || "";
  const movementAccountId = options.movementAccountId || "";
  const movementStartAt = options.movementStartAt || "";
  const movementEndAt = options.movementEndAt || "";

  const balancesQuery = useQuery({
    queryKey: queryKeys.finance.balances(organizationKey),
    enabled,
    queryFn: () => getFinancialAccountBalances(organizationId),
  });

  const movementsQuery = useProgressiveItemsQuery({
    pageSize: movementPageSize,
    queryKey: [
      ...queryKeys.finance.movements(organizationKey),
      {
        page: movementPage,
        pageSize: movementPageSize,
        search: movementSearch,
        document: movementDocument,
        os: movementOs,
        accountId: movementAccountId,
        startAt: movementStartAt,
        endAt: movementEndAt,
      },
    ] as const,
    enabled: enabled && loadMovements,
    queryFn: (page) => listFinancialMovementsPage(
      organizationId,
      page,
      movementPageSize,
      movementSearch,
      movementAccountId,
      movementStartAt,
      movementEndAt,
      movementDocument,
      movementOs,
    ),
    // Não reutilizar movimentações de outra empresa na troca do contexto.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[1] === organizationKey ? previous : undefined,
  });

  const transfersQuery = useQuery({
    queryKey: queryKeys.finance.transfers(organizationKey),
    enabled: enabled && loadTransfers,
    queryFn: () => listFinancialTransfers(organizationId),
  });

  const invalidateMoney = () => {
    // A mutação já foi confirmada: não manter isPending durante reconsultas.
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.balances(organizationKey) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.movements(organizationKey) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.transfers(organizationKey) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.finance.accounts(organizationKey) });
  };

  const transferMutation = useMutation({
    mutationFn: (draft: FinancialTransferDraft) => transferFinancialFunds(organizationId, draft),
    onSuccess: invalidateMoney,
  });

  const reverseTransferMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => reverseFinancialTransfer(organizationId, id, reason),
    onSuccess: invalidateMoney,
  });

  const cancelSettlementMutation = useMutation({
    gcTime:0,
    mutationFn:({id,reason,password}:{id:string;reason:string;password:string})=>reverseFinancialSettlement(organizationId,id,reason,password),
    onSuccess:async()=>{
      invalidateMoney();
      await queryClient.invalidateQueries({queryKey:["finance"]});
      void queryClient.invalidateQueries({queryKey:["sales",organizationKey]});
    },
  });

  const openingBalanceMutation = useMutation({
    mutationFn: ({ accountId, amount, note }: { accountId: string; amount: number; note?: string | null }) =>
      configureFinancialOpeningBalance(organizationId, accountId, amount, note),
    onSuccess: invalidateMoney,
  });

  return {
    organizationId,
    balancesQuery,
    movementsQuery,
    transfersQuery,
    transferMutation,
    reverseTransferMutation,
    cancelSettlementMutation,
    openingBalanceMutation,
  };
}

export type FinanceMovementsController = ReturnType<typeof useFinanceMovements>;
