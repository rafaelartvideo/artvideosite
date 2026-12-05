import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read = path => readFileSync(path, "utf8");
test("scroll progressivo compartilhado preserva cache por página e filtros do servidor", async () => {
  const hook = read("src/features/orders/application/useOrderFilters.ts");
  const ui = read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  const workspace = read("src/features/orders/presentation/OrdersListWorkspace.tsx");
  assert.match(hook, /const listPageSize = 30/);
  assert.match(hook, /useQueries\(/);
  assert.match(hook, /page: index \+ 2/);
  assert.match(hook, /progress.scope === listScope/);
  assert.match(hook, /pageCount < totalPages/);
  assert.match(hook, /new Map\(/);
  assert.match(hook, /\[listKey, \.\.\.additionalKeys\]/);
  assert.match(ui, /IntersectionObserver/);
  assert.match(ui, /observer.disconnect\(\)/);
  assert.match(ui, /loadMoreError/);
  assert.doesNotMatch(ui, /overflow-y-auto|max-h-/);
  assert.ok(ui.indexOf("{legend}") < ui.indexOf("{children}"));
  assert.match(table, /<AdminProgressiveTable/);
  assert.doesNotMatch(table, /<PaginationBar/);
  assert.match(workspace, /onLoadMore=\{filters.loadMore\}/);
  assert.match(workspace, /topPagination=\{<PaginationBar/);
  for (const [name, source] of [["useOrderFilters.ts", hook], ["AdminProgressiveTable.tsx", ui], ["OrdersTable.tsx", table], ["OrdersListWorkspace.tsx", workspace]]) {
    assert.ok((await transformWithEsbuild(source, name, { loader: name.endsWith(".tsx") ? "tsx" : "ts" })).code);
  }
});
