import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { Database, List, MapPinned, MessageSquare, Monitor, Phone, Store, ShieldCheck, Printer } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { AdminPageContext } from "@/features/admin-shell/application/AdminNavigationContext";
import type { AdminPageState, AdminTab } from "@/features/admin-shell/domain/admin.types";
import { AdminHeader } from "@/features/admin-shell/presentation/AdminHeader";
import { AdminLayout } from "@/features/admin-shell/presentation/AdminLayout";
import { AdminHubPage } from "@/features/admin-shell/presentation/AdminNavigation";
import { AdminSidebar } from "@/features/admin-shell/presentation/AdminSidebar";
import { PlatformCrmHub } from "@/features/admin-shell/presentation/PlatformCrmHub";
import { isAdminModuleEnabled, operationItems, permissionForTab, siteItems } from "@/features/admin-shell/navigation-config";
import { adminPath, parentAdminTab, resolveAdminRoute } from "@/features/admin-shell/admin-routes";
import { AdminModuleLoading, DelayedLoadingText, LoadingState, OperationPreparing } from "@/shared/ui/admin/AdminFeedback";
import { ADMIN_LOADING_DELAY_MS } from "@/shared/ui/admin/useDelayedLoading";
import { WhatsAppInboxLoading } from "@/features/whatsapp-channels/presentation/WhatsAppInboxLoading";

import { AdminDialog, AdminStickyToolbar, BtnSecondary, OperationPageHeader, PageHeader } from "@/shared/ui/admin/AdminLayout";
import type { UnionPbxSection } from "@/features/telephony/presentation/UnionPbxSectionTabs";
import { AdminDialogOwnerProvider, useAdminDialogManager } from "@/shared/ui/admin/AdminDialogManager";
import { UnionWhatsAppActivityProvider } from "@/features/whatsapp-channels/presentation/UnionWhatsAppActivityProvider";
import { WhatsAppConnectionNotice } from "@/features/whatsapp-channels/presentation/WhatsAppConnectionNotice";
import { TermsAcceptanceGate } from "@/features/terms/presentation/TermsAcceptanceGate";
import { CompanySegmentsOnboardingGate } from "@/features/segments/presentation/CompanySegments";
import type { PendingOrganizationTerm } from "@/features/terms/infrastructure/terms.repository";
import { useAiSections } from "@/features/union-ai/application/use-ai-sections";
import { useUniContextRelease } from "@/features/union-ai/application/use-uni-context-release";
import { UniMark } from "@/features/union-ai/presentation/UniBrand";

