import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
const info = read("src/features/orders/presentation/OrderInformationSection.tsx");
const field = read("src/features/orders/presentation/OrderInvoiceField.tsx");
const found = read("src/features/orders/presentation/OrderInvoiceFoundDialog.tsx");
const nfce = read("src/features/orders/presentation/OrderNfceDialog.tsx");
const workflow = read("src/features/orders/application/useOrderEditorWorkflow.ts");
const attachment = read("src/features/orders/application/order-invoice-attachment.ts");
const edge = read("supabase/functions/order-invoice-lookup/index.ts");
const provider = read("supabase/functions/order-invoice-lookup/provider.mjs");
const migration = read("supabase/migrations/20261223205730_os_warranty_invoice_import.sql");

test("os componentes novos compilam", async () => {
  for (const [name, source] of [["OrderInvoiceField.tsx", field], ["OrderInvoiceFoundDialog.tsx", found], ["OrderNfceDialog.tsx", nfce], ["OrderInvoiceImportNotice.tsx", read("src/features/orders/presentation/OrderInvoiceImportNotice.tsx")]]) {
    assert.ok((await transformWithEsbuild(source, name, { loader: "tsx" })).code, name);
  }
});

test("abertura da OS: Cliente, Informações da OS, Posse do equipamento e Equipamento, nessa ordem", () => {
  const at = marker => {
    const index = editor.indexOf(marker);
    assert.ok(index >= 0, `Falta ${marker}`);
    return index;
  };
  const customer = at('stepProps("customer")');
  const information = at('stepProps("problem")');
  const possession = at('stepProps("logistics")');
  const equipment = at('stepProps("equipment")');
  const warrantyNotice = at("<OrderActiveWarrantyNotice");
  const custom = at('stepProps("custom_fields")');
  assert.ok(customer < information && information < possession && possession < equipment && equipment < warrantyNotice && warrantyNotice < custom);
});

