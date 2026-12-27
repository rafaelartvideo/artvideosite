import { canPrefetchCode } from './admin-code-warmup.mjs';
/**
 * Apenas antecipa o download de código dos módulos mais usados.
 * Não chama Supabase e não inicia consultas de dados.
 */
const loaders: Record<string, () => Promise<unknown>> = {
  home: () => import("@/features/admin-home/presentation/AdminHomePage"),
  dashboard: () => import("@/features/dashboard/presentation/TabDashboard"),
  orders: () => import("@/features/orders/presentation/TabOrders"),
  whatsapp: () => import("@/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage"),
  pbx: () => import("@/features/telephony/presentation/UnionPbxToolPage"),
  technicianPanel: () => import("@/features/technician-panel/presentation/TechnicianPanel"),
  fiscal: () => import("@/features/fiscal/presentation/FiscalPage"),
  fieldTracking: () => import("@/features/field-tracking/presentation/TabFieldTracking"),
  customers: () => import("@/features/customers/presentation/TabCustomers"),
  customerRequests: () => import("@/features/customer-requests/presentation/TabCustomerRequests"),
  agenda: () => import("@/features/appointments/presentation/TabAgenda"),
  workItems: () => import("@/features/work-items/presentation/TabWorkItems"),
  inventory: () => import("@/features/inventory/presentation/TabInventory"),
  sales: () => import("@/features/sales/presentation/TabSales"),
  pdv: () => import("@/features/pdv/presentation/TabPdv"),
  finance: () => import("@/features/finance/presentation/TabFinance"),
  quotes: () => import("@/features/quotes/presentation/TabQuotes"),
  equipment: () => import("@/features/equipment/presentation/EquipmentAdminPanel"),
  checklists: () => import("@/features/checklists/presentation/ChecklistAdminPanel"),
  documents: () => import("@/features/documents/presentation/TabDocuments"),
  services: () => import("@/features/services/presentation/TabServices"),
  siteDelivery: () => import("@/features/settings/presentation/SiteDeliveryPage"),
  siteStoreOrders: () => import("@/features/settings/presentation/SiteStoreOrdersPage"),
  products: () => import("@/features/inventory/presentation/TabInventory"),
  brands: () => import("@/features/brands/presentation/TabBrands"),
  categories: () => import("@/features/categories/presentation/TabCategories"),
  serviceTypes: () => import("@/features/service-types/presentation/ServiceTypesAdminPanel"),
  situations: () => import("@/features/order-situations/presentation/OSSituationsView"),
  orderStatuses: () => import("@/features/order-statuses/presentation/OrderStatusesAdminPanel"),
  generalServices: () => import("@/features/general-services/presentation/GeneralServicesPanel"),
  roles: () => import("@/features/roles/presentation/TabRoles"),
  audit: () => import("@/features/audit/presentation/TabAuditLog"),
};

const pending = new Map<string, Promise<unknown>>();

export function prefetchAdminModule(moduleKey: string) {
  if(typeof window==='undefined'||!canPrefetchCode(window))return;
  const loader = loaders[moduleKey];
  if (!loader) return;
  const existing = pending.get(moduleKey);
  if (existing) return existing;
  // Em caso de falha de rede, permitir nova tentativa no próximo hover.
  const task = loader().catch(() => {
    pending.delete(moduleKey);
  });
  pending.set(moduleKey, task);
  return task;
}
