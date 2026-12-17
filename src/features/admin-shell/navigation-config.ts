import {
  Activity,
  History,
  Folders,
  Building2,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  FileText,
  FolderTree,
  House,
  Landmark,
  LayoutDashboard,
  MapPinned,
  Megaphone,
  List,
  Package,
  Settings,
  Truck,
  CreditCard,
  ShieldCheck,
  ScrollText,
  ShoppingCart,
  ShoppingBag,
  Tag,
  Users,
  Wrench,
  HardHat,
  ListTodo,
} from "lucide-react";
import type { AdminTab } from "./domain/admin.types";
import type { AdminHubItem, AdminNavigationItem } from "./presentation/AdminNavigation";

type PermissionAwareHubItem = AdminHubItem & { permissionKey: string };

export const mainItems: AdminNavigationItem[] = [
  { id: "home", label: "Home", icon: House },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "orders", label: "Ordens de Serviço", icon: ClipboardList },
  { id: "customerRequests", label: "Pedidos Avulsos", icon: ClipboardCheck },
  { id: "technicianPanel", label: "Painel do Técnico", icon: HardHat },
  { id: "customers", label: "Cadastros", icon: Users },
  { id: "agenda", label: "Agenda", icon: CalendarDays },
  { id: "workItems", label: "Compromissos e Tarefas", icon: ListTodo },
  { id: "fieldTracking", label: "Mapa de Campo", icon: MapPinned },
  { id: "inventory", label: "Estoque", icon: Package },
  { id: "sales", label: "Vendas", icon: ShoppingBag },
  { id: "pdv", label: "PDV", icon: ShoppingCart },
  { id: "finance", label: "Financeiro", icon: Landmark },
  { id: "fiscal", label: "Fiscal", icon: FileText },
  { id: "partnerCompanies", label: "Empresas Parceiras", icon: Building2 },
  { id: "serviceProviders", label: "Prestadores de Serviços", icon: HardHat },

  { id: "management", label: "Central de Gestão", icon: Folders },
  { id: "announcements", label: "Avisos", icon: Megaphone },
];

export const siteItems: PermissionAwareHubItem[] = [
  { id: "categories", label: "Categorias", icon: FolderTree, description: "Personalize as categorias de produtos e serviços exibidas no site.", permissionKey: "categories.view" },
  { id: "brands", label: "Marcas", icon: Tag, description: "Gerencie as marcas utilizadas no catálogo da loja.", permissionKey: "brands.view" },
  { id: "services", label: "Serviços do Site", icon: Wrench, description: "Cadastre e gerencie os serviços apresentados no site público.", permissionKey: "services.view" },
  { id: "siteSettings", label: "Configurações do Site", icon: Settings, description: "Gerencie identidade visual e conteúdo do site público.", permissionKey: "site_settings.view" },
  { id: "siteDelivery", label: "Entrega", icon: Truck, description: "Gerencie as áreas de entrega, os CEPs atendidos e os valores do frete.", permissionKey: "site_settings.view" },
  { id: "sitePayments", label: "Pagamentos", icon: CreditCard, description: "Escolha o provedor de pagamento da loja e gerencie sua disponibilidade.", permissionKey: "site_settings.view" },
  { id: "siteRequests", label: "Solicitações", icon: ClipboardCheck, description: "Consulte orçamentos solicitados e pedidos realizados pelo site.", permissionKey: "quotes.view" },
].sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" }));

export const operationItems: PermissionAwareHubItem[] = [
  { id: "audit", label: "Auditoria", icon: History, description: "Consulte alterações e ações registradas no CRM.", permissionKey: "organizations.audit.view" },
  { id: "equipment", label: "Equipamentos", icon: Wrench, description: "Cadastre equipamentos, marcas e modelos técnicos.", permissionKey: "equipment.view" },
  { id: "checklists", label: "Checklists", icon: ClipboardCheck, description: "Crie perfis de Entrada, Diagnóstico e Saída/QC por equipamento.", permissionKey: "checklists.view" },
  { id: "generalServices", label: "Serviços Gerais", icon: ClipboardList, description: "Cadastre os serviços internos da assistência técnica.", permissionKey: "general_services.view" },
  { id: "serviceTypes", label: "Tipos de Atendimento", icon: List, description: "Configure tipos e previsão de atendimento das OS.", permissionKey: "service_types.view" },
  { id: "situations", label: "Situações da OS", icon: Activity, description: "Gerencie as situações disponíveis para as OS.", permissionKey: "situations.view" },
  { id: "roles", label: "Funções e Permissões", icon: ShieldCheck, description: "Configure funções e os acessos herdados pelos usuários da empresa.", permissionKey: "roles.view" },
  { id: "documents", label: "Documentos", icon: FileText, description: "Configure modelos de impressão e tipos de anexos das ordens de serviço.", permissionKey: "documents.view" },
  { id: "settings", label: "Dados da empresa", icon: Building2, description: "Gerencie os dados institucionais, endereço e identidade visual da empresa.", permissionKey: "settings.details.view" },
  { id: "terms", label: "Termos/Garantia", icon: ScrollText, description: "Gerencie termos obrigatórios e personalize o certificado de garantia por equipamento.", permissionKey: "terms.view" },
].sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" }));

