import { OrdersFilters } from "./OrdersFilters";
import { OrdersHeader } from "./OrdersHeader";
import { Skeleton } from "@/shared/ui/primitives/skeleton";
import { OrderSettingsDialog } from "./OrderSettingsDialog";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { useWorkspaceFirstVisit } from "@/shared/ui/admin/useWorkspaceFirstVisit";
import { OrdersKanban } from "./OrdersKanban";
import { OrdersTable } from "./OrdersTable";
import { PartnerOrdersFilters } from "./PartnerOrdersFilters";
import type { useOrderFilters } from "../application/useOrderFilters";
import type { useOrderListMutations } from "../application/useOrderListMutations";
import type { useOrdersWorkspace } from "../application/useOrdersWorkspace";
import type { useOrderServiceAddress } from "../application/useOrderServiceAddress";
import { PaginationBar } from "@/shared/ui/admin/AdminPagination";
import { AdminButton } from "@/shared/ui/admin/AdminLayout";
import { systemErrorMessage } from "@/shared/domain/error-message";
import { OrdersKanbanSkeleton, OrdersWorkspaceSkeleton } from "./OrdersSkeletons";

type PermissionCheck = (permission: string) => boolean;

type Props = {
  visible: boolean;
  displayMode: "list" | "kanban";
  workspace: ReturnType<typeof useOrdersWorkspace>;
  filters: ReturnType<typeof useOrderFilters>;
  mutations: ReturnType<typeof useOrderListMutations>;
  serviceAddress: ReturnType<typeof useOrderServiceAddress>;
  canCreate: boolean;
  hasPermission: PermissionCheck;
  onDisplayModeChange: (mode: "list" | "kanban") => void;
  onCreate: () => void;
  onOpenDetail: (order: any) => void;
  onOpenEdit: (order: any) => void;
  onComplete: (order: any) => void;
  getSituations: (serviceTypeId: string, currentSituationId?: string, currentSituation?: any) => any[];
  formatDate: (value?: string | null, time?: boolean) => string;
  equipmentSummary: (order: any) => string;
  compactSharedView?: boolean;
};

