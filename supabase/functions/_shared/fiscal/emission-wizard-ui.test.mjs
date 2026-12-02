import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";
const base="src/features/fiscal/presentation/";
const read=name=>readFileSync(base+name,"utf8");
test("assistente fiscal usa dimensões fixas, conteúdo rolável e rodapé do CRM",async()=>{
 const wizard=read("FiscalEmissionWizard.tsx");
 assert.match(wizard,/Dados fiscais","Conferência","Emissão","Resultado/);
 assert.ok(wizard.includes("disableAnimation"));
 assert.ok(wizard.includes("overflow-y-auto"));
 assert.ok(wizard.includes("footer={footer}"));
 for(const name of ["FiscalEmissionWizard.tsx","FiscalTenantWorkspace.tsx","OrderFiscalPreviewButton.tsx","FiscalPage.tsx"]){
   assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
 }
});
test("preparação não transmite e emissão exige autorização independente",()=>{
 const source=read("FiscalTenantWorkspace.tsx");
 const nfse=source.slice(source.indexOf("export function PrepareLinkedNfse"),source.indexOf("type GoodsOperation="));
 const goods=source.slice(source.indexOf("export function PrepareProductionNfe"));
 assert.ok(nfse.includes('if(next.state==="draft"){setPhase("Validando rascunho")'));
 assert.ok(goods.includes('if(row.state==="draft"){setPhase("Validando rascunho")'));
 assert.ok(nfse.includes('["nfse_draft_issue","nfse_draft_process"].includes(action)&&!issueConfirm'));
 assert.ok(goods.includes('["goods_draft_issue","goods_draft_process"].includes(action)&&!issueConfirmed'));
 assert.ok(nfse.includes("setIssueConfirm(false)"));
 assert.ok(goods.includes("setIssueConfirmed(false)"));
 assert.ok(!source.includes("fastEmission"));
 const os=read("OrderFiscalPreviewButton.tsx");
 assert.ok(!os.includes('<Section title="Emissão fiscal">'));
 assert.ok(os.includes("footer={<div"));
 assert.ok(os.includes("Preparar / consultar nota de serviço"));
});

test("configuração fiscal compartilha ambiente e modelo em todas as seções",async()=>{
 const settings=read("FiscalTenantSettings.tsx"),preparation=read("FiscalIntegrationPanel.tsx");
 assert.match(settings,/headerActions=\{<AdminSelect ariaLabel="Ambiente fiscal"/);
 assert.match(settings,/key=\{organizationId\+"[:]"\+model\+"[:]"\+environment\}/);
 assert.match(settings,/FiscalPreparationPanel tenant organizationId=\{organizationId\} fiscalModel=\{model\} environment=\{environment\}/);
 assert.match(settings,/CatalogLinks organizationId=\{organizationId\} model=\{model\} environment=\{environment\}/);
 assert.match(preparation,/const productionRead=environment===undefined\?production:environment===1/);
 assert.match(settings,/disabled=\{writeBusy\}/);
 for(const name of ["FiscalTenantSettings.tsx","FiscalIntegrationPanel.tsx"])assert.ok((await transformWithEsbuild(read(name),name,{loader:"tsx"})).code.length>0,name);
});
