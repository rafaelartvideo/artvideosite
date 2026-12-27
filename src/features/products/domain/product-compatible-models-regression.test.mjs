import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("cadastro de produtos inclui modelos de aparelhos na aba Geral", async () => {
  const page = read("src/features/products/presentation/TabProducts.tsx");
  const editor = read("src/features/products/presentation/ProductCompatibleModelsEditor.tsx");
  for (const [name,code] of [["TabProducts.tsx",page],["ProductCompatibleModelsEditor.tsx",editor]]) {
    assert.ok((await transformWithEsbuild(code,name,{loader:"tsx"})).code.length>100,name);
  }
  assert.match(page, /<TabsContent value="general"/);
  assert.doesNotMatch(page, /<TabsContent value="relationships"/);
  assert.match(page, /Modelos de aparelhos compatíveis/);
  assert.match(page, /Ajuda sobre modelos de aparelhos compatíveis/);
  assert.match(page, /<ProductCompatibleModelsEditor/);
  assert.match(page, /getProductCompatibleModels\(activeOrganizationId, product\.id\)/);
  assert.match(page, /replaceProductCompatibleModels\(activeOrganizationId, savedProductId,/);
  assert.match(page, /if \(compatibleModelsChanged && !compatibleModelsLoaded\)/);
  assert.match(editor, /Herdar modelos compatíveis do produto principal/);
  assert.match(editor, /Modelos compatíveis/);
  assert.match(editor, /Adicionar modelos/);
  assert.match(editor, /split\(\/\[;\\n,\]\+\/\)/);
});

test("detalhes do estoque, da Vitrine e do PDV exibem a lista reutilizável", async () => {
  const paths = [
    "src/features/products/presentation/CompatibleDeviceModelsList.tsx",
    "src/features/products/presentation/InventoryProductDetailsDialog.tsx",
    "src/features/sales/presentation/SalesProductDetailsDialog.tsx",
    "src/features/pdv/presentation/PdvSaleWorkspace.tsx",
  ];
  for (const path of paths) {
    const ui = read(path);
    assert.ok((await transformWithEsbuild(ui,path,{loader:"tsx"})).code.length>100,path);
    assert.ok(ui.includes("CompatibleDeviceModelsList"),path);
  }
  const storefront = read("src/features/sales/presentation/TabSales.tsx");
  assert.match(storefront, /listCompatibleModelsForProducts\(organizationId,\s*catalogProductIds\)/);
  assert.match(storefront, /deviceModels\[0\]\.brand/);
  const pdv = read(paths[3]);
  assert.match(pdv, /listCompatibleModelsForProducts\(organizationId, foundProductIds\)/);
  assert.match(pdv, /modelsByProduct\.get\(product\.product_id\)/);
  const sales = read(paths[2]);
  assert.match(sales, /getSalesProductDetails\(organizationId,\s*product\.product_id\)/);
  assert.match(sales, /gallery_media_ids/);
  assert.match(sales, /variant_attributes/);
  assert.match(sales, /<CompatibleDeviceModelsList models=\{models\.data\}/);
});

test("banco isola modelos por empresa e permite busca por modelo no PDV e em Vendas", () => {
  const sql = read("supabase/migrations-archive/20261108111500_product_device_compatible_models.sql");
  for (const token of [
    "public.product_device_compatible_models",
    "public.product_device_compatible_settings",
    "enable row level security",
    "private.effective_device_compatible_models_v1",
    "public.list_product_device_compatible_models_v1",
    "public.replace_product_device_compatible_models_v1",
    "public.get_product_device_compatible_models_v1",
    "private.product_device_model_search_match_v1",
    "public.search_sales_products_v1",
    "public.search_pdv_products_v1",
    "inventory.update",
    "pdv.sales.create",
    "sales.view",
  ]) assert.ok(sql.includes(token),token);
  assert.ok(sql.includes("p.organization_id=p_organization_id"));
  assert.ok(sql.includes("variation_product_id=r.id"));
  assert.ok(sql.includes("not exists (select 1 from public.product_device_compatible_models own"));
  assert.ok(sql.includes("v_parent is not null"));
  assert.ok(sql.includes("grant execute on function public.list_product_device_compatible_models_v1"));
  assert.doesNotMatch(sql, /grant (select|insert|update|delete) on public\.product_device_compatible_models to authenticated/);
});

test("Vitrine consulta detalhes comerciais sem expor custos", () => {
  const sql=read("supabase/migrations-archive/20261108113000_sales_product_details_v1.sql");
  assert.match(sql,/get_sales_product_details_v1/);
  assert.match(sql,/private\.has_tenant_module_permission\(p_organization_id,'sales','sales\.view'\)/);
  assert.match(sql,/variant_attributes/);
  assert.match(sql,/gallery_media_ids/);
  assert.doesNotMatch(sql,/average_cost|purchase_price|internal_notes/);
});

test("configurações do estoque são persistidas por empresa e alimentam os seletores do cadastro", async () => {
  const sql = read("supabase/migrations-archive/20261110190000_inventory_catalog_taxonomy.sql");
  const repo = read("src/features/products/infrastructure/inventory-catalog-settings.repository.ts");
  const dialog = read("src/features/products/presentation/InventoryCatalogSettingsDialog.tsx");
  const page = read("src/features/products/presentation/TabProducts.tsx");
  const editor = read("src/features/products/presentation/ProductCompatibleModelsEditor.tsx");
  const productRepo = read("src/features/products/infrastructure/products.repository.ts");
  for (const [name, source, loader] of [
    ["InventoryCatalogSettingsDialog.tsx", dialog, "tsx"],
    ["TabProducts.tsx", page, "tsx"],
    ["ProductCompatibleModelsEditor.tsx", editor, "tsx"],
    ["inventory-catalog-settings.repository.ts", repo, "ts"],
    ["products.repository.ts", productRepo, "ts"],
  ]) assert.ok((await transformWithEsbuild(source, name, { loader })).code);
  for (const item of ["public.product_subcategories", "public.inventory_device_types",
    "public.inventory_device_brands", "products_subcategory_org_fk",
    "enable row level security", "save_inventory_item_unified_v7"]) assert.ok(sql.includes(item), item);
  assert.ok(repo.includes("organization_id"));
  assert.ok(dialog.includes("Configurações do Estoque"));
  assert.ok(dialog.includes("Subcategorias"));
  assert.ok(dialog.includes("Marcas de aparelho"));
  assert.ok(page.includes('label="Subcategoria"'));
  assert.ok(page.includes('subcategory_id: form.subcategory_id || null'));
  assert.ok(page.includes("InventoryCatalogSettingsDialog"));
  assert.ok(page.includes("deviceTypes={catalogSettings?.deviceTypes || []}"));
  assert.ok(page.includes("deviceBrands={catalogSettings?.deviceBrands || []}"));
  assert.ok(page.includes("Ajuda sobre códigos relacionados"));
  assert.ok(editor.includes("CatalogSearchSelect"));
  assert.ok(read("src/shared/ui/admin/CatalogCombobox.tsx").includes("max-h-40 overflow-y-auto"));
  assert.ok(!editor.includes("Informe os aparelhos nos quais"));
  assert.ok(productRepo.includes('save_inventory_item_unified_v7'));
});


test("estoque cria subcategoria, tipo e marca de aparelho diretamente nos seletores", async () => {
  const page=read("src/features/products/presentation/TabProducts.tsx");
  const editor=read("src/features/products/presentation/ProductCompatibleModelsEditor.tsx");
  for(const [name,source] of [["page",page],["editor",editor]]) assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
  assert.match(page,/aria-label="Nova subcategoria"/);
  assert.match(page,/createQuickCatalogOption\("subcategory", masterDataName, parentId\)/);
  assert.match(page,/subcategory_id: item.id/);
  assert.match(page,/queryClient.setQueryData<InventoryCatalogSettings>/);
  assert.match(page,/canCreateDeviceType=\{canManageCategories \|\| canEdit\}/);
  assert.match(page,/canCreateDeviceBrand=\{canManageBrands \|\| canEdit\}/);
  assert.match(editor,/aria-label="Novo tipo de aparelho"/);
  assert.match(editor,/aria-label="Nova marca de aparelho"/);
  assert.match(editor,/onCreateCatalogOption\(quickKind, quickName\)/);
  assert.match(editor,/setDeviceType\(item.name\); else setBrand\(item.name\)/);
});


test("modelos compatíveis são opcionais e somente alterações explícitas são persistidas", () => {
  const page=read("src/features/products/presentation/TabProducts.tsx");
  assert.match(page,/if \(editItem \? compatibleModelsChanged : compatibleModels.length > 0 \|\| compatibleModelsInherited\) \{\s*try \{\s*await replaceProductCompatibleModels/);
  assert.match(page,/onChange=\{models => \{ setCompatibleModels\(models\); setCompatibleModelsChanged\(true\); \}\}/);
  assert.match(page,/onInheritedChange=\{inherited => \{ setCompatibleModelsInherited\(inherited\); setCompatibleModelsChanged\(true\); \}\}/);
  assert.doesNotMatch(page,/Aguarde a consulta dos modelos compatíveis antes de salvar/);
  assert.match(page,/setCompatibleModelsLoadError\(true\)/);
});


test("estoque usa o mesmo combobox local da Nova OS nos seletores de cadastro",async()=>{
  const page=read("src/features/products/presentation/TabProducts.tsx");
  const editor=read("src/features/products/presentation/ProductCompatibleModelsEditor.tsx");
  const settings=read("src/features/products/presentation/InventoryCatalogSettingsDialog.tsx");
  const shared=read("src/shared/ui/admin/CatalogCombobox.tsx");
  const quick=read("src/features/orders/presentation/OrderQuickCreateModals.tsx");
  for(const [name,source] of [["page",page],["editor",editor],["settings",settings],["shared",shared],["quick",quick]]) assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
  assert.match(page,/<InventorySearchSelect\s+label="Categoria"\s+value=\{form.category_id\}/);
  assert.match(page,/<InventorySearchSelect\s+label="Subcategoria"/);
  assert.match(page,/<InventorySearchSelect\s+label="Marca"/);
  assert.match(editor,/<CatalogSearchSelect label="Tipo de aparelho"/);
  assert.match(editor,/<CatalogSearchSelect label="Marca do aparelho"/);
  assert.match(settings,/<CatalogSearchSelect label="Categoria principal"/);
  assert.match(shared,/selectionOnly allowCreate=\{false\}/);
  assert.match(shared,/allowClear=\{Boolean\(empty\)&&!required\}/);
  assert.match(shared,/normalizeCatalogValue\(option.name\).includes\(query\)/);
  assert.doesNotMatch(shared,/supabase\.|await |fetch\(/);
});


test("detalhes do estoque mostram o autor original sem consultar a lista inteira de funcionários", async () => {
  const ui=read("src/features/products/presentation/InventoryProductDetailsDialog.tsx");
  const repo=read("src/features/products/infrastructure/products.repository.ts");
  assert.ok((await transformWithEsbuild(ui,"InventoryProductDetailsDialog.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(repo,"products.repository.ts",{loader:"ts"})).code);
  assert.match(ui,/label="Cadastrado em"/);
  assert.match(ui,/label="Cadastrado por"/);
  assert.match(ui,/getProductCreatorName\(organizationId, id!\)/);
  assert.match(ui,/enabled: Boolean\(view === "details" && organizationId && id && product\?\.created_by\)/);
  const creator=repo.slice(repo.indexOf("export async function getProductCreatorName"),repo.indexOf("export async function saveCompleteProduct"));
  assert.match(creator,/\.select\("created_by"\)\.eq\("organization_id", organizationId\)\.eq\("id", productId\)/);
  assert.match(creator,/\.eq\("id", product.created_by\)/);
  assert.match(creator,/\.eq\("organization_id", organizationId\)\.eq\("profile_id", product.created_by\)/);
  assert.doesNotMatch(creator,/updated_by/);
});

test("configuração de estoque oferece ações de classificação com exclusão protegida", async () => {
  const ui=read("src/features/products/presentation/InventoryCatalogSettingsDialog.tsx");
  const repo=read("src/features/products/infrastructure/inventory-catalog-settings.repository.ts");
  const page=read("src/features/products/presentation/TabProducts.tsx");
  const sql=read("supabase/migrations-archive/20261126113300_inventory_catalog_classification_safe_delete.sql");
  assert.ok((await transformWithEsbuild(ui,"InventoryCatalogSettingsDialog.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(repo,"inventory-catalog-settings.repository.ts",{loader:"ts"})).code);
  for (const token of ["<AdminActiveStateButton", "<Trash2", "<ConfirmDialog", 'canDeleteClassifications &&', 'deleteInventoryCatalogClassification(organizationId, target.kind, target.id)', '(Inativa)']) assert.ok(ui.includes(token),token);
  assert.ok(page.includes('canDeleteClassifications={hasPermission("inventory.categories.manage")}'));
  assert.ok(repo.includes('supabase.rpc("delete_inventory_catalog_classification"'));
  for (const token of ["auth.uid() is null", "inventory.categories.manage", "organization_id=p_organization_id and id=p_id for update", "public.products where category_id=p_id", "public.product_subcategories where category_id=p_id", "public.products where subcategory_id=p_id", "security invoker", "from public, anon, authenticated"]) assert.ok(sql.includes(token),token);
});

test("modelos compatíveis usam input padrão e botão Estilo 3 alinhados", async () => {
  const ui = read("src/features/products/presentation/ProductCompatibleModelsEditor.tsx");
  assert.ok((await transformWithEsbuild(ui, "ProductCompatibleModelsEditor.tsx", { loader: "tsx" })).code);
  assert.ok(ui.includes('<FInput label="Modelos compatíveis"'));
  assert.ok(!ui.includes("<textarea"));
  assert.ok(ui.includes('className="flex min-w-0 items-end gap-2"'));
  assert.ok(ui.includes('variant="tertiary" disabled={disabled} onClick={addModels}'));
  assert.ok(ui.includes('className="h-[42px] shrink-0 justify-center"'));
  assert.ok(ui.includes('onPaste='));
  assert.ok(ui.includes('event.key === "Enter"'));
  assert.ok(ui.includes('modelInput.split('));
});
