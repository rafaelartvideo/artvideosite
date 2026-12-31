import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");
const migratedFiles = ["src/features/customer-requests/presentation/TabCustomerRequests.tsx","src/features/customers/presentation/CustomersList.tsx","src/features/customers/presentation/PartnerCustomersList.tsx","src/features/registrations/presentation/TabRegistrations.tsx","src/features/inventory/presentation/TabInventoryV2.tsx","src/features/products/presentation/TabProducts.tsx","src/features/quotes/presentation/TabQuotes.tsx","src/features/sales/presentation/TabSales.tsx","src/features/sales/presentation/SalesOrdersPage.tsx","src/features/sales/presentation/SalesProposalsPage.tsx","src/features/sales/presentation/SalesManagementPage.tsx","src/features/sales/presentation/SalesCommissionsSection.tsx","src/features/pdv/presentation/TabPdv.tsx","src/features/pdv/presentation/PdvSalesHistory.tsx","src/features/finance/presentation/FinanceMovementsSection.tsx","src/features/finance/presentation/FinanceEntriesSection.tsx","src/features/finance/presentation/FinanceOverviewFoundation.tsx","src/features/finance/presentation/FinanceAccountsSection.tsx","src/features/finance/presentation/FinanceReportsSection.tsx","src/features/work-items/presentation/TabWorkItems.tsx","src/features/dashboard/presentation/TabDashboard.tsx","src/features/appointments/presentation/AgendaCalendarView.tsx","src/features/partner-companies/presentation/PartnerInventoryData.tsx","src/features/settings/presentation/TabSiteSettings.tsx","src/features/settings/presentation/SiteShippingZones.tsx","src/features/settings/presentation/SiteStoreOrdersPage.tsx","src/features/finance/presentation/FinanceCollectionsPanel.tsx","src/features/finance/presentation/FinanceDocumentsPanel.tsx","src/features/finance/presentation/FinanceSettingsSection.tsx"];

test("listagem inicial não cria linhas falsas, cartão vazio ou cabeçalho de tabela", async () => {
 const source=read("src/shared/ui/admin/AdminWorkspaceSkeleton.tsx");
 assert.match(source,/if \(!visible\) return null/);
 assert.match(source,/if \(variant === "table"\) return/);
 assert.match(source,/data-admin-passive-table-loading/);
 assert.doesNotMatch(source,/<table|<tbody|<thead|<th\b/);
 assert.ok((await transformWithEsbuild(source,"AdminWorkspaceSkeleton.tsx",{loader:"tsx"})).code);
});

test("telas migradas compilam e importam o skeleton compartilhado", async () => {
  for (const file of migratedFiles) {
    const source=read(file);
    assert.match(source,/import \{ AdminWorkspaceSkeleton \} from "@\/shared\/ui\/admin\/AdminWorkspaceSkeleton";/);
    assert.match(source,/<AdminWorkspaceSkeleton/);
    assert.ok((await transformWithEsbuild(source,file,{loader:"tsx"})).code.length>0,file);
  }
});