const ApplicationsPage = lazy(() => import("@/features/applications/presentation/ApplicationsPage").then(({ ApplicationsPage }) => ({ default: ApplicationsPage })));
const WorkstationsPage = lazy(() => import("@/features/workstations/presentation/WorkstationsPage").then(({ WorkstationsPage }) => ({ default: WorkstationsPage })));
const PrintCenterPage = lazy(() => import("@/features/print-center/presentation/PrintCenterPage").then(({ PrintCenterPage }) => ({ default: PrintCenterPage })));
const TabDocuments = lazy(() => import("@/features/documents/presentation/TabDocuments").then(({ TabDocuments }) => ({ default: TabDocuments })));
const TabOrders = lazy(() => import("@/features/orders/presentation/TabOrders").then(({ TabOrders }) => ({ default: TabOrders })));
const TechnicianPanel = lazy(() => import("@/features/technician-panel/presentation/TechnicianPanel").then(({ TechnicianPanel }) => ({ default: TechnicianPanel })));
const UnionOrderMonitor = lazy(() => import("@/features/orders/presentation/UnionOrderMonitor").then(({ UnionOrderMonitor }) => ({ default: UnionOrderMonitor })));
const OSSituationsView = lazy(() => import("@/features/order-situations/presentation/OSSituationsView").then(({ OSSituationsView }) => ({ default: OSSituationsView })));
const TabAgenda = lazy(() => import("@/features/appointments/presentation/TabAgenda").then(({ TabAgenda }) => ({ default: TabAgenda })));
const TabWorkItems = lazy(() => import("@/features/work-items/presentation/TabWorkItems").then(({ TabWorkItems }) => ({ default: TabWorkItems })));
const TabBrands = lazy(() => import("@/features/brands/presentation/TabBrands").then(({ TabBrands }) => ({ default: TabBrands })));
const TabCategories = lazy(() => import("@/features/categories/presentation/TabCategories").then(({ TabCategories }) => ({ default: TabCategories })));
const ChecklistAdminPanel = lazy(() => import("@/features/checklists/presentation/ChecklistAdminPanel").then(({ ChecklistAdminPanel }) => ({ default: ChecklistAdminPanel })));
const CommercialCrmWorkspace = lazy(() => import("@/features/customers/presentation/CommercialCrmWorkspace").then(({ CommercialCrmWorkspace }) => ({default: CommercialCrmWorkspace})));
const TabCustomers = lazy(() => import("@/features/customers/presentation/TabCustomers").then(({ TabCustomers }) => ({ default: TabCustomers })));
const TabCustomerRequests = lazy(() => import("@/features/customer-requests/presentation/TabCustomerRequests").then(({ TabCustomerRequests }) => ({ default: TabCustomerRequests })));
const AdminHomePage = lazy(() => import("@/features/admin-home/presentation/AdminHomePage").then(({ AdminHomePage }) => ({ default: AdminHomePage })));
const PlatformAnnouncementsPage = lazy(() => import("@/features/admin-home/presentation/PlatformAnnouncementsPage").then(({ PlatformAnnouncementsPage }) => ({ default: PlatformAnnouncementsPage })));
const ManagementPage = lazy(() => import("@/features/management/presentation/ManagementPage").then(({ ManagementPage }) => ({ default: ManagementPage })));
const TabDashboard = lazy(() => import("@/features/dashboard/presentation/TabDashboard").then(({ TabDashboard }) => ({ default: TabDashboard })));
const UnionPlatformDashboard = lazy(() => import("@/features/dashboard/presentation/UnionPlatformDashboard").then(({ UnionPlatformDashboard }) => ({ default: UnionPlatformDashboard })));
const EquipmentAdminPanel = lazy(() => import("@/features/equipment/presentation/EquipmentAdminPanel").then(({ EquipmentAdminPanel }) => ({ default: EquipmentAdminPanel })));
const TabPartnerCompanies = lazy(() => import("@/features/partner-companies/presentation/TabPartnerCompanies").then(({ TabPartnerCompanies }) => ({ default: TabPartnerCompanies })));
const PlatformProvidersPage = lazy(() => import("@/features/platform-providers/presentation/PlatformProvidersPage").then(({ PlatformProvidersPage }) => ({ default: PlatformProvidersPage })));
const TabAuditLog = lazy(() => import("@/features/audit/presentation/TabAuditLog").then(({ TabAuditLog }) => ({ default: TabAuditLog })));
const GeneralServicesPanel = lazy(() => import("@/features/general-services/presentation/GeneralServicesPanel").then(({ GeneralServicesPanel }) => ({ default: GeneralServicesPanel })));
const TabInventory = lazy(() => import("@/features/inventory/presentation/TabInventory").then(({ TabInventory }) => ({ default: TabInventory })));
const FiscalPage = lazy(() => import("@/features/fiscal/presentation/FiscalPage").then(({ FiscalPage }) => ({ default: FiscalPage })));
const TabFinance = lazy(() => import("@/features/finance/presentation/TabFinance").then(({ TabFinance }) => ({ default: TabFinance })));
const UnionPlatformFinance = lazy(() => import("@/features/platform-billing/presentation/UnionPlatformFinance").then(({ UnionPlatformFinance }) => ({ default: UnionPlatformFinance })));
const TabFieldTracking = lazy(() => import("@/features/field-tracking/presentation/TabFieldTracking").then(({ TabFieldTracking }) => ({ default: TabFieldTracking })));
const FieldTrackingReporter = lazy(() => import("@/features/field-tracking/presentation/FieldTrackingReporter").then(({ FieldTrackingReporter }) => ({ default: FieldTrackingReporter })));
const OrderStatusesAdminPanel = lazy(() => import("@/features/order-statuses/presentation/OrderStatusesAdminPanel").then(({ OrderStatusesAdminPanel }) => ({ default: OrderStatusesAdminPanel })));
const TabPdv = lazy(() => import("@/features/pdv/presentation/TabPdv").then(({ TabPdv }) => ({ default: TabPdv })));
const TabSales = lazy(() => import("@/features/sales/presentation/TabSales").then(({ TabSales }) => ({ default: TabSales })));
const TabRoles = lazy(() => import("@/features/roles/presentation/TabRoles").then(({ TabRoles }) => ({ default: TabRoles })));
const TabServices = lazy(() => import("@/features/services/presentation/TabServices").then(({ TabServices }) => ({ default: TabServices })));
const ServiceTypesAdminPanel = lazy(() => import("@/features/service-types/presentation/ServiceTypesAdminPanel").then(({ ServiceTypesAdminPanel }) => ({ default: ServiceTypesAdminPanel })));
const TabSettings = lazy(() => import("@/features/settings/presentation/TabSettings").then(({ TabSettings }) => ({ default: TabSettings })));
const TabSiteSettings = lazy(() => import("@/features/settings/presentation/TabSiteSettings").then(({ TabSiteSettings }) => ({ default: TabSiteSettings })));
const SiteDeliveryPage = lazy(() => import("@/features/settings/presentation/SiteDeliveryPage").then(({ SiteDeliveryPage }) => ({ default: SiteDeliveryPage })));
const SitePaymentsPage = lazy(() => import("@/features/settings/presentation/SitePaymentsPage").then(({ SitePaymentsPage }) => ({ default: SitePaymentsPage })));
const SiteRequestsPage = lazy(() => import("@/features/settings/presentation/SiteRequestsPage").then(({ SiteRequestsPage }) => ({ default: SiteRequestsPage })));
const TabTerms = lazy(() => import("@/features/terms/presentation/TabTerms").then(({ TabTerms }) => ({ default: TabTerms })));
const QueueIntegrationToolPage = lazy(() => import("@/features/queue-integration/presentation/QueueIntegrationToolPage").then(({ QueueIntegrationToolPage }) => ({ default: QueueIntegrationToolPage })));
const MarketplaceToolPage = lazy(() => import("@/features/marketplace/presentation/MarketplaceToolPage").then(({ MarketplaceToolPage }) => ({ default: MarketplaceToolPage })));
const UniDrawer = lazy(() => import("@/features/union-ai/presentation/UniDrawer").then(({ UniDrawer }) => ({ default: UniDrawer })));
const UniToolPage = lazy(() => import("@/features/union-ai/presentation/UniToolPage").then(({ UniToolPage }) => ({ default: UniToolPage })));
const UnionPbxToolPage = lazy(() => import("@/features/telephony/presentation/UnionPbxToolPage").then(({ UnionPbxToolPage }) => ({ default: UnionPbxToolPage })));
const loadPbxSettingsDialog = () => import("@/features/telephony/presentation/UnionPbxSettingsDialog").then(({ UnionPbxSettingsDialog }) => ({ default: UnionPbxSettingsDialog }));
const UnionPbxSettingsDialog = lazy(loadPbxSettingsDialog);
const PbxInitialSetupAssistant = lazy(() => import("@/features/telephony/presentation/PbxInitialSetupAssistant").then(({ PbxInitialSetupAssistant }) => ({ default: PbxInitialSetupAssistant })));
const UnionPbxExtensionsPage = lazy(() => import("@/features/telephony/presentation/UnionPbxExtensionsPage").then(({ UnionPbxExtensionsPage }) => ({ default: UnionPbxExtensionsPage })));
const UnionPbxQueuesPage = lazy(() => import("@/features/telephony/presentation/UnionPbxQueuesPage").then(({ UnionPbxQueuesPage }) => ({ default: UnionPbxQueuesPage })));
const UnionPbxInboundPage = lazy(() => import("@/features/telephony/presentation/UnionPbxInboundPage").then(({ UnionPbxInboundPage }) => ({ default: UnionPbxInboundPage })));
const UnionPbxHistoryPage = lazy(() => import("@/features/telephony/presentation/UnionPbxHistoryPage").then(({ UnionPbxHistoryPage }) => ({ default: UnionPbxHistoryPage })));
const UnionPbxTrunksPage = lazy(() => import("@/features/telephony/presentation/UnionPbxTrunksPage").then(({ UnionPbxTrunksPage }) => ({ default: UnionPbxTrunksPage })));
const UnionPbxRecordingsPage = lazy(() => import("@/features/telephony/presentation/UnionPbxRecordingsPage").then(({ UnionPbxRecordingsPage }) => ({ default: UnionPbxRecordingsPage })));
const UnionPbxFlowsPage = lazy(() => import("@/features/telephony/presentation/UnionPbxFlowsPage").then(({ UnionPbxFlowsPage }) => ({ default: UnionPbxFlowsPage })));
const UnionWhatsAppInboxPage = lazy(() => import("@/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage").then(({ UnionWhatsAppInboxPage }) => ({ default: UnionWhatsAppInboxPage })));
const WhatsAppAttendanceSettings = lazy(() => import("@/features/whatsapp-channels/presentation/WhatsAppAttendanceSettings").then(({ WhatsAppAttendanceSettings }) => ({ default: WhatsAppAttendanceSettings })));
const PlatformIntegrationsPage = lazy(() => import("@/features/integrations/presentation/PlatformIntegrationsPage").then(({ PlatformIntegrationsPage }) => ({ default: PlatformIntegrationsPage })));
const PlanUsagePage = lazy(() => import("@/features/subscriptions/presentation/PlanUsagePage").then(({ PlanUsagePage }) => ({ default: PlanUsagePage })));
const UnionCatalogAdminPage = lazy(() => import("@/features/segments/presentation/UnionCatalogAdminPage").then(({ UnionCatalogAdminPage }) => ({ default: UnionCatalogAdminPage })));

export { AdminLogin } from "@/features/auth/presentation/AdminLogin";

type AdminLocationState = {
  menuTab?: AdminTab;
  origin?: { tab: AdminTab; resourceId: string | null; subpage: string | null };
};

const ACCESS_FALLBACK_TABS: AdminTab[] = [
  "home", "dashboard", "management", "crm", "technicianPanel", "orders", "customers", "customerRequests", "agenda", "workItems", "fieldTracking", "inventory", "sales", "pdv", "finance", "printCenter", "applications", "siteRequests", "partnerCompanies", "serviceProviders", "audit", "site", "operation", "tools", "roles", "settings", "planUsage", "terms", "contact",
];

function RetainedAdminWorkspace({
  ownerKey,
  children,
}: {
  ownerKey: string;
  children: ReactNode;
}) {
  const { retainedOwnerKeys } = useAdminDialogManager();
  const cacheRef = useRef(new Map<string, ReactNode>());

  cacheRef.current.set(ownerKey, children);

  useEffect(() => {
    for (const key of cacheRef.current.keys()) {
      if (key !== ownerKey && !retainedOwnerKeys.has(key)) cacheRef.current.delete(key);
    }
  }, [ownerKey, retainedOwnerKeys]);

  const visibleKeys = Array.from(new Set([ownerKey, ...retainedOwnerKeys]))
    .filter(key => cacheRef.current.has(key));

  return <>
    {visibleKeys.map(key => <div
      key={key}
      className={key === ownerKey ? "contents" : "hidden"}
      aria-hidden={key === ownerKey ? undefined : true}
      data-retained-admin-workspace={key === ownerKey ? "active" : "background"}
    >
      <AdminDialogOwnerProvider ownerKey={key}>
        {cacheRef.current.get(key)}
      </AdminDialogOwnerProvider>
    </div>)}
  </>;
}

function NoEnabledModules() {
  return <div className="flex min-h-[55vh] items-center justify-center px-4"><div className="w-full max-w-lg rounded-2xl border border-[#d9e1ec] bg-white p-6 text-center shadow-sm sm:p-8"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#e8eef8] text-xl font-black text-[#0057e7]">!</div><h2 className="mt-4 text-xl font-black text-[#0d1b2e]">Nenhum módulo disponível</h2><p className="mt-2 text-sm leading-6 text-[#5a6a82]">Esta empresa não possui módulos liberados para o seu acesso. Troque a empresa ativa ou fale com o administrador.</p></div></div>;
}

