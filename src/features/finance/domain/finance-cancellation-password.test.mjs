import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../../../../"+p,import.meta.url),"utf8");
test("cancellation password is validated server-side and history is read from original reversed settlements",()=>{
 const sql=read("supabase/migrations-archive/20261215120000_finance_cancellation_password.sql");
 assert.match(sql,/revoke all on function public\.reverse_financial_settlement\(uuid,uuid,text\) from public,anon,authenticated/);
 assert.match(sql,/extensions\.crypt\(p_password,v_hash\)/);
 assert.match(sql,/v_attempt\.failures>=5/);
 assert.match(sql,/v_result:=public\.reverse_financial_settlement/);
 assert.match(sql,/private\.can_view_financial_entry/);
 const ui=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 assert.ok(ui.includes('.eq("settlement_status","reversed")'));
 assert.ok(ui.includes('.eq("organization_id",organizationId)'));
 assert.ok(ui.includes("Senha de cancelamento"));
 assert.ok(ui.includes("AdminProgressiveTable"));
 assert.ok(ui.includes("Buscar baixas canceladas"));
 const tab=read("src/features/finance/presentation/TabFinance.tsx");
 assert.match(tab,/sections.push\("payables"\);[\s\S]*?sections.push\("cancelled"\);[\s\S]*?sections.push\("movements"\)/);
 assert.ok(!tab.includes("FinanceCancelledSettlementsDialog"));
 const panel=read("src/features/finance/presentation/FinanceSettlementPanel.tsx");
 assert.ok(panel.includes("onRequestReverse(item.id)"));
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 assert.ok(entries.includes("settlementId:selectedReverse.id,reason:reverseReason.trim(),password:reversePassword"));
 assert.doesNotMatch(panel, /<AdminDialog/);
});

test("cancellation shortcuts and live finance loss queries share the established permission and reversal flow",()=>{
 const ui=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 const losses=read("src/features/finance/presentation/FinanceLossesSection.tsx");
 assert.ok(ui.includes("admin-search-composite"));
 assert.ok(ui.includes('aria-label="Data inicial"'));
 assert.ok(ui.includes('aria-label="Data final"'));
 assert.doesNotMatch(ui,/> Atualizar<\/AdminButton>/);
 assert.doesNotMatch(losses,/> Atualizar<\/AdminButton>/);
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 assert.equal((entries.match(/onSelect=\{\(\) => openCancellation\(entry\.id\)\}/g)||[]).length,2);
 assert.ok(entries.includes('className="mr-auto"'));
 assert.ok(entries.includes('hasPermission("finance.settlements.reverse")'));
 const panel=read("src/features/finance/presentation/FinanceSettlementPanel.tsx");
 assert.ok(entries.includes("cancellable.length === 1"));
 assert.ok(entries.includes("Selecione a baixa..."));
 const sync=read("src/infrastructure/query/QueryRealtimeSync.tsx");
 assert.ok(sync.includes('{ table: "financial_losses", keys: [["finance", "losses"]] }'));
 assert.ok(sync.includes('{ table: "service_order_terminal_closures", keys: [["finance", "losses"]] }'));
});


test("numeric cancellation passwords require previous secret or dedicated reset permission",()=>{
 const sql=read("supabase/migrations-archive/20261215163918_finance_cancellation_password_reset_permissions.sql");
 const ui=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 const input=read("src/features/finance/presentation/FinancePasswordInput.tsx");
 assert.ok(sql.includes("^[0-9]{6,72}$"));
 assert.ok(sql.includes("finance.cancellation_password.reset"));
 assert.ok(sql.includes("extensions.crypt(p_previous_password,v_hash)"));
 assert.ok(sql.includes("p_password,null,false"));
 assert.ok(sql.includes("v_attempt.failures>=5"));
 assert.ok(ui.includes("Redefinir sem a senha anterior"));
 assert.ok(ui.includes("p_reset_without_previous:bypass"));
 assert.ok(input.includes("rightAction="));
 assert.ok(input.includes("EyeOff"));
});