export const utilityItems: AdminNavigationItem[] = [];

export const permissionForTab: Record<AdminTab, string> = {
  home: "dashboard.view",
  dashboard: "dashboard.view",
  crm: "dashboard.view",
  announcements: "platform.announcements.view",
  management: "platform.management.view",
  quotes: "quotes.view",
  orders: "orders.view",
  customerRequests: "customer_requests.view",
  technicianPanel: "technician_panel.view",
  customers: "customers.view",
  agenda: "agenda.view",
  workItems: "work_items.view",
  fieldTracking: "field_tracking.view",
  products: "products.view",
  sales: "sales.view",
  pdv: "pdv.view",
  categories: "categories.view",
  brands: "brands.view",
  services: "services.view",
  equipment: "equipment.view",
  checklists: "checklists.view",
  generalServices: "general_services.view",
  serviceTypes: "service_types.view",
  inventory: "inventory.view",
  finance: "finance.view",
  fiscal: "fiscal.documents.view",
  nfse: "nfse.view",
  documents: "documents.view",
  printCenter: "documents.print_center.manage",
  situations: "situations.view",
  orderStatuses: "order_statuses.view",
  roles: "roles.view",
  partnerCompanies: "organizations.view",
  serviceProviders: "platform.providers.view",
  audit: "organizations.audit.view",
  settings: "settings.details.view",
  integrations: "organizations.view",
  planUsage: "settings.details.view",
  terms: "terms.view",
  siteSettings: "site_settings.view",
  siteDelivery: "site_settings.view",
  sitePayments: "site_settings.view",
  siteStoreOrders: "site_settings.view",
  siteRequests: "site.view",
  contact: "contact.view",
  site: "site.view",
  operation: "operation.view",
  tools: "tools.view",
};

export const moduleForTab: Record<AdminTab, string | null> = {
  home: null,
  dashboard: "dashboard",
  crm: null,
  announcements: null,
  management: null,
  quotes: "quotes",
  orders: "orders",
  customerRequests: "customer_requests",
  technicianPanel: "orders",
  customers: "customers",
  agenda: "agenda",
  workItems: "work_items",
  fieldTracking: "field_tracking",
  inventory: "inventory",
  finance: "finance",
  fiscal: "fiscal",
  nfse: "nfse",
  equipment: "equipment",
  checklists: "checklists",
  generalServices: "services",
  serviceTypes: "service_types",
  situations: "order_situations",
  orderStatuses: "order_statuses",
  roles: "employees",
  documents: "documents",
  printCenter: "documents",
  partnerCompanies: null,
  serviceProviders: null,
  audit: null,
  settings: "company_settings",
  integrations: null,
  planUsage: null,
  terms: "company_settings",
  contact: "site_settings",
  products: "products",
  sales: "sales",
  pdv: "pdv",
  categories: "site_categories",
  brands: "site_brands",
  services: "site_services",
  siteSettings: "site_settings",
  siteDelivery: "site_settings",
  sitePayments: "site_settings",
  siteStoreOrders: "site_settings",
  siteRequests: null,
  site: null,
  operation: null,
  tools: null,
};

export const siteModuleKeys = [
  "site_categories",
  "site_brands",
  "site_services",
  "site_settings",
] as const;

export const operationModuleKeys = [
  "customers",
  "orders",
  "agenda",
  "work_items",
  "inventory",
  "equipment",
  "checklists",
  "services",
  "service_types",
  "order_situations",
  "documents",
  "employees",
  "company_settings",
  "sac_digital",
] as const;

export function isAdminModuleEnabled(
  tab: AdminTab,
  hasModule: (moduleKey: string) => boolean,
) {
  if (tab === "nfse") return false;
  if (tab === "integrations") return true;
  if (tab === "home" || tab === "crm" || tab === "announcements" || tab === "management") return true;
  if (tab === "site") return siteModuleKeys.some(hasModule);
  if (tab === "operation") return operationModuleKeys.some(hasModule);
  if (tab === "tools") return true;
  if (tab === "customers") return hasModule("customers") || hasModule("employees");
  if (tab === "inventory" || tab === "products") return hasModule("inventory") || hasModule("products");
  const moduleKey = moduleForTab[tab];
  return moduleKey ? hasModule(moduleKey) : true;
}