export function AdminDashboard({
  onBackToSite,
  pendingTerms,
}: {
  onBackToSite: () => void;
  pendingTerms: PendingOrganizationTerm[];
}) {
  const { user, profile, role, loading, signOut, hasPermission, hasModule, organizations, activeOrganizationId, setActiveOrganization } = useAuth();
  useUniContextRelease();
  const location = useLocation();
  const navigate = useNavigate();
  const route = resolveAdminRoute(location.pathname);
  const activeTab = route.tab;
  const viewportWorkspace = activeTab === "fieldTracking" || (activeTab === "tools" && (route.resourceId === "union-whatsapp" || route.resourceId === "uni"));
  const locationState = (location.state as AdminLocationState | null) || null;
  const requestedCrmMode = activeTab === "crm" || new URLSearchParams(location.search).get("mode") === "crm";
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [page, setPage] = useState<AdminPageState>(null);
  const [pbxModalSection,setPbxModalSection] = useState<UnionPbxSection|null>(null);
  const [uniOpen,setUniOpen] = useState(false);
  useEffect(()=>setUniOpen(false),[activeOrganizationId,location.pathname]);
  const contentRef = useRef<HTMLDivElement>(null);
  // Guarda a posição da lista de OS enquanto uma OS ocupa a mesma rota.
  const ordersListScrollRef = useRef<number | null>(null);
  const customersListScrollRef = useRef<number | null>(null);
  const roleName = loading ? "CARREGANDO..." : ((role as any)?.name ? String((role as any).name).toUpperCase() : "SEM PERFIL");
  const activeOrganization = organizations.find(organization => organization.organization_id === activeOrganizationId) ?? null;
  useEffect(() => {setPbxModalSection(null);},[activeOrganizationId]);
  useEffect(()=>{if(activeTab==="tools"&&route.resourceId==="union-pbx"&&user?.id&&activeOrganizationId)void loadPbxSettingsDialog().catch(()=>{});},[activeTab,route.resourceId,user?.id,activeOrganizationId]);
  const activeOrganizationName = activeOrganization?.organization_name || null;
  const isPlatformOperatorOrganization = activeOrganization?.is_platform_operator === true;
  const aiAccess = useAiSections();
  const isArtVideoOrganization = activeOrganization?.is_artvideo_tenant === true;
  const crmMode = isPlatformOperatorOrganization && requestedCrmMode;

  // Legacy bookmarks must open the appropriate settings directly, even when the
  // user has no permission for the old Operation hub.
  useEffect(() => {
    const legacy = "/admin/operation/integrations";
    if (loading || !activeOrganizationId || (location.pathname !== legacy && !location.pathname.startsWith(legacy + "/"))) return;
    const params = new URLSearchParams(location.search);
    const section = params.get("section");
    const sectionSuffix = section ? `?section=${encodeURIComponent(section)}` : "";
    const target = params.get("channels") === "1"
      ? `${adminPath("tools", "union-whatsapp", "configuracoes")}${sectionSuffix}`
      : isPlatformOperatorOrganization && !crmMode ? adminPath("integrations") : adminPath("tools");
    navigate(target, { replace: true });
  }, [loading, activeOrganizationId, location.pathname, location.search, isPlatformOperatorOrganization, crmMode, navigate]);
  const activeMenuTab: AdminTab = crmMode ? "crm" : (locationState?.menuTab || activeTab);
  const activeWorkspaceKey = `${activeOrganizationId || "none"}:${crmMode ? "crm" : "tenant"}:${activeTab}`;
  const routeLocationSnapshot = {
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    state: location.state,
    key: location.key,
  };

  const canAccessTab = (tab: AdminTab) => {
    // O site público, pedidos e orçamentos recebidos pela web pertencem só à Artvideo.
    // Nunca conceder acesso a partir de quotes.view ou de módulos ativados noutra empresa.
    if (tab === "site" || tab === "quotes" || parentAdminTab(tab) === "site") {
      if (!isArtVideoOrganization) return false;
    }
    if (tab === "nfse") return false;
    if (tab === "fiscal") return !isPlatformOperatorOrganization && hasModule("fiscal") && hasPermission("fiscal.documents.view");
    if ((tab === "siteDelivery" || tab === "sitePayments" || tab === "siteStoreOrders") && !isArtVideoOrganization) return false;
    if (tab === "home") return true;
    // A visualização no modal permanece independente da navegação direta.
    if (tab === "customers") return hasPermission("customers.view") && hasPermission("customers.menu.view") && isAdminModuleEnabled(tab, hasModule);
    if (tab === "agenda") return hasPermission("agenda.view") && hasPermission("agenda.menu.view")
      && isAdminModuleEnabled(tab, hasModule);
    if (tab === "siteRequests") return isArtVideoOrganization && hasPermission("site.view") && (
      (hasPermission("quotes.view") && isAdminModuleEnabled("quotes", hasModule)) ||
      (hasPermission("site_settings.view") && isAdminModuleEnabled("siteStoreOrders", hasModule))
    );
    if (tab === "crm") return isPlatformOperatorOrganization || (hasModule("customers") && hasPermission("customers.view") && hasPermission("customers.menu.view"));
    if (tab === "serviceProviders") return isPlatformOperatorOrganization && !crmMode && hasPermission("platform.providers.view");
    if (tab === "announcements") return isPlatformOperatorOrganization && !crmMode && hasPermission("platform.announcements.view");
    if (tab === "management") return isPlatformOperatorOrganization && !crmMode && (hasPermission("platform.management.view") || hasPermission("platform.management.manage"));
    if (tab === "settings" && isPlatformOperatorOrganization && !crmMode) return hasPermission("settings.view") || hasPermission("settings.details.view") || hasPermission("settings.update");
    if (tab === "planUsage") return !isPlatformOperatorOrganization && hasPermission("settings.details.view");
    if (tab === "sales" && isPlatformOperatorOrganization && !crmMode) return false;
    if (tab === "finance" && isPlatformOperatorOrganization && !crmMode) return hasPermission("platform.billing.view");
    if (tab === "orders" && isPlatformOperatorOrganization && !crmMode) return hasPermission("orders.monitor.view");
    if (tab === "integrations" && isPlatformOperatorOrganization && !crmMode) return hasPermission("organizations.view") || hasPermission("organizations.modules.manage");
    if (tab === "fieldTracking") return hasPermission("field_tracking.view")
      && (isPlatformOperatorOrganization || isAdminModuleEnabled(tab, hasModule));
    if (tab === "siteSettings") return hasPermission("site.view")
      && (hasPermission("site_settings.view") || (hasPermission("contact.view") && hasPermission("contact.details.view")))
      && isAdminModuleEnabled(tab, hasModule);
    if (tab === "inventory") return (hasPermission("inventory.view") || hasPermission("products.view")) && isAdminModuleEnabled(tab, hasModule);
    if (tab === "products") return (hasPermission("inventory.view") || hasPermission("products.view")) && isAdminModuleEnabled("inventory", hasModule);
    if (parentAdminTab(tab) === "site" && !hasPermission("site.view")) return false;
    if (!isPlatformOperatorOrganization && parentAdminTab(tab) === "operation" && !hasPermission("operation.view")) return false;
    if (tab === "site") return siteItems.some(item => canAccessTab(item.id as AdminTab));
    if (tab === "operation") return !isPlatformOperatorOrganization && hasPermission("operation.view") && operationItems.some(item => hasPermission(item.permissionKey) && isAdminModuleEnabled(item.id as AdminTab, hasModule));
    if (tab === "tools") return (
      canAccessTab("printCenter")
      || hasPermission("workstations.view")
      || hasPermission("tools.view")
      || aiAccess.length > 0
      || (hasPermission("whatsapp.inbox.view") && hasPermission("whatsapp.inbox.menu.view"))
      || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && (hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete")))
    ) && (
      canAccessTab("printCenter")
      || hasPermission("workstations.view")
      || (hasPermission("tools.view") && hasPermission("tools.anatel.view"))
      ||       (isPlatformOperatorOrganization && hasPermission("platform.catalog.view"))
      ||       (hasPermission("field_tracking.view")
        && (isPlatformOperatorOrganization || isAdminModuleEnabled("fieldTracking", hasModule)))
      || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && hasPermission("whatsapp.inbox.view") && hasPermission("whatsapp.inbox.menu.view"))
      || ((isPlatformOperatorOrganization || hasModule("whatsapp")) && (hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete")))
      || ((isArtVideoOrganization || isPlatformOperatorOrganization || hasModule("queue")) && hasPermission("queue.view"))
      || ((isPlatformOperatorOrganization || hasModule("pbx")) && (hasPermission("pbx.view") || hasPermission("pbx.recordings.view") || hasPermission("pbx.recordings.manage")))
      || ((isPlatformOperatorOrganization || hasModule("marketplace")) && hasPermission("marketplace.view"))
      || aiAccess.length > 0
    );
    return hasPermission(permissionForTab[tab]) && isAdminModuleEnabled(tab, hasModule);
  };

  const fallbackTab = ACCESS_FALLBACK_TABS.find(canAccessTab) ?? null;
  // A ficha individual continua disponível sem o menu, mas a lista e /new não.
  const canAccessCurrentRoute = activeTab === "customers"
    ? hasPermission("customers.view") && isAdminModuleEnabled("customers", hasModule) && (
        route.resourceId === "new"
          ? canAccessTab("customers") && hasPermission("customers.create") && hasPermission("customers.module.create")
          : route.resourceId
            ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(route.resourceId)
            : canAccessTab("customers")
      )
    : canAccessTab(activeTab);
  const operationModule = activeTab === "operation" || parentAdminTab(activeTab) === "operation";
  const operationTitle = ({operation:"Operação",roles:"Funções e Permissões",equipment:"Equipamentos Técnicos",checklists:"Checklists",generalServices:"Serviços Gerais",serviceTypes:"Tipos de Atendimento",situations:"Situações da OS",orderStatuses:"Status da OS",documents:"Documentos",settings:"Dados da empresa",terms:"Termos/Garantia",audit:"Auditoria",integrations:"Integrações"} as Partial<Record<AdminTab,string>>)[activeTab] ?? "Operação";
  const workspaceFallbackTitle = ({
    customerRequests: "Pedidos Avulsos", customers: "Cadastros", inventory: "Estoque",
    sales: "Vendas", pdv: "PDV", finance: "Financeiro", agenda: "Agenda",
    workItems: "Compromissos e Tarefas", management: "Central de Gestão",
    partnerCompanies: "Empresas parceiras", orders: "Ordens de Serviço",
    technicianPanel: "Painel do Técnico", applications: "Aplicativos",
  } as Partial<Record<AdminTab,string>>)[activeTab];
  const siteModule = activeTab === "site" || parentAdminTab(activeTab) === "site";
  const mobileLabelModule = operationModule || siteModule || activeTab === "inventory" || activeTab === "sales" || activeTab === "pdv" || activeTab === "partnerCompanies" || activeTab === "serviceProviders" || activeTab === "finance" || activeTab === "audit" || (isPlatformOperatorOrganization && activeTab === "orders");
  const showCrmBackToolbar = crmMode
    && !operationModule
    && activeTab !== "crm"
    && !route.resourceId
    && !route.subpage
    && parentAdminTab(activeTab) === null;

  const navigateAdmin = (
    tab: AdminTab,
    resourceId?: string | null,
    subpage?: string | null,
    options?: { replace?: boolean; menuTab?: AdminTab; origin?: AdminLocationState["origin"]; crmMode?: boolean },
  ) => {
    // Captura antes de desmontar a listagem; o detalhe usa a mesma área de scroll.
    if (activeTab === "orders" && tab === "orders" && !route.resourceId && resourceId) {
      ordersListScrollRef.current = contentRef.current?.scrollTop ?? 0;
    }
    if (activeTab === "customers" && tab === "customers" && !route.resourceId && resourceId) {
      customersListScrollRef.current = contentRef.current?.scrollTop ?? 0;
    }
    const nextCrmMode = options?.crmMode ?? crmMode;
    const basePath = adminPath(tab, resourceId, subpage);
    const targetPath = nextCrmMode && tab !== "crm" ? `${basePath}?mode=crm` : basePath;
    navigate(targetPath, {
      replace: options?.replace,
      state: options?.menuTab || options?.origin
        ? { menuTab: options?.menuTab, origin: options?.origin }
        : undefined,
    });
    // O cabeçalho só é limpo no commit da nova rota, junto com a página.
    // Limpar aqui produzia um frame com a OS ainda visível e o layout deslocado.
    setSidebarOpen(false);
  };
  const routeChange = (tab: AdminTab) => (resourceId: string | null, subpage?: string | null) => navigateAdmin(tab, resourceId, subpage);
  const navigateOrderRoute = (orderId?: string | null, subpage?: string | null) => navigateAdmin("orders", orderId, subpage, { menuTab: locationState?.menuTab, origin: locationState?.origin });
  const closeOrderRoute = () => locationState?.origin ? navigateAdmin(locationState.origin.tab, locationState.origin.resourceId, locationState.origin.subpage) : navigateAdmin("orders");

  // Pedidos Avulsos e Painel do Técnico pertencem ao CRM operacional da Union.
  // URLs antigas continuam válidas, mas são direcionadas ao modo CRM.
  useEffect(() => {
    if (!isPlatformOperatorOrganization || crmMode) return;
    if (activeTab === "customerRequests" || activeTab === "technicianPanel") {
      navigateAdmin(activeTab, route.resourceId, route.subpage, { replace: true, crmMode: true });
    }
  }, [isPlatformOperatorOrganization, crmMode, activeTab, route.resourceId, route.subpage]);

  useLayoutEffect(() => { if (!route.resourceId) setPage(null); setSidebarOpen(false); }, [location.pathname, route.resourceId]);

  // Nenhuma rota do CRM força o scroll para o topo. Ao voltar dos detalhes de
  // uma OS, apenas restaura a posição da lista de onde ela foi aberta.
  useLayoutEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    if (activeTab === "orders" && !route.resourceId && ordersListScrollRef.current !== null) {
      root.scrollTop = ordersListScrollRef.current;
      ordersListScrollRef.current = null;
    } else if (activeTab === "customers" && !route.resourceId && customersListScrollRef.current !== null) {
      // O fechamento do cadastro não deve reposicionar a lista no topo.
      root.scrollTop = customersListScrollRef.current;
      customersListScrollRef.current = null;
    }
    if (activeTab !== "orders") ordersListScrollRef.current = null;
    if (activeTab !== "customers") customersListScrollRef.current = null;
  }, [activeOrganizationId, activeTab, route.resourceId]);

  useEffect(() => { if (canAccessCurrentRoute || !fallbackTab) return; navigateAdmin(fallbackTab, null, null, { replace: true }); }, [activeTab, route.resourceId, route.subpage, fallbackTab, canAccessCurrentRoute]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root || !mobileLabelModule) return;
    // Os rótulos só são usados no layout mobile: observar todas as mudanças
    // de tabelas no desktop consumia CPU em cada página/listagem.
    const mobile = window.matchMedia("(max-width: 767px)");
    let observer: MutationObserver | null = null;
    let animationFrame = 0;

    const applyMobileLabels = () => {
      animationFrame = 0;
      if (!mobile.matches) return;
      root.querySelectorAll("table:not(.mobile-table-preserve)").forEach(table => {
        const labels = Array.from(table.querySelectorAll("thead th")).map(header => header.textContent?.trim() || "");
        table.querySelectorAll("tbody tr").forEach(row => Array.from(row.children).forEach((cell, index) => {
          if (!(cell instanceof HTMLTableCellElement)) return;
          const label = labels[index] || "";
          const normalizedLabel = label.toLocaleLowerCase("pt-BR");
          if (!label || normalizedLabel === "ações" || normalizedLabel === "ação") cell.removeAttribute("data-mobile-label");
          else cell.dataset.mobileLabel = label;
        }));
      });
    };
    const schedule = () => {
      if (!animationFrame) animationFrame = window.requestAnimationFrame(applyMobileLabels);
    };
    const synchronize = () => {
      observer?.disconnect();
      observer = null;
      if (!mobile.matches) {
        if (animationFrame) window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        return;
      }
      schedule();
      observer = new MutationObserver(schedule);
      observer.observe(root, { childList: true, subtree: true });
    };
    synchronize();
    mobile.addEventListener("change", synchronize);
    return () => {
      mobile.removeEventListener("change", synchronize);
      observer?.disconnect();
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
    };
  }, [mobileLabelModule, activeTab, route.resourceId, route.subpage]);

  const backToParent = (tab: AdminTab) => crmMode
    ? navigateAdmin("crm", null, null, { crmMode: true })
    : navigateAdmin(parentAdminTab(tab) || "dashboard");
  const crmHub = <PlatformCrmHub showCustomers={canAccessTab("customers")} onSelect={tab => navigateAdmin(tab, null, null, { crmMode: true })} />;
  const siteHub = <AdminHubPage title="Site" description="Conteúdo e cadastros exibidos no site público." items={siteItems.filter(item => canAccessTab(item.id as AdminTab))} onSelect={id => navigateAdmin(id as AdminTab)} />;
  const operationHub = <AdminHubPage title="Operação" description="Cadastros e configurações internas da assistência técnica." items={operationItems.filter(item => hasPermission(item.permissionKey) && isAdminModuleEnabled(item.id as AdminTab, hasModule))} onSelect={id => navigateAdmin(id as AdminTab)} />;
  const canAccessQueueTool = (isArtVideoOrganization || isPlatformOperatorOrganization || hasModule("queue"))
    && hasPermission("queue.view");
  const canManageQueueTool = canAccessQueueTool && hasPermission("queue.manage");
  const canAccessWhatsAppTool = (isPlatformOperatorOrganization || hasModule("whatsapp"))
    && hasPermission("whatsapp.inbox.view") && hasPermission("whatsapp.inbox.menu.view");
  const canViewWhatsAppChannels = (isPlatformOperatorOrganization || hasModule("whatsapp"))
    && (hasPermission("settings.channels.view") || hasPermission("settings.channels.manage") || hasPermission("settings.channels.delete"));
  const canAccessUnionCatalogTool = isPlatformOperatorOrganization && hasPermission("platform.catalog.view");
  const canAccessMarketplaceTool = (isPlatformOperatorOrganization || hasModule("marketplace")) && hasPermission("marketplace.view");
  const canAccessUniTool = hasModule("uni") && hasPermission("uni.use");
  const canAccessAiAdmin = aiAccess.length > 0;
  const canAccessPbxTool = (isPlatformOperatorOrganization || hasModule("pbx")) && hasPermission("pbx.view");
  const canAccessPbxRecordings = hasPermission("pbx.recordings.view") || hasPermission("pbx.recordings.manage");
  const canAccessPbxModule = canAccessPbxTool || ((isPlatformOperatorOrganization || hasModule("pbx")) && canAccessPbxRecordings);
  const canManagePbxTool = canAccessPbxTool && hasPermission("pbx.manage");
  const unionQueueUrl = "https://fila.unionworld.com.br";
  const canAccessWorkstationsTool = hasPermission("workstations.view");
  const toolItems = [
    ...(canAccessWorkstationsTool ? [{ id: "workstations", label: "Estações de trabalho", icon: Monitor, description: "Computadores com o Union World Windows: vínculo, agentes, versões e atividade.", href: null }] : []),
    ...(canAccessTab("printCenter") ? [{ id: "printCenter", label: "Central de impressão", icon: Printer, description: "Crie etiquetas, modelos e gerencie os servidores e impressoras da empresa.", href: null }] : []),
    ...(hasPermission("tools.view") && hasPermission("tools.anatel.view") ? [{ id: "anatel", label: "Anatel", icon: ShieldCheck, description: "Consulte restrições de IMEI por roubo, furto ou extravio.", href: "https://www.gov.br/anatel/pt-br/assuntos/celular-legal/consulte-sua-situacao" }] : []),
    ...(canAccessUnionCatalogTool ? [{ id: "catalogo-inteligente", label: "Catálogo Inteligente", icon: Database, description: "Gerencie segmentos, equipamentos e marcas do catálogo oficial da Union.", href: null }] : []),
    ...(hasPermission("field_tracking.view")
      && (isPlatformOperatorOrganization || isAdminModuleEnabled("fieldTracking", hasModule)) ? [
      { id: "fieldTracking", label: "Mapa de Campo", icon: MapPinned, description: "Acompanhe em tempo real técnicos, veículos e dispositivos em campo.", href: null },
    ] : []),
    ...((canAccessWhatsAppTool || canViewWhatsAppChannels) ? [
      { id: "union-whatsapp", label: "Atendimentos", icon: MessageSquare, description: "Central de atendimento por canais, começando pelo WhatsApp.", href: null },
    ] : []),
    ...(canAccessMarketplaceTool ? [
      { id: "marketplace", label: "Marketplace Union", icon: Store, description: isPlatformOperatorOrganization ? "Modere lojas, anúncios e categorias do marketplace." : "Configure sua loja e gerencie serviços e produtos publicados.", href: null },
    ] : []),
    ...(canAccessAiAdmin ? [{ id: "uni", label: canAccessUniTool ? "Uni" : "Uni — Inteligência artificial", icon: UniMark, description: canAccessUniTool ? "Converse com o agente e acompanhe o consumo de IA." : "Consumo, histórico e limites de inteligência artificial.", href: null }] : []),
    ...(canAccessPbxModule ? [{ id: "union-pbx", label: "PABX Union", icon: Phone, description: canAccessPbxTool ? "Conecte o ramal WebRTC e teste o audio sem sair do CRM." : "Consulte as gravações autorizadas da empresa.", href: null }] : []),
    ...(canAccessQueueTool ? [
      {
        id: "union-senhas",
        label: "Union Senhas",
        icon: List,
        description: canManageQueueTool
          ? "Configure e acesse o sistema Union de fila e senhas."
          : "Acesse o sistema Union de fila e senhas.",
        href: canManageQueueTool ? null : unionQueueUrl,
      },
    ] : []),
  ];
  const toolsHub = <AdminHubPage
    title="Ferramentas"
    description="Ferramentas e recursos de apoio à operação."
    items={toolItems}
    centeredIcons
    actionLabel="Abrir"
    onSelect={id => {
      if (id === "printCenter" && canAccessTab("printCenter")) {
        navigateAdmin("printCenter", null, null, { menuTab: "tools" });
        return;
      }
      if (id === "catalogo-inteligente" && canAccessUnionCatalogTool) {
        navigateAdmin("tools", "catalogo-inteligente");
        return;
      }
      if (id === "fieldTracking" && canAccessTab("fieldTracking")) {
        navigateAdmin("fieldTracking", null, null, { menuTab: "tools" });
        return;
      }
      if (id === "union-senhas" && canManageQueueTool) {
        navigateAdmin("tools", "union-senhas");
        return;
      }
      if (id === "union-whatsapp" && (canAccessWhatsAppTool || canViewWhatsAppChannels)) {
        navigateAdmin("tools", "union-whatsapp", canAccessWhatsAppTool ? null : "configuracoes");
        return;
      }
      if (id === "workstations" && canAccessWorkstationsTool) {
        navigateAdmin("tools", "workstations");
        return;
      }
      if (id === "marketplace" && canAccessMarketplaceTool) {
        navigateAdmin("tools", "marketplace");
        return;
      }
      if (id === "uni" && canAccessAiAdmin) { navigateAdmin("tools", "uni"); return; }
      if (id === "union-pbx" && canAccessPbxModule) {
        navigateAdmin("tools", "union-pbx", canAccessPbxTool ? null : "gravacoes");
        return;
      }
      const tool = toolItems.find(item => item.id === id);
      if (tool?.href) window.open(tool.href, "_blank", "noopener,noreferrer");
    }}
  />;
  const toolsContent = route.resourceId === "union-pbx"
    ? !canAccessPbxModule ? <Navigate to={adminPath("tools")} replace />
      : !canAccessPbxTool && route.subpage !== "gravacoes" ? <Navigate to={adminPath("tools", "union-pbx", "gravacoes")} replace />
      : route.subpage === "ramais"
        ? canManagePbxTool ? <UnionPbxExtensionsPage onBack={() => navigateAdmin("tools", "union-pbx")} key={activeOrganizationId || 'no-organization'} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
        : route.subpage === "filas"
          ? canManagePbxTool ? <UnionPbxQueuesPage onBack={() => navigateAdmin("tools", "union-pbx")} key={activeOrganizationId || 'no-organization'} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
          : route.subpage === "entrada"
            ? canManagePbxTool && isPlatformOperatorOrganization ? <UnionPbxInboundPage onBack={() => navigateAdmin("tools", "union-pbx")} key={activeOrganizationId || 'no-organization'} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
            : route.subpage === "fluxos"
              ? canManagePbxTool ? <UnionPbxFlowsPage onBack={() => navigateAdmin("tools", "union-pbx")} key={activeOrganizationId || 'no-organization'} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
            : route.subpage === "troncos"
              ? canManagePbxTool ? <UnionPbxTrunksPage key={activeOrganizationId || 'no-organization'} onBack={() => navigateAdmin("tools", "union-pbx")} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
            : route.subpage === "gravacoes"
              ? canAccessPbxRecordings ? <UnionPbxRecordingsPage key={activeOrganizationId || 'no-organization'} onBack={() => canAccessPbxTool ? navigateAdmin("tools", "union-pbx") : navigateAdmin("tools")} /> : <Navigate to={adminPath("tools", "union-pbx")} replace />
            : route.subpage === "historico"
              ? <UnionPbxHistoryPage key={activeOrganizationId || 'no-organization'} onBack={() => navigateAdmin("tools", "union-pbx")} />
              : null /* Telefone persistente montado fora das rotas; o assistente abre por cima dele. */
    : route.resourceId === "uni"
    ? canAccessAiAdmin ? <UniToolPage key={activeOrganizationId || "no-organization"} onBack={() => navigateAdmin("tools")} /> : <Navigate to={adminPath("tools")} replace />
    : route.resourceId === "union-ia"
    ? <Navigate to={adminPath("tools", "uni")} replace />
    : route.resourceId === "workstations"
    ? canAccessWorkstationsTool
      ? <WorkstationsPage key={activeOrganizationId || "no-organization"} onBack={() => navigateAdmin("tools")} />
      : <Navigate to={adminPath("tools")} replace />
    : route.resourceId === "marketplace"
    ? canAccessMarketplaceTool
      ? <MarketplaceToolPage onBack={() => navigateAdmin("tools")} />
      : <Navigate to={adminPath("tools")} replace />
    : route.resourceId === "catalogo-inteligente"
    ? canAccessUnionCatalogTool
      ? <UnionCatalogAdminPage onBack={() => navigateAdmin("tools")} />
      : <Navigate to={adminPath("tools")} replace />
    : route.resourceId === "union-senhas"
    ? canManageQueueTool
      ? <QueueIntegrationToolPage onBack={() => navigateAdmin("tools")} />
      : <Navigate to={adminPath("tools")} replace />
    : route.resourceId === "union-whatsapp"
      ? route.subpage === "canais"
        ? <Navigate to={adminPath("tools","union-whatsapp","configuracoes")+location.search} replace/>
        : route.subpage && route.subpage!=="configuracoes"
          ? <Navigate to={adminPath("tools","union-whatsapp")} replace/>
          : canAccessWhatsAppTool
            ? <>
              <UnionWhatsAppInboxPage
                onBack={() => navigateAdmin("tools")}
                onConfigure={() => navigateAdmin("tools","union-whatsapp",route.subpage==="configuracoes" ? null : "configuracoes")}
                onOpenSection={section => navigate(adminPath("tools","union-whatsapp","configuracoes") + "?section=" + section)}
                settingsOpen={route.subpage==="configuracoes"}
                onOpenCustomer={hasPermission("customers.view")
                  ? customerId => openAuthenticatedAdminTab(adminPath("customers",customerId,"customer"))
                  : undefined}
                onOpenOrder={hasPermission("orders.details.view")
                  ? orderId => openAuthenticatedAdminTab(adminPath("orders",orderId))
                  : undefined}
              />
              {route.subpage==="configuracoes" && canViewWhatsAppChannels &&
                <Suspense fallback={null}>
                  <WhatsAppAttendanceSettings open
                    onClose={()=>navigateAdmin("tools","union-whatsapp")}
                    initialSection={new URLSearchParams(location.search).get("section")}/>
                </Suspense>}
            </>
            : route.subpage==="configuracoes" && canViewWhatsAppChannels
              ? <Suspense fallback={null}>
                  <WhatsAppAttendanceSettings open
                    onClose={()=>navigateAdmin("tools")}
                    initialSection={new URLSearchParams(location.search).get("section")}/>
                </Suspense>
              : canViewWhatsAppChannels
                ? <Navigate to={adminPath("tools","union-whatsapp","configuracoes")} replace/>
                : <Navigate to={adminPath("tools")} replace/>
    : route.resourceId === "sac-digital"
      ? <Navigate to={adminPath("tools")} replace />
      : toolsHub;
  const handleOrganizationChange = async (organizationId: string) => { if (!organizationId || organizationId === activeOrganizationId) return; await setActiveOrganization(organizationId); navigateAdmin("home", null, null, { replace: true, crmMode: false }); };

  const openAuthenticatedAdminTab = (targetPath: string) => {
    const newTab = window.open(targetPath, "_blank");
    if (newTab) newTab.opener = null;
  };

  const sidebar = <AdminSidebar
    activeTab={activeMenuTab}
    crmSection={activeTab==="crm"?route.resourceId||"overview":undefined}
    onNavigateCrm={section=>navigateAdmin("crm",section==="overview"?null:section,null,{crmMode:false})}
    organizations={organizations}
    activeOrganizationId={activeOrganizationId}
    hasPermission={hasPermission}
    hasModule={hasModule}
    onNavigate={tab => navigateAdmin(tab, null, null, { crmMode: tab === "crm" })}
    onBackToSite={onBackToSite}
  />;

  return <AdminPageContext.Provider value={{ page, setPage }}>
    <AdminLayout sidebar={sidebar} mobileSidebarOpen={sidebarOpen} onCloseMobileSidebar={() => setSidebarOpen(false)} header={<AdminHeader
      page={page}
      sidebarOpen={sidebarOpen}
      activeOrganizationId={activeOrganizationId}
      activeOrganizationName={activeOrganizationName}
      organizations={organizations}
      userId={user?.id || null}
      userName={profile?.full_name || user?.email?.split("@")[0] || "Admin"}
      username={(profile as any)?.username || user?.email?.split("@")[0] || ""}
      roleName={roleName}
      canViewPlanUsage={!isPlatformOperatorOrganization && hasPermission("settings.details.view")}
      canQuickPrint={Boolean(activeOrganizationId && hasModule("documents") && hasPermission("documents.quick_print.use"))}
      onOpenUni={canAccessUniTool && !(activeTab === "tools" && route.resourceId === "uni") ? () => setUniOpen(true) : undefined}
      onOrganizationChange={handleOrganizationChange}
      onSignOut={() => signOut()}
      onToggleSidebar={() => setSidebarOpen(current => !current)}
    />}>
      {/* Fora das rotas, mas dentro do tema e da interface administrativa. */}
      <UnionWhatsAppActivityProvider
        key={(user?.id || "anon")+":"+(activeOrganizationId || "none")}
        enabled={canAccessWhatsAppTool}
        isPageOpen={activeTab === "tools" && route.resourceId === "union-whatsapp"}
        onOpenFull={() => navigateAdmin("tools", "union-whatsapp")}
      >
      {canViewWhatsAppChannels && user?.id && activeOrganizationId && (
        <WhatsAppConnectionNotice
          key={`${user.id}:${activeOrganizationId}`}
          organizationId={activeOrganizationId}
          onOpenConnections={() => navigate(adminPath("tools","union-whatsapp","configuracoes")+"?section=connections")}
        />
      )}
      <div ref={contentRef} data-admin-content="true" className={`relative flex-1 min-h-0 overflow-x-hidden p-4 sm:p-6 ${viewportWorkspace ? "flex flex-col overflow-hidden" : "overflow-y-auto [scrollbar-gutter:stable]"}${mobileLabelModule ? " admin-operation-mobile-labels" : ""}`}>
        <Suspense fallback={
          activeTab === "tools" && route.resourceId === "union-whatsapp" ? <WhatsAppInboxLoading/> :
            operationModule ? <div className="flex h-full min-h-0 min-w-0 flex-col gap-4"><OperationPageHeader title={operationTitle} onBack={activeTab==="operation"?undefined:()=>navigateAdmin("operation")}/><div className="flex flex-1 items-center justify-center"><OperationPreparing text={`Preparando ${operationTitle.toLocaleLowerCase("pt-BR")}...`} /></div></div> :
            <div className="flex h-full min-h-0 min-w-0 flex-col gap-4">
              {activeTab === "tools" && route.resourceId === "workstations" ? <OperationPageHeader title="Estações de trabalho" onBack={()=>navigateAdmin("tools")} /> :
                activeTab === "technicianPanel" ? <PageHeader title="Painel do Técnico" subtitle="Ordens de serviço e atividades atribuídas a você." /> :
                activeTab === "dashboard" ? <PageHeader title="Dashboard" subtitle="Indicadores objetivos por área." /> :
                activeTab === "orders" && !route.resourceId && !(isPlatformOperatorOrganization && !crmMode) ? <PageHeader title="Ordens de Serviço" subtitle={<span className="block min-h-[1.625em] tabular-nums" aria-live="polite"><DelayedLoadingText text="Consultando quantidade de OS..." /></span>} /> :
                workspaceFallbackTitle && !route.resourceId ? <PageHeader title={workspaceFallbackTitle} /> : null}
              {activeTab === "home" ? null : <div className="flex flex-1 items-center justify-center">
                {route.resourceId && route.resourceId !== "workstations" ? <LoadingState text="Preparando cadastro..." delayMs={0} /> : <LoadingState text="Preparando módulo..." delayMs={ADMIN_LOADING_DELAY_MS} />}
              </div>}
            </div>
        }>
        <RetainedAdminWorkspace ownerKey={activeWorkspaceKey}>
        {!canAccessCurrentRoute ? (fallbackTab ? <AdminModuleLoading className="h-full" label="Abrindo módulo permitido" /> : <NoEnabledModules />) : <Routes location={routeLocationSnapshot}>
            <Route index element={<AdminHomePage
              onNavigate={tab => navigateAdmin(tab, null, null, { crmMode: false })}
              canAccessTab={canAccessTab}
              isPlatformOperatorOrganization={isPlatformOperatorOrganization}
            />} />
            <Route path="dashboard" element={isPlatformOperatorOrganization && !crmMode ? <UnionPlatformDashboard onNavigate={tab => navigateAdmin(tab)} /> : <TabDashboard onNavigate={tab => navigateAdmin(tab)} onOpenOrder={orderId => openAuthenticatedAdminTab(adminPath("orders", orderId))}
              onOpenAttendanceSettings={()=>navigate(adminPath("tools","union-whatsapp","configuracoes")+"?section=hours")}
              onOpenWhatsApp={(filter,conversationId,operatorId)=>{
                const params=new URLSearchParams();
                params.set("dashboardFilter",filter);
                if(conversationId)params.set("conversation",conversationId);
                if(operatorId)params.set("dashboardOperator",operatorId);
                navigate(adminPath("tools","union-whatsapp")+"?"+params.toString());
              }} />} />
            <Route path="announcements" element={<PlatformAnnouncementsPage />} />
            <Route path="management/*" element={<ManagementPage spaceId={route.resourceId} folderId={route.subpage} onRouteChange={routeChange("management")} />} />
            <Route path="crm/*" element={isPlatformOperatorOrganization?crmHub:<CommercialCrmWorkspace key={activeOrganizationId+":"+user?.id+":"+(route.resourceId||"overview")} section={route.resourceId} onSection={section=>navigateAdmin("crm",section==="overview"?null:section,null,{crmMode:false})} onOpenCustomer={id=>navigateAdmin("customers",id,null)} onOpenOrder={id=>navigateAdmin("orders",id,null)}/>} />
            <Route path="partner-companies/*" element={<TabPartnerCompanies onBack={() => navigateAdmin("home")} routeResourceId={route.resourceId} onRouteChange={routeChange("partnerCompanies")} />} />
            <Route path="service-providers/*" element={<PlatformProvidersPage />} />
            <Route path="audit/*" element={<Navigate to={adminPath("audit", route.resourceId, route.subpage)} replace />} />
            <Route path="site" element={siteHub} />
            <Route path="site/services/*" element={<TabServices onBack={() => backToParent("services")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("services")} />} />
            <Route path="site/categories/*" element={<TabCategories onBack={() => backToParent("categories")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("categories")} />} />
            <Route path="site/products/*" element={<Navigate to={adminPath("inventory", route.resourceId, route.subpage)} replace />} />
            <Route path="site/brands/*" element={<TabBrands onBack={() => backToParent("brands")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("brands")} />} />
            <Route path="site/settings/*" element={<TabSiteSettings onBack={() => backToParent("siteSettings")} initialSection={route.resourceId === "contato" ? "contact" : undefined} />} />
            <Route path="site/entrega/*" element={<SiteDeliveryPage onBack={() => backToParent("siteDelivery")} />} />
            <Route path="site/pagamentos/*" element={<SitePaymentsPage onBack={() => backToParent("sitePayments")} />} />
            <Route path="site/solicitacoes/*" element={<SiteRequestsPage section={route.resourceId} quoteId={route.subpage}
               onSelectSection={section => navigateAdmin("siteRequests", section)}
               onQuoteRouteChange={id => navigateAdmin("siteRequests", "orcamentos", id)}
               onNavigate={tab => navigateAdmin(tab)} />} />
             <Route path="site/pedidos-da-loja/*" element={<Navigate to={adminPath("siteRequests", "pedidos")} replace />} />
            <Route path="operation" element={operationHub} />
            <Route path="operation/audit/*" element={<TabAuditLog onBack={() => backToParent("audit")} />} />
            <Route path="tools/*" element={
              route.resourceId === "union-pbx" && route.subpage && canAccessPbxModule && canAccessPbxTool
                ? <AdminDialog
                    open={true}
                    onClose={() => navigateAdmin("tools", "union-pbx")}
                    title={({
                      ramais: "Gerenciar ramais", filas: "Configurar filas", fluxos: "URA e horários",
                      entrada: "Entrada de chamadas", troncos: "Troncos SIP",
                      historico: "Histórico de chamadas", gravacoes: "Gravações",
                    } as Record<string, string>)[route.subpage] || "PABX Union"}
                    className="!w-[calc(100vw-1.5rem)] !max-w-[1100px]"
                    bodyClassName="!p-4 sm:!p-5"
                    minimizable={false}
                  >
                    {toolsContent}
                  </AdminDialog>
                : toolsContent
            } />
            <Route path="operation/equipment/*" element={<EquipmentAdminPanel onBack={() => backToParent("equipment")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("equipment")} />} />
            <Route path="operation/checklists/*" element={<ChecklistAdminPanel onBack={() => backToParent("checklists")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("checklists")} />} />
            <Route path="operation/general-services/*" element={<GeneralServicesPanel onBack={() => backToParent("generalServices")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("generalServices")} />} />
            <Route path="operation/service-types/*" element={<ServiceTypesAdminPanel onBack={() => backToParent("serviceTypes")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("serviceTypes")} />} />
            <Route path="operation/order-situations/*" element={<OSSituationsView onBack={() => backToParent("situations")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("situations")} />} />
            <Route path="operation/order-statuses/*" element={<OrderStatusesAdminPanel onBack={() => backToParent("orderStatuses")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("orderStatuses")} />} />
            <Route path="operation/roles/*" element={<TabRoles onBack={() => backToParent("roles")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("roles")} />} />
            <Route path="operation/employees/*" element={<Navigate to="/admin/operation/roles" replace />} />
            <Route path="aplicativos/*" element={<ApplicationsPage key={activeWorkspaceKey} />} />
            <Route path="print-center/*" element={<Navigate to={adminPath("printCenter") + location.search} replace />} />
            <Route path="tools/print-center/*" element={<PrintCenterPage key={activeWorkspaceKey} onBack={() => navigateAdmin("tools")} />} />
            <Route path="operation/documents/*" element={<TabDocuments onBack={() => backToParent("documents")} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("documents")} />} />
            <Route path="operation/company/*" element={<TabSettings identityOnly={isPlatformOperatorOrganization && !crmMode} onBack={() => crmMode ? navigateAdmin("crm", null, null, { crmMode: true }) : isPlatformOperatorOrganization ? navigateAdmin("dashboard") : backToParent("settings")} />} />
            <Route path="integrations/*" element={isPlatformOperatorOrganization && !crmMode
              ? <PlatformIntegrationsPage onBack={() => navigateAdmin("dashboard")} onOpenTool={tool => navigateAdmin("tools", tool)} />
              : <Navigate to={adminPath("tools")} replace />} />
            <Route path="operation/integrations/*" element={
              new URLSearchParams(location.search).get("channels") === "1"
                ? <Navigate to={`${adminPath("tools", "union-whatsapp", "canais")}${new URLSearchParams(location.search).get("section") ? `?section=${encodeURIComponent(new URLSearchParams(location.search).get("section") || "")}` : ""}`} replace />
                : isPlatformOperatorOrganization && !crmMode
                  ? <Navigate to={adminPath("integrations")} replace />
                  : <Navigate to={adminPath("tools")} replace />
            } />
            <Route path="operation/terms/*" element={<TabTerms onBack={() => backToParent("terms")} />} />
            <Route path="quotes/*" element={<Navigate to={adminPath("siteRequests", "orcamentos", route.resourceId)} replace />} />
            <Route path="orders/*" element={isPlatformOperatorOrganization && !crmMode
              ? <UnionOrderMonitor initialOrderId={route.resourceId} routeSubpage={route.subpage} onOrderRouteChange={(orderId, subpage) => orderId ? navigateOrderRoute(orderId, subpage) : closeOrderRoute()} />
              : <TabOrders
                onNavigate={tab => navigateAdmin(tab)}
                initialOrderId={route.resourceId}
                initialCustomerId={route.resourceId === "new" && (!new URLSearchParams(location.search).has("organization") || new URLSearchParams(location.search).get("organization") === activeOrganizationId)
                  ? new URLSearchParams(location.search).get("customer")
                  : null}
                routeSubpage={route.subpage}
                onOrderRouteChange={navigateOrderRoute}
                onOrderRouteClose={closeOrderRoute}
              />} />
            <Route path="technician-panel/*" element={<TechnicianPanel />} />
            <Route path="agenda/*" element={<TabAgenda key={activeOrganizationId || "none"} onOpenOrder={id => navigateAdmin("orders", id)} />} />
            <Route path="work-items/*" element={<TabWorkItems />} />
            <Route path="field-map/*" element={<TabFieldTracking onBack={() => navigateAdmin("tools")} />} />
            <Route path="customer-requests/*" element={<TabCustomerRequests />} />
            <Route path="customers/*" element={<TabCustomers onOpenOrder={(id, customerId) => navigateAdmin("orders", id, null, { menuTab: "customers", origin: { tab: "customers", resourceId: customerId || route.resourceId || null, subpage: route.subpage === "customer" ? "customer" : null } })} routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={(id, subpage) => id || canAccessTab("customers") ? navigateAdmin("customers", id, subpage) : navigateAdmin(fallbackTab || "home", null, null, { replace: true })} />} />
            <Route path="inventory/*" element={<TabInventory routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("inventory")} />} />
            <Route path="products/*" element={<Navigate to={adminPath("inventory", route.resourceId, route.subpage)} replace />} />
            <Route path="sales/*" element={<TabSales key={(activeOrganizationId || "none") + ":" + (user?.id || "none")} />} />
            <Route path="pdv/*" element={<TabPdv routeResourceId={route.resourceId} onRouteChange={routeChange("pdv")} />} />
            <Route path="finance/*" element={isPlatformOperatorOrganization && !crmMode ? <UnionPlatformFinance /> : <TabFinance routeResourceId={route.resourceId} routeSubpage={route.subpage} onRouteChange={routeChange("finance")} />} />
            <Route path="fiscal/*" element={canAccessTab("fiscal") ? <FiscalPage key={activeOrganizationId || "none"} /> : <Navigate to="/admin" replace />} />
            <Route path="nfse/*" element={<Navigate to="/admin" replace />} />
            <Route path="settings/*" element={<Navigate to={adminPath("settings", route.resourceId, route.subpage)} replace />} />
            <Route path="plan-usage" element={<PlanUsagePage />} />
            <Route path="contact/*" element={<Navigate to="/admin/site/settings/contato" replace />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>}
        </RetainedAdminWorkspace>
        </Suspense>
        {/* Uma unica instancia do telefone para todas as rotas: navegação não derruba o WebSocket nem o audio. */}
        {canAccessPbxTool && user?.id && activeOrganizationId && (
          <Suspense fallback={null}>
            <UnionPbxToolPage
              allowExternalCalls={isPlatformOperatorOrganization}
              key={`${user.id}:${activeOrganizationId}`}
              isPageOpen={activeTab === "tools" && route.resourceId === "union-pbx"}
              onOpen={() => navigateAdmin("tools", "union-pbx")}
              onManage={canManagePbxTool ? () => setPbxModalSection("ramais") : undefined}
              onManageQueues={canManagePbxTool ? () => setPbxModalSection("filas") : undefined}
              onManageTrunks={canManagePbxTool ? () => setPbxModalSection("troncos") : undefined}
              onManageFlows={canManagePbxTool ? () => setPbxModalSection("fluxos") : undefined}
              onManageAudios={canManagePbxTool ? () => setPbxModalSection("audios") : undefined}
              onManageInbound={canManagePbxTool && isPlatformOperatorOrganization ? () => setPbxModalSection("entrada") : undefined}
              onRecordings={canAccessPbxRecordings ? () => setPbxModalSection("gravacoes") : undefined}
              onHistory={() => setPbxModalSection("historico")}
              onBack={() => navigateAdmin("tools")}
            />
            <Suspense fallback={null}><PbxInitialSetupAssistant key={activeOrganizationId} organizationId={activeOrganizationId} canManage={canManagePbxTool} autoOpen={activeTab === "tools" && route.resourceId === "union-pbx"} settingsOpen={pbxModalSection !== null} onDismiss={() => navigateAdmin("tools")}/></Suspense>
            {pbxModalSection&&<Suspense fallback={<AdminDialog open onClose={()=>setPbxModalSection(null)} title="Configurações do PABX"
              minimizable={false}
              preparing preparingText="Preparando configurações..." preparingKey={pbxModalSection}><div/></AdminDialog>}>
              <UnionPbxSettingsDialog key={`${activeOrganizationId}:${pbxModalSection}`} section={pbxModalSection} onClose={()=>setPbxModalSection(null)}
                canManage={canManagePbxTool} canManageInbound={canManagePbxTool && isPlatformOperatorOrganization}
                canRecordings={canAccessPbxRecordings} organizationKey={activeOrganizationId}/>
            </Suspense>}
          </Suspense>
        )}
        {showCrmBackToolbar && <AdminStickyToolbar className="mt-5">
          <BtnSecondary onClick={() => navigateAdmin("crm", null, null, { crmMode: true })}>Voltar para CRM</BtnSecondary>
        </AdminStickyToolbar>}
      </div>
      <FieldTrackingReporter />
      <TermsAcceptanceGate initialPending={pendingTerms} />
      <CompanySegmentsOnboardingGate hasPendingTerms={pendingTerms.length > 0} />
      </UnionWhatsAppActivityProvider>
      {uniOpen && canAccessUniTool && activeOrganizationId && <Suspense fallback={null}><UniDrawer organizationId={activeOrganizationId} onClose={() => setUniOpen(false)} onReopen={() => setUniOpen(true)}
        screen={{ tab: activeTab === "tools" && route.resourceId ? route.resourceId : activeTab, resource_id: route.resourceId }}
        orderId={activeTab === "orders" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(route.resourceId || "") && hasPermission("orders.view") && hasPermission("orders.details.view") ? route.resourceId || undefined : undefined} /></Suspense>}
    </AdminLayout>
    </AdminPageContext.Provider>;
}