test("reported receipts can be cancelled without fabricating a settlement",()=>{
 const sql=read("supabase/migrations-archive/20261215164940_finance_reported_receipt_cancellation.sql");
 const ui=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 assert.ok(sql.includes("reported_receipt_cancelled"));
 assert.ok(sql.includes("security_invoker=true"));
 assert.ok(sql.includes("extensions.crypt(p_password,v_hash)"));
 assert.doesNotMatch(sql,/insert into public\.financial_settlements/i);
 assert.ok(ui.includes("Cancelar recebimento informado"));
 assert.ok(ui.includes("reportedPending>0"));
});


test("statement allows cancellation of original active settlements from the detail footer and row menu",()=>{
 const ui=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 const hook=read("src/features/finance/application/useFinanceMovements.ts");
 assert.ok(ui.includes('hasPermission("finance.settlements.reverse")'));
 assert.ok(ui.includes('item.source_type==="settlement"'));
 assert.ok(ui.includes('item.settlement_status!=="reversed"'));
 assert.ok(ui.includes("movementActions(item)"));
 assert.ok(ui.includes('className="mr-auto"'));
 assert.ok(ui.includes("FinancePasswordInput"));
 assert.ok(hook.includes("reverseFinancialSettlement(organizationId,id,reason,password)"));
});


test("cancelled reported receipt clears defaults without removing outstanding principal",async()=>{
 const sql=read("supabase/migrations-archive/20261216121820_finance_clear_cancelled_receipt_defaults.sql");
 const domain=read("src/features/finance/domain/finance-reported-receipts.ts");
 const dialog=read("src/features/finance/presentation/FinanceSettlementDialog.tsx");
 assert.match(sql,/cancelled_receipt_installments/);
 assert.match(sql,/reported_receipt_cancelled/);
 assert.doesNotMatch(sql,/update public\.financial_installments|insert into public\.financial_movements|insert into public\.financial_settlements/i);
 const {transformWithEsbuild}=await import("vite");
 const compiled=await transformWithEsbuild(domain,"finance-reported-receipts.ts",{loader:"ts",format:"esm"});
 const m=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
 const source={reported_receipts:[],cancelled_receipt_installments:[1],payment_preferences:[{installment_number:1,payment_method_id:"pix",financial_account_id:"cash"},{installment_number:2,payment_method_id:"card"}],payment_plan:[{payment_method_id:"pix"}]};
 assert.deepEqual(m.getInstallmentPaymentPreference(source,1),{payment_method_id:"",financial_account_id:"",payment_method_name_snapshot:"",occurred_at:null});
 assert.equal(m.getInstallmentPaymentPreference(source,2).payment_method_id,"card");
 assert.deepEqual(m.getOrderPaymentMethodNames(source,[{id:"pix",name:"Pix"},{id:"card",name:"Cartão"}]),["Cartão"]);
 assert.equal(m.getInstallmentReceiptDisplay({installment_number:1,original_amount:530,settled_amount:0},new Map()).open,530);
 assert.match(dialog,/hasCancelledReceiptDefault\(detail.source_details, installment.installment_number\) \? ""/);
 assert.match(dialog,/hasCancelledReceiptDefault\(detail.source_details, item.installment_number\)\) return \{ methodId: "", accountId: ""/);
});


