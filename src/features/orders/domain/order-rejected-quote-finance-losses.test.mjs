import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";
import { financeRoute } from "../../finance/domain/finance-foundation.mjs";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

test("financeiro abre a aba Perdas e preserva paginação sem baixar todas as propostas", async () => {
  assert.deepEqual(financeRoute("losses", null), { section:"losses", registry:null });
  const tab = read("src/features/finance/presentation/TabFinance.tsx");
  const labels = read("src/features/finance/presentation/FinanceSectionTabs.tsx");
  const losses = read("src/features/finance/presentation/FinanceLossesSection.tsx");
  assert.ok((await transformWithEsbuild(tab,"TabFinance.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(losses,"FinanceLossesSection.tsx",{loader:"tsx"})).code);
  assert.match(tab, /hasPermission\("finance\.reports\.view"\)\) sections\.push\("losses"\)/);
  assert.match(tab, /section === "losses" && <FinanceLossesSection \/>/);
  assert.match(labels, /losses: "Perdas"/);
  assert.match(losses, /get_financial_losses_summary_v1/);
  assert.match(losses, /\.range\(\(page-1\)\*pageSize,page\*pageSize-1\)/);
});

test("orçamento reprovado permite devolução documentada sem execução de reparo", async () => {
  const quote = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const dialog = read("src/features/orders/presentation/OrderTerminalExitDialog.tsx");
  const migration=read("supabase/migrations-archive/20261123095700_unify_signed_unrepaired_returns.sql");
  const page = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok((await transformWithEsbuild(quote,"OrderQuoteWorkspace.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(dialog,"OrderTerminalExitDialog.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(page,"OrderDetailsPage.tsx",{loader:"tsx"})).code);
  assert.doesNotMatch(quote, /Finalizar devolução/);
  assert.match(quote, /proposal\?\.status==="rejected" && !order\.completed_at/);
  assert.doesNotMatch(quote, /onRequestReturn/);
  assert.match(page, /setTerminalOutcome\(outcome\)/);
  assert.match(dialog, /completeOrderTerminalExit/);
  assert.match(dialog, /signedRequests/);
  assert.match(dialog, /attachOrderSituationDocument/);
  assert.match(migration, /revoke all on function public\.close_rejected_quote_return_v1/);
  assert.match(page, /DEVOLVIDA SEM REPARO/);
  assert.match(page, /signedReturnTerm/);
  assert.match(page, /regularizeLegacyReturn/);
  // A situação de avaliação não deve aparecer como ativa após fechar a devolução.
  assert.match(page, /!\(detail\.completed_at && detail\.closure_outcome === "rejected_quote_return"\)/);
  const table = read("src/features/orders/presentation/OrdersTable.tsx");
  assert.ok((await transformWithEsbuild(table,"OrdersTable.tsx",{loader:"tsx"})).code);
  assert.match(table, /const isRejectedQuoteReturnClosed/);
  assert.match(table, /order\.completed_at && order\.closure_outcome === "rejected_quote_return"/);
  assert.equal((table.match(/situationDisplay\(o\)/g)||[]).length,2);
  assert.match(table, /Última situação:/);
});

test("perdas preservam valor, motivo e versão sem criar título financeiro", () => {
  const loss = read("supabase/migrations-archive/20261117101700_finance_losses_quote_rejections.sql");
  const closure = read("supabase/migrations-archive/20261117101800_close_rejected_quote_return.sql");
  const details = read("supabase/migrations-archive/20261117102100_service_order_workspace_return_outcome.sql");
  assert.match(loss, /CREATE TABLE IF NOT EXISTS public\.financial_losses/);
  assert.match(loss, /source_id,quote_version/);
  assert.match(loss, /status='recovered'/);
  assert.match(loss, /status='superseded'/);
  assert.match(loss, /private\.has_effective_organization_permission\(organization_id,'finance\.reports\.view'\)/);
  assert.match(closure, /close_rejected_quote_return_v1/);
  assert.match(closure, /new\.closure_outcome='rejected_quote_return'/);
  assert.match(closure, /Anexe a evidência de entrega/);
  assert.match(closure, /v_quote\.status<>'rejected'/);
  assert.doesNotMatch(closure, /insert into public\.financial_entries/i);
  assert.match(details, /'closure_outcome', so\.closure_outcome/);
});

test("perdas consolida reprovação com encerramento antes de filtrar e mantém registros originais",async()=>{
 const sql=read("supabase/migrations-archive/20261208203531_finance_loss_merge_terminal_quote.sql");
 const view=read("src/features/finance/presentation/FinanceLossesSection.tsx");
 const tabs=read("src/features/finance/presentation/FinanceSectionTabs.tsx");
 const tab=read("src/features/finance/presentation/TabFinance.tsx");
 assert.match(sql,/security_invoker=true/);
 assert.match(sql,/q.organization_id=e.organization_id and q.service_order_id=e.service_order_id/);
 assert.match(sql,/q.occurred_at<=e.confirmed_at/);
 assert.match(sql,/where not exists\(select 1 from paired/);
 assert.match(sql,/coalesce\(l.amount,0::numeric\(14,2\)\)/);
 assert.match(sql,/from public.finance_losses_unified_v1/);
 assert.doesNotMatch(sql,/delete from public\.financial_losses|insert into public\.financial_movements/i);
 assert.match(view,/<AdminSearchPanel title="Buscar perdas"/);
 assert.match(view,/<FinanceTableRow/);
 assert.match(view,/<th className="text-left">OS<\/th><th className="text-left">Cliente<\/th>/);
 assert.doesNotMatch(view,/>Visualizar<\/AdminButton>|Sem baixa/);
 assert.match(view,/STATUS_TONE_CLASSES\[LOSS_TONES/);
 assert.match(view,/aria-pressed=\{metricFilter===metric.id\}/);
 assert.match(view,/listQuery.isPlaceholderData/);
 assert.match(view,/quote_loss_id/);
 assert.match(tabs,/countSize="md"/);
 assert.match(tabs,/id==="accounts"\?undefined/);
 assert.match(tabs,/id==="movements"\?"progress"/);
 assert.match(tabs,/id==="losses"\|\|id==="cancelled"\?"danger"/);
 assert.match(tab,/lossesCount/);
 for(const [name,source] of Object.entries({view,tabs,tab}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});


test("detalhes das perdas apresentam proposta, autoria e valor renegociado sem modificar estados",async()=>{
  const losses=read("src/features/finance/presentation/FinanceLossesSection.tsx");
  const quote=read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  assert.match(quote,/>Preço unitário<\/th>\s*<th[^>]*>Custo adicional<\/th>\s*<th[^>]*>Subtotal<\/th>/);
  assert.match(quote,/formatCurrency\(Number\(item.additional_cost\|\|0\)\)/);
  assert.match(losses,/title=\{<span[\s\S]*?<FinanceServiceOrderLink orderId=\{selected.service_order_id\}/);
  assert.doesNotMatch(losses,/label="Abrir ordem de serviço em nova aba"/);
  assert.match(losses,/titleAccessory=\{isTerminalLoss\(selected\)\?<Popover>/);
  assert.match(losses,/Date.parse\(quote.updated_at\)===Date.parse\(rejectedAt\)/);
  assert.match(losses,/version\?\.submitted_by/);
  assert.match(losses,/Valor aprovado na renegociação/);
  assert.match(losses,/text-center text-xs text-muted-foreground">Nenhuma peça com saída rastreada nesta OS/);
  assert.match(losses,/confirmed: \{ label: "Perda confirmada"/);
  for(const [name,source] of [["FinanceLossesSection.tsx",losses],["OrderQuoteWorkspace.tsx",quote]])assert.ok((await transformWithEsbuild(source,name,{loader:"tsx"})).code.length>0);
});
