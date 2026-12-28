import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const source = file => readFileSync(file, "utf8");

test("envio do orçamento confirma de forma simples e informa apenas o que falta", async () => {
  const file = source("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  assert.ok((await transformWithEsbuild(file, "OrderQuoteWorkspace.tsx", { loader: "tsx" })).code);
  assert.match(file, /submit: "Confirmar"/);
  assert.match(file, /!modalFeedback && <BtnPrimary/);
  assert.match(file, /if\(!hasTechnicalContent\(draft\.diagnosis\)\)/);
  assert.match(file, /if\(!hasTechnicalContent\(draft\.proposed_solution\)\)/);
  assert.match(file, /if\(!draft\.items\.length\)/);
  assert.match(file, /setModalFeedback\(\{type:"error",message:"Para encaminhar o orçamento, "/);
});

test("busca mantém a lupa no campo e os resultados fora do fluxo do formulário", async () => {
  const file = source("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
  assert.ok((await transformWithEsbuild(file, "OrderQuoteCommercialEditor.tsx", { loader: "tsx" })).code);
  assert.match(file, /<CatalogResults\s+open=\{searchOpen && !selected\}/);
  assert.doesNotMatch(file, /<CatalogResults\s+contained/);
});

test("itens do orçamento têm grade dupla, valor sem card e fixação persistível", async () => {
  const file = source("src/features/orders/presentation/OrderQuoteCommercialEditor.tsx");
  const repository = source("src/features/orders/infrastructure/order-quote.repository.ts");
  assert.match(file, /xl:grid-cols-2/);
  assert.match(file, /<Pin size=\{15\}/);
  assert.match(file, /pinned:!item\.pinned/);
  assert.match(file, /<Trash2 size=\{15\}/);
  assert.match(file, /h-5 w-px shrink-0 bg-border/);
  assert.match(repository, /pinned\?: boolean/);
});

test("Estilo 4 mantém contorno do Estilo 3 com cores vermelhas em ambos os temas", async () => {
  const shared = source("src/shared/ui/admin/AdminLayout.tsx");
  const css = source("src/styles/index.css");
  const quote = source("src/features/orders/presentation/OrderQuoteWorkspace.tsx");

  assert.ok((await transformWithEsbuild(shared, "AdminLayout.tsx", { loader: "tsx" })).code);
  assert.ok((await transformWithEsbuild(quote, "OrderQuoteWorkspace.tsx", { loader: "tsx" })).code);
  assert.match(shared, /tertiary: "admin-action-blue-outline border"/);
  assert.match(shared, /quaternary: "admin-action-red-outline border"/);
  assert.match(css, /\.admin-crm \.admin-action-red-outline \{/);
  assert.match(css, /\.admin-crm\.dark \.admin-action-red-outline/);
  assert.match(css, /\.admin-crm \.admin-action-red-outline:hover/);
  assert.match(quote, /<AdminButton variant="quaternary" disabled=\{busy\} onClick=\{\(\)=>openAction\("reject"\)\}/);
  assert.doesNotMatch(quote, /<AdminButton variant="secondary" disabled=\{busy\} onClick=\{\(\)=>openAction\("reject"\)\}/);
});

test("editar campos da OS captura value antes dos atualizadores de estado, sem null.value", async () => {
  const sources = [
    ["OrderResolutionPage", "src/features/orders/presentation/OrderResolutionPage.tsx"],
    ["OrderQuoteWorkspace", "src/features/orders/presentation/OrderQuoteWorkspace.tsx"],
    ["OrderServiceLocationSection", "src/features/orders/presentation/OrderServiceLocationSection.tsx"],
  ];
  for (const [name, path] of sources) {
    const code = source(path);
    assert.ok((await transformWithEsbuild(code, name + ".tsx", { loader: "tsx" })).code);
    // React pode executar uma atualização funcional depois de finalizar o evento.
    // Nunca ler e.target.value DENTRO da função passada ao setState.
    assert.doesNotMatch(code,
      /set(?:SolveDraft|Draft|Form)\(\s*(?:current|previous|old)\s*=>[^\n]*?\b(?:e|event)\?\.target\?\.value/,
      name + " não pode depender do evento dentro do updater");
    assert.doesNotMatch(code,
      /set(?:SolveDraft|Draft|Form)\(\s*(?:current|previous|old)\s*=>[^\n]*?\b(?:e|event)\.target\.value/,
      name + " não pode reter DOM event no updater");
    // O orçamento não tem mais atualizador alimentado por campo (saiu com os botões da Union IA).
    if (name !== "OrderQuoteWorkspace") assert.match(code, /const value\s*=\s*/, name + " deve capturar o valor antes da atualização");
  }
});

test("alternar a OS e abrir Orçamento não executa setter removido de retorno", async () => {
  const quote = source("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  assert.ok((await transformWithEsbuild(quote, "OrderQuoteWorkspace.tsx", { loader: "tsx" })).code);
  // O efeito de mudança da OS executa ao montar a aba Orçamento.
  // Este setter legado já não existe e causava ReferenceError na interface.
  assert.doesNotMatch(quote, /\bsetReturnOpen\s*\(/);
  assert.match(quote, /setConfirmationAction\(null\);\s*setModalFeedback\(null\);/);
  assert.match(quote, /const \[confirmationAction,setConfirmationAction\]=useState/);
  const actions=source("src/features/orders/presentation/OrderDetailsActions.tsx");
  assert.doesNotMatch(quote, /onRequestReturn|setReturnOpen/);
  assert.match(actions, /canStartReturn && <AdminButton/);
  assert.match(actions, /onTerminalExit\("returned_unrepaired"\)/);
});


test("confirmação de envio apresenta diagnóstico e solução proposta do rascunho atual", async () => {
  const quote = source("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  assert.ok((await transformWithEsbuild(quote, "OrderQuoteWorkspace.tsx", { loader: "tsx" })).code);
  const summary = quote.slice(quote.indexOf('<section aria-label="Resumo da proposta"'));
  assert.match(summary, /\(confirmationAction==="submit" \|\| confirmationAction==="approve"\) && <div/);
  assert.match(summary, /<OrderTechnicalReadout diagnosis=\{draft\.diagnosis\} solution=\{draft\.proposed_solution\} solutionLabel="Solução proposta"/);
  assert.match(summary, /Valor total/);
  assert.match(summary, /versionPricing\(draft as Record<string,any>\)\.total/);
  assert.doesNotMatch(quote, /Enviar para aprovação não aprova o orçamento automaticamente/);
});


test("catálogo técnico mantém seleções múltiplas, componente e texto legado",async()=>{
 const {parseTechnicalCatalogText,formatTechnicalCatalogText,uniqueCatalogEntries,hasTechnicalContent,appendTechnicalNote}=await import("../../equipment/domain/technical-catalog-text.mjs");
 const catalog=[
  {id:"a",kind:"diagnosis",label:"Falha no backlight",is_active:true,source:"official"},
  {id:"b",kind:"diagnosis",label:"Falha na fonte",is_active:true,source:"company"},
  {id:"c",kind:"solution",label:"Substituição de peça",is_active:true,source:"generic",requires_component:true},
  {id:"d",kind:"component",label:"Barramento de LED",is_active:true,source:"official"},
 ];
 const value=formatTechnicalCatalogText(["Falha no backlight","Falha na fonte"],"Teste em bancada");
 assert.deepEqual(parseTechnicalCatalogText(value,catalog,"diagnosis"),{selected:["Falha no backlight","Falha na fonte"],note:"Teste em bancada"});
 assert.deepEqual(parseTechnicalCatalogText("Substituição de peça — Barramento de LED",catalog,"solution"),{selected:["Substituição de peça — Barramento de LED"],note:""});
 assert.deepEqual(parseTechnicalCatalogText("Substituição de peça",catalog,"solution"),{selected:[],note:"Substituição de peça"});
 assert.equal(parseTechnicalCatalogText("Relato antigo preservado",catalog,"diagnosis").note,"Relato antigo preservado");
 assert.equal(hasTechnicalContent(appendTechnicalNote("","Sugestão de IA")),false);
 assert.equal(hasTechnicalContent(value),true);
 assert.equal(uniqueCatalogEntries([...catalog,{...catalog[0],id:"override",source:"company"}],"diagnosis").find(x=>x.label==="Falha no backlight").id,"override");
 const field=source("src/features/orders/presentation/OrderTechnicalCatalogField.tsx");
 assert.ok((await transformWithEsbuild(field,"OrderTechnicalCatalogField.tsx",{loader:"tsx"})).code);
 assert.match(field,/<CatalogSearchSelect/);
 assert.match(field,/compatibleTechnicalOptions\(entries,links,component,defect\)/);
 assert.match(source("src/features/orders/presentation/OrderReturnDiagnosisGate.tsx"),/<OrderTechnicalPairEditor/);
 assert.match(source("src/features/equipment/presentation/EquipmentAdminPanel.tsx"),/<EquipmentTechnicalCatalog/);
});

test("catálogo relacional restringe ações e preserva registros anteriores",async()=>{
 const {formatTechnicalPairs,parseTechnicalPairs,compatibleTechnicalOptions,hasCompleteTechnicalPairs,hasReplacementChange}=await import("../../equipment/domain/technical-catalog-text.mjs");
 const entries=[{id:"c",kind:"component",label:"Placa",is_active:true},{id:"d",kind:"diagnosis",label:"Firmware corrompido",is_active:true},{id:"s",kind:"solution",label:"Atualização de firmware",is_active:true},{id:"x",kind:"solution",label:"Substituição de peça",is_active:true}];
 const links=[{component_id:"c",diagnosis_id:"d",solution_id:"s",is_active:true}];
 assert.deepEqual(compatibleTechnicalOptions(entries,links,"Placa","Firmware corrompido").actions,["Atualização de firmware"]);
 const pair={component:"Placa",defect:"Firmware corrompido",action:"Atualização de firmware"};
 const {diagnosis,solution}=formatTechnicalPairs([pair],"Texto anterior","anotação");
 assert.deepEqual(parseTechnicalPairs(diagnosis,solution).pairs,[pair]);
 assert.equal(parseTechnicalPairs(diagnosis,solution).diagnosisNote,"Texto anterior");
 assert.equal(hasCompleteTechnicalPairs(diagnosis,solution),true);
 assert.equal(hasCompleteTechnicalPairs(diagnosis,""),false);
 assert.equal(hasCompleteTechnicalPairs(diagnosis,solution.replace("\nObservação:", "\nAção: Substituição de peça — Outro — Outro\nObservação:")),false);
 assert.equal(hasReplacementChange("Substituição de peça — Placa",solution),true);
 assert.equal(hasReplacementChange("Substituição de peça — Placa","Ação: Substituição de peça — Placa — Falha"),false);
 assert.equal(hasCompleteTechnicalPairs("Diagnóstico antigo","Solução antiga"),true);
});

test("Outros fica ao final, permite descrição avulsa e cadastro explícito",async()=>{
 const {technicalDropdownOptions,OTHER_TECHNICAL_OPTION,isValidCustomTechnicalLabel,formatTechnicalPairs,parseTechnicalPairs,hasReplacementChange}=await import("../../equipment/domain/technical-catalog-text.mjs");
 const opts=technicalDropdownOptions(["Capacitor estufado","Outro diagnóstico","Tensão ausente"],"Outro: Falha térmica");
 assert.equal(opts.at(-1).value,OTHER_TECHNICAL_OPTION);
 assert.equal(opts.at(-1).alwaysLast,true);
 assert.equal(opts.some(x=>x.value==="Outro diagnóstico"),false);
 assert.equal(opts[0].label,"Falha térmica");
 assert.equal(isValidCustomTechnicalLabel("Trilha corroída"),true);
 assert.equal(isValidCustomTechnicalLabel("Outros"),false);
 assert.equal(isValidCustomTechnicalLabel("Texto — outro"),false);
 const pair={component:"Outro: Adaptador",defect:"Outro: Contato carbonizado",action:"Outro: Troca do adaptador"};
 const {diagnosis,solution}=formatTechnicalPairs([pair]);
 assert.deepEqual(parseTechnicalPairs(diagnosis,solution).pairs,[pair]);
 assert.equal(hasReplacementChange("",solution),true);
 const editor=source("src/features/orders/presentation/OrderTechnicalCatalogField.tsx");
 assert.match(editor,/Salvar na lista deste equipamento/);
 assert.match(editor,/saveToList&&canSaveOther/);
 assert.match(editor,/saveCustomTechnicalOption\(scope/);
 assert.doesNotMatch(editor,/\{diagnosis.length\}\/\{maxLength\}/);
 const combobox=source("src/shared/ui/admin/CatalogCombobox.tsx");
 assert.match(combobox,/option.alwaysLast \|\| normalizeCatalogValue/);
});

test("orçamento bloqueado, versões e confirmação usam o mesmo painel técnico responsivo", async()=>{
  const quote=source("src/features/orders/presentation/OrderQuoteWorkspace.tsx");
  const editor=source("src/features/orders/presentation/OrderTechnicalCatalogField.tsx");
  const readout=source("src/features/orders/presentation/OrderTechnicalReadout.tsx");
  assert.ok((await transformWithEsbuild(readout,"OrderTechnicalReadout.tsx",{loader:"tsx"})).code);
  assert.match(editor, /<OrderTechnicalReadout diagnosis=\{diagnosis\} solution=\{solution\} solutionLabel=\{solutionLabel\}/);
  assert.match(quote, /<OrderTechnicalReadout diagnosis=\{selectedVersion\.diagnosis\} solution=\{selectedVersion\.proposed_solution\}/);
  assert.doesNotMatch(quote, /<FTextarea rows=\{4\} label="Descrição do problema"/);
  assert.match(readout, /label="Componente"/);
  assert.match(readout, /label="Defeito constatado"/);
  assert.match(readout, /label=\{solutionLabel\}/);
  assert.match(readout, /technicalDisplay\(diagnosis,solution\)/);
  assert.match(readout, /sm:grid-cols-2/);
  const {parseTechnicalPairs}=await import("../../equipment/domain/technical-catalog-text.mjs");
  const parsed=parseTechnicalPairs("Componente: Display — Reparo na Vcon\nComponente: Placa principal — Curto-circuito identificado\nObservação: Defeito na placa principal e painel","Ação: Reparo Na Vcon — Display — Reparo na Vcon\nAção: Substituição de peça — Placa principal — Curto-circuito identificado\nObservação: Reparo no painel e Troca da placa principal");
  assert.equal(parsed.invalid,false);
  assert.deepEqual(parsed.pairs.map(p=>p.component),["Display","Placa principal"]);
  assert.equal(parsed.pairs[1].action,"Substituição de peça");
  assert.equal(parsed.diagnosisNote,"Defeito na placa principal e painel");
  assert.equal(parsed.solutionNote,"Reparo no painel e Troca da placa principal");
});

test("diagnóstico distingue a falha da ação; impressão não repete o defeito na solução", async()=>{
 const {formatTechnicalPairs,formatTechnicalDisplayText,technicalDisplay,isInvalidTechnicalDefect,hasCompleteTechnicalPairs,hasValidTechnicalDefects}=await import("../../equipment/domain/technical-catalog-text.mjs");
 const old=formatTechnicalPairs([{component:"Display",defect:"Reparo na Vcon",action:"Reparo Na Vcon"},{component:"Placa principal",defect:"Curto-circuito identificado",action:"Substituição de peça"}],"Defeito constatado em teste","Reparo no painel");
 assert.equal(technicalDisplay(old.diagnosis,old.solution).pairs[0].defect,"Não informado");
 assert.equal(hasCompleteTechnicalPairs(old.diagnosis,old.solution),false);
 assert.equal(hasValidTechnicalDefects(old.diagnosis,old.solution),false);
 const print=formatTechnicalDisplayText(old.diagnosis,old.solution,{solutionLabel:"Solução proposta"});
 assert.match(print.diagnosis,/Componente: Display\nDefeito constatado: Não informado/);
 assert.match(print.diagnosis,/Defeito constatado: Curto-circuito identificado/);
 assert.doesNotMatch(print.diagnosis,/Reparo na Vcon/i);
 assert.match(print.solution,/Solução proposta: Reparo Na Vcon/);
 assert.doesNotMatch(print.solution,/Curto-circuito identificado/);
 assert.equal(isInvalidTechnicalDefect("Troca térmica insuficiente"),false);
 assert.equal(isInvalidTechnicalDefect("Outro: Reparo na Vcon"),true);
 assert.equal(isInvalidTechnicalDefect("Curto-circuito identificado","Substituição de peça"),false);
 assert.equal(isInvalidTechnicalDefect("Curto-circuito identificado","Curto-circuito identificado"),true);
 const fixed=formatTechnicalPairs([{component:"Display",defect:"Tensão ausente",action:"Reparo de peça"}],"Nota","Nota");
 assert.equal(hasCompleteTechnicalPairs(fixed.diagnosis,fixed.solution),true);
 assert.doesNotMatch(formatTechnicalDisplayText(fixed.diagnosis,fixed.solution).solution,/Observação da solução/);
 assert.match(formatTechnicalDisplayText(fixed.diagnosis,fixed.solution,{includeDiagnosis:false}).solution,/Observação da solução/);
 const printer=source("src/features/documents/domain/order-print-document.ts");
 assert.match(printer,/formatTechnicalDisplayText\(quote\?\.diagnosis,quote\?\.proposed_solution/);
 assert.match(printer,/formatTechnicalDisplayText\(order\.diagnosis,order\.solution/);
});