test("busca e resultados principais usam apenas um estado inicial de carregamento", () => {
 const list=[
   "src/features/customers/presentation/CustomersList.tsx",
   "src/features/customers/presentation/PartnerCustomersList.tsx",
   "src/features/inventory/presentation/TabInventoryV2.tsx",
   "src/features/products/presentation/TabProducts.tsx",
   "src/features/quotes/presentation/TabQuotes.tsx",
   "src/features/sales/presentation/SalesOrdersPage.tsx",
   "src/features/sales/presentation/SalesProposalsPage.tsx",
   "src/features/pdv/presentation/PdvSalesHistory.tsx",
   "src/features/finance/presentation/FinanceEntriesSection.tsx",
   "src/features/registrations/presentation/TabRegistrations.tsx",
 ];
 for (const file of list) {
   const source=read(file);
   const at=source.indexOf("<AdminWorkspaceSkeleton");
   const search=source.indexOf("<AdminSearchPanel");
   assert.ok(search>=0&&at>search,file);
   assert.doesNotMatch(source, /<AdminWorkspaceSkeleton[^>]*(?:pageHeader|searchFields=\{[1-9])/);
   assert.match(source.slice(Math.max(at-120,0),at),/\?\s*$/);
 }
});

test("refetch de clientes não reinicia skeleton nem reaproveita outra empresa", () => {
  const source = read("src/features/customers/application/useCustomersList.ts");
  assert.match(source, /loading: Boolean\(organizationId\) && query\.isPending && !query\.data/);
  assert.match(source, /previousQuery\?\.queryKey\[2\] === organizationId/);
  assert.match(source, /initialPageSize\(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, 5\)/);
  assert.doesNotMatch(source, /loading: Boolean\(organizationId\) && query\.isFetching/);
});

test("consultas paginadas não desmontam resultados durante filtro ou atualização", () => {
  for (const file of [
    "src/features/sales/presentation/SalesOrdersPage.tsx",
    "src/features/sales/presentation/SalesProposalsPage.tsx",
    "src/features/pdv/presentation/PdvSalesHistory.tsx",
    "src/features/quotes/presentation/TabQuotes.tsx",
    "src/features/inventory/presentation/TabInventoryV2.tsx",
  ]) {
    const source=read(file);
    assert.match(source, /placeholderData: \(previous, previousQuery\) =>/, file);
    assert.match(source, /previousQuery\?\.queryKey\[/, file);
  }
});

test("Home apresenta estrutura sem skeleton integral e consulta cada bloco isoladamente", async () => {
  const home = read("src/features/admin-home/presentation/AdminHomePage.tsx");
  assert.doesNotMatch(home, /AdminOverviewPageSkeleton|if \(initialLoading\) return/);
  assert.match(home, /announcementsQuery\.isPending && !announcementsQuery\.data/);
  assert.match(home, /activityQuery\.isPending && !activityQuery\.data/);
  assert.match(home, /!announcementsPending && !activityPending/);
  assert.match(home, /Ações rápidas/);
  assert.ok((await transformWithEsbuild(home, "AdminHomePage.tsx", { loader: "tsx" })).code.length>0);
});

test("Dashboard preserva título e subseções desde a primeira visita", async () => {
  const page = read("src/features/dashboard/presentation/TabDashboard.tsx");
  const platform = read("src/features/dashboard/presentation/UnionPlatformDashboard.tsx");
  assert.doesNotMatch(page, /useWorkspaceFirstVisit|firstPageLoading/);
  assert.ok(page.indexOf("<PageHeader") < page.indexOf("<DashboardModuleNav"));
  assert.ok(page.indexOf("<DashboardModuleNav") < page.indexOf('{dashboardInitialLoading ? <AdminOverviewPageSkeleton'));
  assert.match(page, /dashboardInitialLoading \? <AdminOverviewPageSkeleton variant="dashboard" contentOnly/);
  assert.match(page, /loading=\{orderChartsQuery\.isPending\}/);
  assert.match(platform, /variant="dashboard" contentOnly/);
  assert.ok(platform.indexOf("<PageHeader") < platform.indexOf("query.isPending && !query.data ?"));
  for(const [name,source] of [["TabDashboard",page],["UnionPlatformDashboard",platform]]) {
    assert.ok((await transformWithEsbuild(source, name+".tsx", { loader: "tsx" })).code.length>0);
  }
});

test("Financeiro mantém subseções e filtros durante consultas", async () => {
  const finance = read("src/features/finance/presentation/TabFinance.tsx");
  assert.doesNotMatch(finance, /useWorkspaceFirstVisit|firstPageLoading|initialLoading|<AdminOverviewPageSkeleton/);
  assert.ok(finance.indexOf("<PageHeader") < finance.indexOf("<FinanceSectionTabs section={section}"));
  assert.ok(finance.indexOf("<FinanceSectionTabs section={section}") < finance.indexOf("<FinanceEntriesSection"));
  assert.ok((await transformWithEsbuild(finance,"TabFinance.tsx",{loader:"tsx"})).code);
});

test("Vendas mantém cabeçalho, subseções e filtros, carregando somente produtos", () => {
  const sales = read("src/features/sales/presentation/TabSales.tsx");
  const shell = read("src/shared/ui/admin/AdminOverviewPageSkeleton.tsx");
  assert.doesNotMatch(sales, /useWorkspaceFirstVisit|firstPageLoading|<AdminOverviewPageSkeleton/);
  assert.match(sales, /<SalesOrdersPage/);
  assert.match(sales, /<SalesProposalsPage/);
  assert.match(sales, /<SalesManagementPage/);
  assert.match(shell, /variant === "sales"/);
  const querySkeleton = sales.indexOf("          : catalogResultsLoading");
  assert.ok(sales.indexOf('<AdminSearchPanel title="Buscar produtos"') < querySkeleton);
  assert.ok(querySkeleton < sales.indexOf("<aside ref={cartRef}"));
  assert.match(sales, /catalogProductIds\.length > 0 && deviceModelsQuery\.isPending/);
  assert.match(sales, /rows=\{40\} variant=\{display===/);
  assert.doesNotMatch(sales, /productsQuery\.isPending \? <AdminWorkspaceSkeleton searchFields=\{4\}/);
  for (const file of ["SalesOrdersPage.tsx","SalesProposalsPage.tsx","SalesManagementPage.tsx"]) {
    assert.match(read("src/features/sales/presentation/"+file), /onInitialReady\?\.\(/,file);
  }
});

test("tabelas restauram a seleção de linhas antes da primeira consulta sem salto visual", () => {
  const files=[
    "src/features/customer-requests/presentation/TabCustomerRequests.tsx",
    "src/features/customers/application/useCustomersList.ts",
    "src/features/documents/presentation/TabDocuments.tsx",
    "src/features/roles/presentation/TabRoles.tsx",
    "src/features/finance/presentation/FinancePendingApprovals.tsx",
    "src/features/finance/presentation/FinanceReceiptHistoryDialog.tsx",
    "src/features/finance/presentation/FinanceEntriesSection.tsx",
    "src/features/finance/presentation/FinanceMovementsSection.tsx",
    "src/features/pdv/presentation/PdvCashReports.tsx",
    "src/features/pdv/presentation/PdvSalesHistory.tsx",
    "src/features/equipment/presentation/EquipmentBrands.tsx",
    "src/features/services/presentation/TabServices.tsx",
    "src/features/orders/presentation/UnionOrderMonitor.tsx",
    "src/features/categories/presentation/TabCategories.tsx",
    "src/features/registrations/presentation/SupplierItemsTable.tsx",
    "src/features/registrations/presentation/SupplierItemsEditor.tsx",
    "src/features/inventory/presentation/InventorySuppliersEditor.tsx",
    "src/features/segments/presentation/UnionCatalogAdminPage.tsx",
    "src/features/checklists/presentation/ChecklistAdminPanel.tsx",
    "src/features/partner-companies/presentation/TabPartnerCompanies.tsx",
    "src/features/partner-companies/presentation/PartnerInventoryData.tsx",
    "src/features/technician-panel/presentation/TechnicianOrdersTable.tsx",
    "src/features/brands/presentation/TabBrands.tsx",
    "src/features/order-situations/presentation/OSSituationsView.tsx",
    "src/features/order-statuses/presentation/OrderStatusesAdminPanel.tsx",
    "src/features/service-types/presentation/ServiceTypesAdminPanel.tsx",
    "src/features/general-services/presentation/GeneralServicesPanel.tsx",
    "src/features/settings/presentation/SiteStoreOrdersPage.tsx",
    "src/features/settings/presentation/SiteShippingZones.tsx",
    "src/features/registrations/presentation/TabRegistrations.tsx",
    "src/features/inventory/presentation/TabInventoryV2.tsx",
    "src/features/products/presentation/TabProducts.tsx",
    "src/features/sales/presentation/SalesOrdersPage.tsx",
    "src/features/sales/presentation/SalesProposalsPage.tsx",
    "src/features/quotes/presentation/TabQuotes.tsx",
    "src/features/work-items/presentation/TabWorkItems.tsx",
    "src/features/audit/presentation/TabAuditLog.tsx",

  ];
  for (const file of files) {
    const source=read(file);
    assert.match(source,/initialPageSize\(/,file);
    assert.match(source,/ADMIN_PAGE_SIZE_STORAGE_KEY|union-sales-order-page-size|union-sales-proposals-page-size/,file);
    assert.doesNotMatch(source,/(?:templatePageSize|attachmentPageSize|pageSize)\s*,\s*set(?:Template|Attachment)?PageSize\]\s*=\s*useState\((?:5|10|20)\)/,file);
  }
});

test("Operação usa preparação centralizada e cabeçalhos sem barra fixa", async () => {
 const paths=[
  "equipment/presentation/EquipmentAdminPanel",
  "checklists/presentation/ChecklistAdminPanel",
  "general-services/presentation/GeneralServicesPanel",
  "service-types/presentation/ServiceTypesAdminPanel",
  "order-situations/presentation/OSSituationsView",
  "order-statuses/presentation/OrderStatusesAdminPanel",
  "roles/presentation/TabRoles",
  "documents/presentation/TabDocuments",
  "settings/presentation/TabSettings",
  "terms/presentation/TabTerms",
  "audit/presentation/TabAuditLog",
 ];
 for(const path of paths){
  const file="src/features/"+path+".tsx";
  const source=read(file);
  assert.match(source, /<OperationPreparing text="Preparando [^"]+\.\.\."\s*\/>/,file);
  assert.match(source, /<OperationPageHeader[\s\S]*?onBack=\{onBack\}/,file);
  assert.doesNotMatch(source, /<AdminWorkspaceSkeleton|<AdminStickyToolbar/,file);
  assert.ok((await transformWithEsbuild(source,file,{loader:"tsx"})).code.length>0,file);
 }
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const header=layout.slice(layout.indexOf("export function OperationPageHeader"),layout.indexOf("export function BtnPrimary"));
 assert.match(header,/aria-label="Voltar"/);
 assert.match(header,/<ChevronLeft/);
 assert.ok(header.indexOf("<ChevronLeft")<header.indexOf("<h1"));
 assert.ok(header.indexOf("<h1")<header.indexOf("ml-auto"));
 assert.doesNotMatch(header,/sticky bottom-0|data-admin-sticky-toolbar/);
 const feedback=read("src/shared/ui/admin/AdminFeedback.tsx");
 assert.match(feedback,/OPERATION_LOADING_DELAY_MS = ADMIN_LOADING_DELAY_MS/);
 assert.match(feedback,/window\.clearTimeout\(timer\)/);
 assert.match(feedback,/return visible \? <LoadingState text=\{text\} delayMs=\{0\}/);
 for(const file of paths){const source=read("src/features/"+file+".tsx");assert.doesNotMatch(source,/if \((?:loading|query\.isPending)\) return <OperationPreparing/);}
 const audit=read("src/features/audit/presentation/TabAuditLog.tsx");
 assert.ok(audit.indexOf("<AdminSearchPanel")<audit.indexOf("logsQuery.isPending ? <OperationPreparing"));
 for(const file of ["general-services/presentation/GeneralServicesPanel","service-types/presentation/ServiceTypesAdminPanel"]){const source=read("src/features/"+file+".tsx");assert.ok(source.indexOf("<OperationPageHeader")<source.indexOf("loading ? <OperationPreparing"));}
 assert.match(read("src/app/Admin.tsx"),/operationModule \? <div[^>]*><OperationPageHeader title=\{operationTitle\}/);
});

test("Painel do Técnico exibe estrutura e filtros sem skeleton", async () => {
  const panel = read("src/features/technician-panel/presentation/TechnicianPanel.tsx");
  const table = read("src/features/technician-panel/presentation/TechnicianOrdersTable.tsx");
  assert.doesNotMatch(panel, /AdminWorkspaceSkeleton|<Skeleton|overviewLoading/);
  assert.doesNotMatch(table, /AdminWorkspaceSkeleton|<Skeleton/);
  assert.match(panel, /<PageHeader title="Painel do Técnico"/);
  assert.match(panel, /<TechnicianOrdersTable orders=\{assignedOrders\} loading=\{loading\}/);
  assert.match(table, /loading && !visible\.length \? null/);
  assert.ok((await transformWithEsbuild(panel,"TechnicianPanel.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(table,"TechnicianOrdersTable.tsx",{loader:"tsx"})).code);
});

test("Concluir OS usa o botão primário padrão, ícone de confirmação e loading", async () => {
  const button = read("src/features/orders/presentation/OrderConclusionButton.tsx");
  assert.match(button, /<AdminButton/);
  assert.match(button, /variant="primary"/);
  assert.match(button, /size=\{compact \? "sm" : "md"\}/);
  assert.match(button, /<CircleCheck\b/);
  assert.match(button, /border-r border-white\/30/, "a barra separadora entre ícone e texto faz parte do botão");
  assert.match(button, /loading=\{loading\}/);
  assert.doesNotMatch(button, /ArrowRight|#059669|rounded-full|PaymentsIcon/);
  assert.ok((await transformWithEsbuild(button, "OrderConclusionButton.tsx", { loader: "tsx" })).code.length > 0);
});


test("Listagens preservam a estrutura e limitam skeleton aos resultados", () => {
  for(const file of [
    "registrations/TabRegistrations","customers/CustomersList","customers/PartnerCustomersList",
    "products/TabProducts","inventory/TabInventoryV2","quotes/TabQuotes",
    "customer-requests/TabCustomerRequests","pdv/PdvSalesHistory","work-items/TabWorkItems",
    "finance/FinanceEntriesSection","finance/FinanceMovementsSection","orders/UnionOrderMonitor",
    "settings/SiteStoreOrdersPage","settings/SiteShippingZones","partner-companies/PartnerInventoryData"
  ]) {
    const [module, name] = file.split("/");
    const source = read("src/features/"+module+"/presentation/"+name+".tsx");
    assert.ok(source.indexOf("<AdminSearchPanel") >= 0 && source.indexOf("<AdminSearchPanel") < source.indexOf("<AdminWorkspaceSkeleton"),file);
    assert.doesNotMatch(source, /<AdminWorkspaceSkeleton[^>]*(?:pageHeader|searchFields=\{[1-9])/);
  }
});

test("Skeleton e carregamento simples aguardam 1200ms e cancelam timer ao desmontar", async () => {
  const hook=read("src/shared/ui/admin/useDelayedLoading.ts");
  assert.match(hook,/ADMIN_LOADING_DELAY_MS = 1200/);
  assert.match(hook,/window\.setTimeout\(\(\) => setVisible\(true\), delayMs\)/);
  assert.match(hook,/window\.clearTimeout\(timer\)/);
  for(const file of ["src/shared/ui/admin/AdminWorkspaceSkeleton.tsx","src/shared/ui/admin/AdminOverviewPageSkeleton.tsx","src/features/orders/presentation/OrdersSkeletons.tsx","src/shared/ui/admin/AdminFeedback.tsx"]) {
    const src=read(file);
    assert.match(src,/const visible = useDelayedLoading\(/,file);
    assert.match(src,/if \(!visible\) return/,file);
    assert.ok((await transformWithEsbuild(src,file,{loader:"tsx"})).code,file);
  }
});

test("Financeiro e Vendas: submenus sem fundo, alinhados à esquerda e espaçados do conteúdo", async () => {
  const financeTabs = read("src/features/finance/presentation/FinanceSectionTabs.tsx");
  const finance = read("src/features/finance/presentation/TabFinance.tsx");
  const sales = read("src/features/sales/presentation/TabSales.tsx");
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");

  const sharedTabs = read("src/shared/ui/admin/AdminSubsectionTabs.tsx");
  assert.match(financeTabs, /<AdminSubsectionTabs/);
  assert.match(sales, /<AdminSubsectionTabs/);
  assert.match(sharedTabs, /<nav aria-label=\{ariaLabel\} className="w-full min-w-0 border-b border-border"/);
  assert.match(sharedTabs, /items-center justify-start gap-5 overflow-x-auto/);
  assert.match(sharedTabs, /\[scrollbar-width:none\]/);
  assert.match(sharedTabs, /border-b-\[3px\] bg-transparent/);
  assert.match(sharedTabs, /ADMIN_SUBSECTION_TAB_ACTIVE_CLASS = "border-primary text-primary"/);
  assert.match(sharedTabs, /ADMIN_SUBSECTION_TAB_INACTIVE_CLASS = "border-transparent text-muted-foreground"/);
  assert.match(sharedTabs, /selected \? ADMIN_SUBSECTION_TAB_ACTIVE_CLASS : ADMIN_SUBSECTION_TAB_INACTIVE_CLASS/);
  assert.match(financeTabs, /isOptionsActive \? ADMIN_SUBSECTION_TAB_ACTIVE_CLASS : ADMIN_SUBSECTION_TAB_INACTIVE_CLASS/);
  assert.doesNotMatch(sharedTabs, /rounded-xl border border-border bg-card/);
  assert.match(finance, /<PageHeader className="!border-b-0 !pb-0" title=\{<span className="inline-flex flex-wrap items-center gap-2">Financeiro/);
  assert.match(finance, /canManageCancellationPassword&&<button type="button" aria-label="Senha de cancelamento"/);
  assert.match(finance, /h-\[42px\] w-\[42px\].*admin-action-neutral-outline/);
  assert.doesNotMatch(finance, /className=\{initialLoading/);
  assert.match(sales, /<PageHeader className="!border-b-0 !pb-0" title="Vendas"/);
  assert.match(sharedTabs, /role="tablist" aria-label=\{ariaLabel\}/);
  assert.match(sharedTabs, /\[&::-webkit-scrollbar\]:hidden/);
  assert.match(layout, /export function PageHeader\(\{ title, subtitle, eyebrow, actions, className = "" \}/);
  for (const [name, code] of [
    ["FinanceSectionTabs", financeTabs], ["TabFinance", finance], ["TabSales", sales], ["AdminLayout", layout],
  ]) {
    assert.ok((await transformWithEsbuild(code, name+".tsx", { loader: "tsx" })).code.length > 0, name);
  }
});


test("subseções de módulos compartilham indicador ativo e navegação sem barra visível", async () => {
  const shared = read("src/shared/ui/admin/AdminSubsectionTabs.tsx");
  const subnav = read("src/shared/ui/admin/AdminSubnav.tsx");
  const buttons = read("src/shared/ui/admin/AdminSubsectionButtons.tsx");
  assert.match(shared, /border-b-\[3px\]/);
  assert.match(shared, /selected \? ADMIN_SUBSECTION_TAB_ACTIVE_CLASS : ADMIN_SUBSECTION_TAB_INACTIVE_CLASS/);
  assert.match(shared, /\[scrollbar-width:none\]/);
  assert.match(subnav, /ADMIN_SUBSECTION_TAB_ACTIVE_CLASS/);
  assert.match(subnav, /ResizeObserver/);
  assert.match(buttons, /<AdminSubsectionTabs/);
  for (const path of [
    "src/features/dashboard/presentation/DashboardUi.tsx",
    "src/features/partner-companies/presentation/PartnerCompanyDetails.tsx",
    "src/features/partner-companies/presentation/PartnerCompanySharedDataSection.tsx",
    "src/features/settings/presentation/SiteRequestsPage.tsx",
    "src/features/segments/presentation/UnionCatalogAdminPage.tsx",
    "src/features/platform-providers/presentation/PlatformProvidersPage.tsx",
    "src/features/whatsapp-channels/presentation/WhatsAppChannelsPage.tsx",
    "src/features/platform-billing/presentation/UnionPlatformFinance.tsx",
    "src/features/platform-billing/presentation/SubscriptionConfiguration.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /<AdminSubsectionTabs/, path);
    assert.ok((await transformWithEsbuild(source, path, { loader: "tsx" })).code.length > 0, path);
  }
  assert.match(read("src/features/equipment/presentation/EquipmentAdminPanel.tsx"), /<AdminSubsectionTabs/);
});


test("skeletons de tabela não desenham linha de títulos das colunas", () => {
  const shared = read("src/shared/ui/admin/AdminWorkspaceSkeleton.tsx");
  const orders = read("src/features/orders/presentation/OrdersSkeletons.tsx");
  const overview = read("src/shared/ui/admin/AdminOverviewPageSkeleton.tsx");
  assert.doesNotMatch(shared, /<thead|<th\b/);
  assert.doesNotMatch(orders, /<thead|<th\b/);
  assert.match(orders, /<colgroup>/);
  assert.match(orders, /<tbody>\{rows\.map/);
  assert.doesNotMatch(overview, /columnIndices\.map\(index => <Skeleton/);
  assert.match(overview, /indices\.map\(row =>/);
});


test("consultas de OS aguardam o atraso, mas preparação de cadastro e ações são imediatas", () => {
  const feedback = read("src/shared/ui/admin/AdminFeedback.tsx");
  const header = read("src/features/orders/presentation/OrdersHeader.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const registrations = read("src/features/registrations/presentation/TabRegistrations.tsx");
  const signature = read("src/features/orders/presentation/OrderSignatureRequestDialog.tsx");
  assert.match(feedback,/function DelayedLoadingText[\s\S]*?const visible = useDelayedLoading\(\)/);
  assert.match(header,/loading \? <DelayedLoadingText text="Consultando quantidade de OS\.\.\."/);
  assert.match(table,/pending=\{loading\} pendingText="Consultando OS\.\.\."/);
  assert.match(registrations,/<LoadingState text="Preparando cadastro\.\.\." delayMs=\{0\}/);
  assert.match(signature,/<LoadingState text=\{saving\?[^\n]+delayMs=\{0\}/);
});


test("tabelas compartilhadas e badges não piscam nem exibem superfícies vazias",()=>{
 const table=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
 const tabs=read("src/shared/ui/admin/AdminSubsectionTabs.tsx");
 const feedback=read("src/shared/ui/admin/AdminFeedback.tsx");
 assert.match(table,/if \(initialLoading\) return <>/);
 assert.match(table,/\{legend && <AdminCard square/);
 assert.match(table,/\{!legend && !pending && children\}/);
 assert.match(table,/min-h-\[38px\]/);
 assert.match(tabs,/reserveCount/);
 assert.match(tabs,/count===undefined&&!countUnavailable&&"invisible"/);
 assert.match(feedback,/delayMs \?\? \(immediate \? 0 : undefined\)/);
 assert.match(feedback,/function StableQuerySubtitle/);
});


test("PABX e logística preservam estrutura e ocultam tabela até os dados chegarem",()=>{
 const pbx=read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx");
 const jobs=read("src/features/field-tracking/presentation/LogisticsJobsWorkspace.tsx");
 const fleet=read("src/features/field-tracking/presentation/FleetWorkspace.tsx");
 assert.match(pbx,/pending=\{loading\} pendingText="Consultando chamadas\.\.\."/);
 assert.match(pbx,/pendingText="Consultando chamadas\.\.\."/);
 assert.match(jobs,/pending=\{operationsPending\}/);
 assert.doesNotMatch(jobs,/if\(jobs.isPending\|\|fleet.isPending\)return/);
 assert.match(fleet,/pending=\{fleetPending\}/);
});


test("CRM usa o mesmo spinner em resultados, modais e controles, sem criar card vazio",()=>{
 const feedback=read("src/shared/ui/admin/AdminFeedback.tsx");
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const fields=read("src/shared/ui/admin/AdminFormControls.tsx");
 const select=read("src/shared/ui/primitives/select.tsx");
 const table=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
 const spinner=read("src/shared/ui/admin/AdminLoadingSpinner.tsx");
 const css=read("src/styles/index.css");
 for(const src of [feedback,layout,fields,select])assert.match(src,/AdminLoadingSpinner/);
 assert.match(spinner,/data-admin-spinner="true"/);
 assert.match(spinner,/border-r-transparent/);
 assert.match(table,/<LoadingState text=\{pendingText\|\|"Consultando registros\.\.\."\} delayMs=\{pendingDelayMs\}/);
  assert.match(table,/pendingDelayMs=ADMIN_LOADING_DELAY_MS/);
  assert.match(table,/fill\?"flex min-h-0 flex-1 items-center justify-center"/);
  assert.match(read("src/features/telephony/presentation/UnionPbxOperatorWorkspace.tsx"),/pendingText="Consultando chamadas\.\.\." pendingDelayMs=\{0\}/);
 assert.match(feedback,/flex min-h-\[180px\] w-full flex-col items-center justify-center/);
 assert.match(css,/--border: #303c4f/);
 assert.match(css,/--admin-field-border: #3d495c/);
 assert.match(css,/--admin-button-border: #3d495c/);
 assert.match(css,/prefers-reduced-motion: reduce\) \{ \[data-admin-spinner/);
});

test("carregamento de módulos e estações mostra o texto em cima, o spinner embaixo e mantém o atraso das listagens", () => {
  const feedback = read("src/shared/ui/admin/AdminFeedback.tsx");
  const loader = feedback.slice(feedback.indexOf("export function AdminModuleLoading"), feedback.indexOf("export const OPERATION_LOADING_DELAY_MS"));
  assert.match(loader, /flex-col items-center justify-center/);
  assert.ok(loader.indexOf("<p ") > 0 && loader.indexOf("<p ") < loader.indexOf("<LoadingSpinner"), "texto antes do spinner");
  const admin = read("src/app/Admin.tsx");
  assert.ok(admin.includes('<LoadingState text="Preparando módulo..." delayMs={ADMIN_LOADING_DELAY_MS} />'));
  assert.ok(admin.includes('<DelayedLoadingText text="Consultando quantidade de OS..." />'));
  assert.ok(admin.includes("<OperationPreparing text={`Preparando "));
  assert.match(read("src/shared/ui/admin/useDelayedLoading.ts"), /ADMIN_LOADING_DELAY_MS = 1200/);
  for (const file of ["OverviewTab", "LiveTab", "StationsTab", "UpdatesTab", "CapturesTab", "WorkstationsPage", "LiveSessionsAudit", "InventoryDialog", "settings-draft"]) {
    assert.match(read("src/features/workstations/presentation/" + file + ".tsx"), /<AdminModuleLoading [^>]*label="Carregando /, file);
  }
});
