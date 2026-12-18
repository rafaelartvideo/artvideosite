import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("seções de produtos e certificado não ficam presas a altura fixa nem esticadas", async () => {
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  assert.ok((await transformWithEsbuild(modal, "OrderCompletionModal.tsx", { loader: "tsx" })).code);
  assert.match(modal, /grid min-w-0 items-start gap-4/);
  assert.match(modal, /<Section title="Produtos e serviços" className="self-start">/);
  assert.match(modal, /<Section title="Certificado de garantia" className="self-start">/);
  assert.doesNotMatch(modal, /h-\[360px\]/);
  assert.doesNotMatch(modal, /min-h-\[240px\]/);
});

test("extrato identifica responsável pela OS e autor da baixa sem deduzir nomes", async () => {
  const movements = read("src/features/finance/infrastructure/finance-movements.repository.ts");
  const types = read("src/features/finance/domain/finance.types.ts");
  const view = read("src/features/finance/presentation/FinanceMovementsSection.tsx");
  assert.ok((await transformWithEsbuild(movements, "finance-movements.repository.ts", { loader: "ts" })).code);
  assert.ok((await transformWithEsbuild(view, "FinanceMovementsSection.tsx", { loader: "tsx" })).code);
  assert.match(movements, /select\("id,financial_entry_id,created_by,settlement_status"\)/);
  assert.match(movements, /select\("id,completed_by,completed_at"\)/);
  assert.match(movements, /\.eq\("organization_id", org\)/);
  assert.match(movements, /actorNames\.get\(completedActorByOrder/);
  assert.match(movements, /actorNames\.get\(settlementActorById/);
  assert.match(movements, /\.from\("employees"\)\.select\("profile_id,full_name"\)/);
  assert.match(types, /completed_by_name\?: string \| null/);
  assert.match(types, /settlement_by_name\?: string \| null/);
  assert.match(view, /OS concluída por/);
  assert.match(view, /Baixa registrada por/);
  assert.match(view, /Não identificado/);
});

test("extrato e contas a receber mostram carregamento de anexo e prévia de imagem", async () => {
  const gallery = read("src/features/finance/presentation/FinanceOrderEvidenceGallery.tsx");
  const section = read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  assert.ok((await transformWithEsbuild(gallery, "FinanceOrderEvidenceGallery.tsx", { loader: "tsx" })).code);
  assert.ok((await transformWithEsbuild(section, "OrderCompletionPaymentSection.tsx", { loader: "tsx" })).code);
  assert.match(gallery, /createPortal\(<UnionWhatsAppMediaViewer/);
  assert.doesNotMatch(gallery, /<AdminDialog/);
  assert.match(gallery, /aria-label="Carregando arquivo"/);
  assert.match(gallery, /aria-label="Carregando miniatura"/);
  assert.match(gallery, /IntersectionObserver/);
  assert.match(gallery, /enabled:visible/);
  assert.match(gallery, /if\(!evidence\.length\)return null/);
  assert.match(gallery, /onLoad=\{\(\)=>setLoaded\(true\)\}/);
  assert.match(gallery, /onError=\{\(\)=>setFailed\(true\)\}/);
  assert.match(gallery, /animate-spin/);
  assert.match(section, /Consultando evidências/);
  assert.match(section, /documents.isPending && documents.isFetching/);
  assert.match(section, /Carregando prévia de/);
  assert.doesNotMatch(section, /Salvando as evidências da OS|Carregando comprovante e evidência de entrega/);
  assert.match(read("src/features/orders/presentation/OrderCompletionModal.tsx"), /loading=\{saving\}/);
});

test("extrato prepara dados antes de expandir, usa totais filtrados e três colunas",async()=>{
 const view=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const accounts=read("src/features/finance/presentation/FinanceAccountsSection.tsx");
 const sql=read("supabase/migrations-archive/20261208204202_finance_statement_filtered_totals.sql");
 assert.doesNotMatch(view,/movimentações registradas|accounts.slice\(0, 2\)/);
 assert.match(view,/get_financial_movement_totals_v1/);
 assert.match(view,/label:"Entradas"/);
 assert.match(view,/label:"Saídas"/);
 assert.match(view,/preparing=\{cancelOpen\?settlementDetails\.isPending:preparingStatement\}/);
 assert.match(view,/preparingStatement=Boolean\(selectedMovement&&/);
 assert.match(view,/preparingError=\{!cancelOpen&&statementError/);
 assert.match(view,/preparingText="Preparando extrato\.\.\."/);
 assert.match(view,/lg:grid-cols-3/);
 assert.match(view,/grid items-start gap-3 sm:grid-cols-2/);
 assert.match(view,/queryKeys.finance.attachments/);
 assert.match(sql,/access.user_id is not null/);
 assert.match(sql,/access.can_view/);
 assert.match(sql,/movement.organization_id = p_organization_id/);
 assert.match(sql,/sum\(amount\) filter\(where direction='credit'\)/);
 assert.match(sql,/sum\(amount\) filter\(where direction='debit'\)/);
 assert.match(accounts,/!editingWarrantyAccount&&<>/);
 assert.match(accounts,/>Salvar<\/AdminButton>/);
 assert.match(accounts,/\[&_th\]:uppercase/);
 for(const [name,source] of Object.entries({view,accounts}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});


test("extrato mostra desconto e acréscimos reais e não repete bruto, líquido e movimento",async()=>{
 const repository=read("src/features/finance/infrastructure/finance-movements.repository.ts");
 const view=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 assert.match(repository,/select\("id,financial_installment_id,payment_method_name_snapshot,principal_amount,interest_amount,penalty_amount,other_additions,discount_amount,gross_amount,fee_amount,net_amount,settlement_status,created_at"\)/);
 assert.match(view,/label:"Desconto",value:settlement.discount_amount,negative:true/);
 assert.match(view,/label:"Juros",value:settlement.interest_amount/);
 assert.match(view,/label:"Multa",value:settlement.penalty_amount/);
 assert.match(view,/label:"Outros acréscimos",value:settlement.other_additions/);
 assert.match(view,/showMovementAmount&&/);
 assert.match(view,/Valor original da baixa/);
 assert.match(view,/moneyCents\(settlementDetails.data.fee_amount\)!==0/);
 assert.match(view,/moneyCents\(settlementDetails.data.net_amount\)!==moneyCents\(settlementDetails.data.gross_amount\)/);
 assert.match(view,/allocations.length>1\|\|moneyCents\(allocation.principal_amount\)/);
 assert.doesNotMatch(view,/>Valor bruto<\/dt>/);
 assert.ok((await transformWithEsbuild(view,"FinanceMovementsSection.tsx",{loader:"tsx"})).code);
});


test("datas da movimentação, registro da baixa e conclusão são distintas, sem criar meio-dia artificial",async()=>{
 const view=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const repository=read("src/features/finance/infrastructure/finance-movements.repository.ts");
 const completion=read("src/features/orders/application/useOrderCompletion.ts");
 const picker=read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
 const correction=read("src/features/finance/presentation/FinancePaymentCorrection.tsx");
 assert.match(view,/Data do recebimento/);
 assert.match(view,/Data do registro da baixa/);
 assert.match(view,/formatDateTime\(settlementDetails.data.created_at\)/);
 assert.match(view,/Data da conclusão/);
 assert.match(view,/formatDateTime\(selectedMovement.completed_at\)/);
 assert.match(repository,/net_amount,settlement_status,created_at"\)/);
 assert.doesNotMatch(completion,/T12:00:00/);
 assert.doesNotMatch(correction,/T12:00:00/);
 assert.doesNotMatch(picker,/label="Data e hora do recebimento"/);
 assert.match(completion,/occurred_at: null, \/\/ O banco usa o mesmo timestamp de completed_at/);
 assert.match(correction,/new Date\(r.received_at\).toISOString\(\)/);
 for(const [name,source] of Object.entries({view,completion,picker,correction,repository}))assert.ok((await transformWithEsbuild(source,name,{loader:name==="completion"||name==="repository"?"ts":"tsx"})).code);
});


test("conclusão usa o relógio do banco e quitação homogênea registra uma baixa com rateio",()=>{
 const sql=read("supabase/migrations-archive/20261216152348_order_completion_timestamp_and_grouped_settlement.sql");
 const dialog=read("src/features/finance/presentation/FinanceSettlementDialog.tsx");
 assert.match(sql,/jsonb_build_object\('occurred_at',v_completed_at\)/);
 assert.match(sql,/public.register_financial_bulk_settlement\(/);
 assert.match(sql,/count\(distinct \(p->>'payment_method_id',p->>'financial_account_id',\(p->>'occurred_at'\)::timestamptz\)\)/);
 assert.match(sql,/r.amount is distinct from o.amount/);
 assert.match(sql,/\(v_result->>'remaining'\)::numeric is distinct from 0/);
 assert.match(sql,/jsonb_build_array\(v_result\)/);
 assert.match(sql,/public.register_financial_settlement\(/);
 assert.match(dialog,/const unifiedPayment = settlementParts.length > 1/);
 assert.match(dialog,/paymentMethodFee\(gross,unifiedMethod.percentage_fee,unifiedMethod.fixed_fee\)/);
});
