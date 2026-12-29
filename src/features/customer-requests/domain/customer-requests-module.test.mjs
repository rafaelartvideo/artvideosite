import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read = path => readFileSync(new URL("../../../../" + path, import.meta.url), "utf8");
const migration = read("supabase/migrations-archive/20261015193000_customer_requests_independent_module.sql");

test("Pedidos Avulsos tem modulo comercial independente", () => {
  const navigation = read("src/features/admin-shell/navigation-config.ts");
  const partners = read("src/features/partner-companies/presentation/PartnerCompanyPermissionsSection.tsx");
  assert.match(navigation, /customerRequests: "customer_requests"/);
  assert.match(navigation, /customerRequests: "customer_requests\.view"/);
  assert.match(partners, /key: "customer_requests"[\s\S]*moduleKeys: \["customer_requests"\]/);
  assert.match(migration, /insert into public\.system_modules\(key,name,description,category,sort_order,is_active\)/);
  assert.match(migration, /when p_key like 'customer_requests\.%'/);
});
test("Modulo desligado impede leitura/escrita mesmo com permissao legada", () => {
  const repository = read("src/features/customer-requests/presentation/TabCustomerRequests.tsx");
  assert.match(repository, /hasPermission\("customer_requests\.create"\)/);
  assert.match(repository, /hasPermission\("customer_requests\.update"\)/);
  assert.match(migration, /private\.has_tenant_module_permission\(organization_id,'customer_requests','customer_requests\.view'\)/);
  assert.match(migration, /private\.has_tenant_module_permission\(organization_id,'customer_requests','customer_requests\.create'\)/);
  assert.match(migration, /private\.has_tenant_module_permission\(organization_id,'customer_requests','customer_requests\.update'\)/);
  assert.match(migration, /on conflict\(organization_id,module_key\) do nothing;/);
});
test("Cadastro rapido de clientes autorizado pelo modulo especifico", () => {
 const dialog = read("src/features/orders/presentation/QuickCustomerModal.tsx");
 assert.match(dialog,/allowCustomerRequests = false/);
 assert.match(dialog,/hasPermission\("customer_requests\.create"\)/);
 assert.match(migration,/create policy customers_customer_requests_create/);
 assert.match(migration,/create policy customer_addresses_customer_requests_create/);
});

