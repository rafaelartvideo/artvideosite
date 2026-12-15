import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";
import { queryKeys } from "@/infrastructure/query/query-keys";
import { PageHeader } from "@/shared/ui/admin/AdminLayout";
import { History, Plus, ReceiptText, Settings } from "lucide-react";
import { financeRoute } from "../domain/finance-foundation.mjs";
import type { FinanceRegistrySection, FinanceSection } from "../domain/finance.types";
import { FinanceAccountsSection } from "./FinanceAccountsSection";
import { FinanceEntriesSection } from "./FinanceEntriesSection";
import { FinanceMovementsSection } from "./FinanceMovementsSection";
import { FinanceOverviewFoundation } from "./FinanceOverviewFoundation";
import { FinanceCategoriesSection } from "./FinanceCategoriesSection";
import { FinancePaymentMethodsSection } from "./FinancePaymentMethodsSection";
import { FinanceSettingsSection } from "./FinanceSettingsSection";
import { FinanceReportsSection } from "./FinanceReportsSection";
import { FinanceLossesSection } from "./FinanceLossesSection";
import { FinanceReceiptDialog } from "./FinanceReceiptDialog";
import { FinanceReceiptHistoryDialog } from "./FinanceReceiptHistoryDialog";
import { FinanceCancellationPasswordDialog, FinanceCancelledSettlementsSection } from "./FinanceCancellationDialogs";
import { FinanceSectionTabs } from "./FinanceSectionTabs";
import { AdminOverviewPageSkeleton } from "@/shared/ui/admin/AdminOverviewPageSkeleton";
import { useWorkspaceFirstVisit } from "@/shared/ui/admin/useWorkspaceFirstVisit";
import { ADMIN_PAGE_SIZE_STORAGE_KEY, initialPageSize } from "@/shared/domain/pagination-preferences";

/** Usa o mesmo filtro operacional da lista, incluindo parcelas parcialmente liquidadas. */
async function countPendingFinancialEntries(organizationId: string, entryType: "receivable" | "payable"): Promise<number> {
  const { data, error } = await supabase.rpc("search_financial_entry_page_ids_v4", {
    p_organization_id: organizationId,
    p_entry_type: entryType,
    p_page: 1,
    p_page_size: 1,
    p_operational_status: "pending",
  });
  if (error) throw error;
  return Number(data?.[0]?.total_count || 0);
}

