import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync(new URL("../presentation/OrderDetailsPage.tsx",import.meta.url),"utf8");
test("authorized fiscal PDF has separate print and download actions using print permission",()=>{
  const handler=source.slice(source.indexOf("const downloadFiscalFile="),source.indexOf("const canUseSignatureDocuments"));
  assert.ok(handler.includes('getFiscalFile(draftId,"print")'));
  assert.ok(handler.includes("anchor.download=file.name"));
  assert.ok(handler.includes("anchor.click()"));
  const row=source.slice(source.indexOf("fiscalFilesQuery.data?.map(d=>"),source.indexOf("}{canPrintDocuments&&detail.completed_at",source.indexOf("fiscalFilesQuery.data?.map(d=>")));
  assert.ok(row.includes("printFiscalFile(d.id)"));
  assert.ok(row.includes("downloadFiscalFile(d.id)"));
  assert.ok(row.includes("<Printer size={15}/>"));
  assert.ok(row.includes("<Download size={15}/>"));
  assert.ok(row.includes("Nº {d.number}"));
});

test("PDF fiscal vinculado utiliza o número da OS ou venda, não o número da nota",async()=>{
 const {fiscalSourcePdfFilename}=await import("../../fiscal/domain/fiscal-source-filename.mjs");
 assert.equal(fiscalSourcePdfFilename("489"),"Nota fiscal - 489.pdf");
 assert.equal(fiscalSourcePdfFilename(123),"Nota fiscal - 123.pdf");
 assert.equal(fiscalSourcePdfFilename(null,"nfse-57.pdf"),"nfse-57.pdf");
 assert.match(source,/fiscalSourcePdfFilename\(detail\.os_number/);
});
