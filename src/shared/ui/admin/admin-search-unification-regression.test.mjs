import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("search design uses one reusable panel, accessible text fields and Pedidos Avulsos sizes", async () => {
  const panel = read("src/shared/ui/admin/AdminSearchPanel.tsx");
  const css = read("src/styles/index.css");
  assert.ok((await transformWithEsbuild(panel, "AdminSearchPanel.tsx", { loader: "tsx" })).code);
  assert.match(panel, /className=\{cn\("admin-search-panel p-0"/);
  assert.match(panel, /admin-search-panel-content/);
  assert.match(panel, /useId\(\)/, "search fields must have input ids associated with labels");
  assert.match(panel, /htmlFor=\{inputId\}/);
  assert.match(panel, /h-\[42px\] min-h-\[42px\].*md:h-9 md:min-h-9/);
  assert.match(css, /\.admin-search-panel-content label/);
  assert.match(css, /font-size: 11px !important/);
  assert.match(css, /min-height: 42px/);
  assert.match(css, /height: 36px/);
});

test("OS, Union monitor and Cadastros share Pedidos Avulsos shell and mobile selector", async () => {
  const modules = [
    "src/features/customer-requests/presentation/TabCustomerRequests.tsx",
    "src/features/orders/presentation/OrdersFilters.tsx",
    "src/features/orders/presentation/UnionOrderMonitor.tsx",
    "src/features/registrations/presentation/TabRegistrations.tsx",
    "src/features/platform-providers/presentation/ProviderFiltersPanel.tsx",
    "src/features/customers/presentation/CustomersList.tsx",
  ];
  for (const path of modules) {
    const content = read(path);
    assert.match(content, /<AdminSearchPanel/, path);
    assert.match(content, /<AdminMobileSearchSwitch/, path);
    assert.ok((await transformWithEsbuild(content, path, { loader: "tsx" })).code, path);
  }
  for (const path of modules.slice(1)) {
    assert.doesNotMatch(read(path), /admin-primary-bar/, path + " must not duplicate search header");
  }
});

test("finance, Artvideo store, inventory and partner search keep shared visual shell", () => {
  const modules = [
    "src/features/finance/presentation/FinanceEntriesSection.tsx",
    "src/features/finance/presentation/FinanceMovementsSection.tsx",
    "src/features/settings/presentation/SiteStoreOrdersPage.tsx",
    "src/features/products/presentation/TabProducts.tsx",
    "src/features/inventory/presentation/TabInventoryV2.tsx",
    "src/features/orders/presentation/PartnerOrdersFilters.tsx",
    "src/features/customers/presentation/PartnerCustomersList.tsx",
    "src/features/quotes/presentation/TabQuotes.tsx",
    "src/features/pdv/presentation/PdvSalesHistory.tsx",
  ];
  for (const path of modules) {
    assert.match(read(path), /<AdminSearchPanel/, path);
  }
  assert.match(read("src/features/orders/presentation/OrdersFilters.tsx"), /function OrderDateRangeField/);
  assert.match(read("src/features/orders/presentation/OrdersFilters.tsx"), /function OrderNumbersField/);
});

test("search actions use one clear-all icon and the requested Material glyphs", () => {
  const shared = read("src/shared/ui/admin/AdminSearchPanel.tsx");
  const os = read("src/features/orders/presentation/OrdersFilters.tsx");
  const history = read("src/features/orders/presentation/OrderHistoryPage.tsx");
  const historyState = read("src/features/orders/application/useOrderHistory.ts");
  const sales = read("src/features/sales/presentation/TabSales.tsx");
  const records = read("src/features/registrations/presentation/RegistrationRecordsPage.tsx");

  assert.match(shared, /M3,18V16H9v2H3/);
  assert.match(shared, /delete_sweep/);
  assert.match(shared, /aria-label={label} title={label}/);
  assert.match(shared, /rounded-none border-0 bg-transparent p-0 shadow-none/);
  assert.doesNotMatch(shared, /rounded-full border/);
  assert.doesNotMatch(shared, /ArrowUpDown|ArrowUpNarrowWide|ArrowDownWideNarrow|Eraser/);
  assert.doesNotMatch(shared, /<span className="hidden sm:inline">{label}<\/span>/);

  const osHeader = os.split('return <AdminSearchPanel title="Buscar OS"')[1]?.split("<AdminMobileSearchSwitch")[0] || "";
  assert.equal((osHeader.match(/<AdminSearchClearButton/g) || []).length, 1);
  assert.doesNotMatch(osHeader, /Limpar Estados|Limpar Cidades/);
  assert.match(osHeader, /<AdminSearchSortMenu/);

  for (const source of [history, sales, records]) {
    assert.match(source, /<AdminSearchSortMenu/);
    assert.match(source, /<AdminSearchClearButton/);
    assert.doesNotMatch(source, /<SortAsc|<SortDesc|<FilterX/);
  }
  assert.match(historyState, /setDateFilter\(""\); setSort\("desc"\)/);
  assert.match(sales, /setOnlyAvailable\(false\)/);
  assert.match(sales, /setOnlyFavorites\(false\)/);
});


test("compact CRM search is independent of viewport and serial scanner stays accessible", async () => {
  const switcher=read("src/shared/ui/admin/AdminMobileSearchSwitch.tsx");
  const css=read("src/styles/index.css");
  const filters=read("src/features/orders/presentation/OrdersFilters.tsx");
  const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
  const inbox=read("src/features/whatsapp-channels/presentation/UnionWhatsAppInboxPage.tsx");
  assert.match(switcher,/admin-mobile-search-switch/);
  assert.match(css,/@media \(max-width: 1023px\), \(pointer: coarse\)/);
  assert.match(css,/admin-mobile-search-switch \+ div\[class\*="hidden"\]/);
  assert.doesNotMatch(filters,/compactOrderSearchMedia/);
  assert.match(filters,/hidden min-w-0 md:block/);
  assert.match(filters,/mobileOnly=\{false\}/);
  assert.match(equipment,/aria-label="Escanear número de série"/);
  assert.doesNotMatch(equipment,/!p-0 md:hidden/);
  assert.match(inbox,/flex-wrap items-end rounded-xl/);
  assert.match(inbox,/xl:flex-nowrap/);
  for(const [name,code] of [["OrdersFilters",filters],["OrderEquipmentSection",equipment],["UnionWhatsAppInboxPage",inbox]]){
    assert.ok((await transformWithEsbuild(code,name+".tsx",{loader:"tsx"})).code,name);
  }
});


test("shared search uses responsive preference and collapses existing filters without changing data", async () => {
  const panel=read("src/shared/ui/admin/AdminSearchPanel.tsx");
  const orders=read("src/features/orders/presentation/OrdersFilters.tsx");
  assert.match(panel,/useSyncExternalStore\(subscribeCompactSearch, getCompactSearch, getServerCompactSearch\)/);
  assert.match(panel,/useSyncExternalStore\(\s*subscribeSearchPanelExpanded,\s*\(\) => readSearchPanelExpanded\(compactViewport\)/);
  assert.doesNotMatch(panel,/window\.location\.pathname|searchPanelPreferenceKey/);
  assert.match(panel,/aria-expanded=\{isExpanded\} aria-controls=\{panelId\}/);
  const header=panel.slice(panel.indexOf("return <AdminCard"),panel.indexOf("<div id={panelId}"));
  assert.ok(header.indexOf("{title}</span>") < header.indexOf("aria-label={toggleLabel}"));
  assert.ok(header.indexOf("aria-label={toggleLabel}") < header.indexOf("{headerActions &&"));
  assert.match(panel,/cloneElement\(compact, \{ mobileOnly: false \}\)/);
  assert.match(panel,/expanded \? showExpandedSearch\(child\) : null/);
  assert.match(panel,/writeSearchPanelExpanded\(!expanded\)/);
  assert.match(panel,/onClick=\{toggleExpanded\}/);
  assert.match(panel,/selectedField.content/);
  assert.doesNotMatch(orders,/compactSearch \?/);
  for(const path of [
    "src/features/sales/presentation/SalesOrdersPage.tsx",
    "src/features/sales/presentation/SalesProposalsPage.tsx",
    "src/features/finance/presentation/FinanceMovementsSection.tsx",
  ]){
    const source=read(path);
    assert.match(source,/<AdminSearchPanel title="[^"]+" fields=\{\[/);
    assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code,path);
  }
});


test("Nova OS pesquisa tipo, marca e modelo no mesmo combobox do cadastro rapido", async () => {
  const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
  const quick=read("src/features/orders/presentation/OrderQuickCreateModals.tsx");
  const shared=read("src/shared/ui/admin/CatalogCombobox.tsx");
  assert.match(equipment,/import \{ CatalogCombobox \} from "\.\/OrderQuickCreateModals"/);
  assert.equal((equipment.match(/<CatalogCombobox/g)||[]).length,3);
  assert.equal((equipment.match(/\bselectionOnly\b/g)||[]).length,3);
  assert.equal((equipment.match(/allowCreate=\{false\}/g)||[]).length,3);
  assert.match(equipment,/equipmentBrands.filter\(brand => brand.equipment_type_id === form.equipment_type_id\)/);
  assert.match(equipment,/equipmentModels.filter\(model => model.equipment_brand_id === form.equipment_brand_id\)/);
  assert.match(equipment,/upF\("equipment_type_id", id\);\s*upF\("equipment_brand_id", ""\);\s*upF\("equipment_model_id", ""\);/);
  assert.match(equipment,/upF\("equipment_brand_id", id\);\s*upF\("equipment_model_id", ""\);/);
  assert.match(equipment,/disabled=\{!form.equipment_type_id\}/);
  assert.match(equipment,/disabled=\{!form.equipment_brand_id && !form.equipment_brand_search\?\.trim\(\)\}/);
  assert.match(equipment,/options=\{form.equipment_brand_search\?\.trim\(\) \? \[\] : modelOptions\}/);
  assert.match(shared,/onSearchTextChange\?\.\(nextValue\)/);
  assert.match(quick,/export \{ CatalogCombobox \} from/);
  assert.match(shared,/export function CatalogCombobox/);
  assert.match(shared,/if \(selectionOnly\) setSearchDraft\(nextValue\)/);
  assert.match(shared,/const closeOptions = \(\) => \{ setOpen\(false\); setSearchDraft\(null\); \}/);
  assert.match(shared,/normalizeCatalogValue\(option.name\).includes\(query\)/);
  assert.match(shared,/!selectionOnly && allowCreate/);
  assert.match(shared,/Limpar seleção/);
  const localSearch=shared.slice(shared.indexOf("export function CatalogCombobox"),shared.indexOf("export function CatalogSearchSelect"));
  assert.doesNotMatch(localSearch,/supabase\.|await |fetch\(/);
  for(const [name,source] of [["OrderEquipmentSection",equipment],["OrderQuickCreateModals",quick]]) {
    assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
  }
});


test("search preference is global across modules, mounted panels and reloads", async () => {
  const path="src/shared/ui/admin/search-panel-preference.ts";
  const {code}=await transformWithEsbuild(read(path),path,{loader:"ts",format:"esm"});
  const uri="data:text/javascript;base64,"+Buffer.from(code).toString("base64");
  const {COMPACT_SEARCH_MEDIA,SEARCH_PANEL_PREFERENCE_KEY,readSearchPanelExpanded:restore,writeSearchPanelExpanded:save,subscribeSearchPanelExpanded:subscribe}=await import(uri);
  const data=new Map();
  const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  assert.equal(COMPACT_SEARCH_MEDIA,"(max-width: 1023px), (pointer: coarse)");
  assert.equal(restore(false,storage),true);
  assert.equal(restore(true,storage),false);
  let orders=0,customers=0;
  const stopOrders=subscribe(()=>orders++);
  const stopCustomers=subscribe(()=>customers++);
  save(false,storage);
  assert.equal(restore(false,storage),false);
  assert.equal(restore(true,storage),false);
  assert.deepEqual([orders,customers],[1,1]);
  save(true,storage);
  assert.equal(restore(false,storage),true);
  assert.equal(restore(true,storage),true);
  assert.deepEqual([orders,customers],[2,2]);
  assert.equal(data.size,1);
  assert.equal(data.get(SEARCH_PANEL_PREFERENCE_KEY),"true");
  const reloaded=await import(uri+"#reload");
  assert.equal(reloaded.readSearchPanelExpanded(true,storage),true);
  stopOrders();stopCustomers();
  const blocked={getItem(){throw Error("blocked");},setItem(){throw Error("blocked");}};
  save(false,blocked);
  assert.equal(restore(false,blocked),false);
  assert.deepEqual([orders,customers],[2,2]);
});

test("seletor de catálogo respeita tema nos portais e mantém contraste de seleção",async()=>{
  const shared=read("src/shared/ui/admin/CatalogCombobox.tsx");
  const css=read("src/styles/index.css");
  assert.ok((await transformWithEsbuild(shared,"CatalogCombobox.tsx",{loader:"tsx"})).code);
  assert.match(shared,/bg-popover p-0 text-popover-foreground/);
  assert.match(shared,/selected \? "text-\[var\(--admin-link-text,var\(--primary\)\)\]" : "text-popover-foreground"/);
  assert.match(shared,/hover:bg-primary-soft focus-visible:bg-primary-soft/);
  assert.match(shared,/disabled:bg-muted\/60 disabled:text-muted-foreground/);
  assert.match(shared,/bg-amber-500\/10/);
  assert.doesNotMatch(shared,/bg-white|text-\[#0d1b2e\]|bg-emerald-50\/30/);
  const root=css.slice(css.indexOf('html[data-admin-theme="dark"] {'),css.indexOf(".admin-crm.dark,"));
  for(const token of ["--popover: #111827","--popover-foreground: #e8edf5","--admin-link-text: #9aaaff","--admin-warning-text: #fcd34d","--admin-success-text: #6ee7b7"])assert.ok(root.includes(token),token);
});

test("estoque usa cores semânticas na tabela, detalhes e prévia da loja",async()=>{
  const page=read("src/features/products/presentation/TabProducts.tsx");
  const details=read("src/features/products/presentation/InventoryProductDetailsDialog.tsx");
  const settings=read("src/features/products/presentation/InventoryCatalogSettingsDialog.tsx");
  const preview=page.slice(page.indexOf('<Section title="Prévia no site"'),page.indexOf("</TabsContent>",page.indexOf('<Section title="Prévia no site"')));
  assert.ok(preview.includes("bg-card"));
  assert.ok(preview.includes("text-foreground"));
  assert.ok(preview.includes("text-muted-foreground"));
  assert.doesNotMatch(preview,/bg-white|(?:text|border|bg)-\[#/);
  assert.ok(details.includes('product.price == null ? "text-foreground" : "text-[var(--admin-success-text)]"'));
  assert.ok(details.includes('stock <= minimum ? "text-[var(--admin-error-text)]" : "text-foreground"'));
  assert.ok(settings.includes('text-[var(--admin-success-text)]'));
  for(const [name,source] of [["TabProducts.tsx",page],["InventoryProductDetailsDialog.tsx",details],["InventoryCatalogSettingsDialog.tsx",settings]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code);
});


test("dropdowns administrativos mantêm contraste no tema escuro inclusive em portais", async () => {
  const css = read("src/styles/index.css");
  const multi = read("src/shared/ui/admin/AdminFilterMultiSelect.tsx");
  const root = css.slice(css.indexOf('html[data-admin-theme="dark"] {'), css.indexOf(".admin-crm.dark,"));
  const token = name => root.match(new RegExp("--" + name + ": (#[0-9a-f]{6});", "i"))?.[1];
  const luminance = hex => {
    assert.match(hex, /^#[0-9a-f]{6}$/i);
    const [r,g,b] = hex.slice(1).match(/../g).map(pair => {
      const v = parseInt(pair,16) / 255;
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    });
    return .2126*r + .7152*g + .0722*b;
  };
  const contrast = (a,b) => {
    const [lo,hi] = [luminance(a),luminance(b)].sort((x,y)=>x-y);
    return (hi + .05)/(lo + .05);
  };
  for (const bg of ["popover", "primary-soft", "primary-soft-strong"])
    assert.ok(contrast(token("admin-link-text"),token(bg)) >= 4.5, bg);
  assert.equal(token("primary"),"#0131cd");
  assert.match(multi,/hover:text-\[var\(--admin-link-text,var\(--primary\)\)\]/);
  assert.match(multi,/focus-visible:text-\[var\(--admin-link-text,var\(--primary\)\)\]/);
  assert.match(multi,/selected && "bg-primary-soft font-semibold text-\[var\(--admin-link-text,var\(--primary\)\)\]"/);
  assert.match(multi,/aria-pressed=\{selected\}/);
  const rules = css.slice(css.indexOf("/* The brand blue is for solid actions"),css.indexOf('.admin-crm.dark [data-slot="select-content"],'));
  for (const slot of ["popover-content","select-content","dropdown-menu-content","dropdown-menu-sub-content","command"])
    assert.ok(rules.includes('[data-slot="'+slot+'"]'),slot);
  for (const state of ["hover:text-primary","focus:text-primary","focus-visible:text-primary"])
    assert.ok(rules.includes(state),state);
  assert.match(rules,/html\[data-admin-theme="dark"\]/);
  assert.match(rules,/color: var\(--admin-link-text\) !important/);
  assert.match(rules,/:not\(\[data-variant="destructive"\]\)/);
  assert.match(rules,/\[data-slot="command-item"\]\[data-selected="true"\]/);
  assert.ok((await transformWithEsbuild(multi,"AdminFilterMultiSelect.tsx",{loader:"tsx"})).code);
});


test("dropdowns and multiselects share the neutral input outline instead of legacy action blue",()=>{
 const css=read("src/styles/index.css");
 const multi=read("src/shared/ui/admin/AdminFilterMultiSelect.tsx");
 const form=read("src/shared/ui/admin/AdminFormControls.tsx");
 const legacy=css.slice(css.indexOf("/* Legacy action compatibility"),css.indexOf("/* Explicit actions win"));
 assert.equal((legacy.match(/:not\([^\n]*\.admin-input[^\n]*\):is\(/g)||[]).length,10);
 assert.match(multi,/className=\{cn\(\s*INPUT,/);
 assert.match(form,/<SelectTrigger className=\{cn\(INPUT,/);
 const fields=css.slice(css.indexOf("/* Field controls are not outline action buttons"));
 assert.match(fields,/--admin-field-border: rgba\(148, 163, 184, 0\.22\)/);
 for(const marker of ["button.admin-input",'button[role="combobox"]','[data-slot="select-trigger"]','button[aria-haspopup="listbox"]','[aria-invalid="true"]'])assert.ok(fields.includes(marker),marker);
 assert.match(fields,/border-color: var\(--admin-field-border\) !important/);
 assert.match(fields,/border-color: var\(--admin-field-border-hover\) !important/);
 assert.doesNotMatch(fields,/--admin-button-blue-border/);
});


test("compact search is horizontal only on desktop and uses neutral field outlines",async()=>{
 const switcher=read("src/shared/ui/admin/AdminMobileSearchSwitch.tsx");
 const css=read("src/styles/index.css");
 const filters=read("src/features/orders/presentation/OrdersFilters.tsx");
 assert.match(switcher,/admin-input admin-search-mode-trigger/);
 assert.match(switcher,/shadow-none/);
 assert.doesNotMatch(switcher,/shadow-sm|hover:border-primary|focus:ring-primary/);
 assert.match(css,/@media \(min-width: 1024px\) and \(pointer: fine\)/);
 assert.match(css,/grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
 assert.match(switcher,/<AdminFieldLabel label="Buscar por" htmlFor=\{triggerId\}/);
 assert.match(switcher,/id=\{triggerId\}/);
 assert.doesNotMatch(switcher,/>Buscar por:<\/span>/);
 assert.match(css,/grid-template-columns: minmax\(0, 1fr\)/);
 assert.match(css,/input\.admin-input, textarea\.admin-input/);
 assert.match(filters,/admin-search-composite/);
 assert.doesNotMatch(filters,/focus-within:border-primary/);
 assert.ok((await transformWithEsbuild(switcher,"AdminMobileSearchSwitch.tsx",{loader:"tsx"})).code);
});

test("table legend selection is accessible, remains visible while loading and for empty results, and uses complete filtered data",async()=>{
 const legend=read("src/shared/ui/admin/AdminProgressiveTable.tsx");
 const table=read("src/features/orders/presentation/OrdersTable.tsx");
 const workspace=read("src/features/orders/presentation/OrdersListWorkspace.tsx");
 const monitor=read("src/features/orders/presentation/UnionOrderMonitor.tsx");
 const repository=read("src/features/orders/infrastructure/union-order-monitor.repository.ts");
 const fleet=read("src/features/field-tracking/presentation/FleetWorkspace.tsx");
 const jobs=read("src/features/field-tracking/presentation/LogisticsJobsWorkspace.tsx");
 const sql=read("supabase/migrations/20261214211000_monitor_multi_status_legend.sql");
 assert.match(legend,/aria-pressed=\{selected\}/);
 assert.match(legend,/border-primary bg-primary-soft text-/);
 assert.match(table,/legend=\{<div/);
 assert.doesNotMatch(table,/legend=\{!loading/);
 assert.ok(table.indexOf("legend={<div") < table.indexOf("loading ? <OrdersTableSkeleton contentOnly"));
 assert.match(table,/selectedStatusIds\.includes\(id\)/);
 assert.match(workspace,/setSelectedStatusIds\(current=>current\.includes\(value\)\?current\.filter/);
 assert.match(workspace,/selectedStatusIds=\{selectedStatusIds\}/);
 assert.match(monitor,/statusIds:monitorStatusIds/);
 assert.match(repository,/p_status_ids: input\.statusIds/);
 assert.match(sql,/service_order\.status_id = any\(p_status_ids\)/);
 assert.match(sql,/private\.has_platform_permission\('orders\.monitor\.view'\)/);
 assert.ok(sql.indexOf("service_order.status_id = any(p_status_ids)")<sql.indexOf("limit v_page_size"));
 assert.match(fleet,/visibleShifts\.slice\(0,journeyLimit\)/);
 assert.match(jobs,/legendKinds\.includes\(j\.kind\)/);
 for(const [name,source] of [["legend",legend],["table",table],["workspace",workspace],["monitor",monitor],["fleet",fleet],["jobs",jobs]]) {
   assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code,name);
 }
});
