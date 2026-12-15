import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("modal de aprovação abre imediatamente e mantém a validação dos itens antes de confirmar", async () => {
  const ui = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  assert.ok((await transformWithEsbuild(ui, "OrderQuoteWorkspace.tsx", { loader: "tsx" })).code);
  assert.match(ui, /approve: "Confirmar"/);
  assert.doesNotMatch(ui, /approve: "Confirmar aprovação"/);
  assert.match(ui, /enabled: Boolean\(org && orderId && canEdit && proposal\?\.status==="awaiting_approval"/);
  assert.match(ui, /staleTime: 30_000/);
  assert.doesNotMatch(ui, /description=\{confirmationAction==="approve" && executionItemsLoading \? undefined/);
  assert.doesNotMatch(ui, /footer=\{confirmationAction==="approve" && executionItemsLoading \? undefined/);
  assert.doesNotMatch(ui, /\(busy \|\| \(confirmationAction==="approve" && executionItemsLoading\)\)/);
  assert.match(ui, /if\(action==="approve" && \(executionItemsLoading \|\| !executionQuery\.data \|\| executionItemsError/);
  assert.match(ui, /confirmationAction==="approve" && \(executionItemsLoading \|\| !executionQuery\.data \|\| Boolean\(executionItemsError\)/);
  assert.match(ui, /\(confirmationAction==="submit" \|\| confirmationAction==="approve"\) && <div/);
  assert.doesNotMatch(ui, /Consultando itens da execução/);
});

test("aprovação mostra produtos e serviços diretamente na subseção da OS", async () => {
  const quote = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok((await transformWithEsbuild(details, "OrderDetailsPage.tsx", { loader: "tsx" })).code);
  assert.match(quote, /proposal\?\.status==="approved" && <OrderProductsServicesSection/);
  assert.doesNotMatch(quote, /aria-label="Produtos e serviços da OS"/);
  assert.match(quote, /<OrderProductsServicesSection\s+order=\{order\} canEdit=\{canEdit\}/);
  assert.match(quote, /onOverviewChange=\{onOverviewChange\}/);
  assert.match(details, /onOverviewChange=\{handleItemsOverviewChange\}/);
  // Depois da aprovação, a OS sai do modo de ações exclusivas do orçamento.
  assert.match(details, /quoteMode=\{quoteWorkflowEnabled && detailSection === "products-services" && !quoteExecutionAllowed\}/);
  assert.match(details, /quoteFooterHostId=\{quoteWorkflowEnabled && detailSection === "products-services" && !quoteExecutionAllowed/);
  const actions = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  // Descarte tem finalização própria e não oferece a ação "Solucionar OS".
  assert.match(actions, /const canResolve = !awaitingExit && !isDisposal && !quoteMode && quoteExecutionAllowed/);
  assert.match(actions, /const canComplete = !awaitingExit && !quoteMode && hasPermission\("orders.complete"\)/);
  assert.match(actions, /\(isDisposal \|\| detail\.is_solved\)/);
  assert.doesNotMatch(quote, /showExecution|setShowExecution|Abrir produtos e serviços para execução/);
});

test("cards de execução reproduzem grade e preço do orçamento com progresso no rodapé", async () => {
  const execution = read("src/features/orders/presentation/OrderProductsServicesSection.tsx");
  const proposal = read("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
  assert.ok((await transformWithEsbuild(execution, "OrderProductsServicesSection.tsx", { loader: "tsx" })).code);
  assert.match(proposal, /xl:grid-cols-2/);
  assert.match(execution, /grid-cols-1 gap-3 p-3 sm:gap-4 sm:p-4 xl:grid-cols-2/);
  assert.match(execution, /<header className="flex min-w-0 items-center justify-between/);
  assert.match(execution, /h-5 w-px shrink-0 bg-border/);
  assert.match(execution, /Quantidade<\/span>/);
  assert.match(execution, /Preço unitário<\/span>/);
  assert.match(execution, /inputClassName=\{compact \? "py-2 text-center"/);
  assert.match(execution, /className=\{compact \? "text-center"/);
  assert.match(execution, /Custo adicional<\/span>/);
  assert.match(execution, /<footer className="border-t border-border bg-muted\/20/);
  assert.match(execution, /: renderTaskProgress\(item\)/);
  assert.match(execution, /renderStatusTag\(item\)/);
  assert.match(execution, /renderTaskDetails\(item\)/);
  assert.match(execution, /Produto registrado na OS · acompanhamento técnico não aplicável/);
  assert.match(execution, /aria-valuenow=\{progress\}/);
});


test("confirmações do orçamento não usam fade nem animação de conteúdo",async()=>{
  const ui=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const layout=read("src/shared/ui/admin/AdminLayout.tsx");
  const css=read("src/styles/index.css");
  assert.ok((await transformWithEsbuild(ui,"OrderQuoteWorkspace.tsx",{loader:"tsx"})).code);
  assert.match(ui,/open=\{Boolean\(confirmationAction\)\}\s+disableAnimation/);
  assert.doesNotMatch(ui,/AnimatePresence|motion\.div|initial=\{\{|animate=\{\{|exit=\{\{/);
  assert.match(layout,/className=\{cn\(\s*"admin-crm z-\[150\][^"]*"\s*,\s*showPreparation[^\n]*\n\s*disableAnimation && "admin-dialog-no-animation"/);
  assert.match(layout,/overlayClassName=\{cn\("admin-dialog-overlay", disableAnimation && "admin-dialog-no-animation"/);
  assert.match(css,/\.admin-dialog-no-animation\s*\{\s*animation:\s*none !important;/);
});
