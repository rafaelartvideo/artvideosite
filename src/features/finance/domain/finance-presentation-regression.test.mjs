import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const presentation = new URL("../presentation/", import.meta.url);
const source = name => readFileSync(new URL(name, presentation), "utf8");

test("finance header owns the context-specific new action", () => {
  const tab = source("TabFinance.tsx");
  assert.match(tab, /const canCreateInSection =/);
  assert.match(tab, /setNewEntrySignal\(current => current \+ 1\)/);
  assert.match(tab, /<Plus size=\{17\} \/> Novo/);
  assert.match(tab, /Gerar recibo/);
  assert.match(tab, /Histórico/);
  assert.match(tab, /admin-action-blue-outline/);
  assert.match(tab, /bg-primary\/25/);
  assert.doesNotMatch(tab, /section === "recurring"/);
});

test("payables retain exactly three desktop filter columns and no OS field", () => {
  const entries = source("FinanceEntriesSection.tsx");
  assert.match(entries, /isReceivable \? "md:grid-cols-4" : "md:grid-cols-3"/);
  assert.match(entries, /max-h-\[176px\]/);
  assert.match(entries, /label="Origem" value=\{originSearch\}/);
  assert.doesNotMatch(entries, /\{!isReceivable && <div[^\n]*label="OS"/);
  assert.match(entries, /value=\{operationalFilter\} options=/);
  assert.match(entries, /<th className="text-right">Pendente<\/th>/);
  assert.doesNotMatch(entries, /AdminStickyToolbar/);
});

test("payables support supplier quick registration and recurring type", () => {
  const editor = source("FinanceEntryEditorDialog.tsx");
  assert.match(editor, /role="combobox"/);
  assert.match(editor, /FinanceQuickSupplierDialog/);
  assert.match(editor, /finance\.recurring\.manage/);
  assert.match(editor, /setAccountType\(event\.target\.value\)/);
  assert.match(editor, /recurring\.saveMutation\.mutateAsync/);
  assert.match(editor, /FinanceModalDropdown/);
  assert.match(source("FinanceModalDropdown.tsx"), /createPortal/);
  assert.doesNotMatch(editor, /onRecurringSelected/);
  assert.match(source("FinanceQuickSupplierDialog.tsx"), /roles: \["supplier"\]/);
});

test("finance amounts, summaries and loading retain requested styles", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const detail = source("FinanceEntryDetail.tsx");
  assert.match(entries, /text-emerald-600 dark:text-emerald-400/);
  assert.match(entries, /text-foreground"\>\{warrantyNeedsDetails\(entry\) \? "A definir" : formatCurrency\(entry\.original_amount\)\}/);
  assert.match(entries, /<LoadingState text="Carregando extrato" \/>/);
  assert.match(entries, /text-amber-600 dark:text-amber-400/);
  assert.match(detail, /px-5 py-4 text-center/);
});

test("financial sections use header creation and no sticky toolbars", () => {
  for (const name of ["FinanceRecurringSection.tsx", "FinanceAccountsSection.tsx", "FinanceMovementsSection.tsx", "FinanceCategoriesSection.tsx", "FinancePaymentMethodsSection.tsx"]) {
    assert.doesNotMatch(source(name), /AdminStickyToolbar/, name);
    assert.match(source(name), /createSignal/, name);
  }
});

test("recurrence uses ordinary payable rows with cancellation from account actions", () => {
  const tabs = source("FinanceSectionTabs.tsx");
  const entries = source("FinanceEntriesSection.tsx");
  const hook = readFileSync(new URL("../application/useFinanceRecurring.ts", import.meta.url), "utf8");
  const repo = readFileSync(new URL("../infrastructure/finance-recurring.repository.ts", import.meta.url), "utf8");
  assert.doesNotMatch(tabs, /Recorrências/);
  assert.doesNotMatch(entries, /Gerenciar recorrências|FinanceRecurringSection/);
  assert.match(entries, /entries\.map\(entry =>/);
  assert.match(entries, /Assinatura cancelada/);
  assert.match(entries, /Cancelar recorrência/);
  assert.match(entries, /Confirmar cancelamento/);
  assert.match(hook, /cancelMutation/);
  assert.match(repo, /cancel_financial_recurring_rule/);
});

test("receivable responsible dropdown binds outside-click to browser document, never CPF search text", () => {
  const entries = source("FinanceEntriesSection.tsx");
  assert.match(entries, /const \[documentSearch, setDocumentSearch\] = useState\(""\)/);
  assert.doesNotMatch(entries, /const \[document, setDocument\]/);
  assert.match(entries, /window\.document\.addEventListener\("pointerdown", closeOnOutside\)/);
  assert.match(entries, /window\.document\.removeEventListener\("pointerdown", closeOnOutside\)/);
  assert.match(entries, /useDebouncedValue\(documentSearch\)/);
  assert.match(entries, /value=\{documentSearch\}/);
});

test("financial tab badges count only pending balances, retain statement totals and pending palette", () => {
  const tab = source("TabFinance.tsx");
  const tabs = source("FinanceSectionTabs.tsx");
  const shared = readFileSync(new URL("../../../shared/ui/admin/AdminSubsectionTabs.tsx", import.meta.url), "utf8");
  assert.match(tab, /search_financial_entry_page_ids_v4/);
  assert.match(tab, /p_operational_status: "pending"/);
  assert.match(tab, /financial_movements/);
  assert.match(tab, /movements: movementsCount.data/);
  assert.match(tabs, /countTone: id === "receivables" \|\| id === "payables"/);
  assert.match(shared, /STATUS_TONE_CLASSES\[countTone\]\.badge/);
});

test("financial detail subsection tabs are centered without altering report tabs", () => {
  const detail = source("FinanceEntryDetail.tsx");
  const tabs = source("FinanceSectionTabs.tsx");
  assert.match(detail, /centered/);
  assert.match(tabs, /centered=\{centered\}/);
});

test("finance overview separates uncompleted OS estimates from confirmed receivables", () => {
  const overview = source("FinanceOverviewFoundation.tsx");
  assert.match(overview, /\.is\("completed_at", null\)/);
  assert.match(overview, /\.is\("cancelled_at", null\)/);
  assert.match(overview, /hasPermission\("orders.view_all"\)/);
  assert.match(overview, /OS não concluídas/);
  assert.match(overview, /Próximos 7 dias/);
  assert.match(overview, /Realizado e previsto no período/);
});

test("finance submenus show permission-scoped totals without duplicated table counters", () => {
  const tab = source("TabFinance.tsx");
  const tabs = source("FinanceSectionTabs.tsx");
  const entries = source("FinanceEntriesSection.tsx");
  const accounts = source("FinanceAccountsSection.tsx");
  assert.match(tab, /count: "exact", head: true/);
  assert.match(tab, /counts=\{tabCounts\}/);
  assert.match(tabs, /Contas e caixas/);
  assert.match(tabs, /counts\?\.\[id\]/);
  assert.doesNotMatch(entries, /contas cadastradas/);
  assert.doesNotMatch(accounts, /contas cadastradas/);
});

test("accounts and cash share card list with vault balances and account statements", () => {
  const accounts = source("FinanceAccountsSection.tsx");
  const cash = source("FinanceCashSection.tsx");
  assert.match(accounts, /Saldo total/);
  assert.match(accounts, /Bancos e PIX/);
  assert.match(accounts, /Caixa físico/);
  assert.match(accounts, /<Vault/);
  assert.match(accounts, /setSelectedAccountId\(account\.id\)/);
  assert.match(accounts, /Extrato da conta/);
  assert.match(accounts, /max-h-\[264px\].*overflow-y-auto/);
  assert.match(accounts, /movementPageSize: 60/);
  assert.match(accounts, /Abrir caixa/);
  assert.match(accounts, /Suprimento/);
  assert.match(accounts, /Sangria/);
  assert.match(accounts, /Fechar caixa/);
  assert.doesNotMatch(accounts, /<FinanceCashSection/);
  assert.match(cash, /openMutation\.mutateAsync/);
  assert.match(cash, /adjustmentMutation\.mutateAsync/);
  assert.match(cash, /closeMutation\.mutateAsync/);
  assert.doesNotMatch(cash, /Caixa físico<\/h3>/);
});


test("statement search filters by dates before pagination and exposes settlement origin", () => {
  const movements = source("FinanceMovementsSection.tsx");
  const hook = readFileSync(new URL("../application/useFinanceMovements.ts", import.meta.url), "utf8");
  const repo = readFileSync(new URL("../infrastructure/finance-movements.repository.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../../../supabase/migrations-archive/20261106140000_finance_movement_period_search.sql", import.meta.url), "utf8");
  assert.match(movements, /AdminSearchPanel title="Buscar movimentações"/);
  assert.match(movements, /label="Data inicial"/);
  assert.match(movements, /label="Data final"/);
  assert.match(movements, /item\.origin_label/);
  assert.match(movements, /text-emerald-600 dark:text-emerald-400/);
  assert.match(hook, /movementStartAt/);
  assert.match(repo, /search_financial_movement_page_ids_v2/);
  assert.match(repo, /from\("financial_settlements"\)/);
  assert.match(repo, /from\("financial_entries"\)/);
  assert.match(migration, /movement\.occurred_at >= p_start_at/);
  assert.match(migration, /movement\.occurred_at < p_end_at/);
});

test("receivables can settle all installments with one atomic request", () => {
  const dialog = source("FinanceSettlementDialog.tsx");
  const repository = readFileSync(new URL("../infrastructure/finance-movements.repository.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../../../supabase/migrations-archive/20261106151000_finance_bulk_settlement_and_amount_adjustment.sql", import.meta.url), "utf8");
  assert.match(dialog, /Quitar todo o saldo em aberto/);
  assert.match(dialog, /settle_all: settlementScope === "all"/);
  assert.match(dialog, /label=\{detail.entry_type === "payable" \? "Valor a pagar" : "Valor a receber"\} required/);
  assert.doesNotMatch(dialog, /label="Valor principal"/);
  assert.match(repository, /register_financial_bulk_settlement/);
  assert.match(repository, /register_financial_multi_settlement/);
  assert.match(dialog, /settlement_parts: settlementParts/);
  assert.match(dialog, /getInstallmentPaymentPreference/);
  assert.match(dialog, /submitGate.current/);
  assert.match(migration, /create table if not exists public\.financial_settlement_allocations/);
  assert.match(migration, /perform private\.finance_post_settlement_movements\(v_settlement_id/);
  assert.match(migration, /financial_settlement_allocations a/);
  assert.match(migration, /finance\.settlements\.create/);
  assert.match(migration, /finance\.settlements\.reverse/);
});

test("forecast adjustments change only payable installments with a recorded reason", () => {
  const detail = source("FinanceEntryDetail.tsx");
  const repository = readFileSync(new URL("../infrastructure/finance-movements.repository.ts", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../../../../supabase/migrations-archive/20261106151000_finance_bulk_settlement_and_amount_adjustment.sql", import.meta.url), "utf8");
  assert.match(detail, /forecastEdit\?\.id === item\.id/);
  assert.doesNotMatch(detail, /<h4[^>]*>Ajustar previsão da parcela<\/h4>/);
  assert.doesNotMatch(detail, /Motivo da alteração/);
  assert.match(detail, /installment_amount_adjusted/);
  assert.match(repository, /adjust_financial_installment_forecast/);
  assert.match(migration, /v_e\.origin_type not in \('manual','recurring'\)/);
  assert.match(migration, /v_i\.settled_amount >= v_i\.original_amount/);
  assert.match(migration, /'installment_amount_adjusted'/);
  assert.match(migration, /finance\.payables\.edit/);
});

test("settlement supports inline payable installment adjustment with back navigation", () => {
  const dialog = source("FinanceSettlementDialog.tsx");
  const entries = source("FinanceEntriesSection.tsx");
  assert.match(dialog, /ariaLabel="Editar valor da parcela"/);
  assert.match(dialog, /<Pencil size=\{16\} \/>/);
  assert.match(dialog, /<AdminButton className="!h-\[42px\]" loading=\{forecastBusy\} loadingText="Aplicando\.\.\."/);
  assert.doesNotMatch(dialog, /Salvar ajuste/);
  assert.doesNotMatch(dialog, /forecastEdit\.reason/);
  assert.match(dialog, /Valor atualizado durante a baixa financeira/);
  assert.match(entries, /form="finance-settlement-form"/);
  assert.match(dialog, /id="finance-settlement-form"/);
  assert.match(dialog, /onBusyChange\(saving \|\| forecastBusy \|\| Boolean\(forecastEdit\)\)/);
  assert.match(entries, /disabled=\{settlementFormBusy\|\|finance.settlementMutation.isPending\|\|finance.adjustInstallmentMutation.isPending\}/);
  assert.match(entries, /finance\.adjustInstallmentMutation\.mutateAsync/);
  assert.match(entries, /await finance\.detailQuery\.refetch\(\)/);
});
test("editing an existing finance entry happens in the current details modal", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const editor = source("FinanceEntryEditorDialog.tsx");
  assert.match(entries, /editingSelectedEntry/);
  assert.match(entries, /<FinanceEntryEditorDialog\s+open embedded/);
  assert.match(entries, /open=\{editorOpen && !editingSelectedEntry\}/);
  assert.match(editor, /\{embedded \? <section aria-label="Editar lançamento"/);
  assert.match(editor, /<ArrowLeft size=\{16\} \/> Voltar/);
  assert.match(editor, /onClick=\{\(\) => void save\(\)\}/);
});
test("open amounts are orange, paid green and next due tag is inline with title", () => {
  const detail = source("FinanceEntryDetail.tsx");
  assert.match(detail, /Próximo vencimento: \{formatDate\(due\.due_date\)\}/);
  assert.match(detail, /financialDueUrgency\(due\?\.due_date\)/);
  assert.match(detail, /text-amber-600 dark:text-amber-400/);
  assert.match(detail, /text-emerald-600 dark:text-emerald-400/);
  assert.doesNotMatch(detail, /<p className="text-muted-foreground">Próximo vencimento<\/p>/);
});

test("details use icon actions and history stays inside the same modal", () => {
  const detail = source("FinanceEntryDetail.tsx");
  const tabs = source("FinanceSectionTabs.tsx");
  assert.match(detail, /AdminIconButton ariaLabel="Editar lançamento"/);
  assert.match(detail, /tab === "history"/);
  assert.match(detail, /ariaLabel=\{tab === "history" \? "Voltar ao resumo" : "Ver histórico"\}/);
  assert.match(detail, /\{tab === "history" && <div/);
  assert.doesNotMatch(detail, /<AdminCard><AdminCardHeader><h3 className="text-sm font-bold text-foreground">Origem/);
  const sharedTabs = readFileSync(new URL("../../../shared/ui/admin/AdminSubsectionTabs.tsx", import.meta.url), "utf8");
  assert.match(tabs, /<AdminSubsectionTabs/);
  assert.match(sharedTabs, /className="w-full min-w-0 border-b border-border"/);
  assert.match(sharedTabs, /\[scrollbar-width:none\]/);
  assert.match(sharedTabs, /h-12 min-h-12/);
  assert.match(detail, /bg-emerald-500\/10/);
  assert.match(detail, /bg-amber-500\/10/);
});
test("settlement editor removes duplicate headers, reason input and open balance summary", () => {
  const settlement = source("FinanceSettlementDialog.tsx");
  const editor = source("FinanceEntryEditorDialog.tsx");
  assert.doesNotMatch(settlement, /Informe os dados da baixa total ou parcial\./);
  assert.doesNotMatch(settlement, /Saldo em aberto da parcela:/);
  assert.doesNotMatch(settlement, />Principal<\/p>/);
  assert.doesNotMatch(settlement, /<FTextarea/);
  assert.doesNotMatch(editor, /Altere os dados e salve para voltar aos detalhes da conta\./);
  assert.match(settlement, /<AdminIconButton[\s\S]*?ariaLabel="Editar valor da parcela"/);
});
test("finance dialog loading is centered by the shared AdminDialog", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const admin = readFileSync(new URL("../../../shared/ui/admin/AdminLayout.tsx", import.meta.url), "utf8");
  const loading = readFileSync(new URL("../../../shared/ui/admin/AdminFeedback.tsx", import.meta.url), "utf8");
  assert.match(entries, /\? <LoadingState text="Carregando extrato" \/>/);
  assert.match(admin, /\[data-admin-loading-state\]/);
  assert.match(loading, /data-admin-loading-state="true"/);
});

test("finance gear menu opens each registry directly in a permission-scoped modal", () => {
  const tabs = source("FinanceSectionTabs.tsx");
  const finance = source("TabFinance.tsx");
  assert.match(tabs, /onOpenRegistry\("categories"\)/);
  assert.match(tabs, /onOpenRegistry\("payment-methods"\)/);
  assert.match(tabs, /onOpenRegistry\("settings"\)/);
  assert.match(tabs, /availableRegistrySections\.includes\("categories"\)/);
  assert.match(tabs, /availableRegistrySections\.includes\("payment-methods"\)/);
  assert.match(tabs, /availableRegistrySections\.includes\("settings"\)/);
  assert.match(finance, /hasPermission\("finance\.categories\.manage"\)/);
  assert.match(finance, /hasPermission\("finance\.payment_methods\.manage"\)/);
  assert.match(finance, /hasPermission\("finance\.settings\.manage"\)/);
  assert.doesNotMatch(finance, /registryModal && availableRegistrySections\.includes\(registryModal\) && <AdminDialog/);
  assert.match(finance, /<FinanceCategoriesSection modalOpen onModalClose=\{closeRegistryModal\}/);
  assert.match(finance, /<FinancePaymentMethodsSection modalOpen onModalClose=\{closeRegistryModal\}/);
  assert.match(finance, /<FinanceSettingsSection modalOpen onModalClose=\{closeRegistryModal\}/);
  assert.doesNotMatch(finance, /headerActions=\{registryModal/);
  assert.doesNotMatch(finance, /section === "registries" && <FinanceRegistriesSection/);
});

test("legacy registry routes are redirected to the new modal workflow", () => {
  const finance = source("TabFinance.tsx");
  assert.match(finance, /if \(requested\.section !== "registries"\) return;/);
  assert.match(finance, /setRegistryModal\(registry\)/);
  assert.match(finance, /onRouteChange\?\.\(null, null\)/);
});

test("finance editing uses compact modal and returns on confirmed save with feedback", () => {
  const entries = source("FinanceEntriesSection.tsx");
  assert.match(entries, /settlementDialogOpen \|\| editingSelectedEntry/);
  assert.match(entries, /const closeSelectedEntry = \(\) => \{[\s\S]*?onSelectEntry\(null\);\s*\}/);
  assert.match(entries, /onClose=\{closeSelectedEntry\}/);
  assert.match(entries, /onClick=\{closeSelectedEntry\}>Fechar<\/AdminButton>/);
  assert.match(entries, /notifyAdmin\(wasEditingCurrentEntry \?/);
  assert.match(entries, /if \(wasEditingCurrentEntry\) void finance\.detailQuery\.refetch\(\)/);
  assert.doesNotMatch(entries, /if \(editingSelectedEntry\) await finance\.detailQuery\.refetch\(\)/);
});
test("financial registries edit in the same modal with actions in its footer", () => {
  for (const name of ["FinanceCategoriesSection.tsx", "FinancePaymentMethodsSection.tsx"]) {
    const code = source(name);
    assert.match(code, /if \(modalOpen\) return <AdminDialog/);
    assert.match(code, /footer=\{open \? editorFooter : listingFooter\}/);
    assert.match(code, /modalOpen \? "Voltar" : "Fechar"/);
    assert.match(code, /<Plus size=\{16\} \/> Novo/);
    assert.match(code, /onClose=\{closeModal\}/);
    assert.match(code, />\{open \? editor : listing\}<\/AdminDialog>/);
  }
  const settings = source("FinanceSettingsSection.tsx");
  assert.match(settings, /footer=\{<div/);
  assert.match(settings, /Salvar configurações/);
});
test("clearing statement search is offered only with active filters", () => {
  const movement = source("FinanceMovementsSection.tsx");
  assert.match(movement, /accountFilter !== "all" \|\| dateFrom \|\| dateTo/);
  assert.match(movement, /AdminSearchClearButton/);
});
test("OS labels use readable numbers throughout Financeiro", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const movement = source("FinanceMovementsSection.tsx");
  const settlement = source("FinanceSettlementPanel.tsx");
  const sourceBlock = source("FinanceEntrySourceBlock.tsx");
  assert.doesNotMatch(entries, /OS #\$\{osNumber\}/);
  assert.match(entries, /formatFinanceOriginLabel/);
  assert.match(movement, /formatFinanceOriginLabel/);
  assert.match(settlement, /financeServiceOrderLabel/);
  assert.match(sourceBlock, /FinanceServiceOrderLink/);
});

test("finance accounts display personalized, accessible four-column cards with real Pix mark", () => {
  const accounts = source("FinanceAccountsSection.tsx");
  assert.match(accounts, /grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-4/);
  assert.match(accounts, /orderedAccounts\.map\(account =>/);
  assert.match(accounts, /<article key=\{account\.id\}/);
  assert.match(accounts, /<PixBrandIcon size=\{26\} \/>/);
  assert.match(accounts, /<Vault size=\{28\}/);
  assert.match(accounts, /<Archive size=\{28\}/);
  assert.match(accounts, /<Banknote size=\{13\}/);
  assert.match(accounts, /<Wallet size=\{27\}/);
  assert.match(accounts, /<Pin size=\{17\}/);
  assert.match(accounts, /aria-pressed=\{isPinned\}/);
  assert.match(accounts, /onClick=\{\(\) => togglePin\(account\.id\)\}/);
  assert.match(accounts, /account\.balance > 0 \? "text-emerald-600 dark:text-emerald-400"/);
  assert.match(accounts, /<footer className=/);
  assert.match(accounts, /\{cashActionControl\}/);
  assert.match(accounts, /onClick=\{\(\) => openEdit\(account\)\}/);
  assert.match(accounts, /<AdminActiveStateButton active=\{account\.is_active\}/);
  assert.doesNotMatch(accounts, /<FinanceTableSurface>\s*<table className="w-full min-w-\[920px\]"/);
});
test("account pins are scoped to organization and user and do not alter financial ledger", () => {
  const accounts = source("FinanceAccountsSection.tsx");
  assert.match(accounts, /union:finance:pinned-accounts:v1:/);
  assert.match(accounts, /activeOrganizationId/);
  assert.match(accounts, /user\?\.id/);
  assert.match(accounts, /window\.localStorage\.setItem/);
  assert.match(accounts, /prioritizePinnedFinanceAccounts\(accounts, pinnedAccountIds\)/);
});

test("finance installment editor opens directly below its own row, not after the table", () => {
  const detail = source("FinanceEntryDetail.tsx");
  assert.match(detail, /detail\.installments\.map\(item => <Fragment key=\{item\.id\}>/);
  assert.match(detail, /<\/tr>[\s\S]*?\{forecastEdit\?\.id === item\.id && canAdjustForecast && <tr/);
  // The inline editor is shown only when the optional Action column is present.
  const tableHeader = detail.match(/<thead><tr>([\s\S]*?)<\/tr><\/thead>/)?.[1] || "";
  assert.match(tableHeader, />Formas de pagamento<\/th>/);
  assert.match(tableHeader, /\{canAdjustForecast && <th[^>]*>Ação<\/th>\}/);
  const columnCount = (tableHeader.match(/<th\b/g) || []).length;
  assert.equal(columnCount, 7);
  assert.match(detail, new RegExp('<td colSpan=\\{' + columnCount + '\\} className="px-4 py-3">'));
  assert.match(detail, /<FCurrencyInput label="Novo valor previsto"/);
  assert.match(detail, /<AdminButton variant="secondary" className="!h-\[42px\]"/);
  assert.match(detail, /<AdminButton className="!h-\[42px\]" loading=\{forecastBusy\} loadingText="Aplicando\.\.\."/);
  assert.match(detail, />Cancelar<\/AdminButton>/);
  assert.match(detail, />Aplicar<\/AdminButton>/);
  assert.doesNotMatch(detail, /Salvar ajuste/);
});
test("finance adjustment keeps loading until mutation AND detail refresh complete", () => {
  const detail = source("FinanceEntryDetail.tsx");
  const settlement = source("FinanceSettlementDialog.tsx");
  const entries = source("FinanceEntriesSection.tsx");
  for (const component of [detail, settlement]) {
    assert.match(component, /const \[forecastSaving, setForecastSaving\] = useState\(false\)/);
    assert.match(component, /const forecastSavingRef = useRef\(false\)/);
    assert.match(component, /forecastSavingRef\.current = true/);
    assert.match(component, /await onAdjustInstallment\(/);
    assert.match(component, /finally \{[\s\S]*?forecastSavingRef\.current = false;[\s\S]*?setForecastSaving\(false\)/);
    assert.match(component, /loading=\{forecastBusy\}/);
  }
  assert.match(entries, /await finance\.detailQuery\.refetch\(\)/);
});
test("finance settlement adjustment puts Apply and Back beside an equal-height input", () => {
  const dialog = source("FinanceSettlementDialog.tsx");
  assert.match(dialog, /<FCurrencyInput label="Novo valor da parcela"/);
  assert.match(dialog, /className="!h-\[42px\]" disabled=\{forecastBusy\}/);
  assert.match(dialog, /<AdminButton variant="secondary" className="!h-\[42px\]"/);
  assert.match(dialog, /<ArrowLeft size=\{15\} \/> Voltar/);
  assert.match(dialog, />Aplicar<\/AdminButton>/);
  assert.doesNotMatch(dialog, /Salvar ajuste|<h4[^>]*>Ajustar previsão da parcela<\/h4>/);
});

test("accounts summary omits duplicate physical cash card and shows total balance green", () => {
  const accounts = source("FinanceAccountsSection.tsx");
  assert.match(accounts, /title: "Saldo total", amount: totalBalance/);
  assert.match(accounts, /item\.emphasis \? "text-emerald-600 dark:text-emerald-400"/);
  assert.doesNotMatch(accounts, /title: "Caixa físico", amount: cashBalance/);
  assert.match(accounts, /grid-cols-1 items-stretch gap-4 sm:grid-cols-2 lg:grid-cols-4/);
});

test("finance X does not expand the modal to Resumo before closing in A pagar or A receber", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const closeHandler = entries.match(/const closeSelectedEntry = \(\) => \{([\s\S]*?)\n  \};/);
  assert.ok(closeHandler, "dedicated close handler must exist");
  assert.match(closeHandler[1], /onSelectEntry\(null\)/);
  for (const update of [
    "setEditorOpen(false)", "setEditing(null)", "setSettlementDialogOpen(false)",
    "setLastSettledEntryId(null)", "setCancelRequest(null)",
  ]) {
    assert.ok(!closeHandler[1].includes(update), update + " must not run before dismiss");
  }
  assert.match(entries, /const previousSelectedEntryIdRef = useRef\(selectedEntryId\)/);
  assert.match(entries, /if \(!previousEntryId \|\| selectedEntryId\) return;/);
  const cleanup = entries.match(/useEffect\(\(\) => \{\s*const previousEntryId = previousSelectedEntryIdRef\.current;([\s\S]*?)\n  \}, \[selectedEntryId\]\)/);
  assert.ok(cleanup, "dismissal must have a dedicated cleanup effect");
  const guard = "if (!previousEntryId || selectedEntryId) return;";
  const guardIndex = cleanup[1].indexOf(guard);
  assert.ok(guardIndex >= 0, "cleanup must wait until the selected entry is cleared");
  for (const update of [
    "setEditorOpen(false)", "setEditing(null)", "setSettlementDialogOpen(false)",
    "setLastSettledEntryId(null)", "setCancelRequest(null)", "setReportedCancel(null)",
    "setCorrectingPayment(false)", "setCorrectionValid(false)",
    'setReportedPassword("")', 'setReportedReason("")', 'setReportedError("")',
    'setReversePassword("")', 'setReverseReason("")', 'setReverseError("")',
  ]) {
    assert.ok(cleanup[1].indexOf(update) > guardIndex, update + " must run only after dismissal");
    assert.ok(!closeHandler[1].includes(update), update + " must not run before dismiss");
  }
  assert.match(entries, /onClose=\{closeSelectedEntry\}/);
  assert.match(entries, /onClick=\{closeSelectedEntry\}>Fechar<\/AdminButton>/);
  assert.match(entries, /onClose=\{closeEditor\}/);
  assert.match(entries, /onClick=\{\(\) => \{ if \(!finance\.settlementMutation\.isPending/);
  assert.match(entries, /settlementDialogOpen \|\| editingSelectedEntry/);
});

test("referências de OS no Financeiro abrem detalhes em nova aba sem interferir nas tabelas", () => {
  const link = source("FinanceServiceOrderLink.tsx");
  const entries = source("FinanceEntriesSection.tsx");
  const detail = source("FinanceEntryDetail.tsx");
  const sourceBlock = source("FinanceEntrySourceBlock.tsx");
  const settlements = source("FinanceSettlementPanel.tsx");
  const receipts = source("FinanceReceiptHistoryDialog.tsx");
  const receiptForm = source("FinanceReceiptDialog.tsx");
  const movements = source("FinanceMovementsSection.tsx");
  const accounts = source("FinanceAccountsSection.tsx");
  const documents = source("FinanceDocumentsPanel.tsx");
  const repo = readFileSync(new URL("../infrastructure/finance-movements.repository.ts", import.meta.url), "utf8");

  assert.match(link, /adminPath\("orders", id\)/);
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
  assert.match(link, /hasPermission\("orders.view"\)/);
  assert.match(link, /event.stopPropagation\(\)/);
  assert.match(entries, /FinanceServiceOrderLink orderId=\{entry.origin_reference\}/);
  assert.match(detail, /FinanceServiceOrderLink orderId=\{detail.origin_reference\}/);
  assert.match(sourceBlock, /FinanceServiceOrderLink orderId=\{detail.origin_reference\}/);
  assert.match(settlements, /FinanceServiceOrderLink orderId=\{detail.origin_reference\}/);
  assert.match(receipts, /FinanceServiceOrderLink orderId=\{selected.service_order_id\}/);
  assert.match(receipts, /FinanceServiceOrderLink orderId=\{receipt.service_order_id\}/);
  assert.match(receiptForm, /FinanceServiceOrderLink orderId=\{selectedOrder.id\}/);
  assert.match(movements, /FinanceServiceOrderLink orderId=\{item.origin_order_id\}/);
  assert.match(accounts, /FinanceServiceOrderLink orderId=\{item.origin_order_id\}/);
  assert.match(documents, /FinanceServiceOrderLink orderId=\{orderId\}/);
  assert.match(repo, /origin_order_id: orderIdBySettlement.get\(item.source_id\)/);
  assert.match(repo, /\.select\("id,origin_type,origin_reference,source_details"\)/);
});

test("receivables and payables use compact table typography and single-tone status pills", () => {
  const entries = source("FinanceEntriesSection.tsx");
  const badge = entries.slice(entries.indexOf("function Badge("), entries.indexOf("function operationalTone"));
  assert.match(badge, /ring-1 ring-inset/);
  assert.match(badge, /blue: "bg-\[#eff6ff\] text-\[#1d4ed8\] ring-\[#bfdbfe\] dark:bg-\[#192d4b\]/);
  assert.doesNotMatch(badge, /rounded-full border|border-blue-500\/30/);
  assert.match(entries, /className="text-right text-xs font-semibold tabular-nums text-foreground"/);
  assert.match(entries, /className="text-right text-xs font-semibold tabular-nums text-emerald-600 dark:text-emerald-400"/);
  assert.match(entries, /!isReceivable && <td className=\{\x60text-right text-xs font-semibold tabular-nums/);
  assert.match(entries, /<td><p className="text-xs font-semibold text-foreground">\{entry.origin_type/);
  assert.match(entries, /\[&_td\]:md:py-2\.5/);
});


test("extrato omite informações vazias e permite corrigir o pagamento sem criar novo título",async()=>{
 const detail=source("FinanceEntryDetail.tsx");
 const sourceBlock=source("FinanceEntrySourceBlock.tsx");
 const correction=source("FinancePaymentCorrection.tsx");
 const dialog=source("FinanceSettlementDialog.tsx");
 const hook=readFileSync(new URL("../application/useFinanceEntries.ts",import.meta.url),"utf8");
 const entries=source("FinanceEntriesSection.tsx");
 const sql=readFileSync(new URL("../../../../supabase/migrations-archive/20261216134132_finance_correct_payment_plan.sql",import.meta.url),"utf8");
 assert.match(detail,/detail.installments.length > 0 && <AdminCard>/);
 assert.match(detail,/detail.competence_date !== detail.issue_date/);
 assert.match(detail,/categories && <Info label="Categoria"/);
 assert.match(detail,/FinanceServiceOrderLink orderId=\{detail.origin_reference\} label=\{detail.description\}/);
 assert.doesNotMatch(sourceBlock,/label="Valor a receber do parceiro"/);
 assert.doesNotMatch(entries,/Cancela o lançamento de/);
 assert.match(entries,/headerActions=\{!correctionOpen&&canCorrectSelectedPayment/);
 assert.match(entries,/Corrigir pagamento/);
 assert.match(entries,/Corrigir lançamento/);
 assert.doesNotMatch(dialog,/Corrigir pagamento/);
 assert.match(entries,/form="finance-payment-correction"/);
 assert.match(correction,/id="finance-payment-correction"/);
 assert.match(correction,/role="checkbox" aria-checked=\{r.received\}/);
 assert.match(correction,/\[1,2,3,4,5,6\]/);
 assert.match(correction,/FinanceCancellationReasonField kind="correction"/);
 assert.match(correction,/protectedTotal>0&&/);
 assert.match(correction,/PopoverContent/);
 assert.match(hook,/correct_financial_payment_plan_v1/);
 assert.match(correction,/sum===editableTotal/);
 assert.match(correction,/expectedUpdatedAt!==detail.updated_at/);
 assert.match(sql,/v_total\+v_locked_total<>v_entry.original_amount/);
 assert.match(sql,/installment_number>v_locked/);
 assert.match(sql,/payment_plan_corrected/);
 assert.doesNotMatch(sql,/insert into public.financial_(entries|settlements|movements)/i);
 const {transformWithEsbuild}=await import("vite");
 assert.ok((await transformWithEsbuild(correction,"FinancePaymentCorrection.tsx",{loader:"tsx"})).code);
});


test("recebimento informado aparece na própria parcela sem confundir com baixa financeira", () => {
  const dialog = source("FinanceSettlementDialog.tsx");
  const fields = readFileSync(new URL("../../../shared/ui/admin/AdminFormControls.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(dialog, /A parcela .*foi marcada como recebida na OS|selectedReportedReceipt/);
  assert.match(dialog, /getDisplayReportedReceipts\(detail\)/);
  assert.match(dialog, /getInstallmentReceiptDisplay\(item, displayReportedReceipts\)/);
  assert.match(dialog, /if \(receipt.awaiting <= 0\) return undefined/);
  assert.match(dialog, /"Recebida na OS" : "Recebimento parcial na OS"/);
  assert.match(dialog, /badge: receiptBadge\(item\)/);
  assert.match(dialog, /pendente de confirmação financeira/);
  assert.match(fields, /textValue=\{option.label\}/);
  assert.match(fields, /\{option.badge.text\}/);
});


test("recebimento inicia pela quitação total e fecha diretamente quando não sobra saldo",()=>{
 const dialog=source("FinanceSettlementDialog.tsx");
 const entries=source("FinanceEntriesSection.tsx");
 assert.match(dialog,/useState<"installment" \| "all">\(detail.entry_type === "receivable" \? "all" : "installment"\)/);
 assert.match(dialog,/options=\{\[\{ value: "all", label: "Quitar todo o saldo em aberto" \}, \{ value: "installment", label: "Receber uma parcela" \}\]\}/);
 assert.match(dialog,/setParts\(scope === "all" \? makeParts\(\) : \[\]\)/);
 assert.match(dialog,/if \(scope === "all"\) setPrincipal/);
 assert.doesNotMatch(dialog,/await onSave\(draft\);\s*onClose\(\)/);
 assert.match(entries,/const fullySettled = Boolean\(draft.settle_all \|\| Math.round\(Number\(draft.principal_amount\)\*100\) >= openCents\)/);
 assert.match(entries,/await finance.settlementMutation.mutateAsync\(draft\);[\s\S]*?if \(fullySettled\) \{[\s\S]*?onSelectEntry\(null\);\s*return;\s*\}\s*setLastSettledEntryId\(selectedEntryId\);\s*setSettlementDialogOpen\(false\);/);
});

test("baixa e correção compartilham rodapé fixo e controles do CRM",()=>{
 const entries=source("FinanceEntriesSection.tsx");
 const dialog=source("FinanceSettlementDialog.tsx");
 const correction=source("FinancePaymentCorrection.tsx");
 const reasons=source("FinanceCancellationReasonField.tsx");
 assert.match(entries,/form="finance-settlement-form"/);
 assert.match(entries,/form="finance-payment-correction"/);
 assert.match(entries,/Corrigir lançamento\{finance.detailQuery.data\?\.origin_type==="service_order"/);
 assert.doesNotMatch(dialog,/> Confirmar baixa<\/AdminButton>/);
 assert.match(dialog,/<Section title=\{<span[^>]+>Parcelas e formas/);
 assert.match(dialog,/contentClassName="divide-y divide-border"/);
 assert.doesNotMatch(dialog,/className="space-y-2 rounded-lg border border-border p-2"/);
 assert.match(correction,/role="checkbox" aria-checked=\{r.received\}/);
 assert.match(correction,/translate-x-\[18px\]/);
 assert.doesNotMatch(correction,/transition-\[grid-template-columns,opacity\]/);
 assert.match(correction,/<Popover open=\{moreOpen\} onOpenChange=\{setMoreOpen\}><PopoverTrigger asChild><button/);
 assert.match(correction,/split\(n\);setMoreOpen\(false\)/);
 assert.doesNotMatch(correction,/Total distribuído:/);
 assert.match(correction,/sum!==editableTotal&&<p role="alert"/);
 assert.doesNotMatch(reasons,/transition-\[grid-template-columns\]/);
 assert.match(reasons,/creating\?<Check size=\{17\}\/>:<Plus size=\{17\}\/>/);
 assert.match(reasons,/onChange\(previousValue\)/);
});


test("modal financeiro troca baixa, resumo e correção sem animação de tamanho",()=>{
 const entries=source("FinanceEntriesSection.tsx");
 const start=entries.indexOf("{selectedEntryId && <AdminDialog");
 const end=entries.indexOf("    >",start);
 assert.ok(start>=0&&end>start);
 const dialog=entries.slice(start,end);
 assert.match(dialog,/\bdisableAnimation\b/);
 assert.doesNotMatch(dialog,/transitionKey=|transition-\[max-width,max-height,height\]|duration-300/);
 assert.match(dialog,/onClose=\{closeSelectedEntry\}/);
 assert.match(dialog,/setSettlementDialogOpen\(false\)/);
 assert.match(dialog,/Confirmar baixa/);
});

test("carrossel de evidências não atualiza o estado a cada renderização", () => {
  const source = readFileSync("src/features/finance/presentation/FinanceOrderEvidenceGallery.tsx", "utf8");
  // Um setState com objeto novo dentro de um efeito sem dependências gera laço infinito e trava o modal.
  assert.match(source, /setEdge\(current => current\.left === left && current\.right === right \? current :/);
  assert.match(source, /\}, \[update, count\]\);/);
});
