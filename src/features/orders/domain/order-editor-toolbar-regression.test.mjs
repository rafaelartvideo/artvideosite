import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read = path => readFileSync(path, "utf8");

test("Nova OS e Editar OS alinham todas as ações à direita nos modais", async () => {
  const actions = read("src/features/orders/presentation/OrderFormActions.tsx");
  const editor = read("src/features/orders/presentation/OrderEditorPage.tsx");
  const bridge = read("src/features/orders/presentation/OrderMobileEditBridge.tsx");

  for (const [path, source] of [
    ["OrderFormActions.tsx", actions],
    ["OrderEditorPage.tsx", editor],
    ["OrderMobileEditBridge.tsx", bridge],
  ]) {
    assert.ok((await transformWithEsbuild(source, path, { loader: "tsx" })).code.length > 0);
  }

  const backIndex = actions.indexOf("<BtnSecondary");
  const rightGroupIndex = actions.indexOf('className={`${inDialog ? "" : "ml-auto "}flex min-w-0 flex-wrap items-center justify-end gap-2`}');
  const mobileIndex = actions.indexOf("{rightActions}");
  const saveIndex = actions.indexOf("<BtnPrimary");
  assert.ok(backIndex >= 0 && backIndex < rightGroupIndex && rightGroupIndex < mobileIndex && mobileIndex < saveIndex,
    "Voltar deve preceder Usar celular e Salvar, com grupo alinhado à direita no modal");
  assert.ok(actions.includes('if (inDialog) return <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2">'));
  assert.ok(actions.includes('className="!justify-between gap-2 sm:gap-3"'));
  assert.ok(editor.includes("editing={Boolean(editingOS)}"));
  assert.ok(editor.includes("rightActions={editingOS && hasPermission(\"orders.edit\")"));
  assert.ok(bridge.includes("<AdminUseMobileButton"));
});

