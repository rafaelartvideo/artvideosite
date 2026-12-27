import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const html = await readFile(new URL("./order-print-document.ts", import.meta.url), "utf8");
const frozen = await readFile(new URL("./order-print-pdf-freeze.ts", import.meta.url), "utf8");
const signed = await readFile(new URL("../../../../supabase/functions/document-signature-public/final-document-pdf.ts", import.meta.url), "utf8");
const { outputFiles } = await build({
  absWorkingDir: fileURLToPath(new URL("../../../../", import.meta.url)),
  entryPoints: ["src/features/documents/domain/order-print-document.ts"],
  bundle: true, format: "esm", platform: "browser", write: false,
});
const { orderPrintSafeMargins, buildOrderPrintDocumentHtml, getOrderPrintFooterMetadata } = await import(`data:text/javascript;base64,${Buffer.from(
  outputFiles[0].text + "\n//# sourceURL=order-print-margins-runtime.mjs",
).toString("base64")}`);

test("print export respects configured zero and fractional margins while rejecting invalid margins", () => {
  assert.deepEqual(orderPrintSafeMargins({ margin_top: 0, margin_right: 2.5, margin_bottom: 6, margin_left: 8 }), [0, 2.5, 6, 8]);
  assert.deepEqual(orderPrintSafeMargins({ margin_top: -3, margin_right: NaN, margin_bottom: Infinity, margin_left: undefined }), [0, 12, 12, 12]);
  assert.match(frozen, /orderPrintSafeMargins\(template\)/);
});

test("server signed PDF reserves the verification footer area", () => {
  assert.match(signed, /Math\.max\(ptFromMm\(template\.margin_bottom, 14\), 14 \* 72 \/ 25\.4\)/);
});

