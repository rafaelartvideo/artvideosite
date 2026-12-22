export type AdminTab =
  | "home" | "dashboard" | "services" | "categories" | "products" | "brands" | "siteSettings" | "siteDelivery" | "sitePayments" | "siteStoreOrders" | "siteRequests"
  | "equipment" | "checklists" | "generalServices" | "serviceTypes" | "inventory" | "sales" | "pdv" | "finance" | "fiscal" | "nfse" | "situations" | "orderStatuses"
  | "applications" | "crm" | "management" | "announcements" | "quotes" | "orders" | "customerRequests" | "technicianPanel" | "agenda" | "workItems" | "fieldTracking" | "customers" | "documents" | "printCenter" | "site" | "operation" | "tools" | "roles" | "partnerCompanies" | "serviceProviders" | "audit" | "settings" | "integrations" | "terms" | "contact" | "planUsage";

export type AdminPageState = {
  breadcrumb: string;
  title: string;
  subtitle?: string;
  titleVariant?: "default" | "order-number";
  onBack: () => void;
} | null;
