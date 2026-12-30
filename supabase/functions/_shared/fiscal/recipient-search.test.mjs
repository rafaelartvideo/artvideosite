import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformWithEsbuild} from "vite";

const path="src/features/fiscal/infrastructure/fiscal-recipient.repository.ts";
const wizardPath="src/features/fiscal/presentation/StandaloneFiscalWizard.tsx";

async function mockRepository() {
  const source=readFileSync(path,"utf8").replace('import { supabase } from "@/lib/supabase";', `
    export const calls = [];
    const request = {};
    for (const method of ["select","eq","or","order","limit","abortSignal","maybeSingle"]) {
      request[method] = (...args) => { calls.push([method,...args]); return request; };
    }
    const supabase = {from(table) {calls.push(["from",table]); return request;}};
  `);
  const {code}=await transformWithEsbuild(source,path,{loader:"ts",format:"esm"});
  const mod=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
  mod.calls.length=0;
  return mod;
}

test("emissão avulsa busca CNPJ com ou sem máscara em todos os cadastros ativos da empresa",async()=>{
  const {calls,searchFiscalRecipients}=await mockRepository();
  for(const term of ["07.019.308/0001-28","07019308000128"]){
    calls.length=0;
    const signal=new AbortController().signal;
    searchFiscalRecipients("org",term,signal);
    assert.deepEqual(calls[0],["from","entities"]);
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="organization_id"&&c[2]==="org"));
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="is_active"&&c[2]===true));
    assert.equal(calls.find(c=>c[0]==="or")[1],"document.ilike.%0%7%0%1%9%3%0%8%0%0%0%1%2%8%,phone.ilike.%0%7%0%1%9%3%0%8%0%0%0%1%2%8%,whatsapp.ilike.%0%7%0%1%9%3%0%8%0%0%0%1%2%8%");
    assert.ok(calls.some(c=>c[0]==="abortSignal"&&c[1]===signal));
    assert.ok(!calls.some(c=>c.includes("entity_roles")));
  }
  calls.length=0;
  searchFiscalRecipients("org","BRITANIA ELETRONICOS");
  assert.match(calls.find(c=>c[0]==="or")[1],/name\.ilike\.%BRITANIA%ELETRONICOS%/);
  assert.match(calls.find(c=>c[0]==="or")[1],/trade_name\.ilike/);
});

test("seleção lê endereço ativo do cadastro unificado e aceita ID legado do cadastro rápido",async()=>{
  const {calls,getFiscalRecipient}=await mockRepository();
  for(const [lookup,column] of [["entity","id"],["legacy_customer","legacy_customer_id"]]){
    calls.length=0;
    getFiscalRecipient("org","recipient",lookup);
    assert.deepEqual(calls[0],["from","entities"]);
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]===column&&c[2]==="recipient"));
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="organization_id"&&c[2]==="org"));
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="is_active"&&c[2]===true));
    assert.ok(calls.some(c=>c[0]==="eq"&&c[1]==="addresses.is_active"&&c[2]===true));
    assert.match(calls.find(c=>c[0]==="select")[1],/entity_addresses!entity_addresses_entity_organization_fkey.*is_primary/);
  }
  const wizard=readFileSync(wizardPath,"utf8");
  assert.match(wizard,/Buscar destinatário cadastrado/);
  assert.match(wizard,/hasPermission\("customers.view"\)&&hasPermission\("customers.addresses.view"\)/);
  assert.match(wizard,/a.is_primary===true/);
  assert.match(wizard,/setCustomerLookup\("legacy_customer"\)/);
  assert.match(wizard,/setCustomerLookup\("entity"\)/);
  assert.doesNotMatch(wizard,/searchOrderCustomers|getOrderCustomerById/);
  assert.ok((await transformWithEsbuild(wizard,wizardPath,{loader:"tsx"})).code.length);
});
