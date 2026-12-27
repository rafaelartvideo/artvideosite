import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("Buscar OS oferece bairros, grade de três colunas e período em campo dividido", async () => {
  const panel = read("src/features/orders/presentation/OrdersFilters.tsx");
  const workspace = read("src/features/orders/presentation/OrdersListWorkspace.tsx");
  for (const [file, contents] of [["OrdersFilters.tsx", panel], ["OrdersListWorkspace.tsx", workspace]]) {
    assert.ok((await transformWithEsbuild(contents, file, { loader: "tsx" })).code.length > 0);
  }
  assert.match(panel, /case "neighborhoods": return <OrderFilterMultiSelect/);
  assert.match(panel, /label="Estados"/);
  assert.match(panel, /label="Cidades"/);
  assert.match(panel, /label="Bairros"/);
  assert.match(panel, /className="grid grid-cols-1 items-start gap-x-2 gap-y-3 sm:grid-cols-2 md:grid-cols-3"/);
  assert.doesNotMatch(panel, /xl:grid-cols-4/);
  assert.equal((panel.match(/<OrderDateRangeField dateFrom=\{dateFrom\}/g) || []).length, 2);
  assert.match(panel, /aria-label="Data inicial"/);
  assert.match(panel, /aria-label="Data final"/);
  assert.match(panel, /h-6 w-px shrink-0 bg-border/);
  assert.match(panel, /selectedNeighborhoodValues/);
  assert.match(panel, /selectedNeighborhoods\.length > 0/);
  assert.match(workspace, /onNeighborhoodSelect=/);
  assert.match(workspace, /onNeighborhoodRemove=/);
  assert.match(workspace, /neighborhoodOptions=\{neighborhoodFilterOptions\}/);
});

test("bairros filtram no Supabase antes da paginação, com estado do filtro em cache", async () => {
  const hook = read("src/features/orders/application/useOrderFilters.ts");
  const repo = read("src/features/orders/infrastructure/orders-filtered-page.repository.ts");
  for (const [file, contents] of [["useOrderFilters.ts", hook], ["orders-filtered-page.repository.ts", repo]]) {
    assert.ok((await transformWithEsbuild(contents, file, { loader: "ts" })).code.length > 0);
  }
  assert.match(hook, /listOrderNeighborhoodOptions\(organizationId!\)/);
  assert.match(hook, /selectedNeighborhoods:|selectedNeighborhoods,\n/);
  assert.match(hook, /neighborhoods: selectedNeighborhoods/);
  assert.match(hook, /setSelectedNeighborhoods\(\[\]\)/);
  assert.match(repo, /search_service_order_page_v3/);
  assert.match(repo, /search_service_order_page_ids_v5/);
  assert.equal(repo.split("p_neighborhoods: neighborhoods").length - 1, 2);
});

test("SQL garante bairros ligados a OS visíveis, normaliza UF e mantém paginação", () => {
  const filter = read("supabase/migrations-archive/20261103191500_order_neighborhood_multiselect_filter.sql");
  const aliases = read("supabase/migrations-archive/20261103192500_order_neighborhood_state_aliases.sql");
  assert.match(filter, /list_order_neighborhood_options_v1/);
  assert.match(filter, /access\.user_id is not null/);
  assert.match(filter, /access\.module_enabled/);
  assert.match(filter, /service_order\.service_neighborhood/);
  assert.match(filter, /public\.customer_addresses/);
  assert.match(filter, /neighborhood_filters/);
  assert.match(filter, /search_service_order_page_v3/);
  assert.match(filter, /limit greatest\(1, p_page_size\)/);
  assert.match(filter, /grant execute on function public\.list_order_neighborhood_options_v1\(uuid\) to authenticated/);
  assert.match(aliases, /normalize_order_filter_state_v1/);
  assert.match(aliases, /when 'sergipe' then 'se'/);
  assert.match(aliases, /coalesce\(btrim\(place\.city\),''\)/);
});


test("status multiselect inclui estados derivados sem criar status persistidos",async()=>{
  const panel=read("src/features/orders/presentation/OrdersFilters.tsx");
  const sql=read("supabase/migrations-archive/20261209155735_order_lifecycle_status_filters.sql");
  const repo=read("src/features/orders/infrastructure/orders-filtered-page.repository.ts");
  const options=[["001","Retorno"],["002","Equipamento pendente"],["003","Solucionada"],["004","Não solucionável"]];
  for(const [suffix,label] of options){
    const id="f0000000-0000-4000-8000-000000000"+suffix;
    assert.ok(panel.includes(id)&&panel.includes(label)&&sql.includes(id));
  }
  assert.equal(panel.split("...lifecycleStatusOptions]").length-1,2);
  assert.match(sql,/service_order.return_root_id is not null/);
  assert.match(sql,/service_order.equipment_received_at is null/);
  assert.match(sql,/cardinality\(service_order.equipment_provisional_fields\)/);
  assert.match(sql,/service_order.is_solved is true/);
  assert.match(sql,/service_order.cannot_be_solved is true/);
  assert.match(sql,/service_order.status_id = any\(p_status_ids\)/);
  assert.match(sql,/found_count<>4/);
  assert.doesNotMatch(sql,/insert into public.order_statuses/i);
  assert.equal(repo.split("p_status_ids: input.statusIds").length-1,2);
  assert.ok((await transformWithEsbuild(panel,"OrdersFilters.tsx",{loader:"tsx"})).code);
});
