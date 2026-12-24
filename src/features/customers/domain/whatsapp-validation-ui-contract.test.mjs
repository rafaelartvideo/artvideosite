import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const field = read("src/features/whatsapp-channels/presentation/WhatsAppNumberVerification.tsx");
const controls = read("src/features/customers/presentation/CustomerWhatsAppValidationControls.tsx");
const gate = read("src/features/orders/application/useOrderWhatsAppGate.ts");
const prompt = read("src/features/orders/presentation/OrderWhatsAppValidationPrompt.tsx");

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
  ]) assert.equal((read(path).match(/await applyPendingWhatsAppValidation\(/g) || []).length, calls, path);
});

test("o navegador não grava validação nem recebe o código", () => {
  const repository = read("src/features/customers/infrastructure/customer-whatsapp-validation.repository.ts");
  assert.doesNotMatch(repository, /\.from\("customer_whatsapp_/);
  assert.doesNotMatch(repository, /console\./);
  assert.ok(!repository.includes("code?: string"), "a resposta não tem o código");
});

test("criação da OS pergunta antes, sem exigir a validação nem duplicar", () => {
  assert.ok(prompt.includes('title="Número não validado"'));
  assert.ok(prompt.includes("Deseja criar a ordem de serviço sem validar o número de WhatsApp do cliente?"));
  assert.ok(prompt.includes('"Não, validar"') && prompt.includes("Sim, criar OS"));
  assert.ok(gate.includes("if (inFlight.current) return;"));
  assert.ok(gate.includes("confirmed.current = key;"), "não repete a pergunta já confirmada");
  assert.ok(gate.includes("scrollIntoView") && gate.includes("[data-order-customer]"));
  assert.doesNotMatch(gate, /sendWhatsAppValidationCode/, "nunca envia o código sozinho");
  const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
  assert.ok(editor.includes("onSave={whatsAppGate.save}"));
  assert.ok(editor.includes('data-order-customer=""'));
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
