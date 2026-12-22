import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = file => readFileSync(file,"utf8");

test("Tipo de atendimento controla cobrança ao cliente sem alterar tipos já existentes", async()=>{
  const config = read("src/features/service-types/presentation/ServiceTypesAdminPanel.tsx");
  const repo = read("src/features/orders/infrastructure/orders.repository.ts");
  const sql = read("supabase/migrations-archive/20261117192000_partner_warranty_receivable_on_completion.sql");
  assert.match(config,/label="Cobrar pagamento do cliente"/);
  assert.match(config,/charge_customer: true/);
  assert.match(config,/charge_customer: item\.charge_customer !== false/);
  assert.match(config,/charge_customer: form\.is_disposal \|\| form\.charge_customer/);
  assert.match(repo,/is_disposal,charge_customer/);
  assert.match(sql,/ADD COLUMN IF NOT EXISTS charge_customer boolean NOT NULL DEFAULT true/i);
  assert.match(sql,/'charge_customer', item\.charge_customer/);
  assert.ok((await transformWithEsbuild(config,"ServiceTypesAdminPanel.tsx",{loader:"tsx"})).code.length>200);
});

test("Garantia conclui OS sem dados financeiros e cria título pendente para dar baixa",async()=>{
  const hook=read("src/features/orders/application/useOrderCompletion.ts");
  const modal=read("src/features/orders/presentation/OrderCompletionModal.tsx");
  const listing=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
  const source=read("src/features/finance/presentation/FinanceEntrySourceBlock.tsx");
  const setup=read("src/features/finance/presentation/FinanceWarrantyReceivableSetup.tsx");
  const repository=read("src/features/finance/infrastructure/finance-warranty-receivables.repository.ts");
  const sql=read("supabase/migrations-archive/20261117195000_defer_warranty_receivable_details_to_finance.sql");

  assert.match(hook,/const noCustomerCharge = hasChargeOverride/);
  assert.match(hook,/const openCompletion = async/);
  assert.match(hook,/getOrderCompletionChargeCustomer\(String\(target\.organization_id\),String\(target\.id\)\)/);
  assert.match(hook,/const targetNoCustomerCharge = !chargeCustomer/);
  assert.match(hook,/setDetail\(\(current:any\)=>current\?\.id===target\.id/);
  assert.match(read("src/features/orders/infrastructure/order-finance.repository.ts"),/\.select\("id,service_type_id,service_type:service_types\(id,charge_customer\)"\)/);
  assert.match(hook,/if \(noCustomerCharge\) return \{ installments: \[\], payments: \[\] as \[\]/);
  assert.doesNotMatch(hook,/warrantyPayerId|warrantyReceivableValue|partner_receivable: \{/);
  assert.match(hook,/targetCoverageFree \|\| targetNoCustomerCharge \? 0/);
  assert.match(hook,/config\.payment_enabled && !freeCoverage/);
  assert.match(modal,/\(completion\.noCustomerCharge \|\| completion\.coverageFree\) \? null : <Section/);
  assert.doesNotMatch(modal,/Atendimento coberto:/);
  assert.doesNotMatch(modal,/Atendimento sem cobrança ao cliente|onde os dados do fabricante e o pagamento serão informados ao dar baixa/);
  assert.doesNotMatch(modal,/title="Conta a receber do fabricante"|label="Valor a receber do parceiro"/);
  assert.match(modal,/showPrices=\{!completion\.noCustomerCharge\}/);
  assert.match(modal,/Abrir em Contas a Receber/);
  assert.match(listing,/FinanceWarrantyReceivableSetup/);
  assert.match(listing,/warrantyNeedsDetails\(entry\)/);
  assert.doesNotMatch(source,/label="Valor a receber do parceiro"/);
  assert.match(read("src/features/finance/presentation/FinanceEntryDetail.tsx"),/warrantyPending \? "A definir"/);
  assert.match(setup,/Fabricante \/ parceiro responsável/);
  assert.match(setup,/Valor a receber/);
  assert.match(setup,/Vencimento/);
  assert.match(setup,/Observações/);
  assert.match(setup,/Continuar para baixa/);
  assert.match(repository,/prepare_warranty_receivable_v1/);
  assert.match(sql,/original_amount=0 and entry_type='receivable'/);
  assert.match(sql,/'receivable_status','pending_details'/);
  assert.match(sql,/v_order\.organization_id,'receivable'/);
  assert.match(sql,/finance\.settlements\.create/);
  assert.match(sql,/warranty_receivable_configured/);
  assert.match(sql,/v_amount<=0/);
  for(const [name,content] of [
    ["useOrderCompletion.ts",hook],["OrderCompletionModal.tsx",modal],
    ["FinanceEntriesSection.tsx",listing],["FinanceWarrantyReceivableSetup.tsx",setup],
    ["finance-warranty-receivables.repository.ts",repository],["FinanceEntrySourceBlock.tsx",source],
  ]){
    assert.ok((await transformWithEsbuild(content,name,{loader:name.endsWith(".tsx")?"tsx":"ts"})).code.length>200,name);
  }
});

test("Cadastro rápido de garantia mantém apenas o vínculo parceiro e seleciona o cadastro ativo",async()=>{
  const setup=read("src/features/finance/presentation/FinanceWarrantyReceivableSetup.tsx");
  const quick=read("src/features/registrations/presentation/SupplierQuickCreateDialog.tsx");
  const editor=read("src/features/registrations/presentation/RegistrationEditor.tsx");
  assert.match(setup,/hasPermission\("customers.create"\)/);
  assert.match(setup,/ariaLabel="Cadastrar parceiro"/);
  assert.match(setup,/<SupplierQuickCreateDialog role="partner"/);
  assert.match(setup,/setPartnerId\(partner.id\)/);
  assert.match(setup,/if\(!partner.is_active\)/);
  assert.match(quick,/roles: \["partner"\]/);
  assert.match(quick,/roles: fixedRole.roles/);
  assert.match(quick,/role === "supplier" && supplierItems.length/);
  assert.match(editor,/quickCreateRole === "partner" \? "Novo parceiro"/);
  for(const [name,content] of [["FinanceWarrantyReceivableSetup.tsx",setup],["SupplierQuickCreateDialog.tsx",quick],["RegistrationEditor.tsx",editor]]){
    assert.ok((await transformWithEsbuild(content,name,{loader:"tsx"})).code.length>200);
  }
});

test("modalidades de garantia e conta financeira automática são isoladas por parceiro e empresa",async()=>{
  const form=read("src/features/registrations/domain/registration-form.ts");
  const editor=read("src/features/registrations/presentation/RegistrationEditor.tsx");
  const quick=read("src/features/registrations/presentation/SupplierQuickCreateDialog.tsx");
  const repo=read("src/features/finance/infrastructure/finance-warranty-receivables.repository.ts");
  const settlement=read("src/features/finance/presentation/FinanceSettlementDialog.tsx");
  const listing=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
  const accounts=read("src/features/finance/presentation/FinanceAccountsSection.tsx");
  const migration=read("supabase/migrations-archive/20261208133904_partner_warranty_accounts.sql");
  assert.match(form,/partner_modalities/);
  assert.match(editor,/Modalidades de parceria/);
  assert.match(quick,/partner_modalities: role === "partner" && defaultWarranty \? \["warranty"\]/);
  assert.match(repo,/\.contains\("partner_modalities",\["warranty"\]\)/);
  assert.match(settlement,/item\.warranty_partner_id === detail\.counterpart_entity_id/);
  assert.match(settlement,/activeAccounts\.find\(a => a.id === warrantyAccountId\)/);
  assert.match(listing,/await foundation\.accountsQuery\.refetch\(\)/);
  assert.match(accounts,/account.warranty_partner_id \? "Garantia"/);
  assert.match(migration,/foreign key \(organization_id,warranty_partner_id\)/);
  assert.match(migration,/unique index if not exists financial_accounts_warranty_partner_uidx/);
  assert.match(migration,/and 'warranty'=any\(e.partner_modalities\)/);
  assert.match(migration,/revoke all on function private.sync_warranty_partner_account\(\) from public,anon,authenticated/);
  assert.doesNotMatch(migration,/insert into public\.financial_movements/i);
  assert.match(migration,/f.counterpart_entity_id=e.id and f.source_details->>'billing_model'='partner_warranty'/);
  for(const [name,code] of [["RegistrationEditor.tsx",editor],["SupplierQuickCreateDialog.tsx",quick],["FinanceSettlementDialog.tsx",settlement],["FinanceAccountsSection.tsx",accounts]]){
    assert.ok((await transformWithEsbuild(code,name,{loader:"tsx"})).code.length>200);
  }
});

test("cadastro compartilhado preserva status e usa controles compactos de parceria",async()=>{
  const editor=read("src/features/registrations/presentation/RegistrationEditor.tsx");
  assert.doesNotMatch(editor,/Cadastro ativo/);
  assert.match(editor,/<FToggle label=\{item.label\}/);
  assert.match(editor,/grid items-start gap-3 sm:grid-cols-2/);
  assert.match(editor,/index % 2 === 0/);
  assert.match(editor,/index % 2 === 1/);
  assert.match(editor,/item.value === "warranty" &&/);
  assert.match(editor,/ml-\[56px\]/);
  assert.match(editor,/<FToggle label="Criar conta financeira"/);
  assert.match(editor,/aria-label="Ajuda sobre criar conta financeira"/);
  assert.match(editor,/<PopoverContent[^>]*>\s*Conta:/);
  assert.match(editor,/supplierQuickCreate && quickCreateRole === "partner"\s*\? <AdminButton variant="secondary"[^>]*>Fechar/);
  assert.match(editor,/quickCreateRole === "partner" && supplierQuickCreate && <Plus size=\{16\}/);
  assert.ok((await transformWithEsbuild(editor,"RegistrationEditor.tsx",{loader:"tsx"})).code.length>200);
});

test("garantia usa ajuda no título e carregamento dentro do seletor sem ocultar o formulário",async()=>{
  const setup=read("src/features/finance/presentation/FinanceWarrantyReceivableSetup.tsx");
  const listing=read("src/features/finance/presentation/FinanceEntriesSection.tsx");
  const controls=read("src/shared/ui/admin/AdminFormControls.tsx");
  const dialog=read("src/shared/ui/admin/AdminLayout.tsx");
  assert.doesNotMatch(setup,/Consultando parceiros\.\.\.|Esta OS já foi concluída sem cobrança ao cliente|\{loading\?<p/);
  assert.match(setup,/<FSelect label="Fabricante \/ parceiro responsável"[^]*?loading=\{loading\}/);
  assert.match(setup,/!loading&&!partners.length&&!loadError/);
  assert.match(setup,/if\(saving\|\|creatingPartner\|\|loading\|\|loadError\)return/);
  assert.match(listing,/titleAccessory=\{[^]*?aria-label="Informações sobre a garantia"/);
  assert.match(listing,/Esta OS já foi concluída sem cobrança ao cliente/);
  assert.match(dialog,/!showPreparation && titleAccessory/);
  assert.match(controls,/export function FSelect\([^]*?loading=\{loading\}/);
  for(const [name,code] of [["FinanceWarrantyReceivableSetup.tsx",setup],["FinanceEntriesSection.tsx",listing],["AdminFormControls.tsx",controls],["AdminLayout.tsx",dialog]]){
    assert.ok((await transformWithEsbuild(code,name,{loader:"tsx"})).code.length>200);
  }
});

test("garantia sugere valor dos serviços concluídos sem incluir peças ou registrar baixa",async()=>{
 const setup=read("src/features/finance/presentation/FinanceWarrantyReceivableSetup.tsx");
 const repo=read("src/features/finance/infrastructure/finance-warranty-receivables.repository.ts");
 const sql=read("supabase/migrations-archive/20261208173859_warranty_service_amount_suggestion.sql");
 assert.match(sql,/case when o.service_price>0 then round\(o.service_price,2\) else null end/);
 assert.match(sql,/o.organization_id=e.organization_id/);
 assert.match(sql,/private.can_view_financial_entry\(p_organization_id,p_entry_id\)/);
 assert.match(sql,/finance.settlements.create/);
 assert.match(sql,/receivable_status'='pending_details'/);
 assert.match(sql,/o.completed_at is not null/);
 assert.doesNotMatch(sql,/o.parts_total|o.final_total|insert into public.financial_settlements/);
 assert.match(repo,/get_warranty_service_amount_v1/);
 assert.match(repo,/Number.isFinite\(value\)&&value>0\?value:null/);
 assert.match(setup,/!amountEdited.current&&value!==null\)setAmount\(value.toFixed\(2\)\)/);
 assert.match(setup,/amountEdited.current=true;setAmount/);
 assert.match(setup,/loading=\{amountLoading\}/);
 assert.match(setup,/if\(amountLoading\)return/);
 assert.ok((await transformWithEsbuild(setup,"FinanceWarrantyReceivableSetup.tsx",{loader:"tsx"})).code.length>200);
});
