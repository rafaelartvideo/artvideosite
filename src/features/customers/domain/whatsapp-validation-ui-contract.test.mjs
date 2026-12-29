import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const field = read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
const controls = read("src/features/customers/presentation/CustomerWhatsAppValidationControls.tsx");
const gate = read("src/features/customers/application/useUnvalidatedWhatsAppGate.ts");
const prompt = read("src/features/customers/presentation/UnvalidatedWhatsAppPrompt.tsx");

test("as ações ficam dentro do próprio campo de WhatsApp e distinguem Verificado de Validado", () => {
  assert.ok(field.includes("<WhatsAppSendCodeButton"));
  assert.ok(field.includes("return <WhatsAppCodeInput"), "o campo de código substitui o do número");
  assert.ok(field.includes('validation.available ? "Verificado" : ""'));
  assert.ok(controls.includes("Validado"));
  assert.ok(controls.includes('placeholder="Código de 4 dígitos"'));
  assert.ok(controls.includes('autoComplete="one-time-code"'));
  assert.ok(controls.includes("event.preventDefault();\n            event.stopPropagation();"), "Enter não envia o formulário");
  assert.ok(!controls.includes("Enviando"), "envio mostra somente o carregamento");
});

test("cadastros de cliente usam o mesmo componente", () => {
  for (const path of [
    "src/features/customers/presentation/CreateCustomerPage.tsx",
    "src/features/customers/presentation/CustomerDetailsPage.tsx",
    "src/features/orders/presentation/QuickCustomerModal.tsx",
    "src/features/orders/presentation/OrderCustomerSection.tsx",
    "src/features/registrations/presentation/RegistrationEditor.tsx",
    "src/features/field-tracking/presentation/LogisticsPreorder.tsx",
    "src/features/sales/presentation/SalesQuickCustomerDialog.tsx",
  ]) assert.ok(read(path).includes("customerValidation="), path);
  for (const path of [
    "src/features/customers/presentation/CustomerDetailsPage.tsx",
    "src/features/orders/presentation/OrderCustomerSection.tsx",
  ]) assert.ok(read(path).includes("<CustomerWhatsAppReadField"), path);
});

