import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/infrastructure/query/query-keys';
import { initialPageSize, DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY } from '@/shared/domain/pagination-preferences';
import { listServiceOrdersPageWithCustomerName } from '@/features/orders/infrastructure/orders-customer-name-filter.repository';
import { listRegistrationsPage } from '@/features/registrations/infrastructure/registrations.repository';

// Exact keys and repository functions used by useOrderFilters and
// TabRegistrations. React Query deduplicates an in-flight prefetch and reuses
// fresh results; mutations/realtime keep their ordinary invalidation rules.
export function initialOrdersPageFilters(organizationId: string) {
  return {
    organizationId, page: 1, pageSize: 30, osNumberSearch: '', externalOsSearch: '',
    customerNameSearch: '', documentSearch: '', serialNumberSearch: '',
    responsibleIds: [], statusIds: [], situationIds: [], orderType: '', serviceTypeIds: [],
    states: [], stateNames: [], cities: [], neighborhoods: [],
    dateFrom: '', dateTo: '', sort: '' as const, matchOrderNumberOrExternal: false,
  };
}

export function initialRegistrationsPageFilters(pageSize: number) {
  return {
    page: 1, pageSize, nameSearch: '', documentSearch: '', roleFilter: 'all' as const,
    statusFilter: 'all' as const, creatorFilter: 'all', createdDate: '',
    sortOrder: '' as const, employeeOnly: false,
  };
}

export async function prefetchInitialAdminPage(queryClient: QueryClient, module: string, organizationId: string) {
  if (!organizationId || queryClient.isFetching() > 0) return;
  if (module === 'orders') {
    // Kanban starts with a service-type filter, not the list's initial page.
    try { if (window.localStorage.getItem('os_view_mode') === 'kanban') return; }
    catch { return; }
    const filters = initialOrdersPageFilters(organizationId);
    await queryClient.prefetchQuery({
      queryKey: queryKeys.orders.list(filters),
      queryFn: () => listServiceOrdersPageWithCustomerName(filters),
      retry: false,
    });
  } else if (module === 'customers') {
    const pageSize = Math.max(30, initialPageSize(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 10));
    // Do not speculate on a large page merely because it was selected earlier.
    if (pageSize > 30) return;
    const filters = initialRegistrationsPageFilters(pageSize);
    await queryClient.prefetchQuery({
      queryKey: [...queryKeys.registrations.list(organizationId), filters],
      queryFn: () => listRegistrationsPage({
        organizationId, page: filters.page, pageSize, nameSearch: filters.nameSearch,
        documentSearch: filters.documentSearch, role: filters.roleFilter, status: filters.statusFilter,
        creatorFilter: filters.creatorFilter, createdDate: filters.createdDate,
        sort: filters.sortOrder, employeeOnly: filters.employeeOnly,
      }),
      retry: false,
    });
  }
}