test("browser printing puts page number in center and printed-by on the right", () => {
  assert.match(html, /@bottom-center\{content:/);
  assert.match(html, /@bottom-right\{content:/);
  assert.match(html, /@bottom-left\{content:/);
  assert.match(html, /text-align:center/);
  assert.match(html, /text-align:right/);
  const contentSection = html.slice(html.indexOf("const sectionHtml"), html.indexOf("const orientation ="));
  assert.doesNotMatch(contentSection, /system\.printed_by|Impresso por/);
  assert.match(html, /const customFooterText = template\.footer_text/);
});

test("frozen PDFs stamp page number centered and printed-by at right on EVERY page", () => {
  assert.match(frozen, /for \(let page = 1; page <= pageCount; page \+= 1\)/);
  assert.match(frozen, /footer\.pageNumber/);
  assert.match(frozen, /pageWidthMm \/ 2, footerY, \{ align: "center" \}/);
  assert.match(frozen, /footer\.printedBy/);
  assert.match(frozen, /pageWidthMm - marginRight, footerY, \{ align: "right" \}/);
  assert.match(frozen, /sideMaxWidthMm/);
});

test("tables and form field boxes have more space before bottom dividers", () => {
  assert.match(html, /\.field\{min-width:0;padding:6px 8px 9px/);
  assert.match(html, /\.checklist-table td\{padding:6px 8px 9px/);
  assert.match(signed, /const height = 13 \+ Math\.max\(1, valueLines\.length\) \* 12 \+ 10/);
});

test("server signed PDFs retain verification and page numbers but omit the printer", () => {
  assert.match(signed, /const pageLabelWidth = regular\.widthOfTextAtSize/);
  assert.match(signed, /x: \(pageWidth - pageLabelWidth\) \/ 2/);
  assert.doesNotMatch(signed, /Impresso por|snapshot\.printedBy|snapshot\.printed_by/);
  assert.match(signed, /Documento assinado eletronicamente/);
});


test("shared documents omit operator metadata and unregistered checklist sections", async () => {
  const template = {
    name: "Ordem de Serviço", document_type: "OS", orientation: "portrait",
    selectedFields: new Set(["system.printed_by", "checklists.entry", "signatures.customer"]),
    show_page_number: true, show_printed_at: false,
    layout: { font_family: "Arial", body_font_size: 10, label_font_size: 8,
      section_title_font_size: 9, line_height: 1.2, section_spacing: 4, field_spacing: 2,
      section_style: "lines", show_section_borders: true, show_field_borders: false },
  };
  const context = { order: { os_number: 1 }, printedBy: "Operador Teste" };
  assert.equal(getOrderPrintFooterMetadata(template, context).printedBy, "Impresso por Operador Teste");
  assert.equal(getOrderPrintFooterMetadata(template, {...context, hidePrintedBy: true}).printedBy, "");
  const rendered = buildOrderPrintDocumentHtml(template, {...context, hidePrintedBy: true, checklist: { stages: [] }});
  assert.doesNotMatch(rendered, /Impresso por|Operador Teste|Nenhuma etapa selecionada|<h2>Checklists do equipamento/);
  assert.match(rendered, /@bottom-right\{content:none/);
  const selected = { stage_type_snapshot: "entry", name_snapshot: "Entrada", sort_order: 1,
    items: [{ title_snapshot: "Estado do equipamento", sort_order: 1, response_code: "ok", media: [] }] };
  assert.match(buildOrderPrintDocumentHtml(template, {...context, checklist: { stages: [selected] }}), /Checklist · Entrada/);
  assert.doesNotMatch(buildOrderPrintDocumentHtml(template, {...context, checklist: { stages: [{...selected, stage_type_snapshot: "diagnosis"}] }}), /Checklist · Entrada|Nenhuma etapa selecionada/);
  const orders = await readFile(new URL("../../orders/presentation/OrderDetailsPage.tsx", import.meta.url), "utf8");
  const signatures = await readFile(new URL("../../orders/presentation/OrderSignatureRequestDialog.tsx", import.meta.url), "utf8");
  assert.match(orders, /freezeOrderPrintPdf\(prepared.configuredTemplate, \{ \.\.\.prepared.context, hidePrintedBy: true \}\)/);
  assert.match(orders, /buildOrderPrintDocumentHtml\(configuredTemplate, \{[^\n]*hidePrintedBy: true/);
  assert.match(signatures, /hidePrintedBy: true,\s*company,/);
});


test("signature CPF is independently configurable; employee is private by default", async () => {
  const template = {
    name: "OS", document_type: "OS", orientation: "portrait",
    selectedFields: new Set(["signatures.customer", "signatures.employee", "checklists.entry"]),
    layout: { font_family: "Arial", body_font_size: 10, label_font_size: 8,
      section_title_font_size: 9, line_height: 1.2, section_spacing: 4, field_spacing: 2,
      section_style: "lines", show_section_borders: true, show_field_borders: false },
  };
  const context = {order: {os_number: 1, customer: {document: "12345678909"}}, employeeCpf: "11111111111",
    checklist: {stages: [{stage_type_snapshot:"entry",name_snapshot:"Entrada",sort_order:1,items:[]}]}};
  const generate = layout => buildOrderPrintDocumentHtml({...template,layout:{...template.layout,...layout}},context);
  assert.match(generate({}), /CPF: 123\.456\.789-09/);
  assert.doesNotMatch(generate({}), /CPF: 111\.111\.111-11|Checklist · Entrada/);
  assert.doesNotMatch(generate({show_customer_signature_cpf:false}), /CPF: 123\.456\.789-09|CPF: 111\.111\.111-11/);
  assert.match(generate({show_employee_signature_cpf:true}), /CPF: 111\.111\.111-11/);
  assert.match(generate({show_employee_signature_cpf:true,show_customer_signature_cpf:false}), /CPF: 111\.111\.111-11/);
  assert.doesNotMatch(generate({show_employee_signature_cpf:true,show_customer_signature_cpf:false}), /CPF: 123\.456\.789-09/);
  const helper = await readFile(new URL("../infrastructure/signature-employee-cpf.repository.ts", import.meta.url), "utf8");
  assert.match(helper,/show_employee_signature_cpf !== true/);
  assert.match(helper,/eq\("organization_id", order.organization_id\)/);
});

test("PDF customer-facing quote prints R$ 850 for both unit and total with an additional amount", () => {
  const template = {
    name: "Orçamento", document_type: "ORCAMENTO", orientation: "portrait",
    selectedFields: new Set(["quote_items.title","quote_items.quantity","quote_items.unit_price","quote_items.total","quote.total"]),
    layout: {font_family:"Arial",body_font_size:10,label_font_size:8,section_title_font_size:9,line_height:1.2,
      section_spacing:4,field_spacing:2,section_style:"lines",show_section_borders:true,show_field_borders:false},
  };
  const rendered=buildOrderPrintDocumentHtml(template,{order:{os_number:727},quote:{items:[
    {item_type:"service",title_snapshot:"Manutenção de TV",quantity:1,unit_price:590,additional_cost:260},
  ]}});
  const row=rendered.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] || "";
  assert.match(row,/Manutenção de TV/);
  assert.equal((row.match(/R\$\s*850,00/g)||[]).length,2);
  assert.doesNotMatch(row,/590,00|260,00/);
  assert.match(rendered,/Subtotal[\s\S]*?R\$\s*850,00/);
});

test("documentos de OS omitem opcionais vazios, mantêm essenciais selecionados, assinatura e zeros reais",()=>{
  const layout={font_family:"Arial",body_font_size:10,label_font_size:8,section_title_font_size:9,line_height:1.2,section_spacing:4,field_spacing:2,section_style:"lines",show_section_borders:true,show_field_borders:true};
  const template={name:"Documento",document_type:"OS",orientation:"portrait",layout,
    selectedFields:new Set(["customer.full_name","customer.email","customer.phone","address.complement","order.customer_notes","order.completed_at","equipment.general","equipment.accessories","financial.discount_amount","financial.discount_percentage","financial.final_total","used_parts.items","signatures.customer"])};
  const ctx={order:{os_number:1,customer:{email:"  "},discount_amount:0,discount_percentage:0,final_total:0}};
  const rendered=buildOrderPrintDocumentHtml(template,ctx).split("<body>")[1];
  assert.match(rendered, /Nome \/ Nome completo<\/span><strong>Não informado/);
  assert.match(rendered, /Número de série<\/span><strong>Não informado/);
  assert.match(rendered, /Descrição do problema<\/span><strong>Não informado/);
  assert.match(rendered, /Valor total<\/span><strong>R\$\s*0,00/);
  assert.match(rendered, /Assinatura do cliente/);
  assert.doesNotMatch(rendered, /E-mail|Complemento|Data de fechamento|Acessórios|Valor do desconto|Desconto \(%\)|Produtos utilizados|<h2>Endereço/);
  const filled=buildOrderPrintDocumentHtml(template,{order:{...ctx.order,customer:{email:"contato@example.com"},discount_amount:25,discount_percentage:5}});
  assert.match(filled,/contato@example.com/);
  assert.match(filled,/Valor do desconto<\/span><strong>R\$\s*25,00/);
});

test("orçamento omite validade e desconto de forma independente, mantendo total em toda largura",()=>{
  const template={name:"Orçamento",document_type:"ORCAMENTO",orientation:"portrait",
    selectedFields:new Set(["quote.problem_description","quote.diagnosis","quote.proposed_solution","quote.valid_until","quote.discount_amount","quote.total"]),
    layout:{font_family:"Arial",body_font_size:10,label_font_size:8,section_title_font_size:9,line_height:1.2,section_spacing:4,field_spacing:2,section_style:"lines",show_section_borders:true,show_field_borders:true}};
  const quote={diagnosis:"Diagnóstico",proposed_solution:"Reparo",items:[{quantity:1,unit_price:850,additional_cost:0}],discount_value:0};
  const render=(patch)=>buildOrderPrintDocumentHtml(template,{order:{customer_notes:"Sem imagem"},quote:{...quote,...patch}}).split("<body>")[1];
  const empty=render({});
  assert.doesNotMatch(empty,/Validade da proposta|<span>Desconto<\/span>/);
  assert.match(empty,/quote-row-final columns-1/);
  assert.match(empty,/Valor total do orçamento<\/span><strong>R\$\s*850,00/);
  assert.match(render({valid_until:"2026-12-31"}),/Validade da proposta<\/span><strong>31\/12\/2026/);
  assert.doesNotMatch(render({valid_until:"2026-12-31"}),/<span>Desconto<\/span>/);
  const discounted=render({discount_type:"percentage",discount_value:10});
  assert.match(discounted,/<span>Desconto<\/span><strong>R\$\s*85,00/);
  assert.match(discounted,/Valor total do orçamento<\/span><strong>R\$\s*765,00/);
  assert.doesNotMatch(discounted,/Validade da proposta/);
});

test("fotos selecionadas são impressas após dados do equipamento com legenda e sem placeholders",()=>{
  const template={name:"Entrada",document_type:"OS",orientation:"portrait",
    selectedFields:new Set(["equipment.general","equipment.label_photo","equipment.symptom_photo","signatures.customer"]),
    layout:{font_family:"Arial",body_font_size:10,label_font_size:8,section_title_font_size:9,line_height:1.2,section_spacing:4,field_spacing:2,section_style:"lines",show_section_borders:true,show_field_borders:true}};
  const context={order:{os_number:1,equipment_type:{name:"Televisor"}},equipmentPhotos:[
    {id:"symptom",kind:"equipment",url:"data:image/png;base64,c3ltcHRvbQ=="},
    {id:"label",kind:"label",url:"data:image/png;base64,bGFiZWw="}
  ]};
  const rendered=buildOrderPrintDocumentHtml(template,context);
  assert.match(rendered,/Televisor[\s\S]*?<div class='equipment-photos'>[\s\S]*?<img[^>]*>[\s\S]*?<figcaption>Foto da etiqueta<\/figcaption>[\s\S]*?<img[^>]*>[\s\S]*?<figcaption>Foto do sintoma<\/figcaption>[\s\S]*?Assinatura do cliente/);
  const labelsOnly=buildOrderPrintDocumentHtml({...template,selectedFields:new Set(["equipment.label_photo"])},context);
  assert.match(labelsOnly,/<figcaption>Foto da etiqueta<\/figcaption>/);
  assert.doesNotMatch(labelsOnly,/<figcaption>Foto do sintoma<\/figcaption>/);
  const empty=buildOrderPrintDocumentHtml(template,{...context,equipmentPhotos:[]});
  assert.doesNotMatch(empty,/<div class='equipment-photos'>|<figcaption>Foto da etiqueta<\/figcaption>|<figcaption>Foto do sintoma<\/figcaption>/);
});

test("entrada usa fotos persistidas selecionadas e prepara todos os caminhos de documentos",async()=>{
  const loader=await readFile(new URL("../../orders/application/loadOrderPrintEquipmentPhotos.ts",import.meta.url),"utf8");
  assert.match(loader,/listServiceOrderMedia\(order.id\)/);
  assert.match(loader,/kind==="solution"/);
  assert.match(loader,/isOrderVideoFile/);
  assert.match(loader,/resolveMediaStorageUrl/);
  assert.match(loader,/readCrmMediaRotations/);
  assert.match(loader,/readAsDataURL/);
  for(const file of ["../../orders/application/printServiceOrderA4.ts","../../orders/presentation/OrderDetailsPage.tsx","../../orders/presentation/OrderSignatureRequestDialog.tsx"]){
    const source=await readFile(new URL(file,import.meta.url),"utf8");
    assert.match(source,/equipmentPhotos: await loadOrderPrintEquipmentPhotos/);
  }
  const migration=await readFile(new URL("../../../../supabase/migrations/20261221222826_enable_equipment_entry_photo_fields.sql",import.meta.url),"utf8");
  assert.match(migration,/s.organization_id=t.organization_id/);
  assert.match(migration,/union_segment_document_blueprints/);
});