export function OrdersListWorkspace(props: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { user } = useAuth();
  const {
    visible, displayMode, workspace, filters, mutations, serviceAddress, canCreate, hasPermission,
    onDisplayModeChange: setViewMode, onCreate: openNew, onOpenDetail: openDetail, onOpenEdit: openEdit, onComplete: completeOrder,
    getSituations: getSituationsForType, formatDate: fmtDate, equipmentSummary, compactSharedView = false,
  } = props;

  const { statuses, situations, serviceTypes, serviceTypeSituations, profiles, isOrganizationOverride } = workspace;
  const {
    osNumberSearch, setOsNumberSearch, externalOsSearch, setExternalOsSearch, customerNameSearch, setCustomerNameSearch, documentSearch, setDocumentSearch,
    serialNumberSearch, setSerialNumberSearch, setFilterSituation, filterOrderType,
    selectedServiceTypeId, setSelectedServiceTypeId, selectedResponsibleIds, setSelectedResponsibleIds, selectedStatusIds, setSelectedStatusIds,
    selectedSituationIds, setSelectedSituationIds, selectedServiceTypeIds, setSelectedServiceTypeIds, orderSort, setOrderSort, selectedStates, setSelectedStates,
    selectedCities, setSelectedCities, cityFilterOptions, cityFiltersLoading,
    selectedNeighborhoods, setSelectedNeighborhoods, neighborhoodFilterOptions, neighborhoodsLoading, dateFrom, setDateFrom, dateTo, setDateTo,
    page, setPage, pageSize, setPageSize, invalidPeriod, filteredOrders, pagedOrders, totalItems, generalTotalItems, safePage,
    clearFilters, loading: listLoading,
  } = filters;
  const {
    draggingId, dragOverSituationId, cancellingId, setDragOverSituationId, cancelOrder, updateOrderSituation,
    handleKanbanDrop, handleCardDragStart, handleCardDragEnd, shouldSuppressCardOpen, handleDragLeave,
  } = mutations;
  const { ibgeStates, ibgeStatesLoading } = serviceAddress;
  const sharedView = compactSharedView || isOrganizationOverride;
  const resolvedDisplayMode: "list" | "kanban" = sharedView ? "list" : displayMode;
  // A tabela depende apenas da consulta paginada. Os dados auxiliares (catálogos,
  // situações, funcionários) carregam em paralelo e não bloqueiam as OS já prontas.
  const loading = listLoading;
  // O skeleton integral é exclusivo da primeira abertura por usuário e empresa.
  // Uma nova chave de filtros pode não ter cache, mas nunca desmonta a busca já exibida.
  const resultsLoading = loading || (resolvedDisplayMode === "kanban" && workspace.loading);
  const visitScope = user?.id && workspace.organizationId ? `${user.id}:${workspace.organizationId}` : "";
  const firstVisit = useWorkspaceFirstVisit("orders-list", visitScope, visible && !resultsLoading);
  const screenLoading = firstVisit && resultsLoading;
  const changeKanbanServiceType = (serviceTypeId: string) => {
    // O quadro tem um único atendimento ativo; situações incompatíveis são limpas.
    setFilterSituation("");
    setSelectedSituationIds([]);
    setSelectedServiceTypeId(serviceTypeId);
    setPage(1);
  };
  const hasActiveFilters = sharedView
    ? Boolean(osNumberSearch || documentSearch)
    : Boolean(osNumberSearch || externalOsSearch || customerNameSearch || documentSearch || serialNumberSearch || selectedResponsibleIds.length || selectedStatusIds.length || selectedSituationIds.length || filterOrderType || (resolvedDisplayMode === "list" ? selectedServiceTypeIds.length : selectedServiceTypeId) || selectedStates.length || selectedCities.length || selectedNeighborhoods.length || dateFrom || dateTo);

  if (!visible) return null;
  const canConfigure = !sharedView && Boolean(workspace.organizationId) &&
    (hasPermission("settings.update") || (hasPermission("settings.view") && hasPermission("settings.details.view")));

  return <>
    {screenLoading ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-3" role="status" aria-label="Preparando ordens de serviço">
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-7 w-48 max-w-full" />
        <Skeleton className="h-3.5 w-36 max-w-full" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-9 w-20 rounded-lg" />
        <Skeleton className="h-9 w-28 rounded-lg" />
      </div>
    </div> : <OrdersHeader total={generalTotalItems} loading={screenLoading} displayMode={resolvedDisplayMode} canCreate={canCreate} canConfigure={canConfigure} onConfigure={() => setSettingsOpen(true)} onDisplayModeChange={setViewMode} onCreate={openNew} showViewToggle={!sharedView} />}
    {settingsOpen && workspace.organizationId && <OrderSettingsDialog
      open={settingsOpen}
      onClose={() => setSettingsOpen(false)}
      organizationId={workspace.organizationId}
      canEdit={hasPermission("settings.update")}
    />}

    {screenLoading ? <OrdersWorkspaceSkeleton displayMode={resolvedDisplayMode} sharedView={sharedView} hasPermission={hasPermission} hasActiveFilters={hasActiveFilters} pageSize={pageSize} totalItems={totalItems} /> : <>
    {sharedView ? <PartnerOrdersFilters
      numberSearch={osNumberSearch}
      documentSearch={documentSearch}
      orderSort={orderSort}
      onNumberSearchChange={(value) => { setOsNumberSearch(value); setPage(1); }}
      onDocumentSearchChange={(value) => { setDocumentSearch(value); setPage(1); }}
      onOrderSortChange={(value) => { setOrderSort(value); setPage(1); }}
      onClear={() => { setOsNumberSearch(""); setDocumentSearch(""); setOrderSort(""); setPage(1); }}
    /> : <OrdersFilters
      osNumberSearch={osNumberSearch}
      externalOsSearch={externalOsSearch}
      customerNameSearch={customerNameSearch}
      documentSearch={documentSearch}
      serialNumberSearch={serialNumberSearch}
      responsibleIds={selectedResponsibleIds}
      statusIds={selectedStatusIds}
      situationIds={selectedSituationIds}
      serviceTypeIds={selectedServiceTypeIds}
      selectedStates={selectedStates}
      selectedCities={selectedCities}
      selectedNeighborhoods={selectedNeighborhoods}
      dateFrom={dateFrom}
      dateTo={dateTo}
      orderSort={orderSort}
      statuses={statuses}
      situations={resolvedDisplayMode === "kanban" && selectedServiceTypeId
        ? situations.filter(situation => serviceTypeSituations.some(link =>
          link.service_type_id === selectedServiceTypeId && link.situation_id === situation.id))
        : situations}
      serviceTypes={serviceTypes}
      showServiceTypeFilter={resolvedDisplayMode !== "kanban"}
      responsibles={profiles}
      stateOptions={ibgeStates}
      cityOptions={cityFilterOptions}
      neighborhoodOptions={neighborhoodFilterOptions}
      statesLoading={ibgeStatesLoading}
      citiesLoading={cityFiltersLoading}
      neighborhoodsLoading={neighborhoodsLoading}
      invalidPeriod={invalidPeriod}
      onOsNumberSearchChange={(value) => { setOsNumberSearch(value); setPage(1); }}
      onExternalOsSearchChange={(value) => { setExternalOsSearch(value); setPage(1); }}
      onCustomerNameSearchChange={(value) => { setCustomerNameSearch(value); setPage(1); }}
      onDocumentSearchChange={(value) => { setDocumentSearch(value); setPage(1); }}
      onSerialNumberSearchChange={(value) => { setSerialNumberSearch(value); setPage(1); }}
      onResponsibleChange={(value) => setSelectedResponsibleIds(current => current.includes(value) ? current.filter(id => id !== value) : [...current, value])}
      onStatusChange={(value) => setSelectedStatusIds(current => current.includes(value) ? current.filter(id => id !== value) : [...current, value])}
      onSituationChange={(value) => setSelectedSituationIds(current => current.includes(value) ? current.filter(id => id !== value) : [...current, value])}
      onServiceTypeChange={(value) => setSelectedServiceTypeIds(current => current.includes(value) ? current.filter(id => id !== value) : [...current, value])}
      onStateSelect={(value) => setSelectedStates(current => current.includes(value) ? current : [...current, value])}
      onStateRemove={(value) => setSelectedStates(current => current.filter(state => state !== value))}
      onStatesClear={() => setSelectedStates([])}
      onCitySelect={(value) => {
        const option = cityFilterOptions.find(city => `${city.state}:${city.name}` === value);
        if (option && !selectedCities.some(city => city.name === option.name && city.state === option.state)) setSelectedCities(current => [...current, option]);
      }}
      onCityRemove={(value) => setSelectedCities(current => current.filter(city => `${city.state}:${city.name}` !== value))}
      onCitiesClear={() => setSelectedCities([])}
      onNeighborhoodSelect={value => {
        const option = neighborhoodFilterOptions.find(item => JSON.stringify([item.state, item.city, item.name]) === value);
        if (option) setSelectedNeighborhoods(current => current.some(item =>
          JSON.stringify([item.state, item.city, item.name]) === value) ? current : [...current, option]);
      }}
      onNeighborhoodRemove={value => setSelectedNeighborhoods(current => current.filter(item =>
        JSON.stringify([item.state, item.city, item.name]) !== value))}
      onDateFromChange={setDateFrom}
      onDateToChange={setDateTo}
      onOrderSortChange={(value) => { setOrderSort(value); setPage(1); }}
      onClear={() => {
        // O tipo é uma subseção do Kanban, não um filtro descartável.
        // Limpar a busca não deve desmontar o quadro selecionado.
        const activeType = selectedServiceTypeId;
        clearFilters();
        if (resolvedDisplayMode === "kanban") setSelectedServiceTypeId(activeType);
      }}
    />}

    {(filters.error || workspace.error) && <div role="alert"
      className="flex flex-col items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm sm:flex-row sm:items-center">
      <div className="space-y-1">
        <p className="font-bold text-foreground">A conexão com os dados da OS está lenta ou indisponível.</p>
        <p className="text-xs text-muted-foreground">{systemErrorMessage(filters.error || workspace.error, "Não foi possível consultar as ordens de serviço.")} Os dados já carregados foram preservados.</p>
      </div>
      <AdminButton variant="tertiary" size="sm" onClick={() => {
        if (filters.error) filters.retryLoadOrders();
        if (workspace.error) workspace.retryLoadWorkspace();
      }}>Tentar novamente</AdminButton>
    </div>}

    {filters.error && !filteredOrders.length && !loading ? null : resolvedDisplayMode === "list" ? <OrdersTable
      loading={loading}
      filteredOrders={filteredOrders}
      pagedOrders={pagedOrders}
      totalItems={totalItems}
      hasActiveFilters={hasActiveFilters}
      hasPermission={hasPermission}
      onOpen={openDetail}
      onSituationChange={updateOrderSituation}
      getSituations={getSituationsForType}
      serviceTypes={serviceTypes}
      onEdit={(order) => { void openEdit(order); }}
      onComplete={completeOrder}
      formatDate={fmtDate}
      equipmentSummary={equipmentSummary}
      pageSize={pageSize}
      hasMore={filters.hasMore}
      loadingMore={filters.loadingMore}
      loadMoreError={filters.loadMoreError}
      onLoadMore={filters.loadMore}
      onRetryLoadMore={filters.retryLoadMore}
    /> : workspace.loading ? <OrdersKanbanSkeleton /> : <>
      <OrdersKanban
        filteredOrders={filteredOrders}
        situations={situations}
        serviceTypeSituations={serviceTypeSituations}
        serviceTypes={serviceTypes}
        selectedServiceTypeId={selectedServiceTypeId}
        onServiceTypeChange={changeKanbanServiceType}
        topPagination={<PaginationBar
          page={safePage}
          pageSize={pageSize}
          totalItems={totalItems}
          pageSizeOptions={[30, 50, 100]}
          defaultPageSize={30}
          pageSizeLabel="OS por página:"
          storageKey="union-kanban-page-size-v1"
          showFilteredTotal
          onPageChange={setPage}
          onPageSizeChange={nextPageSize => { setPageSize(nextPageSize); setPage(1); }}
        />}
        draggingId={draggingId}
        dragOverSituationId={dragOverSituationId}
        hasPermission={hasPermission}
        onDragOver={setDragOverSituationId}
        onDragLeave={handleDragLeave}
        onDrop={(situationId) => { void handleKanbanDrop(situationId); }}
        onCardDragStart={handleCardDragStart}
        onCardDragEnd={handleCardDragEnd}
        onOpen={(order) => { if (!shouldSuppressCardOpen()) openDetail(order); }}
        onSituationChange={(order, situationId) => { void updateOrderSituation(order, situationId); }}
        onEdit={(order) => { void openEdit(order); }}
        onCancel={cancelOrder}
        cancellingId={cancellingId}
        formatDate={fmtDate}
      />
      {selectedServiceTypeId && <PaginationBar
        page={safePage}
        pageSize={pageSize}
        totalItems={totalItems}
        pageSizeOptions={[30, 50, 100]}
        defaultPageSize={30}
        pageSizeLabel="OS por página:"
        storageKey="union-kanban-page-size-v1"
        onPageChange={setPage}
        onPageSizeChange={nextPageSize => { setPageSize(nextPageSize); setPage(1); }}
      />}
    </>}
    </>}
  </>;
}