test("salvar o cliente associa a validação feita antes do salvamento", () => {
  for (const [path, calls] of [
    ["src/features/customers/infrastructure/customers.repository.ts", 2],
    ["src/features/orders/infrastructure/orders-customer.repository.ts", 2],
    ["src/features/registrations/infrastructure/registrations.repository.ts", 1],
    ["src/features/sales/infrastructure/sales-operations.repository.ts", 1],
  ]) assert.equal((read(path).match(/await applyPendingWhatsAppValidation\(/g) || []).length, calls, path);
});

test("o navegador não grava validação nem recebe o código", () => {
  const repository = read("src/features/customers/infrastructure/customer-whatsapp-validation.repository.ts");
  assert.doesNotMatch(repository, /\.from\("customer_whatsapp_/);
  assert.doesNotMatch(repository, /console\./);
  assert.ok(!repository.includes("code?: string"), "a resposta não tem o código");
});

test("um único modal pergunta no cadastro do cliente e na criação da OS", () => {
  assert.ok(prompt.includes('title="Número não validado"'));
  assert.ok(prompt.includes("Deseja criar o cliente sem validar o número de WhatsApp?"));
  assert.ok(prompt.includes("Sim, criar cliente"));
  assert.ok(prompt.includes("Deseja criar a ordem de serviço sem validar o número de WhatsApp do cliente?"));
  assert.ok(prompt.includes('"Não, validar"') && prompt.includes("Sim, criar OS"));
  assert.ok(gate.includes("scrollIntoView") && gate.includes("[data-customer-whatsapp-field]"));
  assert.doesNotMatch(gate, /sendWhatsAppValidationCode/, "nunca envia o código sozinho");
});

test("todos os fluxos de criação de cliente usam a confirmação compartilhada", () => {
  for (const path of [
    "src/features/customers/presentation/CreateCustomerPage.tsx",
    "src/features/orders/presentation/QuickCustomerModal.tsx",
    "src/features/registrations/presentation/TabRegistrations.tsx",
    "src/features/sales/presentation/SalesQuickCustomerDialog.tsx",
  ]) {
    const source = read(path);
    assert.ok(source.includes("{...CUSTOMER_CREATION_PROMPT}"), path);
    assert.match(source, /ref=\{(whatsAppGate)\.scopeRef\}/, path);
  }
  for (const [path, creation] of [
    ["src/features/customers/application/useCreateCustomer.ts", "createCustomer(organizationId"],
    ["src/features/orders/presentation/QuickCustomerModal.tsx", "createQuickCustomer(activeOrganizationId"],
    ["src/features/registrations/presentation/TabRegistrations.tsx", "await saveRegistration("],
    ["src/features/sales/presentation/SalesQuickCustomerDialog.tsx", "mutation.mutate()"],
  ]) {
    const source = read(path);
    const asked = source.indexOf("whatsAppGate.confirm()");
    assert.ok(asked > 0 && asked < source.indexOf(creation, asked), path + " pergunta antes de criar");
  }
  const registrations = read("src/features/registrations/presentation/TabRegistrations.tsx");
  assert.ok(registrations.includes('!savedRegistrationId.current && form.roles.includes("customer")'), "só ao criar cliente");
});

test("cadastro dentro da OS não repete a pergunta e a dispensa não sai do fluxo", () => {
  const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
  assert.ok(editor.includes("onSave={saveOrder}"));
  assert.ok(editor.includes("!formState.editingOS && !dismissal?.matches(orderCustomerRef, orderWhatsapp)"));
  assert.ok(editor.includes("dismissal?.observe(") || editor.includes("whatsAppDismissal?.observe("));
  assert.ok(editor.includes("{...ORDER_CREATION_PROMPT}"));
  assert.ok(read("src/features/orders/presentation/OrderWorkflowModals.tsx").includes("onCreatedWithoutValidation={whatsAppDismissal.set}"));
  assert.ok(read("src/features/orders/presentation/QuickCustomerModal.tsx").includes("onCreatedWithoutValidation?.(customer.id, form.whatsapp)"));
  const state = read("src/features/orders/application/useOrderFormState.ts");
  assert.equal((state.match(/whatsAppDismissal\.clear\(\)/g) || []).length, 2, "abrir e fechar o formulário limpam a dispensa");
});

test("retorno e reabertura que criam OS também perguntam", () => {
  const dialog = read("src/features/orders/presentation/OrderReturnStartDialog.tsx");
  assert.ok(dialog.includes("{...ORDER_CREATION_PROMPT}"));
  assert.ok(dialog.indexOf("whatsAppGate.confirm()") < dialog.indexOf("create_service_order_return_v1"));
  assert.ok(dialog.includes("<CustomerWhatsAppReadField"));
  assert.ok(read("src/features/orders/presentation/OrderActiveWarrantyNotice.tsx").includes("<OrderReturnStartDialog"), "aviso de garantia usa o mesmo diálogo");
});

test("configuração por empresa vem desativada e fica nas configurações de OS", () => {
  const dialog = read("src/features/orders/presentation/OrderSettingsDialog.tsx");
  assert.ok(dialog.includes('label="Validação do WhatsApp do cliente"'));
  assert.ok(dialog.includes("Permitir a confirmação do número de WhatsApp do cliente por meio de um código de segurança."));
  const settings = read("src/features/settings/infrastructure/company-settings.repository.ts");
  assert.ok(settings.includes("customer_whatsapp_validation_enabled: false,"));
  assert.ok(settings.includes("customer_whatsapp_validation_enabled: row.customer_whatsapp_validation_enabled === true"));
  assert.ok(read("supabase/migrations/20261224150000_customer_whatsapp_validation.sql")
    .includes("customer_whatsapp_validation_enabled boolean not null default false"));
});

test("na edição e na leitura o Enviar código não depende de clicar antes em Verificar", () => {
  assert.ok(field.includes('(verificationMode === "edit" || !canVerify || (result?.kind !== "checking"'));
  // Número vindo de conversa dispensa a consulta de existência, nunca a validação.
  assert.ok(field.includes("active: Boolean(customerValidation),"));
  assert.ok(!field.includes("Boolean(customerValidation) && verificationEnabled"));
  assert.equal(field.match(/flow\.send|validation\.send/g), null, "o campo nunca envia o código sozinho");
});

test("telas que exibem o cadastro mostram quando o número está validado", () => {
  for (const path of [
    "customers/presentation/CustomersList", "customers/presentation/PartnerCustomersList",
    "customers/presentation/CrmSegmentsWorkspace", "registrations/presentation/RegistrationDetails",
    "registrations/presentation/TabRegistrations", "orders/presentation/OrderDetailsContent",
    "orders/presentation/OrderCompletionModal", "orders/presentation/OrderSignatureRequestDialog",
    "orders/presentation/OrderTerminalExitDialog", "orders/presentation/OrderCustomerSection",
    "customer-requests/presentation/TabCustomerRequests", "quotes/presentation/SiteQuoteDetailsPage",
    "appointments/presentation/AppointmentDetailsDialog", "pdv/presentation/PdvSaleWorkspace",
    "sales/presentation/SalesCheckoutDialog", "work-items/presentation/WorkItemDialog",
    "work-items/presentation/WorkItemReadonlyDetails", "telephony/presentation/PbxCrmContactPanel",
    "whatsapp-channels/presentation/UnionWhatsAppContactsDialog", "whatsapp-channels/presentation/UnionWhatsAppCrmMenu",
  ]) {
    assert.ok(read("src/features/" + path + ".tsx").includes("<WhatsAppValidatedMark customerRef="), path);
  }
});


test("dispensa exige justificativa registrada antes da criação e mostra alerta junto ao número",()=>{
 assert.match(prompt,/label="Justificativa"/);
 assert.match(prompt,/required rows=\{4\}/);
 assert.match(prompt,/validWhatsAppJustification\(reason\)/);
 assert.match(gate,/await reserveWhatsAppJustification/);
 assert.ok(gate.indexOf("await reserveWhatsAppJustification")<gate.indexOf('settle("dismissed")'));
 assert.match(field,/justification \? <WhatsAppJustificationMark/);
 const mark=read("src/features/customers/presentation/WhatsAppJustificationMark.tsx");
 assert.match(mark,/Ver justificativa do WhatsApp não validado/);
 assert.match(mark,/justification.reason/);
 assert.match(read("src/features/orders/presentation/OrderDetailsContent.tsx"),/showJustification orderId=\{detail.id\}/);
 assert.match(read("src/features/registrations/presentation/RegistrationDetails.tsx"),/showJustification/);
});