test("Nova OS usa Criar com ícone de adição à direita e preserva estado de salvamento", () => {
  const actions = read("src/features/orders/presentation/OrderFormActions.tsx");
  assert.match(actions, /editing \? "Salvar" : "Criar"/);
  assert.match(actions, /loadingText=\{editing \? "Salvando\.\.\." : "Criando\.\.\."\}/);
  assert.match(actions, /\{!editing && <Plus size=\{16\}/);
  assert.match(actions, /loading=\{saving\}/);
  assert.match(actions, /\{canSave && \(/);
});

test("Usar celular usa UI sem gradiente e indicador verde compartilhado", async () => {
  const ui = read("src/shared/ui/admin/AdminUseMobileButton.tsx");
  const files = [
    "src/features/orders/presentation/OrderMobileEditBridge.tsx",
    "src/features/orders/presentation/DeviceCaptureBridge.tsx",
    "src/features/checklists/presentation/OrderChecklistMobileBridge.tsx",
  ];
  assert.ok((await transformWithEsbuild(ui, "AdminUseMobileButton.tsx", { loader: "tsx" })).code);
  assert.match(ui, /border-primary\/30/);
  assert.match(ui, /bg-card px-3 text-xs/);
  assert.match(ui, /animate-ping rounded-full bg-emerald-300/);
  assert.doesNotMatch(ui, /admin-primary-gradient|bg-\[#0057e7\]/);
  for (const file of files) assert.match(read(file), /<AdminUseMobileButton/);
  assert.match(read(files[2]), /showOnMobile=\{scope === "payment-proof" \|\| terminalEvidence\}/);
});

test("retorno e reabertura ficam apenas na lista, navegação junto ao número e modal apenas com motivo", async () => {
  const controls = read("src/features/orders/presentation/OrderReturnsPanel.tsx");
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  const editor = read("src/features/orders/presentation/OrderInformationSection.tsx");
  const migration = read("supabase/migrations-archive/20261110123500_force_return_urgent_priority.sql");

  assert.ok((await transformWithEsbuild(controls, "OrderReturnsPanel.tsx", { loader: "tsx" })).code);
  assert.ok((await transformWithEsbuild(details, "OrderDetailsPage.tsx", { loader: "tsx" })).code);
  assert.match(details, /<OrderReturnSwitcher order=\{detail\} \/>/);
  const toolbar = read("src/features/orders/presentation/OrderDetailsActions.tsx");
  const completion = read("src/features/orders/application/useOrderCompletion.ts");
  const list = read("src/features/orders/presentation/OrdersTable.tsx");
  assert.doesNotMatch(toolbar, /OrderReturnActions|Iniciar retorno|Reabrir OS/);
  assert.match(list, /canStartReturn \? "Iniciar retorno" : "Reabrir OS"/);
  assert.match(toolbar, /const returnReady =/);
  assert.match(completion, /Classifique a garantia do retorno antes de abrir a conclusão/);
  assert.doesNotMatch(details, /<OrderReturnActions/);
  assert.doesNotMatch(details, /<OrderReturnsPanel/);
  assert.doesNotMatch(controls, /<MoreHorizontal|<DropdownMenuTrigger/);
  assert.doesNotMatch(controls, /OrderReturnActions|Iniciar retorno|Reabrir OS/);
  assert.match(details, /<OrderReturnDiagnosisGate/);
  assert.match(controls, /<ArrowLeftRight size=\{13\}/);
  const start = read("src/features/orders/presentation/OrderReturnStartDialog.tsx");
  assert.match(start, /Motivo do retorno <span className="text-red-600"/);
  assert.match(start, /p_classification: "analysis"/);
  assert.doesNotMatch(controls, /Atendimentos e retornos|Relato na nova entrada|Serviços e peças anteriores \(somente leitura\)/);
  assert.doesNotMatch(start, /Uma nova etapa será criada|Os serviços antigos não serão copiados/);
  assert.doesNotMatch(controls, /Classificação inicial/);
  assert.match(editor, /value=\{editingOS\?\.return_root_id \? "urgente" : form.priority\}/);
  assert.match(editor, /disabled=\{Boolean\(editingOS\?\.return_root_id\)\}/);
  assert.match(migration, /new.priority := 'urgente'/);
  assert.match(migration, /where return_root_id is not null/);
});

test("endereço reaparece nas OS normais e retorno continua com motivo informado na abertura", async () => {
  const details = read("src/features/orders/presentation/OrderDetailsContent.tsx");
  const gate = read("src/features/orders/presentation/OrderReturnDiagnosisGate.tsx");
  const summary = read("src/features/orders/presentation/OrderSolutionSummary.tsx");
  for (const [name, source] of [["OrderDetailsContent.tsx", details], ["OrderReturnDiagnosisGate.tsx", gate], ["OrderSolutionSummary.tsx", summary]]) {
    assert.ok((await transformWithEsbuild(source, name, { loader: "tsx" })).code);
  }
  assert.match(details, /!isReturnOrder && !isDisposal && hasPermission\("orders\.section\.address"\)/);
  assert.match(details, /<Section title="Dados de endereço">/);
  assert.match(details, /const isReturnOrder = Boolean\(detail\.return_root_id\)/);
  assert.match(details, /detail\.return_reason \|\| detail\.customer_notes/);
  assert.match(details, /isReturnOrder \? "Motivo do retorno" : "Descrição do problema"/);
  assert.match(details, /!isReturnOrder && !isDisposal && hasPermission\("orders\.section\.service_location"\)/);
  assert.match(gate, /Motivo do retorno: <span/);
  assert.doesNotMatch(summary, /Descrição do problema/);
  assert.match(details, /<Section title=\{detail\.order_intake_mode \? "Posse do equipamento" : "Local do atendimento"\}>/);
  const location = read("src/features/orders/presentation/OrderServiceLocationSection.tsx");
  assert.match(location, /<Section title=\{<span[^>]*>Posse do equipamento<CrmHelp label="Posse do equipamento">/);
  assert.match(details, /detail\.order_type === "external" && detail\.order_intake_mode !== "dropoff" && <InfoRow label="CEP"/);
});

test("solucionar OS não duplica os títulos dos campos de diagnóstico e solução", async () => {
  const resolution = read("src/features/orders/presentation/OrderResolutionPage.tsx");
  assert.ok((await transformWithEsbuild(resolution, "OrderResolutionPage.tsx", { loader: "tsx" })).code);
  assert.match(resolution, /<Section title="Diagnóstico e solução">/);
  assert.match(resolution, /<OrderTechnicalPairEditor order=\{detail\} diagnosis=\{diagnosis\} solution=\{solution\}/);
  assert.match(resolution, /solutionLabel="Solução executada"/);
  assert.doesNotMatch(resolution, /<FTextarea label="Diagnóstico"/);
  assert.doesNotMatch(resolution, /<FTextarea label="Solução"/);
});

test("seletor de OS e retorno destaca qualquer selecionada em azul com sublinhado e sem fundo", async () => {
  const switcher = read("src/features/orders/presentation/OrderReturnsPanel.tsx");
  assert.ok((await transformWithEsbuild(switcher, "OrderReturnsPanel.tsx", { loader: "tsx" })).code);
  assert.match(switcher, /aria-current="page"/);
  assert.match(switcher, /border-b-2 border-primary px-2\.5 py-1 text-base font-bold tabular-nums text-primary/);
  assert.match(switcher, /border-b-2 border-transparent px-2\.5 py-1 text-base font-bold tabular-nums/);
  assert.match(switcher, /border-b-2 border-transparent/);
  assert.doesNotMatch(switcher, /bg-orange-|text-orange-|bg-\[#0131CD\]/);
  assert.match(switcher, /navigate\(adminPath\("orders", cycle\.id\)\)/);
});


test("retorno aguarda verificação da garantia antes de exibir formulário e rodapé", async () => {
  const start = read("src/features/orders/presentation/OrderReturnStartDialog.tsx");
  assert.ok((await transformWithEsbuild(start, "OrderReturnStartDialog.tsx", { loader: "tsx" })).code);
  assert.match(start, /preparing=\{preparingReturn\}/);
  assert.match(start, /preparingText="Preparando retorno\.\.\."/);
  assert.match(start, /checkedOrderId !== orderId/);
  assert.match(start, /onRetryPreparing/);
  assert.match(start, /eligibilityRetry/);
});


test("menu de reabrir orçamento alinha com abas sem empurrar a barra para baixo", async () => {
  const tabs = read("src/features/orders/presentation/OrderDetailSectionTabs.tsx");
  const quote = read("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  for (const [name, source] of [["OrderDetailSectionTabs.tsx", tabs], ["OrderQuoteWorkspace.tsx", quote]]) {
    assert.ok((await transformWithEsbuild(source, name, { loader: "tsx" })).code);
  }
  assert.match(tabs, /flex h-11 min-w-0 items-stretch gap-5 overflow-x-auto/);
  assert.equal((tabs.match(/h-full shrink-0 gap-2 px-1 py-0 text-xs/g) || []).length, 2);
  assert.match(tabs, /inline-flex h-8 shrink-0 items-center justify-center self-center/);
  assert.match(quote, /inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md/);
  assert.match(quote, /<MoreVertical size=\{18\}/);
  assert.match(quote, /Reabrir orçamento/);
});

test("Nova OS pesquisa o texto atual com debounce curto, cancelamento e campo vazio sem resultados", async () => {
  const hook=read("src/features/orders/application/useOrderCustomerSelection.ts");
  const repo=read("src/features/orders/infrastructure/orders-customer.repository.ts");
  const ui=read("src/features/orders/presentation/OrderCustomerSection.tsx");
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  for (const [name,source,loader] of [["hook.ts",hook,"ts"],["repository.ts",repo,"ts"],["section.tsx",ui,"tsx"],["editor.tsx",editor,"tsx"]]) {
    assert.ok((await transformWithEsbuild(source,name,{loader})).code);
  }
  for (const token of ['customerSearch.trim()', 'term.length >= 2', 'setDebouncedTerm(term), 450', 'window.clearTimeout(timer)', 'queryKey: ["orders", "customer-search", organizationId, term]', 'enabled: canSearch && debouncedTerm === term', 'searchOrderCustomers(organizationId, term, signal)', 'if (error) throw error', 'const customerResults = canSearch ? customerQuery.data || [] : []', 'retry: false']) assert.ok(hook.includes(token),token);
  assert.doesNotMatch(hook,/setCustomerResults/);
  assert.ok(repo.includes('request.abortSignal(signal)'));
  assert.ok(repo.includes('.eq("organization_id", organizationId)'));
  assert.ok(repo.includes('.limit(8)'));
  assert.ok(ui.includes('customerSearch.trim().length >= 2 && customerResults.length > 0'));
  assert.ok(ui.includes("Buscando clientes..."));
  assert.ok(ui.includes("absolute right-3 top-1/2"));
  assert.ok(ui.includes("aria-busy={customerSearchLoading || selectingCustomer}"));
  assert.ok(ui.includes("<LoaderCircle"));
  assert.ok(hook.includes("staleTime: 60_000"));
  assert.ok(hook.includes("getOrderCustomerById(organizationId, customerId, controller.signal)"));
  assert.ok(hook.includes("selectionRequest.current !== controller"));
  assert.ok(hook.includes("selectionRequest.current?.abort()"));
  const searchRepo=repo.slice(repo.indexOf("export const searchOrderCustomers"),repo.indexOf("export const getOrderCustomerById"));
  assert.ok(!searchRepo.includes("addresses:customer_addresses"));
  assert.ok(repo.slice(repo.indexOf("export const getOrderCustomerById")).includes("addresses:customer_addresses(*)"));
  assert.ok(editor.includes("selectSearchCustomer(customer.id,onSelectCustomer)"));
  assert.ok(ui.includes("Nenhum cliente encontrado."));
  assert.ok(editor.includes('customerSearchLoading={customerSearchLoading}'));
});

test("resposta antiga não substitui a busca atual nem reaparece após limpar o campo", async () => {
  const {QueryClient,QueryObserver}=await import("@tanstack/react-query");
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
  const requests=[];
  const options=(org,term,enabled=true)=>({
    queryKey:["orders","customer-search",org,term],
    enabled,
    queryFn:({signal})=>new Promise(resolve=>requests.push({org,term,signal,resolve})),
  });
  const observer=new QueryObserver(client,options("org-a","ro"));
  const unsubscribe=observer.subscribe(()=>{});
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  try {
    await tick();
    assert.equal(requests.length,1);
    observer.setOptions(options("org-a","ros"));
    await tick();
    assert.equal(requests.length,2);
    assert.equal(requests[0].signal.aborted,true);
    requests[1].resolve([{id:"latest"}]);
    await tick();
    assert.deepEqual(observer.getCurrentResult().data,[{id:"latest"}]);
    requests[0].resolve([{id:"old"}]);
    await tick();
    assert.deepEqual(observer.getCurrentResult().data,[{id:"latest"}]);
    observer.setOptions(options("org-a","rosi"));
    await tick();
    assert.equal(requests.length,3);
    observer.setOptions(options("org-a","",false));
    assert.equal(requests[2].signal.aborted,true);
    requests[2].resolve([{id:"cleared"}]);
    await tick();
    assert.equal(observer.getCurrentResult().data,undefined);
    assert.equal(requests.length,3);
    observer.setOptions(options("org-b","ros",false));
    assert.equal(observer.getCurrentResult().data,undefined);
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("Detalhes da OS aproveita toda a largura no desktop e mantém a grade responsiva no mobile", async () => {
  const details = read("src/features/orders/presentation/OrderDetailsPage.tsx");
  assert.ok((await transformWithEsbuild(details, "OrderDetailsPage.tsx", { loader: "tsx" })).code.length > 0);
  const start = details.indexOf('data-order-details-header');
  const end = details.indexOf('{ORDER_EMAIL_ACTION_VISIBLE && emailMessage', start);
  assert.ok(start >= 0 && end > start);
  const toolbar = details.slice(start, end);
  assert.equal((toolbar.match(/grid-cols-2 auto-rows-fr/g) || []).length, 1, "Todas as ações compartilham uma única grade/linha");
  assert.ok(toolbar.includes('data-order-header-identity'));
  assert.ok(toolbar.includes('data-order-header-actions'));
  for (const token of ["md:w-auto", "md:flex-none", "md:max-w-[65%]", "md:ml-auto", "md:flex-wrap", "max-md:[&>div>button]:min-h-11", "max-md:[&>div>button]:w-full", "max-md:[&>div>button]:whitespace-normal", "Imprimir", "OrderFiscalPreviewButton", "OrderLogisticsSection", "Solicitações de peças", "OrderChecklistToolbarButton", "Documentos", "Histórico"]) {
    assert.ok(toolbar.includes(token), "Ação ou estilo ausente: " + token);
  }
  assert.ok(toolbar.includes("md:border-l"), "Preservar a divisória entre os grupos");
  assert.match(toolbar, /data-order-header-tools>[\s\S]*?<\/div><div[^>]*data-order-header-tags>/);
  assert.match(details, /md:flex-row md:items-center[^"]*" data-order-details-header/);
  // A marca do Uni fica num só lugar: trocar a logo não exige mexer nas telas.
  assert.match(read("src/app/Admin.tsx"), /id: "(?:uni|union-ia)"[^\n]*icon: UniMark/);
  assert.ok(read("src/features/union-ai/presentation/UniBrand.tsx").includes("<Bot "));
});

test("ações do CRM usam bordas legíveis por tema e a mesma altura na barra da OS",async()=>{
 const css=read("src/styles/index.css");
 const contact=read("src/features/orders/presentation/OrderDetailsContent.tsx");
 const order=read("src/features/orders/presentation/OrderDetailsPage.tsx");
 const fiscal=read("src/features/fiscal/presentation/OrderFiscalPreviewButton.tsx");
 const checklist=read("src/features/checklists/presentation/OrderChecklistToolbarButton.tsx");
 const logistics=read("src/features/field-tracking/presentation/LogisticsJobsWorkspace.tsx");
 assert.match(css,/--admin-button-border: rgba\(13, 27, 46, 0\.10\)/);
 assert.match(css,/--admin-button-border: #3d495c/);
 assert.match(css,/--admin-button-blue-border: #52659c/);
 assert.match(css,/--admin-button-green-border: #3c7865/);
 assert.match(css,/border-color: var\(--admin-button-border\) !important/);
 const actionExclusions = [...css.matchAll(/:not\(([^()]*\[data-admin-button-variant\][^()]*)\)/g)]
   .map(match => match[1].split(",").map(selector => selector.trim()))
   .filter(selectors => selectors.includes('[role="combobox"]'));
 assert.ok(actionExclusions.length > 0);
 for (const selectors of actionExclusions) {
  for (const selector of ['[data-slot="select-trigger"]', '.admin-input', '[aria-haspopup="listbox"]', '[role="tab"]', '[role="switch"]', '[aria-pressed]']) {
   assert.ok(selectors.includes(selector), `ação legada deve excluir ${selector}`);
  }
 }
 assert.match(css,/html\[data-admin-theme="dark"\] \.admin-crm/);
 assert.equal((contact.match(/\$\{contactActionClass\} admin-action-blue-outline/g)||[]).length,4);
 assert.equal((contact.match(/\$\{contactActionClass\} admin-action-success/g)||[]).length,2);
 for(const source of [order,fiscal,checklist,logistics])assert.match(source,/admin-action-neutral-outline[^"]*min-h-10/);
 for(const [name,source] of Object.entries({contact,order,fiscal,checklist,logistics}))assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});


test("neutral gear and legacy outlined buttons use the same soft palette including dialog portals",()=>{
 const css=read("src/styles/index.css");
 const header=read("src/features/orders/presentation/OrdersHeader.tsx");
 assert.match(header,/rounded-lg border admin-action-neutral-outline/);
 const legacy=css.slice(css.indexOf("/* Legacy action compatibility"),css.indexOf("/* Explicit actions win"));
 for(const token of ["border","blue-border","green-border","red-border","warning-border"]){
  assert.ok(legacy.includes("var(--admin-button-"+token+") !important"));
  assert.ok(legacy.includes("var(--admin-button-"+token+"-hover) !important"));
 }
 for(const token of ['[data-admin-dialog-content="true"]','[class~="flex"]','[class~="admin-primary-gradient"]','[class~="border-transparent"]','[aria-pressed]','[role="combobox"]'])assert.ok(legacy.includes(token));
});


test("recebimento pendente usa a captura temporária e o catálogo compartilhado",async()=>{
  const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
  const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
  const modals=read("src/features/orders/presentation/OrderWorkflowModals.tsx");
  const edge=read("supabase/functions/device-capture/index.ts");
  assert.match(editor,/<OrderEquipmentSection inlineReceipt=\{inlineReceipt\}/);
  assert.match(equipment,/actions=\{\(!editingOS \|\| receiving\) && showImages && canAddImages/);
  assert.match(equipment,/standalonePhotos=\{receiving\}/);
  assert.match(equipment,/showSerial && \(!editingOS \|\| canFillSerial\)/);
  assert.match(equipment,/\(!editingOS \|\| receiving\) && hasPermission\("equipment.create"\)/);
  assert.equal((equipment.match(/<CatalogCombobox/g)||[]).length,3);
  assert.match(modals,/\{quickEquipment && <QuickEquipmentModal/);
  assert.match(edge,/memberHasPermission\(admin, organizationId, userId, "orders.edit"\)/);
  assert.ok((await transformWithEsbuild(equipment,"OrderEquipmentSection.tsx",{loader:"tsx"})).code.length>0);
});

test("WhatsApp distingue fotos do equipamento, etiqueta e solução pelo vínculo original",async()=>{
  const source=read("src/features/orders/domain/order-image.ts");
  const code=(await transformWithEsbuild(source,"order-image.ts",{loader:"ts"})).code;
  const {orderImageKindFromSortOrder}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  assert.equal(orderImageKindFromSortOrder(0),"equipment");
  assert.equal(orderImageKindFromSortOrder(500),"label");
  assert.equal(orderImageKindFromSortOrder(1000),"solution");
  const gallery=read("src/features/whatsapp-channels/presentation/WhatsAppOrderImages.tsx");
  assert.match(gallery,/orderImageKindFromSortOrder\(row.sort_order\)/);
  assert.match(gallery,/label:"Foto da etiqueta"/);
  assert.match(gallery,/equipment:"Registros do sintoma"/);
  assert.doesNotMatch(gallery,/Equipamento \/ solução/);
  assert.ok((await transformWithEsbuild(gallery,"WhatsAppOrderImages.tsx",{loader:"tsx"})).code.length>0);
});


test("gestor pode corrigir a série na edição de OS aberta; recebimento continua permitido",()=>{
 const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
 const editor=read("src/features/orders/presentation/OrderEditorPage.tsx");
 const workflow=read("src/features/orders/application/useOrderEditorWorkflow.ts");
 const form=read("src/features/orders/application/order-form.ts");
 assert.ok(equipment.includes("const canFillSerial = canCorrectSerial || (receiving && !form.serial_number_original)"));
 for(const source of [editor,workflow]) assert.ok(source.includes('hasPermission("orders.edit") && hasPermission("settings.update")'));
 assert.ok(workflow.includes("Informe o número de série corrigido."));
 assert.ok(form.includes("canCorrectSerial = false"));
 assert.ok(form.includes('canCorrectSerial && String(form.serial_number || "").trim() !== String(editingOrder.serial_number || "").trim()'));
});


test("inativar e pausar em amarelo, ativar em verde e excluir em vermelho nos dois temas",()=>{
 const layout=read("src/shared/ui/admin/AdminLayout.tsx");
 const css=read("src/styles/index.css");
 assert.match(layout,/const effectiveVariant = activeStateAction === "deactivate" \? "warning" : activeStateAction === "activate" \? "success"/);
 assert.match(layout,/data-admin-state-action=\{activeStateAction \?\? pauseAction \?\? undefined\}/);
 assert.match(layout,/<Pause size=\{15\}/);
 assert.match(layout,/<Play size=\{15\}/);
 assert.match(css,/--admin-deactivate-text: #fcd34d/);
 assert.match(css,/--admin-activate-text: #6ee7b7/);
 assert.match(css,/--admin-deactivate-text: #92400e/);
 assert.match(layout,/danger: "admin-semantic-error border/);
 assert.match(layout,/const effectiveVariant = pauseOrDeactivate \? "warning" : variant/);
 assert.match(layout,/data-admin-state-action=\{pauseOrDeactivate \?\? undefined\}/);
 assert.match(css,/button\[data-admin-state-action="pause"\]/);
 assert.match(css,/--admin-deactivate-hover: #3c3019/);
 assert.match(css,/button\[data-admin-state-action="deactivate"\] \{[^}]*color: var\(--admin-deactivate-text\) !important;[^}]*border-color: var\(--admin-deactivate-border\)/);
 assert.match(css,/button\[data-admin-state-action="activate"\] \{[^}]*color: var\(--admin-activate-text\) !important;[^}]*border-color: var\(--admin-activate-border\)/);
});


test("série obrigatória segue o vínculo do equipamento e valida o valor canônico na criação e edição", async () => {
 const {build}=await import("esbuild");
 const {outputFiles}=await build({entryPoints:["src/features/orders/application/order-form.ts"],bundle:true,write:false,platform:"node",format:"esm"});
 const {prepareOrderForm}=await import("data:text/javascript;base64,"+Buffer.from(outputFiles[0].text).toString("base64"));
 const equipment=read("src/features/orders/presentation/OrderEquipmentSection.tsx");
 assert.match(equipment,/required=\{serialRequired\}/);
 assert.match(equipment,/Boolean\(serialRelation\?\.required\)/);
 const relation={technical_field_id:"serial",required:true,technical_field:{field_key:"numero_serie",label:"NÚMERO DE SÉRIE",is_active:true}};
 const args={form:{customer_id:"customer",service_type_id:"service",situation_id:"situation",order_type:"internal",serial_number:"SERIAL-123"},editingOrder:null,userId:"user",serviceUseCustomerAddress:false,serviceCustomerAddressOverride:false,selectedServiceAddress:null,needsScheduling:false,equipmentBrands:[],equipmentModels:[],technicalFields:[relation],technicalValues:{}};
 assert.ok(prepareOrderForm(args).prepared);
 assert.ok(prepareOrderForm({...args,editingOrder:{id:"os"}}).prepared);
 assert.match(prepareOrderForm({...args,form:{...args.form,serial_number:""},technicalValues:{serial:"OLD"}}).error,/NÚMERO DE SÉRIE/);
 assert.ok(prepareOrderForm({...args,form:{...args.form,serial_number:"",equipment_provisional_fields:["receipt","serial_number"]}}).prepared);
 assert.ok(prepareOrderForm({...args,form:{...args.form,serial_number:""},technicalFields:[{...relation,required:false}]}).prepared);
 const extra={technical_field_id:"extra",required:true,technical_field:{field_key:"potencia",label:"Potência",is_active:true}};
 assert.match(prepareOrderForm({...args,technicalFields:[extra]}).error,/Potência/);
 assert.ok(prepareOrderForm({...args,technicalFields:[extra],technicalValues:{extra:"100 W"}}).prepared);
 const admin=read("src/features/equipment/presentation/EquipmentAdminPanel.tsx");
 const migration=read("supabase/migrations-archive/20261217181100_equipment_field_required_default.sql");
 assert.match(admin,/label="Obrigatório" description="Novos vínculos/);
 assert.match(admin,/required: Boolean\(technicalFields.find\(field => field.id === fieldId\)\?\.default_required\)/);
 assert.match(migration,/default_required boolean not null default false/);
 assert.match(migration,/v_field,\(select f.default_required/);
 assert.match(migration,/v_serial,\(select f.default_required/);
});

test("Editar OS usa ação contornada com contraste e rótulo acessível",()=>{
 const s=readFileSync("src/features/orders/presentation/OrderDetailsActions.tsx","utf8");
 assert.match(s,/<AdminButton variant="tertiary" onClick=\{onEdit\} aria-label="Editar OS" title="Editar OS"/);
 assert.match(s,/<Pencil[^>]*\/><span className="sr-only md:not-sr-only">Editar OS<\/span>/);
});

test("prévia fiscal da OS mostra a operação nos dados, nunca no esqueleto de carregamento",()=>{
 const fiscal=read("src/features/fiscal/presentation/OrderFiscalPreviewButton.tsx");
 const skeleton=fiscal.slice(fiscal.indexOf("function PreviewSkeleton"),fiscal.indexOf("export function OrderFiscalPreviewDialog"));
 assert.ok(skeleton.includes('<Section title="Operação fiscal">'));
 assert.ok(!skeleton.includes("p.operation"));
 assert.ok(fiscal.slice(fiscal.indexOf("export function OrderFiscalPreviewDialog")).includes("operationLabels[p.operation.code]"));
});