export function TabFinance({
  routeResourceId,
  routeSubpage,
  onRouteChange,
}: {
  routeResourceId?: string | null;
  routeSubpage?: string | null;
  onRouteChange?: (resourceId: string | null, subpage?: string | null) => void;
}) {
  const { hasPermission, activeOrganizationId, user, loading: authLoading } = useAuth();
  // Contagens por empresa e permissão: títulos em aberto via RPC paginada; extrato por COUNT.
  const organizationId = activeOrganizationId || "";
  const receivableCount = useQuery({
    queryKey: [...queryKeys.finance.entries(organizationId || "none", "receivable"), "tab-count"],
    enabled: Boolean(activeOrganizationId && hasPermission("finance.receivables.view")),
    staleTime: 30_000,
    queryFn: async () => {
      return countPendingFinancialEntries(organizationId, "receivable");
    },
  });
  const payableCount = useQuery({
    queryKey: [...queryKeys.finance.entries(organizationId || "none", "payable"), "tab-count"],
    enabled: Boolean(activeOrganizationId && hasPermission("finance.payables.view")),
    staleTime: 30_000,
    queryFn: async () => {
      return countPendingFinancialEntries(organizationId, "payable");
    },
  });
  const movementsCount = useQuery({
    queryKey: [...queryKeys.finance.movements(organizationId || "none"), "tab-count"],
    enabled: Boolean(activeOrganizationId && hasPermission("finance.accounts.view")),
    staleTime: 30_000,
    queryFn: async () => {
      const { count, error } = await supabase.from("financial_movements").select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId);
      if (error) throw error;
      return count ?? 0;
    },
  });
  const lossesCount = useQuery({
    queryKey:["finance","losses",organizationId,"tab-count"],
    enabled:Boolean(activeOrganizationId&&hasPermission("finance.reports.view")),
    staleTime:30_000,
    queryFn:async()=>{
      const {count,error}=await (supabase as any).from("finance_losses_unified_v1").select("id",{count:"exact",head:true}).eq("organization_id",organizationId);
      if(error)throw error;
      return count??0;
    },
  });
  const countErrors: FinanceSection[] = [
    ...(hasPermission("finance.receivables.view") && receivableCount.isError ? ["receivables" as const] : []),
    ...(hasPermission("finance.payables.view") && payableCount.isError ? ["payables" as const] : []),
    ...(hasPermission("finance.accounts.view") && movementsCount.isError ? ["movements" as const] : []),
    ...(hasPermission("finance.reports.view") && lossesCount.isError ? ["losses" as const] : []),
  ];
  const tabCounts: Partial<Record<FinanceSection, number>> = {
    ...(receivableCount.data !== undefined ? { receivables: receivableCount.data } : {}),
    ...(payableCount.data !== undefined ? { payables: payableCount.data } : {}),
    ...(movementsCount.data !== undefined ? { movements: movementsCount.data } : {}),
    ...(lossesCount.data !== undefined ? { losses: lossesCount.data } : {}),
  };
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptHistoryOpen, setReceiptHistoryOpen] = useState(false);
  const [cancellationSettingsOpen,setCancellationSettingsOpen]=useState(false);
  const canManageCancellationPassword=hasPermission("finance.settings.manage");
  const canViewReceivable=hasPermission("finance.receivables.view");
  const canViewPayable=hasPermission("finance.payables.view");
  const canViewCancelledSettlements=canViewReceivable||canViewPayable;
  const [newEntrySignal, setNewEntrySignal] = useState(0);
  const [registryModal, setRegistryModal] = useState<FinanceRegistrySection | null>(null);
  const canIssueReceipt = hasPermission("finance.receivables.create") || hasPermission("finance.payables.create");
  const canViewReceiptHistory = hasPermission("finance.receivables.view") || hasPermission("finance.payables.view");
  const requested = financeRoute(routeResourceId || null, routeSubpage || null) as { section: FinanceSection; registry: FinanceRegistrySection | null; entryId?: string | null };
  const availableRegistrySections = useMemo<FinanceRegistrySection[]>(() => {
    const registries: FinanceRegistrySection[] = [];
    if (hasPermission("finance.categories.manage")) registries.push("categories");
    if (hasPermission("finance.payment_methods.manage")) registries.push("payment-methods");
    if (hasPermission("finance.settings.manage")) registries.push("settings");
    return registries;
  }, [hasPermission]);
  const allowedSections = useMemo<FinanceSection[]>(() => {
    const sections: FinanceSection[] = [];
    const canViewAccounts = hasPermission("finance.accounts.view");
    if (hasPermission("finance.dashboard.view")) sections.push("overview");
    if (hasPermission("finance.receivables.view")) sections.push("receivables");
    if (hasPermission("finance.payables.view")) sections.push("payables");
    if (hasPermission("finance.receivables.view") || hasPermission("finance.payables.view")) sections.push("cancelled");
    if (canViewAccounts) sections.push("movements");
    if (canViewAccounts) sections.push("accounts");
    if (hasPermission("finance.reports.view")) sections.push("losses");
    if (hasPermission("finance.reports.view") && (hasPermission("finance.reports.dre") || hasPermission("finance.reports.cash_flow"))) sections.push("reports");
    if (hasPermission("finance.view") && availableRegistrySections.length) sections.push("registries");
    return sections;
  }, [hasPermission, availableRegistrySections]);
  // Configurações são modais: a navegação financeira permanece na seção principal.
  const primarySections = allowedSections.filter(item => item !== "registries");
  const section = requested.section !== "registries" && primarySections.includes(requested.section)
    ? requested.section : primarySections[0] || "overview";

  useEffect(() => {
    // Links antigos /finance/registries/* seguem funcionando, agora por modal.
    if (requested.section !== "registries") return;
    const registry = availableRegistrySections.includes(requested.registry as FinanceRegistrySection)
      ? requested.registry as FinanceRegistrySection
      : availableRegistrySections[0] || null;
    if (registry) {
      setRegistryModal(registry);
    }
    onRouteChange?.(null, null);
  }, [requested.section, requested.registry, availableRegistrySections, onRouteChange]);

  const openRegistryModal = (registry: FinanceRegistrySection) => {
    if (!availableRegistrySections.includes(registry)) return;
    setRegistryModal(registry);
  };
  const closeRegistryModal = () => {
    setRegistryModal(null);
  };

  useEffect(() => {
    if (section === requested.section || requested.section === "registries" || !onRouteChange) return;
    if (section === "overview") onRouteChange(null, null);
    else onRouteChange(section, null);
  }, [section, requested.section, onRouteChange]);

  const selectSection = (next: FinanceSection) => {
    setNewEntrySignal(0);
    if (next === "overview") onRouteChange?.(null, null);
    else if (next === "registries") openRegistryModal(availableRegistrySections[0] || "categories");
    else onRouteChange?.(next, null);
  };

  const canCreateInSection = section === "receivables" ? hasPermission("finance.receivables.create")
    : section === "payables" ? hasPermission("finance.payables.create")
    : section === "accounts" ? hasPermission("finance.accounts.manage")
    : section === "movements" ? hasPermission("finance.transfers.create")
    : false;

  // O Financeiro não libera nenhuma subseção com contagens incompletas.
  // Cada seção sinaliza quando as consultas necessárias ao primeiro desenho terminam.
  const scope = `${organizationId}:${section}`;
  const [readyScopes, setReadyScopes] = useState<Record<string, true>>({});
  const markSectionReady = useCallback(() => {
    setReadyScopes(previous => {
      if (previous[scope]) return previous;
      const next: Record<string, true> = { ...previous };
      next[scope] = true;
      return next;
    });
  }, [scope]);
  const countsLoading = (hasPermission("finance.receivables.view") && receivableCount.isPending)
    || (hasPermission("finance.payables.view") && payableCount.isPending)
    || (hasPermission("finance.reports.view") && lossesCount.isPending)
    || (hasPermission("finance.accounts.view") && movementsCount.isPending);
  const initialLoading = authLoading
    || (Boolean(activeOrganizationId) && (countsLoading || (primarySections.length > 0 && !readyScopes[scope])));
  const skeletonRows = section === "movements"
    ? initialPageSize([20, 50, 100], ADMIN_PAGE_SIZE_STORAGE_KEY, 20)
    : initialPageSize([10, 20, 50, 100], ADMIN_PAGE_SIZE_STORAGE_KEY, 10);
  const financeSurface = section === "receivables" || section === "payables" || section === "movements" || section === "cancelled"
    ? "table" : section === "accounts" ? "accounts" : section === "reports" ? "reports" : "overview";
  const financeColumns = section === "cancelled" ? 7 : section === "movements" ? 7 : section === "accounts" ? 6 : 9;
  const firstPageLoading = useWorkspaceFirstVisit(
    "finance",
    activeOrganizationId && user?.id ? `${user.id}:${activeOrganizationId}` : "",
    !initialLoading,
  );

  return <div className="min-w-0 space-y-5">
    {firstPageLoading && <AdminOverviewPageSkeleton variant="finance" financeSurface={financeSurface}
      financeColumns={financeColumns} tabs={primarySections.length + (allowedSections.includes("registries") ? 1 : 0)}
      rows={skeletonRows} />}
    {/* The active section stays mounted to resolve its initial queries while the first-page skeleton is visible. */}
    <div className={firstPageLoading ? "hidden" : "min-w-0 space-y-5"} aria-hidden={firstPageLoading}>
    <PageHeader className="!border-b-0 !pb-0" title={<span className="inline-flex flex-wrap items-center gap-2">Financeiro {canManageCancellationPassword&&<button type="button" aria-label="Senha de cancelamento" title="Senha de cancelamento" onClick={()=>setCancellationSettingsOpen(true)} className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-lg border admin-action-neutral-outline bg-card text-foreground transition hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"><Settings size={20} strokeWidth={2}/></button>}</span>} subtitle="Controle simples das entradas, saídas e contas da empresa."
      actions={canIssueReceipt || canViewReceiptHistory || canCreateInSection ? <div className="flex flex-wrap items-center justify-end gap-2">
        {(canIssueReceipt || canViewReceiptHistory) && <div className="inline-flex max-w-full items-center overflow-hidden rounded-lg border admin-action-blue-outline">
          {canIssueReceipt && <button type="button" onClick={() => setReceiptOpen(true)}
            className="inline-flex min-h-10 items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            aria-label="Gerar recibo"><ReceiptText size={16} /> Gerar recibo</button>}
          {canIssueReceipt && canViewReceiptHistory && <span className="h-6 w-px shrink-0 bg-primary/25" aria-hidden="true" />}
          {canViewReceiptHistory && <button type="button" onClick={() => setReceiptHistoryOpen(true)}
            title="Histórico de recibos" aria-label="Histórico de recibos"
            className="inline-flex min-h-10 items-center justify-center gap-2 px-3 py-2.5 text-sm font-bold transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
            <History size={17} /><span className={canIssueReceipt ? "sr-only" : ""}>Histórico de recibos</span>
          </button>}
        </div>}
        {canCreateInSection && <button type="button" onClick={() => setNewEntrySignal(current => current + 1)}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg admin-primary-gradient px-4 py-2.5 text-sm font-bold text-white transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          aria-label={section === "payables" ? "Nova conta a pagar" : section === "receivables" ? "Nova conta a receber" : section === "movements" ? "Nova transferência" : section === "accounts" ? "Nova conta financeira" : "Novo cadastro financeiro"}>
          <Plus size={17} /> Novo
        </button>}
      </div> : undefined} />
    <FinanceSectionTabs section={section} allowedSections={allowedSections} onSelect={selectSection}
      counts={tabCounts} countErrors={countErrors} availableRegistrySections={availableRegistrySections}
      activeRegistry={registryModal} onOpenRegistry={openRegistryModal} />
    {!firstPageLoading && initialLoading && <AdminOverviewPageSkeleton variant="finance" contentOnly financeSurface={financeSurface} financeColumns={financeColumns} tabs={primarySections.length + (allowedSections.includes("registries") ? 1 : 0)} rows={skeletonRows} />}
    {canManageCancellationPassword&&cancellationSettingsOpen&&<FinanceCancellationPasswordDialog key={organizationId} organizationId={organizationId} onClose={()=>setCancellationSettingsOpen(false)}/>}
    {canIssueReceipt && <FinanceReceiptDialog open={receiptOpen} onClose={() => setReceiptOpen(false)} />}
    {canViewReceiptHistory && <FinanceReceiptHistoryDialog open={receiptHistoryOpen} onClose={() => setReceiptHistoryOpen(false)} />}

    <div className={initialLoading ? "hidden" : "min-w-0"} aria-hidden={initialLoading}>
    {section === "overview" && <FinanceOverviewFoundation onInitialReady={markSectionReady} onSelectSection={selectSection} onSelectEntry={(type, id) => onRouteChange?.(type === "receivable" ? "receivables" : "payables", id)} />}
    {section === "receivables" && <FinanceEntriesSection onInitialReady={markSectionReady} newEntrySignal={newEntrySignal} entryType="receivable" selectedEntryId={requested.entryId || null} onSelectEntry={id => onRouteChange?.("receivables", id)} />}
    {section === "payables" && <FinanceEntriesSection onInitialReady={markSectionReady} newEntrySignal={newEntrySignal} entryType="payable" selectedEntryId={requested.entryId || null} onSelectEntry={id => onRouteChange?.("payables", id)} />}
    {section === "cancelled" && canViewCancelledSettlements && <FinanceCancelledSettlementsSection key={organizationId} organizationId={organizationId} canViewReceivable={canViewReceivable} canViewPayable={canViewPayable} onInitialReady={markSectionReady} onOpenEntry={(type,id)=>onRouteChange?.(type==="receivable"?"receivables":"payables",id)} />}
    {section === "movements" && <FinanceMovementsSection onInitialReady={markSectionReady} createSignal={newEntrySignal} />}
    {section === "accounts" && <FinanceAccountsSection onInitialReady={markSectionReady} createSignal={newEntrySignal} />}
    {section === "losses" && <FinanceLossesSection onInitialReady={markSectionReady} />}
    {section === "reports" && <FinanceReportsSection onInitialReady={markSectionReady} />}
    </div>
    {registryModal === "categories" && availableRegistrySections.includes("categories") &&
      <FinanceCategoriesSection modalOpen onModalClose={closeRegistryModal} />}
    {registryModal === "payment-methods" && availableRegistrySections.includes("payment-methods") &&
      <FinancePaymentMethodsSection modalOpen onModalClose={closeRegistryModal} />}
    {registryModal === "settings" && availableRegistrySections.includes("settings") &&
      <FinanceSettingsSection modalOpen onModalClose={closeRegistryModal} />}
    </div>
  </div>;
}
