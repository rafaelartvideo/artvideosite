import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("Concluir pela lista preserva a rota e carrega o detalhe real antes de abrir", async () => {
  const list = read("src/features/orders/presentation/TabOrders.tsx");
  const details = read("src/features/orders/application/useOrderDetails.ts");
  const modals = read("src/features/orders/presentation/OrderWorkflowModals.tsx");
  for (const [path, code] of [["TabOrders.tsx",list],["useOrderDetails.ts",details],["OrderWorkflowModals.tsx",modals]]) {
    const compiled = await transformWithEsbuild(code, path, { loader: "tsx" });
    assert.ok(compiled.code.length > 0);
  }
  assert.match(list, /const openCompletionFromList = \(order: any\) => \{[\s\S]*?setCompletionFromListId\(order\.id\);[\s\S]*?openFreshDetail\(order\);/);
  const onList = list.split("const openCompletionFromList = (order: any) => {")[1].split("\n  };")[0];
  assert.doesNotMatch(onList, /openRoutedDetail\(|onOrderRouteChange\(/);
  assert.match(list, /detail\?\.id !== completionFromListId\) return/);
  assert.match(list, /completionController\.openCompletion\(detail\)/);
  assert.match(list, /const detailPageVisible = Boolean\(detail && !completionFromListId/);
  assert.match(list, /<OrderDetailsPage[\s\S]*?visible=\{detailPageVisible\}/);
  assert.match(list, /<OrdersListWorkspace[\s\S]*?visible=\{[^\n]*Boolean\(completionFromListId\)/);
  assert.doesNotMatch(list, /\{completionFromListId && !completionFromListStarted && <AdminDialog/);
  assert.match(list, /completionPreparing=\{Boolean\(completionFromListId && !completionFromListReady\)\}/);
  assert.match(list, /completionFromListReady, setCompletionFromListReady/);
  assert.match(modals, /preparing=\{completionPreparing\}/);
  assert.match(details, /hydratedOrderId === selectedOrder\?\.id/);
});

test("tela de conclusão espera dados essenciais e mostra certificação na segunda coluna da seção de produtos e serviços", async () => {
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const compiled = await transformWithEsbuild(modal, "OrderCompletionModal.tsx", { loader: "tsx" });
  assert.ok(compiled.code.length > 0);
  assert.match(modal, /const preparingConclusion = preparing \|\| completion\.billingPreparing \|\| Boolean\(completion\.billingError\)/);
  assert.match(modal, /completion\.paymentProofRequirementLoading/);
  assert.match(modal, /preparingText="Preparando conclusão\.\.\."/);
  assert.match(modal, /<Section title="Produtos e serviços"/);
  assert.match(modal, /Certificado de garantia<\/p>/);
  assert.match(modal, /Nenhum produto ou serviço utilizado\./);
  assert.match(modal, /!hasServices && !hasProducts/);
  assert.match(modal, /<AdminSectionEmpty compact className="text-sm">/);
  assert.doesNotMatch(modal, /h-\[360px\]/);
  assert.match(modal, /hasServices \? "border-t border-border pt-2" : ""/);
  assert.doesNotMatch(modal, /Nenhum serviço foi adicionado à composição desta OS/);
});

test("lançamentos financeiros usam snapshots dos nomes reais dos serviços da OS", async () => {
  const ui = read("src/features/finance/presentation/FinanceEntrySourceBlock.tsx");
  const migration = read("supabase/migrations-archive/20261106200000_finance_order_service_titles_snapshot.sql");
  const compiled = await transformWithEsbuild(ui, "FinanceEntrySourceBlock.tsx", { loader: "tsx" });
  assert.ok(compiled.code.length > 0);
  assert.match(ui, /Array\.isArray\(source\.service_names\)/);
  assert.match(ui, /serviceNames\.join\(", "\)/);
  assert.match(migration, /before insert on public\.financial_entries/);
  assert.match(migration, /i\.item_type in \('service', 'custom_service'\)/);
  assert.match(migration, /update public\.financial_entries e/);
  assert.match(migration, /source_details = coalesce\(e\.source_details/);
});

test("falha ao preparar a conclusão mostra erro e permite tentar novamente sem trocar de rota", () => {
  const tab = read("src/features/orders/presentation/TabOrders.tsx");
  const details = read("src/features/orders/application/useOrderDetails.ts");
  assert.match(tab, /detailsController\.detailLoadError/);
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  assert.match(modal, /preparingError=\{preparingError \|\| completion\.billingError\}/);
  assert.match(tab, /onRetryCompletionPreparation=\{\(\) => \{/);
  assert.match(modal, /onRetryPreparing=\{onRetryPreparing \|\| \(\(\)=>/);
  assert.match(details, /detailLoadError: selectedOrderBelongsToOrganization \? detailQuery\.error : null/);
  assert.match(details, /retryDetailLoad: \(\) => detailQuery\.refetch\(\)/);
});

test("um único diálogo mantém Preparando conclusão sem remount ou segunda tela", () => {
  const list = read("src/features/orders/presentation/TabOrders.tsx");
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const modals = read("src/features/orders/presentation/OrderWorkflowModals.tsx");
  assert.doesNotMatch(list, /completionFromListId && !completionFromListStarted && <AdminDialog/);
  assert.match(list, /const \[completionFromListReady, setCompletionFromListReady\] = useState\(false\)/);
  assert.match(list, /completionController\.commercialItemsLoading \|\| completionController\.financeOptionsLoading/);
  assert.match(list, /\|\| completionController\.paymentProofRequirementLoading\) return/);
  assert.doesNotMatch(list, /completionController\.warrantyLoading \|\| completionController\.paymentProofRequirementLoading/);
  assert.match(list, /setCompletionFromListReady\(true\)/);
  assert.match(list, /completionPrepareError=/);
  assert.match(list, /onRetryCompletionPreparation=/);
  assert.match(list, /onCancelCompletionPreparation=/);
  assert.match(modals, /preparingError=\{completionPrepareError\}/);
  assert.match(modal, /if \(\(!completion\.open && !preparing\) \|\| \(!detail && !preparing\)\) return null;/);
  assert.match(modal, /const preparingConclusion = preparing \|\|/);
  assert.match(modal, /if \(preparingConclusion\) \{/);
  assert.match(modal, /preparingError=\{preparingError \|\| completion\.billingError\}/);
  assert.match(modal, /preparingText="Preparando conclusão\.\.\."/);
});

test("produtos e serviços mantêm a divisória, mas cada section tem altura do conteúdo", async () => {
  const modal = read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const transformed = await transformWithEsbuild(modal, "OrderCompletionModal.tsx", { loader: "tsx" });
  assert.ok(transformed.code.length);
  // Certificado de garantia fica dentro da seção, separado por barra vertical (como em "Cliente e resumo").
  assert.match(modal, /<Section title="Produtos e serviços">/);
  assert.match(modal, /Certificado de garantia<\/p>/);
  assert.match(modal, /xl:grid-cols-\[minmax\(0,1\.2fr\)_minmax\(280px,0\.8fr\)\]/);
  assert.match(modal, /xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0/);
  assert.doesNotMatch(modal, /h-\[360px\]/);
  assert.match(modal, /hasServices \? "border-t border-border pt-2" : ""/);
  assert.doesNotMatch(modal, /divide-y divide-border/);
  assert.doesNotMatch(modal, /Serviços registrados na composição da OS/);
  assert.doesNotMatch(modal, /Produtos da composição e peças utilizadas na solução sem duplicidade/);
  assert.match(modal, /Nenhum produto ou serviço utilizado\./);
  assert.match(modal, /text-base font-bold text-foreground/);
  assert.match(modal, /text-sm text-muted-foreground/);
  assert.match(modal, /bg-blue-500\/10 text-blue-700/);
  assert.match(modal, /bg-violet-500\/10 text-violet-700/);
});

test("primeira renderização da tela OS sem detalhe não acessa null.value da cobrança", async () => {
  const hook = read("src/features/orders/application/useOrderCompletion.ts");
  assert.ok((await transformWithEsbuild(hook, "useOrderCompletion.ts", { loader: "ts" })).code);
  const start = hook.indexOf("  const hasChargeOverride =");
  const end = hook.indexOf("  const commercialPricing =", start);
  assert.ok(start !== -1 && end > start, "a cobrança deve validar explicitamente a OS e o override");
  const calc = new Function("detail", "completionChargeCustomer",
    hook.slice(start, end) + "\nreturn noCustomerCharge;");
  assert.equal(calc(null, null), false, "a página abre antes da OS existir");
  assert.equal(calc({ id: "os-1", service_type: { charge_customer: false } }, null), true);
  assert.equal(calc({ id: "os-1", service_type: { charge_customer: true } }, null), false);
  assert.equal(calc(null, { orderId: "os-1", value: false }), false);
  assert.equal(calc({ id: "os-1", service_type: { charge_customer: true } },
    { orderId: "os-1", value: false }), true);
  assert.equal(calc({ id: "os-1", service_type: { charge_customer: false } },
    { orderId: "outra-os", value: true }), true);
  assert.equal(calc({ id: "os-1", service_type: { charge_customer: false } },
    { orderId: "os-1", value: true }), false);
  assert.match(hook.slice(start, end), /completionChargeCustomer\?\.value === false/,
    "o override deve ser acessado com optional chaining");
});

test("modal da conclusão fica aberto durante cobrança assíncrona e só limpa após fechar de verdade", async () => {
  const hook=read("src/features/orders/application/useOrderCompletion.ts");
  const list=read("src/features/orders/presentation/TabOrders.tsx");
  const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
  for(const [name,source] of [["useOrderCompletion.ts",hook],["TabOrders.tsx",list],["OrderCompletionModal.tsx",modal]]){
    assert.ok((await transformWithEsbuild(source,name,{loader:name.endsWith(".tsx")?"tsx":"ts"})).code.length);
  }
  const preflight=hook.slice(hook.indexOf("  const openCompletion = async"),hook.indexOf("  const setDiscountMode ="));
  assert.ok(preflight.indexOf("setOpen(true)") < preflight.indexOf("await getOrderCompletionChargeCustomer"),
    "o modal deve abrir antes de aguardar a consulta");
  assert.match(hook,/const closeCompletion = \(\) => \{/);
  assert.match(hook,/completionBillingRequestRef\.current \+= 1/);
  assert.match(hook,/setBillingError\(message\)/);
  assert.match(list,/!completionFromListId \|\| !completionFromListReady \|\| completionController\.open/);
  assert.doesNotMatch(list,/!completionFromListId \|\| !completionFromListStarted \|\| completionController\.open\) return/);
  assert.match(list,/completionController\.closeCompletion\(\)/);
  assert.match(list,/completionFromListRequestRef\.current \+= 1/);
  assert.match(modal,/completion\.billingPreparing/);
  assert.match(modal,/completion\.billingError/);
  assert.match(modal,/completion\.closeCompletion\(\)/);
});


test("pagamento da OS exibe troco em dinheiro sem confundir com divergência de parcelas", async () => {
  const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const payment=read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  assert.match(modal,/Parcelas e formas/);
  assert.match(modal,/aria-label="Ajuda sobre parcelas e formas"/);
  assert.match(payment,/aria-label="Entenda o recebimento"/);
  assert.match(payment,/z-\[350\] w-72/);
  assert.match(payment,/method.method_type==="cash"/);
  assert.match(payment,/const changeDue=Math.max\(0,cashDifference\)/);
  assert.match(payment,/Troco para dar/);
  assert.match(payment,/!differenceOk &&/);
  assert.doesNotMatch(payment,/Diferença:|Soma:|label="Vencimento"|<p[^>]*>Parcelas e formas<\/p>/);
  for(const [path,source] of [["OrderCompletionModal.tsx",modal],["OrderCompletionPaymentSection.tsx",payment]]) {
    assert.ok((await transformWithEsbuild(source,path,{loader:"tsx"})).code.length>0);
  }
});


test("conclusão coloca parcelamento no cabeçalho, dinheiro por linha e total junto ao desconto",()=>{
  const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const payment=read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  const hook=read("src/features/orders/application/useOrderCompletion.ts");
  assert.match(modal,/actions=\{<OrderCompletionPaymentActions/);
  assert.match(payment,/label="Dinheiro entregue"/);
  assert.match(payment,/installment.cash_tendered/);
  assert.match(payment,/Total a pagar/);
  assert.match(payment,/formatCurrency\(completion.discountAmount\)/);
  assert.doesNotMatch(payment,/label="Vencimento"/);
  assert.match(hook,/due_date: item.received \?/);
  assert.match(hook,/dinheiro entregue não pode ser inferior/);
});


test("mensagens de validação do pagamento não deslocam os campos na linha",async()=>{
  const payment=read("src/features/orders/presentation/OrderCompletionPaymentSection.tsx");
  assert.match(payment,/grid min-w-0 items-start gap-3",cash\?/);
  assert.match(payment,/mb-1\.5 flex h-4 items-center gap-1 text-xs/);
  assert.match(payment,/flex justify-end xl:pt-\[22px\]/);
  assert.match(payment,/sm:flex-row sm:items-start/);
  assert.match(payment,/sm:mt-\[22px\]/);
  assert.match(payment,/Valor insuficiente\./);
  assert.doesNotMatch(payment,/grid min-w-0 gap-3 xl:items-end/);
  assert.ok((await transformWithEsbuild(payment,"OrderCompletionPaymentSection.tsx",{loader:"tsx"})).code.length>0);
});
