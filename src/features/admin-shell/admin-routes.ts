import { matchPath } from "react-router";
import type { AdminTab } from "./domain/admin.types";

export type AdminRouteParts = {
  tab: AdminTab;
  resourceId: string | null;
  subpage: string | null;
};

export const ADMIN_TAB_PATHS: Record<AdminTab, string> = {
  home: "/admin",
  dashboard: "/admin/dashboard",
  crm: "/admin/crm",
  applications: "/admin/aplicativos",
  announcements: "/admin/announcements",
  management: "/admin/management",
  quotes: "/admin/quotes",
  customerRequests: "/admin/customer-requests",
  orders: "/admin/orders",
  technicianPanel: "/admin/technician-panel",
  agenda: "/admin/agenda",
  workItems: "/admin/work-items",
  fieldTracking: "/admin/field-map",
  customers: "/admin/customers",
  inventory: "/admin/inventory",
  finance: "/admin/finance",
  fiscal: "/admin/fiscal",
  nfse: "/admin/nfse",
  documents: "/admin/operation/documents",
  printCenter: "/admin/tools/print-center",
  partnerCompanies: "/admin/partner-companies",
  serviceProviders: "/admin/service-providers",
  audit: "/admin/operation/audit",
  site: "/admin/site",
  services: "/admin/site/services",
  categories: "/admin/site/categories",
  products: "/admin/products",
  sales: "/admin/sales",
  pdv: "/admin/pdv",
  brands: "/admin/site/brands",
  operation: "/admin/operation",
  tools: "/admin/tools",
  equipment: "/admin/operation/equipment",
  checklists: "/admin/operation/checklists",
  generalServices: "/admin/operation/general-services",
  serviceTypes: "/admin/operation/service-types",
  situations: "/admin/operation/order-situations",
  orderStatuses: "/admin/operation/order-statuses",
  roles: "/admin/operation/roles",
  siteSettings: "/admin/site/settings",
  siteDelivery: "/admin/site/entrega",
  sitePayments: "/admin/site/pagamentos",
  siteRequests: "/admin/site/solicitacoes",
  siteStoreOrders: "/admin/site/pedidos-da-loja",
  settings: "/admin/operation/company",
  integrations: "/admin/integrations",
  planUsage: "/admin/plan-usage",
  terms: "/admin/operation/terms",
  contact: "/admin/contact",
};

const LEGACY_EMPLOYEES_PATH = "/admin/operation/employees";
const LEGACY_PRODUCTS_PATH = "/admin/site/products";
const LEGACY_ROOT_PRODUCTS_PATH = "/admin/products";
const LEGACY_SETTINGS_PATH = "/admin/settings";
const LEGACY_PRINT_CENTER_PATH = "/admin/print-center";
const LEGACY_AUDIT_PATH = "/admin/audit";

const ROUTES_BY_SPECIFICITY = (Object.entries(ADMIN_TAB_PATHS) as Array<[AdminTab, string]>)
  .sort((left, right) => right[1].length - left[1].length);

export function adminPath(tab: AdminTab, resourceId?: string | null, subpage?: string | null) {
  const basePath = ADMIN_TAB_PATHS[tab];
  const segments = [resourceId, subpage]
    .filter((segment): segment is string => Boolean(segment))
    .map(segment => encodeURIComponent(segment));
  return segments.length ? `${basePath}/${segments.join("/")}` : basePath;
}

function decodeRouteSegment(segment: string) {
  try { return decodeURIComponent(segment); }
  catch { return segment; } // A pasted or stale malformed link must not crash the shell.
}

export function resolveAdminRoute(pathname: string): AdminRouteParts {
  if (pathname === LEGACY_PRINT_CENTER_PATH || matchPath({ path: `${LEGACY_PRINT_CENTER_PATH}/*`, end: false }, pathname)) {
    return { tab: "printCenter", resourceId: null, subpage: null };
  }
  if (pathname === LEGACY_AUDIT_PATH || matchPath({ path: `${LEGACY_AUDIT_PATH}/*`, end: false }, pathname)) {
    const remainder = pathname.slice(LEGACY_AUDIT_PATH.length).replace(/^\/+/, "");
    const segments = remainder ? remainder.split("/").map(decodeRouteSegment) : [];
    return { tab: "audit", resourceId: segments[0] || null, subpage: segments[1] || null };
  }
  if (pathname === LEGACY_SETTINGS_PATH || matchPath({ path: `${LEGACY_SETTINGS_PATH}/*`, end: false }, pathname)) {
    const remainder = pathname.slice(LEGACY_SETTINGS_PATH.length).replace(/^\/+/, "");
    const segments = remainder ? remainder.split("/").map(decodeRouteSegment) : [];
    return { tab: "settings", resourceId: segments[0] || null, subpage: segments[1] || null };
  }

  if (pathname === LEGACY_EMPLOYEES_PATH || matchPath({ path: `${LEGACY_EMPLOYEES_PATH}/*`, end: false }, pathname)) {
    return { tab: "roles", resourceId: null, subpage: null };
  }

  if (pathname === LEGACY_PRODUCTS_PATH || matchPath({ path: `${LEGACY_PRODUCTS_PATH}/*`, end: false }, pathname)) {
    const remainder = pathname.slice(LEGACY_PRODUCTS_PATH.length).replace(/^\/+/, "");
    const segments = remainder ? remainder.split("/").map(decodeRouteSegment) : [];
    return { tab: "inventory", resourceId: segments[0] || null, subpage: segments[1] || null };
  }

  if (pathname === LEGACY_ROOT_PRODUCTS_PATH || matchPath({ path: `${LEGACY_ROOT_PRODUCTS_PATH}/*`, end: false }, pathname)) {
    const remainder = pathname.slice(LEGACY_ROOT_PRODUCTS_PATH.length).replace(/^\/+/, "");
    const segments = remainder ? remainder.split("/").map(decodeRouteSegment) : [];
    return { tab: "inventory", resourceId: segments[0] || null, subpage: segments[1] || null };
  }

  for (const [tab, basePath] of ROUTES_BY_SPECIFICITY) {
    if (pathname !== basePath && !matchPath({ path: `${basePath}/*`, end: false }, pathname)) continue;
    const remainder = pathname.slice(basePath.length).replace(/^\/+/, "");
    const segments = remainder ? remainder.split("/").map(decodeRouteSegment) : [];
    return { tab, resourceId: segments[0] || null, subpage: segments[1] || null };
  }
  return { tab: "home", resourceId: null, subpage: null };
}

export function resolveAdminTab(pathname: string): AdminTab {
  return resolveAdminRoute(pathname).tab;
}

export function parentAdminTab(tab: AdminTab): AdminTab | null {
  if (["services", "categories", "brands", "siteSettings", "siteDelivery", "sitePayments", "siteStoreOrders", "siteRequests", "contact"].includes(tab)) return "site";
  if (["audit", "documents", "equipment", "checklists", "generalServices", "serviceTypes", "situations", "orderStatuses", "roles", "settings", "terms"].includes(tab)) return "operation";
  if (tab === "printCenter") return "tools";
  return null;
}
