import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

const read=path=>readFileSync(path,"utf8");
const editor=read("src/features/partner-companies/presentation/PartnerCompanyEditorPage.tsx");
const repository=read("src/features/partner-companies/infrastructure/partner-companies.repository.ts");
const errorHandler=read("src/features/partner-companies/infrastructure/partner-companies.errors.ts");
const migration=read("supabase/migrations-archive/20261123141911_partner_companies_reuse_document.sql");

test("Cadastro de empresas não recusa CPF existente em outra organização",async()=>{
  const transformed=await transformWithEsbuild(editor,"PartnerCompanyEditorPage.tsx",{loader:"tsx"});
  assert.ok(transformed.code.length>100);
  assert.doesNotMatch(editor,/findPartnerCompanyByDocument/);
  assert.match(editor,/lookupCpf\(requestedCpf, activeOrganizationId, null, \{ checkExisting: false \}\)/);
  assert.match(editor,/isValidCpf\(documentDigits\)/);
  assert.match(editor,/isValidCnpj\(documentDigits\)/);
  assert.doesNotMatch(editor,/CPF já cadastrado para/);
  assert.match(editor,/createPartnerCompany\(payload, canManageMonitoring \? monitoredTypes : \[\]\)/);
  assert.match(editor,/updatePartnerCompany\(company.id, payload\)/);
});

test("Cadastro não consulta documentos de outras organizações para impedir criação",()=>{
  assert.doesNotMatch(repository,/findPartnerCompanyByDocument/);
  assert.match(repository,/organization_type: "partner", parent_organization_id: null/);
  assert.match(repository,/create_partner_company_with_monitoring/);
  assert.match(errorHandler,/restrição antiga que impede reutilizar CPF\/CNPJ/);
});

test("Migração retira somente unicidade global do documento, mantendo índices de identificação",()=>{
  assert.match(migration,/drop index if exists public\.organizations_document_unique_idx/);
  assert.match(migration,/create index if not exists organizations_document_lookup_idx/);
  assert.doesNotMatch(migration,/drop index[^;]*organizations_slug_unique_idx/i);
  assert.doesNotMatch(migration,/alter table[^;]*disable row level security/i);
  assert.doesNotMatch(migration,/drop (?:table|policy|trigger)/i);
});


test("Consulta CPF mantém ação alinhada ao campo e feedback na camada global",async()=>{
  assert.match(editor,/<AdminFieldLabel label="CPF" required htmlFor="partner-company-cpf" \/>/);
  assert.match(editor,/grid-cols-\[minmax\(0,1fr\)_auto\] items-start gap-2/);
  assert.match(editor,/<FCpfInput id="partner-company-cpf" required error=\{errors.document\}/);
  assert.match(editor,/className="!h-10 shrink-0[^"]*">Consultar/);
  assert.match(editor,/notifyAdmin\(\s*result.birthDate[\s\S]*?"success",\s*\)/);
  assert.doesNotMatch(editor,/<Toast|setToast/);
  assert.ok((await transformWithEsbuild(editor,"PartnerCompanyEditorPage.tsx",{loader:"tsx"})).code);
});


test("empresa com CPF tem nome comercial independente do responsável",async()=>{
  const identityPath="src/features/partner-companies/domain/partner-company-identity.ts";
  const compiled=await transformWithEsbuild(read(identityPath),identityPath,{loader:"ts"});
  const {getPartnerResponsibleName}=await import("data:text/javascript;base64,"+Buffer.from(compiled.code).toString("base64"));
  assert.equal(getPartnerResponsibleName({name:"Nome legado",settings:{person_type:"PF"}}),"Nome legado");
  assert.equal(getPartnerResponsibleName({name:"Empresa Exemplo",settings:{person_type:"PF",responsible_name:"Pessoa Responsável"}}),"Pessoa Responsável");
  assert.equal(getPartnerResponsibleName({name:"Empresa PJ",settings:{person_type:"PJ",responsible_name:"Dado antigo"}}),"");
  assert.match(editor,/responsibleName: getPartnerResponsibleName\(company\)/);
  assert.match(editor,/responsibleName: result\.name \|\| current\.responsibleName/);
  assert.doesNotMatch(editor,/\bname: result\.name \|\| current\.name/);
  assert.match(editor,/responsible_name: form\.personType === "PF" \? form\.responsibleName\.trim\(\) : ""/);
  assert.match(editor,/name: form\.name\.trim\(\)/);
  assert.match(editor,/label="Nome da empresa" required error=\{errors\.name\}/);
  assert.match(editor,/label="Nome completo do responsável" required error=\{errors\.responsibleName\}/);
  assert.match(editor,/if \(!form\.responsibleName\.trim\(\)\) errors\.responsibleName/);
  assert.match(repository,/responsible_name\?: string/);
  const details=read("src/features/partner-companies/presentation/PartnerCompanyDetails.tsx");
  const list=read("src/features/partner-companies/presentation/TabPartnerCompanies.tsx");
  assert.match(details,/title=\{company\.name\}/);
  assert.match(details,/getPartnerResponsibleName\(company\)/);
  assert.match(list,/getPartnerResponsibleName\(company\)/);
  for(const [name,source] of [["editor",editor],["details",details],["list",list]])assert.ok((await transformWithEsbuild(source,name+".tsx",{loader:"tsx"})).code);
});
