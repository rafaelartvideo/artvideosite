import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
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


test("tabela progressiva acompanha o scroll externo e volta ao topo pela esquerda", () => {
  const ui = read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.match(ui, /findScrollRoot\(node\)/);
  assert.match(ui, /target\.addEventListener\("scroll", update, \{ passive: true \}\)/);
  assert.match(ui, /target\.removeEventListener\("scroll", update\)/);
  assert.match(ui, /const view = node\.ownerDocument\.defaultView \?\? window;/);
  assert.match(ui, /\(root \?\? view\)\.scrollTo\(\{ top: 0, behavior \}\)/);
  assert.match(ui, /prefers-reduced-motion/);
  assert.match(ui, /sticky bottom-4 z-20 h-0/);
  assert.ok(ui.indexOf("</AdminCard>") < ui.indexOf("sticky bottom-4"));
  const overlay = ui.slice(ui.indexOf("</AdminCard>"));
  assert.doesNotMatch(overlay, /bg-background|h-16|pb-2 pt-3/);
  assert.match(overlay, /pointer-events-auto absolute bottom-0 left-3 grid size-9 place-items-center rounded-full/);
  assert.match(overlay, /border border-current/);
  assert.match(overlay, /admin-back-to-top-button/);
  assert.doesNotMatch(overlay, /--admin-button-border/);
  assert.match(overlay, /focus-visible:outline-current/);
  assert.doesNotMatch(overlay, /admin-menu-active-marker/);
  assert.match(ui, /showBackToTop && loadedCount > 0/);
  assert.match(ui, /<ChevronUp size=\{20\} strokeWidth=\{2.5\} className="admin-back-to-top-arrow" aria-hidden="true"\/>/);
  assert.match(ui, /aria-label="Voltar ao topo"/);
});


test("seta de retorno ao topo salta discretamente sem mover o botão", () => {
  const css = read("src/styles/index.css");
  const ui = read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.match(css, /\.admin-crm\[data-admin-floating-panel="true"\],\s*\.admin-crm \.admin-back-to-top-button \{[^}]*border-color: var\(--primary\) !important;/);
  assert.match(css, /\.dark \.admin-crm \.admin-back-to-top-button \{[^}]*border-color: var\(--primary-light\) !important;/);
  assert.match(css, /\.admin-crm \.admin-back-to-top-button \{\s*color: var\(--primary\) !important;/);
  assert.match(css, /\.dark \.admin-crm \.admin-back-to-top-button \{\s*color: var\(--primary-light\) !important;/);
  assert.match(css, /@keyframes admin-back-to-top-hop/);
  assert.match(css, /translateY\(-3px\)/);
  assert.match(css, /animation: admin-back-to-top-hop 3\.2s ease-in-out 3;/);
  assert.match(css, /button:is\(:hover, :focus-visible, :active\) > \.admin-back-to-top-arrow \{\s*animation: none;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.admin-back-to-top-arrow \{ animation: none; \}/);
  assert.doesNotMatch(ui, /className="pointer-events-auto[^"]*admin-back-to-top-arrow/);
});


test("tabela compartilhada exibe total do filtro e carregados antes dos registros", () => {
  const ui = read("src/shared/ui/admin/AdminProgressiveTable.tsx");
  assert.ok(ui.indexOf("Total do filtro:") < ui.indexOf("{children}"));
  assert.ok(ui.indexOf("{legend}") < ui.indexOf("Total do filtro:"));
  assert.match(ui, /loadedCount\.toLocaleString\("pt-BR"\)/);
  assert.match(ui, /hasActiveFilters &&/);
});