test("Skeleton de Pedidos Avulsos só existe na carga inicial sem dados; atualizações não remontam filtros/tabela", async () => {
  const source = read("src/features/customer-requests/presentation/TabCustomerRequests.tsx");
  assert.match(source, /const listQuery = useProgressiveItemsQuery\(\{/);
  assert.match(source, /placeholderData: \(previousData, previousQuery\) =>/);
  assert.match(source, /previousQuery\?\.queryKey\[2\] === activeOrganizationId/);
  assert.match(source, /\(!activeOrganizationId && authLoading\)/);
  assert.match(source, /listQuery\.isPending && !listQuery\.data/);
  assert.doesNotMatch(source, /setLoading\(true\)|setItems\(result\.items\)|\[loading, setLoading\]/);
  assert.match(source, /initialPageSize\(DEFAULT_ADMIN_PAGE_SIZE_OPTIONS, ADMIN_PAGE_SIZE_STORAGE_KEY, DEFAULT_ADMIN_PAGE_SIZE\)/);
  assert.match(source, /queryClient\.setQueriesData/);
  assert.match(source, /listQuery\.isError && !listQuery\.data/);
  const compiled = await transformWithEsbuild(source, "TabCustomerRequests.tsx", { loader: "tsx" });
  assert.ok(compiled.code.length > 0);
});


test("Pedidos avulsos: imagens por arquivo, câmera e QR no cadastro e detalhes", async () => {
 const tab = read("src/features/customer-requests/presentation/TabCustomerRequests.tsx");
 const picker = read("src/features/customer-requests/presentation/CustomerRequestImages.tsx");
 const repository = read("src/features/customer-requests/infrastructure/customer-requests.repository.ts");
 const mobile = read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
 const edge = read("supabase/functions/device-capture/index.ts");
 const migration = read("supabase/migrations/20261229123000_customer_request_images.sql");
 assert.match(tab, /<RequestImagePicker files=\{images\}/);
 assert.match(tab, /<RequestSavedImages key=\{`\$\{detail.organization_id\}:\$\{detail.id\}`\}/);
 assert.match(tab, /savedRequestId \|\| await createCustomerRequest/);
 assert.match(tab, /await uploadRequestImage\(activeOrganizationId, requestId, draft\)/);
 assert.match(picker, /type="file" multiple accept=\{REQUEST_IMAGE_ACCEPT\}/);
 assert.match(picker, /capture="environment"/);
 assert.match(picker, /<DeviceCaptureBridge context="customer_request"/);
 assert.match(picker, /<OrderImageLightbox/);
 assert.match(repository, /createSignedUrls\(files, 600\)/);
 assert.match(repository, /upsert: false/);
 assert.match(mobile, /result.capture_context === "customer_request"/);
 assert.match(edge, /capture_context === "customer_request"\)return canCaptureCustomerRequest/);
 assert.match(edge, /"customer_requests.create"/);
 assert.match(edge, /"customer_requests.update"/);
 assert.match(migration, /'customer-request-images','customer-request-images',false/);
 assert.match(migration, /r.organization_id::text=\(storage.foldername\(name\)\)\[1\]/);
 assert.match(migration, /r.id::text=\(storage.foldername\(name\)\)\[2\]/);
 assert.match(migration, /as restrictive for all to anon/);
 assert.match(migration, /customer_request_images_read_guard/);
 for (const [name, source, loader] of [["tab.tsx",tab,"tsx"],["picker.tsx",picker,"tsx"],["repository.ts",repository,"ts"],["mobile.tsx",mobile,"tsx"],["edge.ts",edge,"ts"]]) {
   assert.ok((await transformWithEsbuild(source, name, { loader })).code);
 }
});

test("Detalhes de pedidos: ações no cabeçalho, envio imediato e exclusão autorizada", () => {
 const tab = read("src/features/customer-requests/presentation/TabCustomerRequests.tsx");
 const picker = read("src/features/customer-requests/presentation/CustomerRequestImages.tsx");
 const repo = read("src/features/customer-requests/infrastructure/customer-requests.repository.ts");
 const saved = picker.slice(picker.indexOf("export function RequestSavedImages"));
 assert.match(saved, /<Section title="Imagens" actions=/);
 assert.match(saved, /void saveLocal\(files.map/);
 assert.match(saved, /await uploadRequestImage\(organizationId, requestId, draft\)/);
 assert.match(saved, /onPhoto=\{\(file, _kind, _quoteItemId, eventId\) => saveCapture/);
 assert.match(saved, /<AdminSectionEmpty>Nenhuma imagem anexada/);
 assert.doesNotMatch(saved, /Anexar imagens|\(opcional\)|border-t/);
 assert.match(saved, /await deleteRequestImage\(organizationId, requestId, path\)/);
 assert.match(picker, /<Trash2 size=\{14\}/);
 assert.match(repo, /\.remove\(\[path\]\)/);
 assert.match(repo, /path.startsWith\(folder\)/);
 assert.match(tab, /min-w-0 lg:col-span-2">\s*<DetailValue title="Descrição"/);
});

test("Exclusão de fotos conserva isolamento multiempresa e guarda restritiva", () => {
 const sql = read("supabase/migrations/20261229130000_customer_request_images_delete.sql");
 assert.match(sql, /create policy customer_request_images_delete on storage.objects for delete to authenticated/);
 assert.match(sql, /alter policy customer_request_images_no_delete on storage.objects to authenticated/);
 assert.match(sql, /rename to customer_request_images_delete_guard/);
 assert.equal((sql.match(/r.organization_id::text=/g) || []).length, 2);
 assert.equal((sql.match(/r.id::text=/g) || []).length, 2);
 assert.equal((sql.match(/customer_requests.update/g) || []).length, 2);
});