test("editor móvel segue a mesma ordem: Cliente, Atendimento e OS, Local do atendimento e Equipamento", () => {
  const mobile = read("src/features/device-capture/presentation/MobileOrderEditPage.tsx");
  const order = ['<Section title="Cliente">', '<Section title="Atendimento e OS">', '<Section title="Local do atendimento">', '<Section title="Equipamento">', '<Section title="Observações">'].map(marker => mobile.indexOf(marker));
  assert.ok(order.every(index => index >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test("campo de chave de acesso só aparece com a configuração ativa e tipo classificado como garantia", () => {
  assert.ok(editor.includes("shouldOfferInvoiceField({"));
  assert.ok(editor.includes("warranty_invoice_lookup_enabled === true"));
  assert.ok(editor.includes("const invoiceField = offerInvoice ? <OrderInvoiceField"));
  assert.ok(editor.includes("invoiceField={invoiceField}"));
  const typeSelect = info.indexOf('label="Tipo de atendimento"');
  assert.ok(typeSelect >= 0 && info.indexOf("{invoiceField}") > typeSelect);
  // A garantia vem da classificação do tipo, nunca do nome.
  const draft = read("src/features/orders/domain/invoice-draft.ts");
  assert.ok(draft.includes("is_warranty_service === true"));
  assert.ok(!/title\.toLowerCase|name\.toLowerCase\(\)\.includes\("garantia"/.test(draft));
});

test("campo: celular conectado no desktop e apenas Tirar foto no celular", () => {
  // Sem JS de breakpoint (evita piscar): "Tirar foto" só abaixo de md; o botão compartilhado "Usar celular" já some no celular.
  assert.ok(!field.includes("useIsMobile"));
  assert.match(field, /Tirar foto<\/AdminButton>/);
  assert.ok(field.includes('className="h-10 shrink-0 md:hidden"'));
  assert.ok(field.includes('context="invoice"'));
  assert.ok(read("src/shared/ui/admin/AdminUseMobileButton.tsx").includes('"hidden md:inline-flex"'));
  assert.ok(field.includes("<FiscalCodeScanner"));
  assert.ok(field.includes("parseFiscalScan"));
  assert.ok(field.includes('id="order-invoice-key"'));
  // consulta automática após leitura válida, sem chamada duplicada
  assert.ok(field.includes("inFlightRef"));
  assert.ok(field.includes("if (scan.ok) { void submit(next, sourceForTyped()); return; }"));
});

test("campo e salvamento usam o mesmo predicado (sem aparelho e descarte não exigem nota)", async () => {
  const draft = read("src/features/orders/domain/invoice-draft.ts");
  assert.ok(draft.includes("!args.provisional"));
  assert.ok(editor.includes("provisional: (formState.form.equipment_provisional_fields?.length ?? 0) > 0"));
  assert.ok(workflow.includes("editing:false,provisional:provisionalCreate"));
});

test("CatalogCombobox: criação inline só em selectionOnly, sem criar sozinho, com Enter no teclado", () => {
  const combo = read("src/shared/ui/admin/CatalogCombobox.tsx");
  assert.ok(combo.includes("selectionOnly && createOption && cleanCatalogValue(inputValue) && !exactOption"));
  assert.ok(combo.includes("selectionOnly && createOption && !createOption.busy && !exactOption && filteredOptions.length === 0"));
  assert.ok(!/useEffect\([^)]*createOption\.onCreate/.test(combo));
  assert.ok(combo.includes("createOption?: {"));
});

test("NFC-e não chama o Meu DANFE e oferece SEFAZ, cópia da chave e anexos", () => {
  assert.ok(field.includes('if (scan.model === "65")'));
  const nfceBranch = field.slice(field.indexOf('if (scan.model === "65")'), field.indexOf("const cached = cacheRef"));
  assert.ok(!nfceBranch.includes("lookupOrderInvoice"));
  for (const text of ["Este documento é uma NFC-e", "A recuperação automática ainda não está disponível.", "Consultar na SEFAZ", "Copiar chave de acesso"]) {
    assert.ok(nfce.includes(text), text);
  }
  assert.ok(nfce.includes("nfceConsultUrl"));
});

test("modal Nota fiscal localizada tem os dados exigidos e a ação principal", () => {
  for (const text of ["Nota fiscal localizada", "Utilizar nota fiscal", "Chave de acesso", "CNPJ do emitente", "Município / UF do emitente", "Valor total", "Substituir pelos dados da nota", "Justificativa da exceção"]) {
    assert.ok(found.includes(text), text);
  }
  assert.ok(found.includes("preselectProductIndex"));
});

test("modal simplificado: sections do CRM, DANFE no visualizador padrão e aviso de prazo configurável", () => {
  const settings = read("src/features/orders/presentation/OrderSettingsDialog.tsx");
  for (const removed of ["Documento recuperado:", "Situação fiscal atual:", "prazo padrão da empresa", "elegibilidade", "AdminSegmentedControl", "DANFE (PDF)", "Dados da nota\""]) {
    assert.ok(!found.includes(removed), removed);
  }
  assert.ok(settings.includes("Prazo de garantia da nota (dias)") && settings.includes("warranty_invoice_max_age_days"));
  assert.ok(!settings.includes("warranty_invoice_default_months"), "não voltar ao prazo em meses");
  assert.ok(found.includes("evaluateInvoiceWarranty(doc.issueDate, warrantyMaxAgeDays)") && found.includes("data-invoice-warranty-status"));
  assert.ok(field.includes("Consultando a nota fiscal e validando o prazo de garantia") && field.includes("evaluateInvoiceWarranty(draft.issueDate, warrantyMaxAgeDays)"));
  assert.ok(editor.includes("warrantyMaxAgeDays={invoiceCompanySettings.data?.warranty_invoice_max_age_days"));
  assert.ok(!edge.includes("addMonthsToIsoDate"), "não calcular meses nem alterar o contrato fiscal");
  assert.equal((found.match(/<Section title=/g) || []).length >= 4, true);
  assert.ok(found.includes("<PdfPreviewDialog") && found.includes("Visualizar DANFE") && found.includes("headerActions="));
  assert.ok(found.includes("Os documentos recuperados serão anexados automaticamente à OS ao salvar."));
  assert.ok(found.includes("<CrmHelp") && !found.includes("Serão anexados automaticamente à OS ao salvar."));
  assert.ok(found.includes("documentTag(result.filesAvailable.pdf") && found.includes("recuperado"));
  assert.ok(!found.includes("Data de emissão\""), "emissão e compra aparecem uma vez só");
});

test("salvar: nota obrigatória bloqueia antes de criar e documentos são anexados sem desfazer a OS", () => {
  const requirement = workflow.indexOf("invoiceRequirementError({");
  assert.ok(requirement > 0 && requirement < workflow.indexOf("const preparation=prepareOrderForm("));
  const persist = workflow.indexOf("persistServiceOrder({");
  const finalize = workflow.indexOf("finalizeOrderInvoice({");
  assert.ok(finalize > persist);
  assert.ok(finalize > workflow.indexOf("persistNewOrderEntryChecklist(submission.orderId"));
  assert.ok(attachment.includes("registerOrderInvoiceUsage"));
  assert.ok(attachment.includes("attachOrderSituationDocument"));
  assert.ok(attachment.includes("confirmOrderInvoiceDocuments"));
  assert.ok(!attachment.includes("createServiceOrderHistoryNote"));
});

test("a chave da API fica só no secret do backend e nunca vai ao frontend, ao banco ou aos logs", () => {
  assert.ok(edge.includes('Deno.env.get("MEUDANFE_API_KEY")'));
  assert.ok(provider.includes('"Api-Key"'));
  assert.ok(!/console\.(log|info|warn|error)\([^)]*apiKey/i.test(edge + provider));
  assert.ok(!/\.(insert|upsert)\([^)]*apiKey/i.test(edge));
  assert.ok(!/api_key|apiKey|MEUDANFE_API_KEY/i.test(migration.replace(/--.*$/gm, "")));
  for (const source of [editor, info, field, found, nfce, attachment, read("src/features/orders/infrastructure/order-invoice.gateway.ts")]) {
    assert.ok(!/MEUDANFE_API_KEY|Api-Key/.test(source));
  }
});

test("migration é aditiva, com RLS nas tabelas novas e bucket privado", () => {
  assert.ok(!/\bdrop\s+(table|column|schema)\b|\btruncate\b|\bdelete\s+from\b/i.test(migration));
  for (const table of ["order_invoice_imports", "order_invoice_usages"]) {
    assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
  }
  assert.match(migration, /'order-invoice-imports'[\s\S]*?false/);
  assert.ok(migration.includes("orders.warranty_invoice.override"));
});

test("endurecimento da auditoria: permissões efetivas, XML sem sobrescrita e registro serializado", () => {
  assert.ok(edge.includes('"check_order_invoice_access_v1"'));
  assert.ok(!edge.includes("user_permission_overrides"));
  assert.ok(edge.includes('"use_lookup"'));
  assert.ok(edge.includes('provider === providerId'));
  assert.ok(edge.includes('hidden: !canSeeDocuments'));
  assert.match(migration, /order_invoice_imports where id = p_import_id and organization_id = p_organization_id for update/);
  assert.ok(migration.includes("on conflict (order_id, import_id) do nothing"));
  assert.ok(migration.includes("A data da compra deve ser a data de emissão da nota fiscal."));
  assert.ok(migration.includes("check_order_invoice_access_v1"));
});

test("trocar para tipo sem garantia oculta o campo, preserva a nota consultada e só anexa quando oferecida", () => {
  const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
  const workflow = read("src/features/orders/application/useOrderEditorWorkflow.ts");
  assert.ok(!editor.includes("setInvoiceDraft(null)"), "a nota consultada não é descartada em silêncio");
  assert.ok(editor.includes('data-testid="order-invoice-suspended"'));
  assert.ok(workflow.includes("invoiceOffered&&formState.invoiceDraft"), "só anexa quando o campo está oferecido");
});

test("leitura da nota é por foto (sem câmera ao vivo): código, depois número da chave por OCR, sem reiniciar câmera", () => {
  const scanner = read("src/features/device-capture/presentation/FiscalCodeScanner.tsx");
  const reader = read("src/features/device-capture/application/fiscal-photo-reader.ts");
  const mobile = read("src/features/device-capture/presentation/MobileDeviceCapturePage.tsx");
  assert.ok(scanner.includes('capture="environment"') && scanner.includes("Tirar foto da nota"));
  assert.ok(!scanner.includes("getUserMedia") && !scanner.includes("decodeFromConstraints") && !scanner.includes("<video"));
  assert.ok(scanner.indexOf("readCodesFromPhoto(file)") < scanner.indexOf("readAccessKeysByOcr(file)"), "código de barras/QR primeiro, OCR depois");
  assert.ok(!mobile.includes("Reiniciar câmera"));
  assert.ok(mobile.includes('cancelLabel=""'));
  assert.ok(reader.includes("findAccessKeysInText") && reader.includes('import("tesseract.js")'));
  assert.ok(reader.includes('tessedit_char_whitelist: "0123456789 "'));
});

test("layout: chave ao lado do tipo de atendimento e botão de consulta colado ao input", () => {
  const info = read("src/features/orders/presentation/OrderInformationSection.tsx");
  const input = field.slice(field.indexOf('data-invoice-field="input"'));
  assert.ok(info.indexOf("{invoiceField}") > info.indexOf('label="Tipo de atendimento"') && info.indexOf("{invoiceField}") < info.indexOf('label="Situação"'), "campo logo depois do tipo, antes da situação");
  assert.ok(!field.includes('data-invoice-field="input"') || !/className="min-w-0 sm:col-span-2" data-invoice-field="input"/.test(field), "no estado de digitação ocupa só uma coluna");
  assert.ok(input.includes('className="rounded-r-none border-r-0"'));
  assert.ok(input.includes('rounded-r-lg border border-primary bg-primary'), "botão anexado ao input, como o enviar do atendimento");
});