test("cancelamento e estorno encerram o título sem dívida",()=>{
 const sql=read("supabase/migrations-archive/20261216122802_finance_cancel_title_for_reversal.sql");
 const reason=read("src/features/finance/presentation/FinanceCancellationReasonField.tsx");
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 assert.match(sql,/case when lower\(btrim\(p_reason\)\) in \('estorno','estorno ou devolução do pagamento'\) then 'reversal' else 'void' end/);
 assert.equal((sql.match(/approval_status='cancelled'/g)||[]).length,2);
 assert.equal((sql.match(/'entry_cancelled',true/g)||[]).length,2);
 assert.match(sql,/financial_cancellation_kind',v_kind/);
 assert.match(sql,/s.id<>p_settlement_id and s.settlement_status<>'reversed'/);
 assert.match(sql,/coalesce\(entry.source_details->>'financial_cancellation_kind',''\) not in \('void','reversal'\)/);
 assert.match(sql,/extensions\.crypt\(p_password,v_hash\)/);
 assert.doesNotMatch(sql,/v_void/);
 assert.match(reason,/encerra a cobrança, sem gerar dívida/);
 assert.doesNotMatch(reason,/saldo volta a ficar em aberto/);
 assert.doesNotMatch(entries,/if\(!isFinanceReversalReason/);
});


test("canceladas tem contagem própria e abre extrato de auditoria sem mudar de seção",()=>{
 const tab=read("src/features/finance/presentation/TabFinance.tsx");
 const tabs=read("src/features/finance/presentation/FinanceSectionTabs.tsx");
 const view=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 const detail=read("src/features/finance/presentation/FinanceEntryDetail.tsx");
 const docs=read("src/features/finance/presentation/FinanceDocumentsPanel.tsx");
 assert.match(tab,/cancelled:cancelledCount.data/);
 assert.match(tab,/financial_cancellation_history/);
 assert.match(tabs,/id==="losses"\|\|id==="cancelled"\?"danger"/);
 assert.doesNotMatch(tab,/FinanceCancelledSettlementsSection[^\n]*onOpenEntry/);
 assert.match(view,/setSelectedCancellation\(row\)/);
 assert.match(view,/<FinanceCancelledAccountDialog/);
 assert.match(view,/footerClassName="!justify-start"/);
 assert.match(view,/canEdit=\{false\} canApprove=\{false\} canSettle=\{false\} canReverseSettlement=\{false\}/);
 assert.match(detail,/const due = isCancelled \|\| cancellation \? undefined/);
 assert.match(detail,/Detalhes do cancelamento/);
 assert.match(detail,/Valor cancelado/);
 assert.match(docs,/!readOnly && hasPermission\("finance.documents.manage"\)/);
});


test("conta não recebida ou paga pode ser cancelada sem criar baixa fictícia",()=>{
 const sql=read("supabase/migrations-archive/20261216130453_finance_cancel_unpaid_entry.sql");
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 const hook=read("src/features/finance/application/useFinanceEntries.ts");
 const view=read("src/features/finance/presentation/FinanceCancellationDialogs.tsx");
 assert.match(sql,/private\.can_access_finance\(p_organization_id,'finance.settlements.reverse'\)/);
 assert.match(sql,/extensions\.crypt\(p_password,v_hash\)/);
 assert.match(sql,/for update/);
 assert.match(sql,/approval_status='cancelled'/);
 assert.match(sql,/unpaid_entry_cancelled/);
 assert.match(sql,/security_invoker=true/);
 assert.doesNotMatch(sql,/insert into public\.financial_(settlements|movements)/i);
 assert.match(hook,/unpaid\?"cancel_unpaid_financial_entry_v1":"cancel_financial_reported_receipts_v1"/);
 assert.equal((entries.match(/openReportedCancellation\(entry.id,true\)/g)||[]).length,2);
 assert.match(entries,/allowReversal=\{!unpaidCancellation\}/);
 assert.match(view,/row.cancellation_kind==="unpaid_entry"\?"Sem baixa"/);
});


test("confirmação azul fecha cancelamento sem retornar ao extrato",()=>{
 const entries=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
 const movements=read("src/features/finance/presentation/FinanceMovementsSection.tsx");
 for(const action of ["submitReported","submitCancellation"]){
  const handler=entries.slice(entries.indexOf("const "+action+"=async"),entries.indexOf("\n",entries.indexOf("const "+action+"=async")));
  assert.match(handler,/onSelectEntry\(null\)/);
  assert.doesNotMatch(handler,/setReportedCancel\(null\)|setCancelRequest\(null\)/);
  assert.match(entries,new RegExp('<AdminButton variant="primary"[^>]*onClick=\\{\\(\\)=>void '+action+'\\(\\)\\}>Confirmar</AdminButton>'));
 }
 assert.match(entries,/title=\{reversingOpen \? "Cancelar baixa" : reportedOpen/);
 const handler=movements.slice(movements.indexOf("const submitCancel=async"),movements.indexOf("\n",movements.indexOf("const submitCancel=async")));
 assert.match(handler,/setSelectedMovement\(null\)/);
 assert.doesNotMatch(handler,/setCancelOpen\(false\)/);
 assert.match(movements,/<AdminButton variant="primary"[^>]*onClick=\{\(\)=>void submitCancel\(\)\}>Confirmar<\/AdminButton>/);
});
