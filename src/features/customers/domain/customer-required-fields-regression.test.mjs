import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");
const addressSource = read("src/lib/address.ts");
const compiled = await transformWithEsbuild(addressSource, "src/lib/address.ts", { loader: "ts", format: "esm" });
const { validateCustomerAddress } = await import("data:text/javascript;base64," + Buffer.from(compiled.code).toString("base64"));

test("endereço vazio exige CEP, rua, número, bairro, cidade e UF", () => {
  assert.deepEqual(Object.keys(validateCustomerAddress({})).sort(), [
    "city", "neighborhood", "number", "state", "street", "zip_code",
  ]);
});

test("complemento e link de localização continuam opcionais", () => {
  const address = {zip_code:"49000-000",street:"Rua Teste",number:"25",
    neighborhood:"Centro",city:"Aracaju",state:"SE",complement:"",shared_map_url:""};
  assert.deepEqual(validateCustomerAddress(address), {});
});

test("CEP e UF inválidos são rejeitados", () => {
  const address = {zip_code:"490",street:"Rua Teste",number:"25",
    neighborhood:"Centro",city:"Aracaju",state:"S"};
  const errors = validateCustomerAddress(address);
  assert.ok(errors.zip_code);
  assert.ok(errors.state);
});

test("telefone é requerido apenas na criação de clientes", () => {
  const customer = read("src/features/customers/domain/customer-form.ts");
  const registration = read("src/features/registrations/domain/registration-form.ts");
  const create = read("src/features/customers/application/useCreateCustomer.ts");
  const quick = read("src/features/orders/presentation/QuickCustomerModal.tsx");
  const general = read("src/features/registrations/presentation/TabRegistrations.tsx");
  assert.match(customer, /requirePhone && !phone/);
  assert.match(registration, /requireCustomerPhone && form\.roles\.includes\("customer"\)/);
  assert.match(create, /validateCustomerFormFields\(form, \{ requirePhone: true \}\)/);
  assert.match(quick, /validateCustomerFormFields\(form, \{ requirePhone: true \}\)/);
  assert.match(general, /validateRegistrationFormFields\(form, \{ requireCustomerPhone: creating \}\)/);
});

test("endereço obrigatório bloqueia gravação incompleta nos três formulários", () => {
  const create = read("src/features/customers/application/useCreateCustomer.ts");
  const quick = read("src/features/orders/presentation/QuickCustomerModal.tsx");
  const general = read("src/features/registrations/presentation/TabRegistrations.tsx");
  assert.ok(create.includes("validateCustomerAddress(address)"));
  assert.ok(quick.includes("addresses.every(address => Object.keys(validateCustomerAddress(address)).length === 0)"));
  assert.ok(general.includes("validateCustomerAddress(address)"));
});

test("botões dentro dos inputs copiam telefone e WhatsApp nos dois sentidos", () => {
  const inputs = read("src/shared/ui/admin/AdminFormControls.tsx");
  const quick = read("src/features/orders/presentation/QuickCustomerModal.tsx");
  assert.ok(inputs.includes("onCopyWhatsapp"));
  assert.ok(inputs.includes("copyFromWhatsapp"));
  assert.ok(inputs.includes("onCopyPhone"));
  assert.ok(quick.includes("copyFromWhatsapp={form.whatsapp}"));
  assert.ok(quick.includes("copyFromPhone={form.phone}"));
});


test("Cadastros prepara a ficha completa e só reaproveita páginas da mesma empresa", () => {
  const tab = read("src/features/registrations/presentation/TabRegistrations.tsx");
  const details = read("src/features/registrations/presentation/RegistrationDetails.tsx");
  assert.match(tab, /placeholderData: \(previous, previousQuery\) => previousQuery\?\.queryKey\[2\] === activeOrganizationId \? previous : undefined/);
  const start = tab.indexOf("  const detailQuery =");
  const end = tab.indexOf("  const routeRegistration =", start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(tab.slice(start, end), /placeholderData/);
  assert.match(tab, /const registrationPreparing = recordLoading \|\| supplierDetailsPending \|\| employeeAccessPending/);
  assert.match(tab, /if \(registrationPreparing \|\| registrationPreparationError\) return registrationPreparationPage\(closeDetail\)/);
  assert.match(tab, /preview=\{detailPreview\}/);
  assert.match(details, /smoothMotion=\{false\}/);
  assert.match(details, /\{!preview && <Section title="Endereços"/);
  assert.match(details, /canEdit && !preview && <BtnPrimary onClick=\{onEdit\}>Editar/);
});

test("CRM não aplica scroll para o topo automaticamente ao navegar", () => {
  const app = read("src/app/App.tsx");
  const admin = read("src/app/Admin.tsx");
  const pages = read("src/shared/ui/admin/AdminLayout.tsx");
  assert.match(app, /if \(!pathname\.startsWith\("\/admin"\)\)/);
  assert.doesNotMatch(admin, /root\.scrollTop = 0/);
  assert.match(admin, /root\.scrollTop = ordersListScrollRef\.current/);
  assert.match(pages, /smoothMotion = false/);
});

test("lista de Cadastros mantém cache e volta à posição anterior", () => {
  const tab = read("src/features/registrations/presentation/TabRegistrations.tsx");
  const admin = read("src/app/Admin.tsx");
  assert.match(tab, /registrationsQuery\.isPending && !registrationsQuery\.data/);
  assert.match(admin, /customersListScrollRef\.current = contentRef\.current\?\.scrollTop/);
  assert.match(admin, /root\.scrollTop = customersListScrollRef\.current/);
});

test("cadastros usam a mesma ordem em duas colunas e localização opcional na última linha", () => {
  const fields = read("src/shared/ui/address/AddressFields.tsx");
  const options = read("src/shared/ui/address/AddressLocationFields.tsx");
  assert.match(fields,/field\("complement", "Complemento", showMapLink \? "min-w-0" : "min-w-0 sm:col-span-2"\)/);
  assert.match(fields, /sm:grid-cols-2[\s\S]*?\{zipField\}[\s\S]*?field\("number", "Número"\)[\s\S]*?<AddressLocationFields[\s\S]*?field\("street", "Rua \/ Logradouro"\)[\s\S]*?field\("complement", "Complemento"[\s\S]*?field\("shared_map_url", "Link de localização"\)/);
  assert.match(options, /label="Estado \(UF\)"[\s\S]*?label="Cidade"[\s\S]*?label="Bairro"/);
  assert.match(options, /servicodados\.ibge\.gov\.br/);
  assert.match(options, /"Zona rural"/);
  assert.match(options, /eq\("organization_id",activeOrganizationId!\)\.eq\("state",uf\)\.eq\("city",city\)/);
  assert.match(options, /onChange\(\{state,city:"",neighborhood:""\}\)/);
  assert.match(options, /freeText allowCreate=\{false\}/);
  for (const path of [
    "src/features/orders/presentation/QuickCustomerAddressesEditor.tsx",
    "src/features/registrations/presentation/RegistrationAddressesEditor.tsx",
    "src/features/customers/presentation/CreateCustomerPage.tsx",
    "src/features/customers/presentation/CustomerDetailsPage.tsx",
    "src/features/orders/presentation/OrderCustomerSection.tsx",
    "src/features/sales/presentation/SalesQuickCustomerDialog.tsx",
  ]) assert.match(read(path), /<AddressFields[\s\S]*?showMapLink/,path);
});
