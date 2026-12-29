import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("tabela de OS só espera lista paginada e não o RPC amplo de referências", () => {
  const list = read("src/features/orders/presentation/OrdersListWorkspace.tsx");
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  assert.match(list, /const loading = listLoading;/);
  assert.doesNotMatch(list, /const loading = workspace\.loading \|\| listLoading/);
  assert.match(tab, /loading: ordersLoading/);
  assert.doesNotMatch(tab, /workspaceLoading \|\| ordersLoading/);
  assert.match(list, /workspace\.loading \? <OrdersKanbanSkeleton/);
  assert.match(list, /filters\.error && !filteredOrders\.length && !loading/);
});

test("skeletons de OS acompanham tabela, Kanban, detalhes e editor; histórico usa loading simples", async () => {
  const skeletons = read("src/features/orders/presentation/OrdersSkeletons.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const list = read("src/features/orders/presentation/OrdersListWorkspace.tsx");
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  const history = read("src/features/orders/presentation/OrderHistoryPage.tsx");
  const details = read("src/features/orders/application/useOrderDetails.ts");
  const compiled = await transformWithEsbuild(skeletons, "OrdersSkeletons.tsx", { loader: "tsx" });
  assert.ok(compiled.code.length > 0);
  assert.match(table, /loading \? null : filtered\.length === 0/);
  assert.doesNotMatch(table, /<div className="min-h-40" aria-busy="true" \/>/);
  assert.ok(table.indexOf("legend={<div") < table.indexOf("loading ? null : filtered.length"));
  assert.match(skeletons, /<AdminCard square/);
  // The loading placeholder must follow the same responsive table as the
  // loaded records: a hard 1120px minimum would reintroduce notebook overflow.
  assert.match(skeletons, /<table className="orders-responsive-table w-full">/);
  assert.match(table, /<table className="orders-responsive-table w-full">/);
  assert.doesNotMatch(skeletons, /min-w-\[1120px\]/);
  assert.match(skeletons, /<col key=\{column.key\} data-order-column=/);
  const responsiveCss = read("src/styles/crm-responsive-fit.css");
  assert.match(responsiveCss, /@container crm-table \(max-width: 74rem\)/);
  assert.match(responsiveCss, /\.orders-responsive-table \{ table-layout: auto; width: 100%; min-width: 0; \}/);
  assert.match(list, /<OrdersKanbanSkeleton/);
  assert.match(tab, /<OrderDetailsSkeleton/);
  assert.match(tab, /detailIsLoading && <OrderDetailsSkeleton/);
  assert.match(tab, /<OrderEditorSkeleton/);
  assert.doesNotMatch(history, /OrderHistorySkeleton/);
  assert.match(history, /<LoadingState text="Carregando histórico\.\.\."/);
  assert.match(details, /detailHydrated:/);
  assert.match(tab, /!detailsController\.detailHydrated/);
  assert.match(skeletons, /motion-reduce:animate-none/);
  assert.doesNotMatch(read("src/features/orders/presentation/OrderProductsServicesSection.tsx"), /<OrderItemsSkeleton/);
  assert.match(read("src/features/orders/presentation/OrderProductsServicesSection.tsx"), /<InlineLoading text="Preparando itens\.\.\."/);
  assert.match(read("src/features/orders/presentation/OrderQuoteWorkspace.tsx"), /<OrderQuoteSkeleton/);
  assert.match(read("src/features/orders/presentation/OrderDocumentsPage.tsx"), /<OrderDocumentsSkeleton/);
  assert.match(read("src/features/orders/presentation/OrderQuotePhotosSection.tsx"), /<OrderPhotosSkeleton/);
});

test("primeira carga de OS preserva cabeçalho, busca e legenda; só a tabela carrega", async () => {
  const list = read("src/features/orders/presentation/OrdersListWorkspace.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const skeleton = read("src/features/orders/presentation/OrdersSkeletons.tsx");
  const admin = read("src/app/Admin.tsx");
  assert.doesNotMatch(list, /OrdersWorkspaceSkeleton|screenLoading|readyScope/);
  assert.match(list, /<OrdersTable\s+loading=\{loading\}/);
  assert.ok(list.indexOf("<OrdersHeader") < list.indexOf("<OrdersTable"));
  assert.ok(list.indexOf("<OrdersFilters") < list.indexOf("<OrdersTable"));
  assert.match(table, /legend=\{<div/);
  assert.ok(table.indexOf("Legenda:") < table.indexOf("loading ? null : filtered.length"));
  assert.match(table, /<AdminProgressiveTable square/);
  assert.match(table, /loading \? null : filtered\.length === 0/);
  assert.equal((table.match(/\{tableHeader\}/g)||[]).length,1);
  assert.doesNotMatch(table, /OrdersTableSkeleton/);
  assert.match(skeleton, /contentOnly \? tableContent/);
  assert.doesNotMatch(skeleton, /<thead|<th\b/);
  assert.doesNotMatch(admin, /<OrdersWorkspaceSkeleton/);
  for (const [source, name] of [[list, "OrdersListWorkspace"], [table, "OrdersTable"], [skeleton, "OrdersSkeletons"], [admin, "Admin"]]) {
    assert.ok((await transformWithEsbuild(source, name + ".tsx", { loader: "tsx" })).code.length > 0);
  }
});

test("lentidão da lista e do carregamento auxiliar é registrada separadamente sem PII", () => {
  const filters = read("src/features/orders/application/useOrderFilters.ts");
  const workspace = read("src/features/orders/application/useOrdersWorkspace.ts");
  assert.match(filters, /\[PERF\]\[OS\] Lista lenta/);
  assert.match(workspace, /\[PERF\]\[OS\] Referências lentas/);
  for (const src of [filters, workspace]) {
    assert.match(src, /elapsed >= 3000/);
    assert.match(src, /duration_ms: elapsed/);
    assert.doesNotMatch(src, /console\.warn\(.*organizationId/);
  }
  assert.match(filters, /listServiceOrdersPageWithCustomerName/);
  assert.match(workspace, /fetchOrdersWorkspace/);
});

test("filtros e paginação continuam consultando dados completos sem descartar dados da lista",()=>{
  const filters = read("src/features/orders/application/useOrderFilters.ts");
  assert.match(filters, /pageSize,/);
  assert.match(filters, /customerNameSearch: debouncedCustomerNameSearch/);
  assert.match(filters, /documentSearch: debouncedDocumentSearch/);
  assert.match(filters, /sort: orderSort/);
  assert.match(filters, /matchOrderNumberOrExternal/);
  assert.match(filters, /placeholderData: \(previousData, previousQuery\) =>/);
  assert.match(filters, /listEnabled && previousQuery\?\.queryKey\[2\]\?\.organizationId === queryFilters\.organizationId/);
  assert.match(filters, /\? previousData : undefined/);
  assert.match(filters, /!ordersQuery\.isPlaceholderData && !ordersQuery\.isFetching/);
  assert.doesNotMatch(filters, /loadingMore: loadingMore \|\| ordersQuery\.isFetching/);
});

test("fechar uma OS troca lista e detalhe na mesma rota sem flash ou reset do scroll", () => {
  const admin = read("src/app/Admin.tsx");
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  const detail = read("src/features/orders/presentation/OrderDetailsPage.tsx");

  assert.match(admin, /ordersListScrollRef\.current = contentRef\.current\?\.scrollTop/);
  assert.match(admin, /root\.scrollTop = ordersListScrollRef\.current/);
  assert.match(admin, /useLayoutEffect\(\(\) => \{ if \(!route\.resourceId\) setPage\(null\)/);
  assert.doesNotMatch(admin, /if \(!resourceId\) setPage\(null\)/);

  assert.match(tab, /visible=\{!detailOnly && !initialOrderId && !editingRouteActive && !formOpen && !solveOpen && \(!detail \|\| Boolean\(onOrderRouteChange\) \|\| Boolean\(completionFromListId\)\)\}/);
  assert.match(tab, /const detailPageVisible = Boolean\(detail && !completionFromListId && !solveOpen && !editingRouteActive && \(!onOrderRouteChange \|\| initialOrderId\)\)/);
  assert.match(tab, /visible=\{detailPageVisible\}/);
  assert.match(detail, /if \(onClose\) onClose\(\);\s*else closeDetail\(\);/);
  assert.match(detail, /onClose=\{closePage\} smoothMotion=\{false\}/);
});

test("badges de documentos e de itens não aguardam repetição de consultas completas", () => {
  const docs = read("src/features/orders/application/useOrderSituationDocuments.ts");
  const order = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const quote = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const repository = read("src/features/orders/infrastructure/order-quote.repository.ts");
  assert.match(docs, /countOrderSituationDocuments/);
  assert.match(docs, /documentsCount: countQuery\.data \?\? null/);
  assert.match(order, /Math\.max\(loadedDocumentCount, documents\.documentsCount \?\? 0\)/);
  assert.match(order, /items-overview/);
  assert.match(order, /queryClient\.fetchQuery/);
  assert.match(quote, /queryClient\.fetchQuery/);
  assert.match(quote, /queryClient\.setQueryData\(quoteKey, result\)/);
  assert.match(repository, /\[PERF\]\[OS\] Consulta do orçamento lenta/);
});

test("paginação de OS preserva linhas do cache em vez de voltar ao loading", () => {
  const filters = read("src/features/orders/application/useOrderFilters.ts");
  const addresses = read("src/features/orders/application/useOrderServiceAddress.ts");
  assert.match(filters, /ordersQuery\.isPending && !ordersQuery\.data/);
  assert.match(addresses, /useState<IbgeState\[\]>\(\(\) => cachedIbgeStates\)/);
  assert.match(addresses, /if \(!ibgeStatesRequest\)/);
});

test("referências da OS não fazem retry encadeado de até 42 segundos em timeout 500", () => {
  const ref = read("src/features/orders/infrastructure/orders-workspace.repository.ts");
  assert.match(ref, /AbortSignal\.timeout\(12_000\)/);
  assert.doesNotMatch(ref, /attempt < 2|30_000|requestReferences\(/);
  const workspace = read("src/features/orders/application/useOrdersWorkspace.ts");
  assert.match(workspace, /retry: false/);
});

test("Produtos e Serviços não reinicia RPCs de técnicos a cada atualização do badge", () => {
  const source = read("src/features/orders/presentation/OrderProductsServicesSection.tsx");
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.match(details, /onOverviewChange=\{handleItemsOverviewChange\}/);
  assert.match(details, /const handleItemsOverviewChange = useCallback\(/);
  assert.match(source, /const overviewCallbackRef = useRef\(onOverviewChange\)/);
  assert.match(source, /const publishOverview = useCallback\(/);
  assert.match(source, /overviewCallbackRef\.current\?\.\(/);
  assert.match(source, /\}, \[order\?\.id, editable, refreshTaskPhotos, publishOverview\]\)/);
  assert.doesNotMatch(source, /\[order\?\.id, editable, refreshTaskPhotos, onOverviewChange\]/);
  assert.match(source, /\}, \[loadItems, order\?\.id\]\)/);
});

test("Realtime conectado não dispara polling contínuo nem tempestade de assinaturas Storage", () => {
  const source = read("src/features/orders/presentation/OrderProductsServicesSection.tsx");
  assert.match(source, /if \(!subscribed && Date\.now\(\) - lastRefreshAt > 120_000\)/);
  assert.match(source, /\}, 120_000\)/);
  assert.doesNotMatch(source, /\}, 15000\)/);
  assert.match(source, /photoRetryAfterRef\.current\[path\] = Date\.now\(\) \+ 120_000/);
  assert.match(source, /Promise\.allSettled\(missing\.map/);
});

test("fotos dos serviços do orçamento ficam nos cards e aparecem na impressão e no PDF", () => {
  const workspace = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const photos = read("src/features/orders/presentation/OrderQuotePhotosSection.tsx");
  const repository = read("src/features/orders/infrastructure/order-quote-photos.repository.ts");
  const printer = read("src/features/documents/domain/order-print-document.ts");
  const migration = read("supabase/migrations-archive/20261029163040_order_quote_photos.sql");
  const editor = read("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
  assert.doesNotMatch(workspace, /<OrderQuotePhotosSection/);
  assert.match(workspace, /canUploadPhotos=\{editable&&canManagePhotos&&!busy\}/);
  assert.match(editor, /quoteItemId=\{item.quote_item_id\}/);
  assert.match(editor, /photosOnly/);
  assert.match(details, /quotePhotos,/);
  assert.match(details, /listOrderQuotePhotos\(detail\.organization_id, detail\.id\)/);
  assert.match(photos, /validateOrderQuotePhoto/);
  assert.match(photos, /invalidateQueries\(\{ queryKey \}\)/);
  assert.match(repository, /uploadServiceOrderMediaFile\(orderId, "attachments\/quote"/);
  assert.match(repository, /createSignedUrls/);
  assert.match(printer, /const quotePhotoHtml/);
  assert.match(printer, /sectionHtmlWithPhotos/);
  assert.match(printer, /object-fit:contain/);
  assert.match(migration, /enable row level security/);
  assert.match(migration, /service_order_quote_photos_add/);
  assert.match(migration, /remove_service_order_quote_photo_v1/);
});

test("Kanban da OS compila TSX e exibe somente situações vinculadas ao atendimento", async () => {
  const board = read("src/features/orders/presentation/OrdersKanban.tsx");
  const list = read("src/features/orders/presentation/OrdersListWorkspace.tsx");

  // O parser do Vite identifica fechamentos JSX inválidos antes do deploy.
  const compiled = await transformWithEsbuild(board, "OrdersKanban.tsx", { loader: "tsx" });
  assert.ok(compiled.code.length > 0);
  assert.match(board, /situationsByType = useMemo/);
  assert.match(board, /const columns = linkedColumns;/);
  assert.match(board, /linkedIds.has\(order.situation_id\)/);
  assert.doesNotMatch(board, /name: "Sem situação"/);
  assert.doesNotMatch(board, /isUnassigned|unassignedOrders/);
  assert.doesNotMatch(list, /useInfiniteQuery|unassignedQuery/);
  assert.match(list, /onServiceTypeChange=\{changeKanbanServiceType\}/);
});


test("OS original e retorno trocam sem remontar página ou piscar o skeleton", async () => {
  const tabs = read("src/features/orders/presentation/OrderDetailSectionTabs.tsx");
  const switcher = read("src/features/orders/presentation/OrderReturnsPanel.tsx");
  const hook = read("src/features/orders/application/useOrderDetails.ts");
  const page = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  const skeleton = read("src/features/orders/presentation/OrdersSkeletons.tsx");
  for (const [name, source] of [["OrderDetailSectionTabs.tsx", tabs], ["OrderReturnsPanel.tsx", switcher], ["useOrderDetails.ts", hook], ["OrderDetailsPage.tsx", page], ["TabOrders.tsx", tab], ["OrdersSkeletons.tsx", skeleton]]) {
    assert.ok((await transformWithEsbuild(source, name, { loader: "tsx" })).code);
  }
  assert.doesNotMatch(tabs, /layoutId=|motion\.span|type: "spring"/);
  assert.match(tabs, /border-primary text-primary/);
  assert.match(hook, /setDetail\(\(current: any\) => current\?\.id && current\.id !== order\.id \? current : order\)/);
  assert.match(tab, /const switchingRoutedOrder = Boolean\(detailPageVisible && initialOrderId/);
  assert.match(tab, /detailsController\.hadHydratedOrder && !detailsController\.detailHydrated/);
  assert.match(tab, /!detailHasError && !switchingRoutedOrder/);
  assert.match(tab, /transitionPending=\{switchingRoutedOrder\}/);
  assert.doesNotMatch(page, /data-order-switch-overlay/);
  assert.doesNotMatch(page, /<OrderDetailsContentSkeleton/);
  assert.match(page, /\{transitionPending \? <div[^>]*aria-busy="true"/);
  assert.match(page, /Preparando OS\.\.\./);
  assert.match(page, /\{!transitionPending && <>/);
  assert.doesNotMatch(page, /if \(visible && transitionPending\) return <OrderDetailsSkeleton/);
  assert.match(page, /!returnDiagnosisActive && !isDisposal && <OrderDetailSectionTabs/);
  assert.doesNotMatch(page, /showSwitchLoading/);
  assert.match(skeleton, /export function OrderDetailsContentSkeleton/);
  assert.match(skeleton, /data-order-switch-skeleton="true"/);
  assert.match(hook, /hadHydratedOrder: Boolean\(lastHydratedOrderId\)/);
  assert.doesNotMatch(page, /showDelayedSwitchLoading/);
  assert.match(switcher, /queryClient\.prefetchQuery/);
  assert.match(switcher, /tabular-nums/);
  assert.doesNotMatch(skeleton, /title="Carregando OS"/);
});


test("navegação da OS distingue retorno de fechamento de modal", () => {
  for (const path of [
    "src/features/checklists/presentation/OrderChecklistsPage.tsx",
    "src/features/orders/presentation/OrderHistoryPage.tsx",
    "src/features/orders/presentation/OrderSituationRecordsPage.tsx",
    "src/features/orders/presentation/OrderSolutionRecordsPage.tsx",
    "src/features/orders/presentation/OrderDocumentsPage.tsx",
    "src/features/orders/presentation/OrderDetailsPage.tsx",
    "src/features/registrations/presentation/RegistrationDetails.tsx",
    "src/features/customers/presentation/CustomerDetailsPage.tsx",
  ]) {
    const source=read(path);
    assert.match(source, />Voltar<\/BtnSecondary>/, path);
    assert.doesNotMatch(source, />Voltar para a OS<\/BtnSecondary>/, path);
  }
  const warranty=read("src/features/terms/presentation/WarrantyTemplateEditor.tsx");
  assert.match(warranty, /<BtnSecondary onClick=\{onClose\} disabled=\{saving\}>Fechar<\/BtnSecondary>/);
  const actions=read("src/features/orders/presentation/OrderDetailsActions.tsx");
  assert.match(actions,/ariaLabel="Voltar" title="Voltar"/);
  assert.match(actions,/<ArrowLeft size=\{17\}/);
  const formActions=read("src/features/orders/presentation/OrderFormActions.tsx");
  assert.match(formActions, /<BtnSecondary onClick=\{onCancel\} disabled=\{saving\}[^>]*>\s*Cancelar\s*<\/BtnSecondary>/);
  assert.match(formActions, /if \(inDialog\) return <div/);
  assert.match(formActions, /return <AdminStickyToolbar/);
  assert.doesNotMatch(formActions, /inDialog \? "Fechar" : "Voltar"/);
  for (const path of [
    "src/features/finance/presentation/FinanceCategoriesSection.tsx",
    "src/features/finance/presentation/FinancePaymentMethodsSection.tsx",
  ]) assert.match(read(path),/modalOpen \? "Voltar" : "Fechar"/);
});


test("quantidade de OS e legenda mantêm altura durante consulta silenciosa", async () => {
  const header = read("src/features/orders/presentation/OrdersHeader.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const admin = read("src/app/Admin.tsx");
  const layout = read("src/shared/ui/admin/AdminLayout.tsx");
  assert.match(header, /subtitle=\{<span className="block min-h-\[1\.625em\] tabular-nums"/);
  assert.match(header, /loading \? <DelayedLoadingText/);
  assert.match(admin, /subtitle=\{<span className="block min-h-\[1\.625em\] tabular-nums"/);
  assert.match(layout, /title: React\.ReactNode; subtitle\?: React\.ReactNode; eyebrow/);
  assert.match(table, /min-h-4 min-w-\[20ch\] whitespace-nowrap/);
  assert.match(table, /hasActiveFilters && <span/);
  assert.match(table, /loading \? "invisible" : ""/);
  assert.match(table, /loading \? "border-b border-transparent"/);
  assert.match(table, /loading \? null : filtered\.length === 0/);
  assert.ok((await transformWithEsbuild(header, "OrdersHeader.tsx", { loader: "tsx" })).code.length > 0);
});


test("estado vazio da tabela de OS preenche o espaço restante sem scroll interno",async()=>{
 const table=read("src/features/orders/presentation/OrdersTable.tsx");
 const feedback=read("src/shared/ui/admin/AdminFeedback.tsx");
 assert.match(table,/loading \? null : filtered\.length === 0 \? \(\s*<EmptyState fillViewport icon=\{ClipboardList\} title="Nenhuma OS encontrada"/);
 assert.match(feedback,/fillViewport = false/);
 assert.match(feedback,/bottom - top - scrollTop - 1/);
 assert.match(feedback,/root\.clientHeight - \(parseFloat\(window\.getComputedStyle\(root\)\.paddingBottom\)/);
 assert.match(feedback,/observer\?\.observe\(sibling\)/);
 assert.match(feedback,/ref=\{ref\} className="flex min-h-\[180px\] w-full flex-col items-center justify-center"/);
 assert.match(feedback,/return fillViewport \? <ViewportEmptyState>\{content\}<\/ViewportEmptyState> : content/);
 for(const [name,code] of [["OrdersTable",table],["AdminFeedback",feedback]])assert.ok((await transformWithEsbuild(code,name+".tsx",{loader:"tsx"})).code);
});
