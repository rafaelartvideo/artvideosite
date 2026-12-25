import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { transformWithEsbuild } from "vite";

// Checkout no Windows grava CRLF; as comparações usam \n.
const read=path=>readFileSync(path,"utf8").replace(/\r\n/g,"\n");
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


test("vincular conta existente usa login consultado e função exclusiva da empresa", async()=>{
  const ui=read("src/features/partner-companies/presentation/PartnerCompanyUsersSection.tsx");
  const edge=read("supabase/functions/partner-users/index.ts");
  assert.match(ui,/Vincular existente/);
  assert.match(ui,/findExistingPartnerUser\(organizationId, username\)/);
  assert.match(ui,/linkMutation\.mutate\(\{ user_id: linkUser.id, username: linkUser.username, role_id: linkRole \}\)/);
  assert.match(repository,/action: "find_existing_partner_user"/);
  assert.match(repository,/action: "link_existing_partner_user"/);
  assert.ok((await transformWithEsbuild(ui,"PartnerCompanyUsersSection.tsx",{loader:"tsx"})).code);
  assert.ok((await transformWithEsbuild(repository,"partner-companies.repository.ts",{loader:"ts"})).code);
  const code=await transformWithEsbuild(edge.replace(/^import .*;\n/,""),"partner-users.ts",{loader:"ts"});
  const caller="11111111-1111-4111-8111-111111111111";
  const user="22222222-2222-4222-8222-222222222222";
  const org="33333333-3333-4333-8333-333333333333";
  const platform="44444444-4444-4444-8444-444444444444";
  const role="55555555-5555-4555-8555-555555555555";

  async function scenario({authorized=true, duplicate=false, validRole=true, action="link_existing_partner_user", userId=user}={}) {
    const writes=[];
    let handler;
    function from(table) {
      const filters={};
      let write=null;
      const result=()=>{
        if(write) {
          writes.push({table,...write,filters:{...filters}});
          return {data:{id:table==="employees"?"employee":"member"},error:null};
        }
        if(table==="profiles") return {data:filters.id===caller?{id:caller,is_active:true}:{id:user,username:"existing.user",full_name:"Conta existente",is_active:true},error:null};
        if(table==="organization_members") return {data:filters.organization_id===platform?{role_id:role}:duplicate?{id:"already"}:null,error:null};
        if(table==="role_permissions") return {data:authorized?{permission_id:"allowed"}:null,error:null};
        if(table==="organizations") return {data:{id:org,status:"active",organization_type:"partner"},error:null};
        if(table==="roles") return {data:validRole?{id:role,name:"Atendimento",is_active:true}:null,error:null};
        if(table==="employees") return {data:[],error:null};
        throw new Error("Unexpected query: "+table);
      };
      const query={
        select(){return query;}, eq(key,value){filters[key]=value;return query;}, order(){return query;},
        insert(value){write={method:"insert",value};return query;},
        update(value){write={method:"update",value};return query;},
        maybeSingle:async()=>result(), single:async()=>result(),
        then(resolve,reject){return Promise.resolve().then(result).then(resolve,reject);},
      };
      return query;
    }
    const admin={from,rpc:async()=>({data:platform,error:null}),auth:{admin:{createUser(){throw new Error("Unexpected auth creation");},updateUserById(){throw new Error("Unexpected auth update");}}}};
    const auth={auth:{getUser:async()=>({data:{user:{id:caller}},error:null})}};
    new Function("createClient","Deno",code.code)(
      (_url,key)=>key==="SUPABASE_SERVICE_ROLE_KEY"?admin:auth,
      {env:{get:key=>key},serve:fn=>{handler=fn;}},
    );
    const response=await handler(new Request("https://example.invalid",{method:"POST",headers:{Authorization:"Bearer test"},body:JSON.stringify({action,organization_id:org,username:"existing.user",user_id:userId,role_id:role})}));
    return {status:response.status,body:await response.json(),writes};
  }

  const lookup=await scenario({action:"find_existing_partner_user"});
  assert.equal(lookup.status,200);
  assert.deepEqual(lookup.body.user,{id:user,username:"existing.user",full_name:"Conta existente"});
  assert.equal(lookup.writes.length,0);
  for(const [opts,status] of [[{authorized:false},403],[{duplicate:true},409],[{validRole:false},400],[{userId:caller},409]]) {
    const r=await scenario(opts);
    assert.equal(r.status,status);
    assert.equal(r.writes.length,0);
  }
  const linked=await scenario();
  assert.equal(linked.status,200);
  assert.equal(linked.body.reused_existing_login,true);
  assert.deepEqual(linked.writes.map(w=>[w.table,w.method]),[["organization_members","insert"],["employees","insert"],["organization_members","update"]]);
  assert.equal(linked.writes[0].value.user_id,user);
  assert.equal(linked.writes[0].value.organization_id,org);
  assert.equal(linked.writes[0].value.role_id,role);
  assert.equal(linked.writes[0].value.is_owner,false);
  assert.equal(linked.writes[0].value.status,"blocked");
  assert.equal(linked.writes[2].value.status,"active");
  assert.equal(linked.writes[2].filters.organization_id,org);
});
